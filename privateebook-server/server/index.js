// 개인 ebook 서버: 계정별 EPUB/PDF 보관·목록·다운로드
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { db, DATA, now, nextBookId, hashPassword, verifyPassword, newToken, hashToken, USERNAME_RE, MIN_PASSWORD, MAX_NAME } from './db.js';
import { readEpubMeta } from './epub.js';
import { roomRoutes } from './rooms.js';
import { freeRoutes } from './free.js';
import { langRoutes } from './lang.js';
import { oauthRoutes } from './oauth.js';
import { mcpRoutes } from './mcp.js';
import { userLive } from './live.js';
import * as sso from './sso.js';

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_URL = (process.env.PUBLIC_URL || 'https://privateebook.begentgroup.com').replace(/\/$/, '');
const SSO_REDIRECT = `${PUBLIC_URL}/auth/sso/callback`;          // SSO 에 등록한 값과 같아야 한다
const APP_REDIRECTS = ['com.begent.ebookreader:/oauth/callback']; // Android 앱 (Custom Tabs)
const MAX_UPLOAD = (Number(process.env.MAX_UPLOAD_MB) || 1024) * 1024 * 1024;
const SESSION_MS = 90 * 24 * 3600 * 1000;
const PUBLIC = path.join(import.meta.dirname, '..', 'public');
const STATIC = {
  '/app.js': 'app.js', '/reader.js': 'reader.js', '/room.js': 'room.js', '/ai.js': 'ai.js', '/lookup.js': 'lookup.js', '/style.css': 'style.css', '/icon.png': 'icon.png',
  '/icon-192.png': 'icon-192.png', '/manifest.webmanifest': 'manifest.webmanifest', '/sw.js': 'sw.js',
  '/.well-known/assetlinks.json': 'assetlinks.json',
};
// /vendor/ 아래 파일 (pdf.js 등): 이름에 쓸 수 있는 글자만
const VENDOR_RE = /^\/vendor\/((?:cmaps\/|standard_fonts\/|wasm\/)?[A-Za-z0-9][A-Za-z0-9._-]*)$/;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
};
const COVER_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };
const BOOK_MIME = { epub: 'application/epub+zip', pdf: 'application/pdf' };

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

// ---------- DB 질의 ----------
const q = {
  userByName: db.prepare('SELECT * FROM users WHERE username = ?'),
  userById: db.prepare('SELECT * FROM users WHERE id = ?'),
  userByNameCi: db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE'),
  setAgent: db.prepare('UPDATE users SET claude_agent_id = ? WHERE id = ?'),
  managedBy: db.prepare('SELECT id, username, name FROM users WHERE claude_agent_id = ? ORDER BY username'),
  dropManaged: db.prepare('UPDATE users SET claude_agent_id = NULL WHERE id = ? AND claude_agent_id = ?'),
  users: db.prepare(`SELECT u.id, u.username, u.name, u.is_admin, u.created_at,
      (SELECT COUNT(*) FROM books b WHERE b.owner_id = u.id) AS book_count,
      (SELECT COALESCE(SUM(size), 0) FROM books b WHERE b.owner_id = u.id) AS total_size,
      (SELECT MAX(COALESCE(t.last_used, t.created_at)) FROM tokens t WHERE t.user_id = u.id) AS last_seen,
      u.sso_sub
    FROM users u ORDER BY u.created_at DESC, u.id DESC`),
  // 공유할 사람 찾기: 아이디 앞부분 또는 이름 일부, 정확히 같은 아이디가 맨 앞
  searchUsers: db.prepare(`SELECT id, username, name FROM users
    WHERE id != ? AND (username LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\')
    ORDER BY (username = ? COLLATE NOCASE) DESC, username LIMIT 10`),
  adminCount: db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_admin = 1'),
  insertUser: db.prepare('INSERT INTO users (username, pw, is_admin, created_at, name) VALUES (?, ?, ?, ?, ?)'),
  setName: db.prepare('UPDATE users SET name = ? WHERE id = ?'),
  setPw: db.prepare('UPDATE users SET pw = ? WHERE id = ?'),
  userBySub: db.prepare('SELECT * FROM users WHERE sso_sub = ?'),
  setSub: db.prepare('UPDATE users SET sso_sub = ? WHERE id = ?'),
  insertSsoUser: db.prepare("INSERT INTO users (username, pw, is_admin, created_at, name, sso_sub) VALUES (?, '!sso', 0, ?, ?, ?)"),
  deleteAllTokens: db.prepare('DELETE FROM tokens WHERE user_id = ?'),
  deleteGrants: db.prepare('DELETE FROM oauth_grants WHERE user_id = ?'),
  setAdmin: db.prepare('UPDATE users SET is_admin = ? WHERE id = ?'),
  deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),

  tokenByHash: db.prepare(`SELECT t.id AS token_id, t.kind, t.expires_at, t.last_used, u.id, u.username, u.name, u.is_admin
    FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.hash = ?`),
  insertToken: db.prepare('INSERT INTO tokens (hash, user_id, kind, name, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)'),
  touchToken: db.prepare('UPDATE tokens SET last_used = ? WHERE id = ?'),
  deleteToken: db.prepare('DELETE FROM tokens WHERE id = ?'),
  apiTokens: db.prepare("SELECT id, name, created_at, last_used FROM tokens WHERE user_id = ? AND kind = 'api' ORDER BY id DESC"),
  deleteApiToken: db.prepare("DELETE FROM tokens WHERE id = ? AND user_id = ? AND kind = 'api'"),
  deleteOtherSessions: db.prepare("DELETE FROM tokens WHERE user_id = ? AND kind = 'session' AND id != ?"),
  deleteSessions: db.prepare("DELETE FROM tokens WHERE user_id = ? AND kind = 'session'"),
  purgeExpired: db.prepare('DELETE FROM tokens WHERE expires_at IS NOT NULL AND expires_at < ?'),

  book: db.prepare('SELECT b.*, u.username AS owner, u.name AS owner_name FROM books b JOIN users u ON u.id = b.owner_id WHERE b.id = ?'),
  booksOf: db.prepare('SELECT b.*, u.username AS owner, u.name AS owner_name FROM books b JOIN users u ON u.id = b.owner_id WHERE b.owner_id = ? ORDER BY b.created_at DESC'),
  allBooks: db.prepare('SELECT b.*, u.username AS owner, u.name AS owner_name FROM books b JOIN users u ON u.id = b.owner_id ORDER BY b.created_at DESC'),
  dupBook: db.prepare('SELECT id FROM books WHERE owner_id = ? AND sha256 = ?'),
  insertBook: db.prepare(`INSERT INTO books (id, owner_id, title, author, language, format, file_name, size, sha256, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  replaceBook: db.prepare(`UPDATE books SET title = ?, author = ?, language = ?, format = ?, file_name = ?, size = ?, sha256 = ?, cover = NULL, updated_at = ?
    WHERE id = ?`),
  setCover: db.prepare('UPDATE books SET cover = ? WHERE id = ?'),
  updateBook: db.prepare('UPDATE books SET title = ?, author = ?, owner_id = ?, updated_at = ? WHERE id = ?'),
  deleteBook: db.prepare('DELETE FROM books WHERE id = ?'),

  // 공유·공개
  setVisibility: db.prepare('UPDATE books SET visibility = ?, updated_at = ? WHERE id = ?'),
  sharesOf: db.prepare('SELECT u.username FROM shares s JOIN users u ON u.id = s.user_id WHERE s.book_id = ? ORDER BY u.username'),
  isShared: db.prepare('SELECT 1 FROM shares WHERE book_id = ? AND user_id = ?'),
  clearShares: db.prepare('DELETE FROM shares WHERE book_id = ?'),
  addShare: db.prepare('INSERT OR IGNORE INTO shares (book_id, user_id, created_at) VALUES (?, ?, ?)'),
  dropShareOf: db.prepare('DELETE FROM shares WHERE book_id = ? AND user_id = ?'),
  // 나에게 공유된 책 + 내가 참가한 독서토론방의 책
  sharedWithMe: db.prepare(`SELECT b.*, u.username AS owner, u.name AS owner_name FROM books b JOIN users u ON u.id = b.owner_id
    WHERE b.owner_id != ? AND (
      (b.visibility = 'users' AND EXISTS (SELECT 1 FROM shares s WHERE s.book_id = b.id AND s.user_id = ?))
      OR EXISTS (SELECT 1 FROM rooms r JOIN room_members m ON m.room_id = r.id
                 WHERE r.book_id = b.id AND m.user_id = ? AND m.status = 'active'))
    ORDER BY b.updated_at DESC`),
  inRoomOf: db.prepare(`SELECT 1 FROM rooms r JOIN room_members m ON m.room_id = r.id
    WHERE r.book_id = ? AND m.user_id = ? AND m.status = 'active' LIMIT 1`),
  publicBooks: db.prepare(`SELECT b.*, u.username AS owner, u.name AS owner_name FROM books b JOIN users u ON u.id = b.owner_id
    WHERE b.visibility = 'public' ORDER BY b.updated_at DESC`),

  // 읽은 위치
  progressOf: db.prepare('SELECT * FROM progress WHERE user_id = ? AND book_id = ?'),
  progressAll: db.prepare('SELECT * FROM progress WHERE user_id = ? ORDER BY updated_at DESC'),
  upsertProgress: db.prepare(`INSERT INTO progress (user_id, book_id, position, offset, total, percent, device, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id, book_id) DO UPDATE SET position = excluded.position, offset = excluded.offset,
      total = excluded.total, percent = excluded.percent, device = excluded.device, updated_at = excluded.updated_at`),
  deleteProgress: db.prepare('DELETE FROM progress WHERE user_id = ? AND book_id = ?'),
};

const VISIBILITY = ['private', 'users', 'public'];

const bookPath = (id, format) => path.join(DATA, 'books', `${id}.${format}`);
const coverPath = (id, ext) => path.join(DATA, 'covers', `${id}.${ext}`);

async function removeBookFiles(b) {
  await fsp.rm(bookPath(b.id, b.format), { force: true });
  if (b.cover) await fsp.rm(coverPath(b.id, b.cover), { force: true });
}

const progressOut = (p) => (p ? {
  position: p.position, offset: p.offset, total: p.total, percent: p.percent, device: p.device, updatedAt: p.updated_at,
} : null);

// auth 가 없으면(로그인하지 않은 사람이 공개 ebook 을 볼 때) 내 정보는 비운다
const bookOut = (b, auth) => {
  const uid = auth ? auth.user.id : null;
  const canEdit = !!auth && (b.owner_id === uid || auth.user.isAdmin);
  return {
    ...bookBase(b),
    visibility: b.visibility || 'private',
    sharedWith: canEdit ? q.sharesOf.all(b.id).map((r) => r.username) : undefined,
    mine: b.owner_id === uid,
    canEdit,
    progress: uid ? progressOut(q.progressOf.get(uid, b.id)) : null,
  };
};

const bookBase = (b) => ({
  id: b.id,
  title: b.title,
  author: b.author,
  language: b.language,
  format: b.format,
  fileName: b.file_name,
  size: b.size,
  sha256: b.sha256,
  owner: b.owner,
  ownerName: b.owner_name || '',
  createdAt: b.created_at,
  updatedAt: b.updated_at,
  fileUrl: `/api/books/${b.id}/file`,
  coverUrl: b.cover ? `/api/books/${b.id}/cover?v=${b.updated_at}` : null,
});

const userOut = (u) => ({ id: u.id, username: u.username, name: u.name || '', isAdmin: !!u.is_admin, ssoLinked: !!u.sso_sub });

// ---------- HTTP 도우미 ----------
function setSecurityHeaders(res) {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'same-origin');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('content-security-policy',
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; script-src 'self' 'wasm-unsafe-eval'; " +
    // API 키 방식: 브라우저가 Claude·GPT·Gemini API 를 직접 부른다 (키는 서버로 오지 않는다)
    "connect-src 'self' https://api.anthropic.com https://api.openai.com https://generativelanguage.googleapis.com; " +
    "worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader('permissions-policy', 'camera=(self), microphone=(self), display-capture=(self)');
}

function json(res, status, obj, headers = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(body);
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const isHttps = (req) => req.headers['x-forwarded-proto'] === 'https';
const origin = (req) => `${isHttps(req) ? 'https' : 'http'}://${req.headers['x-forwarded-host'] || req.headers.host}`;
const clientIp = (req) => req.headers['x-real-ip'] || req.socket.remoteAddress || '';

function sessionCookie(req, token, maxAgeSec) {
  return `pe_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${isHttps(req) ? '; Secure' : ''}`;
}

async function readJson(req, limit = 64 * 1024) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > limit) fail(413, '요청이 너무 큽니다');
    chunks.push(c);
  }
  if (!n) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    fail(400, 'JSON 형식이 아닙니다');
  }
}

const clean = (v, max = 300) => (typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max) : '');

function disposition(name) {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

// ---------- 인증 ----------
function getAuth(req) {
  let raw = null;
  let via = null;
  const h = req.headers.authorization;
  if (h && /^Bearer\s+/i.test(h)) {
    raw = h.replace(/^Bearer\s+/i, '').trim();
    via = 'bearer';
  } else {
    const c = parseCookies(req.headers.cookie).pe_session;
    if (c) { raw = c; via = 'cookie'; }
  }
  if (!raw) return null;
  const row = q.tokenByHash.get(hashToken(raw));
  if (!row || row.kind === 'oauth') return null;
  const t = now();
  if (row.expires_at && row.expires_at < t) {
    q.deleteToken.run(row.token_id);
    return null;
  }
  if (!row.last_used || t - row.last_used > 60_000) q.touchToken.run(t, row.token_id);
  return { user: userOut(row), tokenId: row.token_id, kind: row.kind, via };
}

function requireAuth(req) {
  const auth = getAuth(req);
  if (!auth) fail(401, '로그인이 필요합니다');
  // 쿠키로 들어온 변경 요청은 같은 사이트의 스크립트만 보낼 수 있는 헤더를 요구한다 (CSRF 방지)
  if (auth.via === 'cookie' && !['GET', 'HEAD'].includes(req.method) && req.headers['x-requested-with'] !== 'pe') {
    fail(403, '허용되지 않은 요청입니다');
  }
  return auth;
}

function requireAdmin(req) {
  const auth = requireAuth(req);
  if (!auth.user.isAdmin) fail(403, '관리자만 할 수 있습니다');
  return auth;
}

// 로그인 실패 제한: IP 당 15분에 10번
const loginFails = new Map();
const FAIL_LIMIT = 10;
const FAIL_WINDOW = 15 * 60 * 1000;
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

// 볼 수 있는 책: 내 것, 관리자, 전체 공개, 나에게 공유된 것
function canRead(auth, b) {
  if (b.visibility === 'public') return true;
  if (!auth) return false;
  if (b.owner_id === auth.user.id || auth.user.isAdmin) return true;
  if (b.visibility === 'users' && q.isShared.get(b.id, auth.user.id)) return true;
  return !!q.inRoomOf.get(b.id, auth.user.id); // 이 책으로 만든 독서토론방의 참가자
}

function getReadable(auth, id) {
  const b = q.book.get(Number(id));
  if (!b || !canRead(auth, b)) fail(auth ? 404 : 401, auth ? 'ebook 을 찾을 수 없습니다' : '로그인이 필요합니다');
  return b;
}

// 고칠 수 있는 책: 내 것 또는 관리자
function getBookFor(auth, id) {
  const b = q.book.get(Number(id));
  if (!b || !canRead(auth, b)) fail(404, 'ebook 을 찾을 수 없습니다');
  if (b.owner_id !== auth.user.id && !auth.user.isAdmin) fail(403, '이 ebook 의 소유자만 바꿀 수 있습니다');
  return b;
}

// 공유 대상 아이디 목록 → 사용자 id (없는 아이디가 있으면 오류)
function resolveShareUsers(names, ownerId) {
  const list = (Array.isArray(names) ? names : String(names || '').split(/[\s,;]+/))
    .map((n) => clean(String(n), 64)).filter(Boolean);
  const ids = new Map();
  const missing = [];
  for (const n of list) {
    const u = q.userByName.get(n);
    if (!u) missing.push(n);
    else if (u.id !== ownerId) ids.set(u.id, u.username);
  }
  if (missing.length) fail(400, `없는 아이디입니다: ${missing.join(', ')}`);
  return [...ids.keys()];
}

function applySharing(b, visibility, names) {
  if (!VISIBILITY.includes(visibility)) fail(400, '공개 범위는 private, users, public 중 하나입니다');
  const ids = visibility === 'users' ? resolveShareUsers(names, b.owner_id) : null;
  if (visibility === 'users' && !ids.length) fail(400, '공유할 사용자 아이디를 적으세요');
  db.exec('BEGIN');
  try {
    q.setVisibility.run(visibility, now(), b.id);
    if (ids) {
      q.clearShares.run(b.id);
      for (const id of ids) q.addShare.run(b.id, id, now());
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function resolveOwner(auth, name) {
  if (!name || name.toLowerCase() === auth.user.username.toLowerCase()) return q.userById.get(auth.user.id);
  if (!auth.user.isAdmin) fail(403, '다른 계정에는 올릴 수 없습니다');
  const u = q.userByName.get(name);
  if (!u) fail(404, `계정이 없습니다: ${name}`);
  return u;
}

// ---------- 핸들러 ----------
// 아이디·비밀번호 확인 (실패 횟수 제한 포함). 맞으면 users 행
function checkLogin(req, username, password) {
  const ip = clientIp(req);
  const f = loginFails.get(ip);
  if (f && f.count >= FAIL_LIMIT && f.until > Date.now()) fail(429, '로그인 시도가 너무 많습니다. 15분 뒤에 다시 시도하세요');
  const u = username ? q.userByName.get(username) : null;
  const ok = verifyPassword(password, u ? u.pw : DUMMY_HASH) && !!u;
  if (!ok) {
    const cur = f && f.until > Date.now() ? f : { count: 0 };
    loginFails.set(ip, { count: cur.count + 1, until: Date.now() + FAIL_WINDOW });
    fail(401, '아이디 또는 비밀번호가 맞지 않습니다');
  }
  loginFails.delete(ip);
  return u;
}

// 아이디·비밀번호 로그인은 막았다 (Begent 계정으로 로그인). 관리자 계정의 비상용으로만 남긴다
async function login(req, res) {
  const body = await readJson(req);
  const u = checkLogin(req, clean(body.username, 64), typeof body.password === 'string' ? body.password : '');
  if (!u.is_admin) fail(403, 'Begent 계정으로 로그인하세요. 앱이라면 최신 버전으로 업데이트하세요');
  const token = issueSession(req, u, body.client);
  json(res, 200, { token, user: userOut(u) }, { 'set-cookie': sessionCookie(req, token, SESSION_MS / 1000) });
}

// 이 서버의 세션을 지우고, 웹은 redirect 로 Begent 계정에서도 로그아웃한다 (앱은 무시)
async function logout(req, res) {
  const auth = getAuth(req);
  if (auth && auth.kind === 'session') q.deleteToken.run(auth.tokenId);
  json(res, 200, { ok: true, redirect: sso.logoutUrl(`${PUBLIC_URL}/`) }, { 'set-cookie': sessionCookie(req, '', 0) });
}

// ---------- Begent SSO (sso.begentgroup.com) ----------
// 로그인은 Begent 계정으로 한다. SSO 는 "누구인가(sub)" 만 알려 주고, 이 서버는 sso_sub 로 로컬 사용자를 찾아
// 원래 쓰던 세션(pe_session / Bearer pes_…)을 발급한다. ssologin/docs/SSO_INTEGRATION_GUIDE.md
function issueSession(req, u, client) {
  const token = newToken('pes');
  const ua = clean(req.headers['user-agent'] || '', 80);
  q.insertToken.run(hashToken(token), u.id, 'session', `${clean(client, 20) || 'web'} ${ua}`.trim(), now(), now() + SESSION_MS);
  return token;
}

// 이미 연결된 사용자면 이름을 Begent 계정과 맞추고 돌려준다. 처음이면 null (→ 기존 계정 연결 / 새로 시작)
function ssoFind(claims) {
  const u = q.userBySub.get(claims.sub);
  if (!u) return null;
  const name = clean(claims.name || '', MAX_NAME);
  if (name && name !== u.name) q.setName.run(name, u.id);
  return q.userById.get(u.id);
}

function ssoCreate(p) {
  const base = String(p.username || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 28) || `user${p.sub.replace(/-/g, '').slice(0, 6)}`;
  let username = base.length >= 2 ? base : `${base}user`;
  for (let i = 2; q.userByName.get(username); i++) username = `${base}_${i}`;
  const id = Number(q.insertSsoUser.run(username, now(), clean(p.name || '', MAX_NAME), p.sub).lastInsertRowid);
  return q.userById.get(id);
}

// 처음 들어온 SSO 사용자 정보: 서명해서 쿠키(웹)나 linkToken(앱)으로 10분 동안 들고 있는다. 클라이언트가 보낸 sub 는 믿지 않는다
const PENDING_KEY = crypto.createHash('sha256').update('pe-sso-pending:' + (process.env.SSO_CLIENT_SECRET || crypto.randomBytes(32).toString('hex'))).digest();
const pendingSig = (s) => crypto.createHmac('sha256', PENDING_KEY).update(s).digest('base64url');
function signPending(claims, returnTo = '/') {
  const p = Buffer.from(JSON.stringify({
    sub: claims.sub, name: claims.name || '', username: claims.preferred_username || '', email: claims.email || '',
    returnTo, exp: Date.now() + 10 * 60_000,
  })).toString('base64url');
  return `${p}.${pendingSig(p)}`;
}
function readPending(v) {
  const [p, sig] = String(v || '').split('.');
  if (!p || !sig || sig.length !== 43 || !crypto.timingSafeEqual(Buffer.from(pendingSig(p)), Buffer.from(sig))) return null;
  try {
    const o = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
    return o.exp > Date.now() && typeof o.sub === 'string' ? o : null;
  } catch { return null; }
}
const pendingCookie = (req, value, maxAge) => `pe_sso_link=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;
const txCookie = (req, value, maxAge) => `sso_tx=${value}; Path=/auth/sso; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function htmlPage(res, status, title, body) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(title)} · 개인 ebook</title><link rel="stylesheet" href="/style.css"><link rel="icon" href="/icon.png"></head>
<body class="oauth-page"><main class="oauth-box"><div class="oauth-brand"><img src="/icon.png" alt=""><span>개인 ebook</span></div>${body}</main></body></html>`);
}

function ssoStart(req, res, url) {
  const { url: to, txCookie: tx } = sso.startLogin({ redirectUri: SSO_REDIRECT, returnTo: url.searchParams.get('return') || '/' });
  res.writeHead(302, { location: to, 'set-cookie': txCookie(req, tx, 600), 'cache-control': 'no-store' });
  res.end();
}

async function ssoCallback(req, res, url) {
  try {
    const { claims, returnTo } = await sso.finishLogin({
      query: Object.fromEntries(url.searchParams), txCookie: parseCookies(req.headers.cookie).sso_tx, redirectUri: SSO_REDIRECT,
    });
    const u = ssoFind(claims);
    if (u) {
      res.writeHead(302, {
        location: returnTo,
        'set-cookie': [sessionCookie(req, issueSession(req, u, 'web'), SESSION_MS / 1000), txCookie(req, '', 0), pendingCookie(req, '', 0)],
        'cache-control': 'no-store',
      });
      return res.end();
    }
    // 처음 들어온 Begent 계정 → 기존 개인 ebook 계정 연결 또는 새로 시작
    res.writeHead(302, {
      location: '/#sso-link',
      'set-cookie': [pendingCookie(req, signPending(claims, returnTo), 600), txCookie(req, '', 0)],
      'cache-control': 'no-store',
    });
    res.end();
  } catch (e) {
    htmlPage(res, 400, '로그인 실패', `<h1>로그인하지 못했습니다</h1><p class="error">${escHtml(e.message)}</p><p><a class="btn primary" href="/auth/sso/start">다시 시도</a> <a class="btn" href="/">처음으로</a></p>`);
  }
}

// 연결 화면에 보여 줄 Begent 계정 정보 (웹: 쿠키)
function ssoPending(req, res) {
  const p = readPending(parseCookies(req.headers.cookie).pe_sso_link);
  if (!p) fail(404, '로그인 정보가 없거나 시간이 지났습니다. Begent 계정으로 다시 로그인하세요');
  json(res, 200, { name: p.name, username: p.username, email: p.email });
}

// 기존 계정 연결(mode=existing, 개인 ebook 아이디·비밀번호 1회 확인) 또는 새로 시작(mode=new)
// 웹은 pe_sso_link 쿠키, 앱은 linkToken 으로 Begent 계정 정보를 받는다
async function ssoLink(req, res) {
  const body = await readJson(req);
  const fromApp = typeof body.linkToken === 'string';
  const p = readPending(fromApp ? body.linkToken : parseCookies(req.headers.cookie).pe_sso_link);
  if (!p) fail(400, '로그인 정보가 없거나 시간이 지났습니다. Begent 계정으로 다시 로그인하세요');
  let u = q.userBySub.get(p.sub);
  if (!u) {
    if (body.mode === 'existing') {
      u = checkLogin(req, clean(body.username, 64), typeof body.password === 'string' ? body.password : '');
      if (u.sso_sub && u.sso_sub !== p.sub) fail(409, '이 계정은 이미 다른 Begent 계정과 연결되어 있습니다');
      q.setSub.run(p.sub, u.id);
      const name = clean(p.name, MAX_NAME);
      if (name) q.setName.run(name, u.id);
      u = q.userById.get(u.id);
    } else if (body.mode === 'new') {
      u = ssoCreate(p);
    } else fail(400, 'mode 는 existing 또는 new 입니다');
  }
  const token = issueSession(req, u, clean(body.client, 20) || (fromApp ? 'android' : 'web'));
  json(res, 200, { token, user: userOut(u), returnTo: p.returnTo || '/' }, {
    'set-cookie': fromApp ? [] : [sessionCookie(req, token, SESSION_MS / 1000), pendingCookie(req, '', 0)],
  });
}

// 앱(Android): Custom Tab 으로 받은 code 를 서버가 client_secret 으로 교환한다. 처음이면 needLink + linkToken
async function ssoExchange(req, res) {
  const body = await readJson(req);
  const redirectUri = String(body.redirect_uri || '');
  if (!APP_REDIRECTS.includes(redirectUri)) fail(400, 'redirect_uri 가 올바르지 않습니다');
  if (!body.code || !body.code_verifier) fail(400, 'code 와 code_verifier 가 필요합니다');
  let claims;
  try {
    const tokens = await sso.exchangeCode({ code: String(body.code), redirectUri, codeVerifier: String(body.code_verifier) });
    claims = await sso.verifyIdToken(tokens.id_token);
  } catch (e) {
    fail(401, e.message);
  }
  const u = ssoFind(claims);
  if (u) return json(res, 200, { token: issueSession(req, u, clean(body.client, 20) || 'android'), user: userOut(u) });
  json(res, 200, { needLink: true, linkToken: signPending(claims, '/'), profile: { name: claims.name || '', username: claims.preferred_username || '' } });
}

async function readRaw(req, limit) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > limit) fail(413, '요청이 너무 큽니다');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// SSO 웹훅: Begent 계정 탈퇴·정보 수정·통합 로그아웃 (서명으로 인증, 로그인·CSRF 검사 없음)
async function ssoWebhook(req, res) {
  const raw = await readRaw(req, 256 * 1024);
  let ev;
  try { ev = sso.verifyWebhook(raw, req.headers['x-sso-signature']); } catch { res.writeHead(401); return res.end(); }
  const u = ev?.data?.sub ? q.userBySub.get(ev.data.sub) : null;
  if (u) {
    if (ev.type === 'user.deleted') {
      // Begent 계정을 지우면 로그인·API 토큰·Claude 연결을 모두 끊고 연결을 푼다. 책은 남는다(관리자가 사용자 관리에서 지울 수 있음)
      q.deleteAllTokens.run(u.id);
      q.deleteGrants.run(u.id);
      q.setSub.run(null, u.id);
      q.setAgent.run(null, u.id); // 다른 계정에 맡긴 것도 푼다
    } else if (ev.type === 'user.updated') {
      if (typeof ev.data.name === 'string' && ev.data.name.trim()) q.setName.run(clean(ev.data.name, MAX_NAME), u.id);
    } else if (ev.type === 'user.logout') {
      q.deleteSessions.run(u.id);   // 웹·앱 로그인만 끊는다. API 토큰·Claude 연결은 그대로
    }
  }
  res.writeHead(200);
  res.end();
}

// 내 정보 바꾸기: 지금은 표시 이름만
async function updateMe(req, res) {
  const auth = requireAuth(req);
  const body = await readJson(req);
  if (body.name !== undefined) {
    if (typeof body.name !== 'string') fail(400, '이름이 올바르지 않습니다');
    q.setName.run(clean(body.name, MAX_NAME), auth.user.id);
  }
  json(res, 200, { user: userOut(q.userById.get(auth.user.id)) });
}

// scope: mine(기본) | shared(나에게 공유된 것) | public(전체 공개, 로그인 없이도 가능)
function listBooks(req, res, url) {
  const scope = url.searchParams.get('scope') || 'mine';
  if (scope === 'public') {
    const auth = getAuth(req);
    return json(res, 200, { books: q.publicBooks.all().map((b) => bookOut(b, auth)) });
  }
  const auth = requireAuth(req);
  if (scope === 'shared') return json(res, 200, { books: q.sharedWithMe.all(auth.user.id, auth.user.id, auth.user.id).map((b) => bookOut(b, auth)) });
  const owner = url.searchParams.get('owner');
  let rows;
  if (auth.user.isAdmin && owner === 'all') rows = q.allBooks.all();
  else if (auth.user.isAdmin && owner) {
    const u = q.userByName.get(owner);
    if (!u) fail(404, `계정이 없습니다: ${owner}`);
    rows = q.booksOf.all(u.id);
  } else rows = q.booksOf.all(auth.user.id);
  json(res, 200, { books: rows.map((b) => bookOut(b, auth)) });
}

function getProgress(req, res, id) {
  const auth = requireAuth(req);
  const b = getReadable(auth, id);
  json(res, 200, { progress: progressOut(q.progressOf.get(auth.user.id, b.id)) });
}

// 읽은 위치 저장. at(읽은 시각)이 서버에 있는 것보다 오래되었으면 바꾸지 않는다 (나중에 읽은 기기가 이긴다)
async function putProgress(req, res, id) {
  const auth = requireAuth(req);
  const b = getReadable(auth, id);
  const body = await readJson(req);
  const int = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.trunc(Number(v))) : 0);
  const position = int(body.position);
  const total = int(body.total);
  let percent = Number(body.percent);
  if (!Number.isFinite(percent)) percent = total > 1 ? position / (total - 1) : 0;
  percent = Math.min(1, Math.max(0, percent));
  const t = now();
  let at = Number(body.at);
  if (!Number.isFinite(at) || at > t + 60_000 || at < t - 365 * 24 * 3600 * 1000) at = t;
  const cur = q.progressOf.get(auth.user.id, b.id);
  if (!cur || at >= cur.updated_at) {
    q.upsertProgress.run(auth.user.id, b.id, position, int(body.offset), total, percent, clean(body.device, 60), Math.trunc(at));
  }
  const saved = q.progressOf.get(auth.user.id, b.id);
  json(res, 200, { progress: progressOut(saved), applied: !cur || at >= cur.updated_at });
}

function listProgress(req, res) {
  const auth = requireAuth(req);
  json(res, 200, { progress: q.progressAll.all(auth.user.id).map((p) => ({ bookId: p.book_id, ...progressOut(p) })) });
}

async function setSharing(req, res, id) {
  const auth = requireAuth(req);
  const b = getBookFor(auth, id);
  const body = await readJson(req);
  applySharing(b, clean(body.visibility, 10), body.sharedWith);
  json(res, 200, { book: bookOut(q.book.get(b.id), auth) });
}

// 공유받은 사람이 자기 목록에서 빼기
function leaveShare(req, res, id) {
  const auth = requireAuth(req);
  const r = q.dropShareOf.run(Number(id), auth.user.id);
  if (!r.changes) fail(404, '공유받은 ebook 이 아닙니다');
  json(res, 200, { ok: true });
}

async function uploadBook(req, res, url) {
  const auth = requireAuth(req);
  const p = url.searchParams;
  const owner = resolveOwner(auth, clean(p.get('owner'), 64));
  const replace = p.get('replace') ? getBookFor(auth, p.get('replace')) : null;
  const visibility = clean(p.get('visibility'), 10);
  if (visibility && !VISIBILITY.includes(visibility)) fail(400, '공개 범위는 private, users, public 중 하나입니다');
  if (visibility === 'users') resolveShareUsers(p.get('share'), owner.id); // 파일을 받기 전에 아이디부터 확인
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > MAX_UPLOAD) fail(413, `파일이 너무 큽니다 (최대 ${MAX_UPLOAD / 1024 / 1024}MB)`);

  const tmp = path.join(DATA, 'tmp', crypto.randomUUID());
  try {
    const hash = crypto.createHash('sha256');
    let size = 0;
    const counter = new Transform({
      transform(chunk, _enc, cb) {
        size += chunk.length;
        if (size > MAX_UPLOAD) return cb(new HttpError(413, '파일이 너무 큽니다'));
        hash.update(chunk);
        cb(null, chunk);
      },
    });
    await pipeline(req, counter, fs.createWriteStream(tmp));
    if (!size) fail(400, '빈 파일입니다');
    const r = await storeBook(tmp, {
      size, sha: hash.digest('hex'), owner, replace, name: p.get('name'), title: p.get('title'), author: p.get('author'),
      onDup: (id) => { if (visibility) applySharing(q.book.get(id), visibility, p.get('share')); },
    });
    if (!r.duplicate && visibility) applySharing(q.book.get(r.id), visibility, p.get('share'));
    const out = { book: bookOut(q.book.get(r.id), auth) };
    if (r.duplicate) return json(res, 200, { ...out, duplicate: true });
    json(res, replace ? 200 : 201, { ...out, replaced: !!replace });
  } finally {
    await fsp.rm(tmp, { force: true });
  }
}

// 임시 파일(tmp)을 owner 의 책으로 넣는다. 같은 파일이 이미 있으면 그 책을 돌려준다
async function storeBook(tmp, { size, sha, owner, replace = null, name, title: wantTitle, author: wantAuthor, onDup }) {
  const head = Buffer.alloc(4);
  const fh = await fsp.open(tmp);
  await fh.read(head, 0, 4, 0);
  await fh.close();

  let format;
  let meta = {};
  if (head.toString('latin1') === '%PDF') format = 'pdf';
  else if (head[0] === 0x50 && head[1] === 0x4b) {
    format = 'epub';
    try { meta = readEpubMeta(tmp); } catch (e) { fail(400, `EPUB 파일을 읽을 수 없습니다: ${e.message}`); }
  } else fail(400, 'EPUB 또는 PDF 파일만 올릴 수 있습니다');

  if (!replace) {
    const dup = q.dupBook.get(owner.id, sha);
    if (dup) {
      onDup?.(dup.id);
      return { id: dup.id, duplicate: true };
    }
  }

  const rawName = clean(name, 200).replace(/[\\/:*?"<>|]/g, '_') || `book.${format}`;
  const base = rawName.replace(/\.(epub|pdf)$/i, '') || 'book';
  const fileName = `${base}.${format}`;
  const title = clean(wantTitle) || meta.title || base;
  const author = clean(wantAuthor) || meta.author || '';
  const language = clean(meta.language, 20);
  const t = now();

  let id;
  if (replace) {
    id = replace.id;
    await removeBookFiles(replace);
    q.replaceBook.run(title, author, language, format, fileName, size, sha, t, id);
  } else {
    id = nextBookId();
    q.insertBook.run(id, owner.id, title, author, language, format, fileName, size, sha, t, t);
  }
  await fsp.rename(tmp, bookPath(id, format));
  const ext = meta.cover && COVER_EXT[meta.cover.type];
  if (ext) {
    await fsp.writeFile(coverPath(id, ext), meta.cover.data);
    q.setCover.run(ext, id);
  }
  return { id, duplicate: false };
}

async function sendBookFile(req, res, id) {
  const b = getReadable(getAuth(req), id);
  const file = bookPath(b.id, b.format);
  const st = await fsp.stat(file).catch(() => fail(404, '파일이 없습니다'));
  res.writeHead(200, {
    'content-type': BOOK_MIME[b.format] || 'application/octet-stream',
    'content-length': st.size,
    'content-disposition': disposition(b.file_name),
    'cache-control': 'private, no-store',
  });
  if (req.method === 'HEAD') return res.end();
  await pipeline(fs.createReadStream(file), res);
}

async function sendCover(req, res, id) {
  const b = getReadable(getAuth(req), id);
  if (!b.cover) fail(404, '표지가 없습니다');
  const data = await fsp.readFile(coverPath(b.id, b.cover)).catch(() => fail(404, '표지가 없습니다'));
  res.writeHead(200, {
    'content-type': MIME[`.${b.cover === 'jpg' ? 'jpg' : b.cover}`] || 'application/octet-stream',
    'content-length': data.length,
    'cache-control': 'private, max-age=86400',
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}

async function patchBook(req, res, id) {
  const auth = requireAuth(req);
  const b = getBookFor(auth, id);
  const body = await readJson(req);
  const title = body.title !== undefined ? clean(body.title) : b.title;
  if (!title) fail(400, '제목을 입력하세요');
  const author = body.author !== undefined ? clean(body.author) : b.author;
  let ownerId = b.owner_id;
  if (body.owner !== undefined && clean(body.owner, 64).toLowerCase() !== b.owner.toLowerCase()) {
    if (!auth.user.isAdmin) fail(403, '소유자는 관리자만 바꿀 수 있습니다');
    const u = q.userByName.get(clean(body.owner, 64));
    if (!u) fail(404, '계정이 없습니다');
    ownerId = u.id;
  }
  q.updateBook.run(title, author, ownerId, now(), b.id);
  if (body.visibility !== undefined) applySharing(q.book.get(b.id), clean(body.visibility, 10), body.sharedWith);
  json(res, 200, { book: bookOut(q.book.get(b.id), auth) });
}

async function deleteBook(req, res, id) {
  const auth = requireAuth(req);
  const b = getBookFor(auth, id);
  q.deleteBook.run(b.id);
  await removeBookFiles(b);
  json(res, 200, { ok: true });
}

function listUsers(req, res) {
  requireAdmin(req);
  json(res, 200, {
    users: q.users.all().map((u) => ({ ...userOut(u), createdAt: u.created_at, lastSeen: u.last_seen, bookCount: u.book_count, totalSize: u.total_size })),
  });
}

// ----- AI 커넥터 계정 (다른 계정이 AI 커넥터로 나를 대신하게). 경로는 예전 그대로 /api/me/claude -----
const brief = (u) => (u ? { username: u.username, name: u.name || '' } : null);

function claudeInfo(req, res) {
  const auth = requireAuth(req);
  const me = q.userById.get(auth.user.id);
  json(res, 200, {
    me: brief(me),
    agent: brief(me.claude_agent_id ? q.userById.get(me.claude_agent_id) : null),
    managed: q.managedBy.all(auth.user.id).map(brief),
  });
}

// { username } 으로 지정, 빈 값이면 해제
async function setClaudeAgent(req, res) {
  const auth = requireAuth(req);
  const body = await readJson(req);
  const name = clean(body.username, 64);
  if (!name) {
    q.setAgent.run(null, auth.user.id);
  } else {
    const u = q.userByName.get(name);
    if (!u) fail(404, '그런 아이디가 없습니다');
    if (u.id === auth.user.id) fail(400, '내 계정은 지정할 필요가 없습니다. 비워 두면 내 계정으로 AI 커넥터를 연결해 씁니다');
    q.setAgent.run(u.id, auth.user.id);
  }
  claudeInfo(req, res);
}

// 맡은 사용자 빼기 (Claude 커넥터 계정 쪽에서)
function dropManagedUser(req, res, url, username) {
  const auth = requireAuth(req);
  const u = q.userByName.get(decodeURIComponent(username));
  if (!u || !q.dropManaged.run(u.id, auth.user.id).changes) fail(404, '맡고 있는 사용자가 아닙니다');
  claudeInfo(req, res);
}

// 공유할 사용자 검색 (로그인한 사람 누구나). 2자 이상, 최대 10명, 아이디와 이름만
function searchUsers(req, res, url) {
  const auth = requireAuth(req);
  const term = clean(url.searchParams.get('q'), 64);
  if (term.length < 2) return json(res, 200, { users: [] });
  const esc = term.replace(/[\\%_]/g, (c) => '\\' + c);
  const rows = q.searchUsers.all(auth.user.id, esc + '%', '%' + esc + '%', term);
  json(res, 200, { users: rows.map((u) => ({ username: u.username, name: u.name || '' })) });
}

async function createUser(req, res) {
  requireAdmin(req);
  const body = await readJson(req);
  const username = clean(body.username, 64);
  const password = String(body.password || '');
  if (!USERNAME_RE.test(username)) fail(400, '아이디는 영문·숫자·. _ - 로 2~32자');
  if (password.length < MIN_PASSWORD) fail(400, `비밀번호는 ${MIN_PASSWORD}자 이상이어야 합니다`);
  if (q.userByName.get(username)) fail(409, '이미 있는 아이디입니다');
  const id = Number(q.insertUser.run(username, hashPassword(password), body.isAdmin ? 1 : 0, now(), clean(body.name, MAX_NAME)).lastInsertRowid);
  json(res, 201, { user: userOut(q.userById.get(id)) });
}

async function patchUser(req, res, id) {
  const auth = requireAdmin(req);
  const u = q.userById.get(Number(id));
  if (!u) fail(404, '계정이 없습니다');
  const body = await readJson(req);
  if (body.password !== undefined) {
    const pw = String(body.password);
    if (pw.length < MIN_PASSWORD) fail(400, `비밀번호는 ${MIN_PASSWORD}자 이상이어야 합니다`);
    q.setPw.run(hashPassword(pw), u.id);
    if (u.id !== auth.user.id) q.deleteSessions.run(u.id);
  }
  if (body.isAdmin !== undefined) {
    const want = body.isAdmin ? 1 : 0;
    if (!want && u.is_admin && q.adminCount.get().n <= 1) fail(400, '마지막 관리자는 해제할 수 없습니다');
    if (!want && u.id === auth.user.id) fail(400, '자기 자신의 관리자 권한은 해제할 수 없습니다');
    q.setAdmin.run(want, u.id);
  }
  json(res, 200, { user: userOut(q.userById.get(u.id)) });
}

async function deleteUser(req, res, id) {
  const auth = requireAdmin(req);
  const u = q.userById.get(Number(id));
  if (!u) fail(404, '계정이 없습니다');
  if (u.id === auth.user.id) fail(400, '자기 자신은 삭제할 수 없습니다');
  const books = q.booksOf.all(u.id);
  q.deleteUser.run(u.id);
  for (const b of books) await removeBookFiles(b);
  json(res, 200, { ok: true, deletedBooks: books.length });
}

function listTokens(req, res) {
  const auth = requireAuth(req);
  json(res, 200, {
    tokens: q.apiTokens.all(auth.user.id).map((t) => ({ id: t.id, name: t.name, createdAt: t.created_at, lastUsed: t.last_used })),
  });
}

async function createApiToken(req, res) {
  const auth = requireAuth(req);
  const body = await readJson(req);
  const name = clean(body.name, 60) || 'Claude';
  const token = newToken('pet');
  const id = Number(q.insertToken.run(hashToken(token), auth.user.id, 'api', name, now(), null).lastInsertRowid);
  json(res, 201, { id, name, token });
}

function deleteApiToken(req, res, id) {
  const auth = requireAuth(req);
  const r = q.deleteApiToken.run(Number(id), auth.user.id);
  if (!r.changes) fail(404, '토큰이 없습니다');
  json(res, 200, { ok: true });
}

// ---------- AI 연결 (OAuth + MCP) ----------
const oauth = oauthRoutes({ json, fail, clean, clientIp, origin, getAuth, checkLogin, managedCount: (id) => q.managedBy.all(id).length });
const live = userLive();
const roomCtx = { requireAuth, getAuth, readJson, json, fail, clean, getReadable, getBookFor, origin, live };
const roomList = roomRoutes(roomCtx);
const mcp = mcpRoutes({ json, oauth, q, canRead, bookPath, roomApi: roomCtx.roomApi, clean });

// ---------- 라우팅 ----------
const routes = [
  ['GET', /^\/api\/health$/, (req, res) => json(res, 200, { ok: true })],
  ['POST', /^\/api\/login$/, login],
  ['POST', /^\/api\/logout$/, logout],
  ['GET', /^\/api\/config$/, (req, res) => json(res, 200, { signup: false, sso: true, ssoAccountUrl: sso.ssoAccountUrl, ssoSignupUrl: sso.ssoSignupUrl })],
  ['POST', /^\/api\/signup$/, () => fail(410, '가입은 Begent 계정(https://sso.begentgroup.com/signup)에서 합니다. 앱이라면 최신 버전으로 업데이트하세요')],
  ['GET', /^\/api\/auth\/sso\/pending$/, ssoPending],
  ['POST', /^\/api\/auth\/sso\/link$/, ssoLink],
  ['POST', /^\/api\/auth\/sso\/exchange$/, ssoExchange],
  ['GET', /^\/api\/me$/, (req, res) => json(res, 200, { user: userOut(q.userById.get(requireAuth(req).user.id)) })],
  ['PATCH', /^\/api\/me$/, updateMe],
  ['POST', /^\/api\/me\/password$/, () => fail(410, '비밀번호는 Begent 계정 관리(https://sso.begentgroup.com/account)에서 바꿉니다')],
  ['GET', /^\/api\/books$/, listBooks],
  ['POST', /^\/api\/books$/, uploadBook],
  ['GET', /^\/api\/books\/(\d+)$/, (req, res, url, id) => { const a = getAuth(req); json(res, 200, { book: bookOut(getReadable(a, id), a) }); }],
  ['GET', /^\/api\/books\/(\d+)\/progress$/, (req, res, url, id) => getProgress(req, res, id)],
  ['PUT', /^\/api\/books\/(\d+)\/progress$/, (req, res, url, id) => putProgress(req, res, id)],
  ['PUT', /^\/api\/books\/(\d+)\/sharing$/, (req, res, url, id) => setSharing(req, res, id)],
  ['DELETE', /^\/api\/books\/(\d+)\/share$/, (req, res, url, id) => leaveShare(req, res, id)],
  ['GET', /^\/api\/progress$/, listProgress],
  ['PATCH', /^\/api\/books\/(\d+)$/, (req, res, url, id) => patchBook(req, res, id)],
  ['DELETE', /^\/api\/books\/(\d+)$/, (req, res, url, id) => deleteBook(req, res, id)],
  ['GET', /^\/api\/books\/(\d+)\/file$/, (req, res, url, id) => sendBookFile(req, res, id)],
  ['GET', /^\/api\/books\/(\d+)\/cover$/, (req, res, url, id) => sendCover(req, res, id)],
  ['GET', /^\/api\/users$/, listUsers],
  ['GET', /^\/api\/users\/search$/, searchUsers],
  ['POST', /^\/api\/users$/, createUser],
  ['PATCH', /^\/api\/users\/(\d+)$/, (req, res, url, id) => patchUser(req, res, id)],
  ['DELETE', /^\/api\/users\/(\d+)$/, (req, res, url, id) => deleteUser(req, res, id)],
  ['GET', /^\/api\/tokens$/, listTokens],
  ['POST', /^\/api\/tokens$/, createApiToken],
  ['DELETE', /^\/api\/tokens\/(\d+)$/, (req, res, url, id) => deleteApiToken(req, res, id)],
  ['GET', /^\/api\/me\/claude$/, claudeInfo],
  ['PUT', /^\/api\/me\/claude$/, setClaudeAgent],
  ['DELETE', /^\/api\/me\/claude\/managed\/([^/]+)$/, dropManagedUser],
  // AI 연결: 연결 목록 + 커넥터가 연결된 AI(claude·chatgpt·gemini). 내 "AI 커넥터 계정" 의 연결도 센다
  ['GET', /^\/api\/ai\/grants$/, (req, res) => {
    const auth = requireAuth(req);
    const me = q.userById.get(auth.user.id);
    json(res, 200, { grants: oauth.listGrants(auth), connected: oauth.connectedAis([auth.user.id, me?.claude_agent_id]) });
  }],
  ['DELETE', /^\/api\/ai\/grants\/(\d+)$/, (req, res, url, id) => { oauth.dropGrant(requireAuth(req), id); json(res, 200, { ok: true }); }],
  // 실시간: AI 가 커넥터로 남긴 코멘트 등
  ['GET', /^\/api\/me\/events$/, (req, res) => live.events(req, res, requireAuth(req).user.id)],
  ['GET', /^\/api\/connections$/, (req, res) => json(res, 200, { connections: oauth.listGrants(requireAuth(req)) })],
  ['DELETE', /^\/api\/connections\/(\d+)$/, (req, res, url, id) => { oauth.dropGrant(requireAuth(req), id); json(res, 200, { ok: true }); }],
  ...freeRoutes({ requireAuth, json, fail, clean, clientIp, storeBook, bookOut, getBook: (id) => q.book.get(id), DATA, MAX_UPLOAD }),
  ...langRoutes({ json, fail, clientIp, readJson }),
  ...roomList,
];

async function serveStatic(req, res, pathname) {
  const vendor = pathname.match(VENDOR_RE);
  const name = vendor ? `vendor/${vendor[1]}` : STATIC[pathname] || 'index.html';
  const file = path.join(PUBLIC, name);
  if (vendor && !fs.existsSync(file)) fail(404, '없는 파일입니다');
  const data = await fsp.readFile(file);
  res.writeHead(200, {
    'content-type': MIME[path.extname(name)] || 'application/octet-stream',
    'content-length': data.length,
    'cache-control': name === 'index.html' || name === 'sw.js' ? 'no-cache' : vendor ? 'public, max-age=604800' : 'public, max-age=300',
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}

const server = http.createServer(async (req, res) => {
  setSecurityHeaders(res);
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    return json(res, 400, { error: '잘못된 주소입니다' });
  }
  try {
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    if (url.pathname === '/mcp') return await mcp.handle(req, res);
    if (url.pathname === '/auth/sso/start' && method === 'GET') return ssoStart(req, res, url);
    if (url.pathname === '/auth/sso/callback' && method === 'GET') return await ssoCallback(req, res, url);
    if (url.pathname === '/auth/sso/webhook' && method === 'POST') return await ssoWebhook(req, res);
    if (await oauth.handle(req, res, url)) return;
    if (url.pathname.startsWith('/api/')) {
      for (const [m, re, handler] of routes) {
        const match = url.pathname.match(re);
        if (match && m === method) return await handler(req, res, url, ...match.slice(1));
      }
      fail(404, '없는 API 입니다');
    }
    if (method !== 'GET') fail(405, '허용되지 않은 메서드입니다');
    await serveStatic(req, res, url.pathname);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(new Date().toISOString(), req.method, url.pathname, err);
    if (!res.headersSent) json(res, status, { error: status === 500 ? '서버 오류가 났습니다' : err.message });
    else res.destroy();
  }
});

server.requestTimeout = 0; // 큰 파일 업로드를 끊지 않는다
server.listen(PORT, () => console.log(`privateebook listening on :${PORT}, data=${DATA}`));
setInterval(() => q.purgeExpired.run(now()), 6 * 3600 * 1000).unref();
