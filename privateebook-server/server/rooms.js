// 독서토론방: 방·참가(즉시/비밀번호/승인)·대화·코멘트·책갈피, 실시간 이벤트(SSE)와 화상토론 신호·발표권
import crypto from 'node:crypto';
import { db, now, hashPassword, verifyPassword } from './db.js';

const JOIN_MODES = ['open', 'password', 'approval'];
const CODE_CHARS = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_RE = '([A-Za-z0-9]{6,16})';
const MAX_TEXT = 2000;
const TURN_SECRET = process.env.TURN_SECRET || '';
const TURN_HOST = process.env.TURN_HOST || '';
const TURN_PORT = Number(process.env.TURN_PORT) || 3478;

const newCode = () => [...crypto.randomBytes(10)].map((x) => CODE_CHARS[x % CODE_CHARS.length]).join('');

const ROOM_COLS = `r.*, b.title AS book_title, b.author AS book_author, b.format AS book_format, b.cover AS book_cover,
  b.updated_at AS book_updated, u.username AS owner, u.name AS owner_name,
  (SELECT COUNT(*) FROM room_members x WHERE x.room_id = r.id AND x.status = 'active') AS member_count,
  (SELECT COUNT(*) FROM room_members x WHERE x.room_id = r.id AND x.status = 'pending') AS pending_count`;
const ROOM_FROM = 'FROM rooms r JOIN books b ON b.id = r.book_id JOIN users u ON u.id = r.owner_id';

const q = {
  roomByCode: db.prepare(`SELECT ${ROOM_COLS} ${ROOM_FROM} WHERE r.code = ?`),
  myRooms: db.prepare(`SELECT ${ROOM_COLS}, m.status AS my_status,
      (SELECT MAX(created_at) FROM room_messages mm WHERE mm.room_id = r.id) AS last_message_at
    ${ROOM_FROM} JOIN room_members m ON m.room_id = r.id AND m.user_id = ? ORDER BY r.updated_at DESC`),
  // 같은 책 = 같은 책 번호이거나 파일이 같은(sha256) 책. 내 사본으로 읽어도 토론방 책과 위치가 같다
  roomsOfBook: db.prepare(`SELECT ${ROOM_COLS}, m.status AS my_status ${ROOM_FROM}
    JOIN room_members m ON m.room_id = r.id AND m.user_id = ? AND m.status = 'active'
    WHERE r.book_id = ? OR (b.sha256 <> '' AND b.sha256 = ?) ORDER BY r.updated_at DESC`),
  insertRoom: db.prepare(`INSERT INTO rooms (code, book_id, owner_id, title, description, join_mode, pw, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  updateRoom: db.prepare('UPDATE rooms SET title = ?, description = ?, join_mode = ?, pw = ?, updated_at = ? WHERE id = ?'),
  touchRoom: db.prepare('UPDATE rooms SET updated_at = ? WHERE id = ?'),
  deleteRoom: db.prepare('DELETE FROM rooms WHERE id = ?'),

  member: db.prepare('SELECT * FROM room_members WHERE room_id = ? AND user_id = ?'),
  members: db.prepare(`SELECT m.user_id, m.status, m.created_at, u.username, u.name
    FROM room_members m JOIN users u ON u.id = m.user_id WHERE m.room_id = ? ORDER BY m.status, m.created_at`),
  upsertMember: db.prepare(`INSERT INTO room_members (room_id, user_id, status, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (room_id, user_id) DO UPDATE SET status = excluded.status`),
  deleteMember: db.prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?'),

  insertMessage: db.prepare(`INSERT INTO room_messages (room_id, user_id, kind, text, position, anchor, label, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
  message: db.prepare(`SELECT msg.*, u.username, u.name FROM room_messages msg LEFT JOIN users u ON u.id = msg.user_id WHERE msg.id = ?`),
  messages: db.prepare(`SELECT msg.*, u.username, u.name FROM room_messages msg LEFT JOIN users u ON u.id = msg.user_id
    WHERE msg.room_id = ? AND msg.id < ? ORDER BY msg.id DESC LIMIT ?`),

  insertComment: db.prepare(`INSERT INTO comments (room_id, book_id, user_id, parent_id, position, anchor, quote, text, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  comment: db.prepare(`SELECT c.*, u.username, u.name, r.code AS room_code, r.title AS room_title, r.owner_id AS room_owner
    FROM comments c LEFT JOIN rooms r ON r.id = c.room_id LEFT JOIN users u ON u.id = c.user_id WHERE c.id = ?`),
  roomComments: db.prepare(`SELECT c.*, u.username, u.name, r.code AS room_code, r.title AS room_title
    FROM comments c JOIN rooms r ON r.id = c.room_id LEFT JOIN users u ON u.id = c.user_id WHERE c.room_id = ? ORDER BY c.position, c.id`),
  // 이 책(또는 같은 파일의 다른 사본)에 남긴 내 코멘트 + 내가 참가한 토론방에 공유된 코멘트
  bookComments: db.prepare(`SELECT c.*, u.username, u.name, r.code AS room_code, r.title AS room_title
    FROM comments c JOIN books cb ON cb.id = c.book_id
    LEFT JOIN rooms r ON r.id = c.room_id
    LEFT JOIN users u ON u.id = c.user_id
    WHERE (c.book_id = :book OR (cb.sha256 <> '' AND cb.sha256 = :sha))
      AND (c.user_id = :user OR (c.room_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM room_members m WHERE m.room_id = c.room_id AND m.user_id = :user AND m.status = 'active')))
    ORDER BY c.position, c.id`),
  insertMyComment: db.prepare(`INSERT INTO comments (room_id, book_id, user_id, parent_id, position, anchor, quote, text, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  setCommentText: db.prepare('UPDATE comments SET text = ?, updated_at = ? WHERE id = ?'),
  moveComment: db.prepare('UPDATE comments SET room_id = ?, book_id = ?, updated_at = ? WHERE id = ?'),
  myCopy: db.prepare("SELECT id FROM books WHERE owner_id = ? AND sha256 = ? AND sha256 <> '' ORDER BY id LIMIT 1"),
  bookRow: db.prepare('SELECT id, sha256 FROM books WHERE id = ?'),
  myCommentCount: db.prepare('SELECT COUNT(*) AS n FROM comments WHERE user_id = ? AND book_id = ?'),
  deleteComment: db.prepare('DELETE FROM comments WHERE id = ?'),

  // 같은 파일의 다른 사본(예: 토론방 책)에 만든 책갈피도 함께 보인다
  bookmarks: db.prepare(`SELECT bm.* FROM bookmarks bm JOIN books b ON b.id = bm.book_id
    WHERE bm.user_id = ? AND (bm.book_id = ? OR (b.sha256 <> '' AND b.sha256 = ?)) ORDER BY bm.position, bm.offset, bm.id`),
  bookmark: db.prepare('SELECT * FROM bookmarks WHERE id = ? AND user_id = ?'),
  insertBookmark: db.prepare('INSERT INTO bookmarks (user_id, book_id, position, offset, anchor, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
  renameBookmark: db.prepare('UPDATE bookmarks SET name = ? WHERE id = ?'),
  deleteBookmark: db.prepare('DELETE FROM bookmarks WHERE id = ?'),
};

export function roomRoutes(ctx) {
  const { requireAuth, getAuth, readJson, json, fail, clean, getReadable, getBookFor, origin } = ctx;

  const int = (v, d = 0) => (Number.isFinite(Number(v)) ? Math.max(0, Math.trunc(Number(v))) : d);
  const who = (row) => ({ username: row.username || '(탈퇴)', name: row.name || '' });

  const roomOut = (r, req, myStatus) => ({
    code: r.code,
    title: r.title,
    description: r.description,
    joinMode: r.join_mode,
    url: `${origin(req)}/r/${r.code}`,
    book: {
      id: r.book_id,
      title: r.book_title,
      author: r.book_author,
      format: r.book_format,
      coverUrl: r.book_cover ? `/api/books/${r.book_id}/cover?v=${r.book_updated}` : null,
    },
    owner: r.owner,
    ownerName: r.owner_name || '',
    memberCount: r.member_count,
    pendingCount: myStatus === 'owner' ? r.pending_count : undefined,
    myStatus: myStatus ?? null, // owner | active | pending | null
    online: liveOf(r.id, false)?.peers.size || 0,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lastMessageAt: r.last_message_at ?? null,
  });

  const statusOf = (r, auth) => {
    if (!auth) return null;
    if (r.owner_id === auth.user.id) return 'owner';
    return q.member.get(r.id, auth.user.id)?.status ?? null;
  };

  const messageOut = (m) => ({
    id: m.id, kind: m.kind, text: m.text, position: m.position, anchor: m.anchor, label: m.label,
    user: m.user_id ? { id: m.user_id, ...who(m) } : null, createdAt: m.created_at,
  });

  // roomCode 가 null 이면 나만 보는 코멘트
  const commentOut = (c) => ({
    id: c.id, roomCode: c.room_code ?? null, roomTitle: c.room_title ?? null, bookId: c.book_id, parentId: c.parent_id,
    position: c.position, anchor: c.anchor, quote: c.quote, text: c.text,
    user: c.user_id ? { id: c.user_id, ...who(c) } : null, createdAt: c.created_at, updatedAt: c.updated_at ?? null,
  });
  const sameBook = (a, b) => a.id === b.id || (!!a.sha256 && a.sha256 === b.sha256);

  const bookmarkOut = (b) => ({
    id: b.id, bookId: b.book_id, position: b.position, offset: b.offset, anchor: b.anchor, name: b.name, createdAt: b.created_at,
  });

  function getRoom(code) {
    const r = q.roomByCode.get(String(code));
    if (!r) fail(404, '독서토론방을 찾을 수 없습니다. 링크를 확인하세요');
    return r;
  }

  // 방 참가자만 (방장 포함)
  function memberRoom(req, code) {
    const auth = requireAuth(req);
    const r = getRoom(code);
    const st = statusOf(r, auth);
    if (st === 'pending') fail(403, '방장의 승인을 기다리는 중입니다');
    if (st !== 'owner' && st !== 'active') fail(403, '이 독서토론방의 참가자가 아닙니다');
    return { auth, r, st };
  }

  function ownerRoom(req, code) {
    const x = memberRoom(req, code);
    if (x.st !== 'owner') fail(403, '방장만 할 수 있습니다');
    return x;
  }

  function systemMessage(r, text) {
    const id = Number(q.insertMessage.run(r.id, null, 'system', text, null, null, null, now()).lastInsertRowid);
    broadcast(r.id, 'message', messageOut(q.message.get(id)));
  }

  const nameOf = (u) => u.name || u.username;

  // ---------- 실시간 (메모리) ----------
  // roomId → { peers: Map(peerId → { res, userId, username, name, inCall, mic, cam }), baton: peerId|null, pos }
  const lives = new Map();
  function liveOf(roomId, create = true) {
    let l = lives.get(roomId);
    if (!l && create) {
      l = { peers: new Map(), baton: null, pos: null };
      lives.set(roomId, l);
    }
    return l;
  }

  function send(res, event, data) {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  function broadcast(roomId, event, data) {
    const l = lives.get(roomId);
    if (!l) return;
    for (const p of l.peers.values()) send(p.res, event, data);
  }

  function presence(roomId) {
    const l = lives.get(roomId);
    if (!l) return;
    const holder = l.baton && l.peers.get(l.baton);
    broadcast(roomId, 'presence', {
      peers: [...l.peers.entries()].map(([peerId, p]) => ({
        peerId, userId: p.userId, username: p.username, name: p.name, inCall: p.inCall, mic: p.mic, cam: p.cam,
      })),
      baton: holder ? { peerId: l.baton, userId: holder.userId, name: holder.name || holder.username } : null,
    });
  }

  function dropPeer(roomId, peerId) {
    const l = lives.get(roomId);
    if (!l || !l.peers.has(peerId)) return;
    l.peers.delete(peerId);
    if (l.baton === peerId) l.baton = null;
    if (!l.peers.size) lives.delete(roomId);
    else presence(roomId);
  }

  // 참가자가 쫓겨나거나 방이 지워지면 실시간 연결도 끊는다
  function kickUser(roomId, userId, reason) {
    const l = lives.get(roomId);
    if (!l) return;
    for (const [peerId, p] of [...l.peers]) {
      if (userId == null || p.userId === userId) {
        send(p.res, 'kicked', { reason });
        p.res.end();
        dropPeer(roomId, peerId);
      }
    }
  }

  function myPeer(r, auth, peerId) {
    const p = liveOf(r.id, false)?.peers.get(String(peerId || ''));
    if (!p || p.userId !== auth.user.id) fail(409, '실시간 연결이 끊겼습니다. 화면을 새로 고치세요');
    return p;
  }

  function events(req, res, code) {
    const { auth, r } = memberRoom(req, code);
    const l = liveOf(r.id);
    const peerId = crypto.randomBytes(8).toString('hex');
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
      connection: 'keep-alive',
    });
    res.write('retry: 3000\n\n');
    const u = auth.user;
    l.peers.set(peerId, { res, userId: u.id, username: u.username, name: u.name || '', inCall: false, mic: true, cam: true });
    send(res, 'hello', { peerId, pos: l.pos });
    presence(r.id);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(ping);
      dropPeer(r.id, peerId);
    });
  }

  async function live(req, res, code) {
    const { auth, r } = memberRoom(req, code);
    const body = await readJson(req);
    const p = myPeer(r, auth, body.peerId);
    if (body.action === 'join-call') p.inCall = true;
    else if (body.action === 'leave-call') p.inCall = false;
    else if (body.action !== 'media') fail(400, 'action 이 올바르지 않습니다');
    if (body.mic !== undefined) p.mic = !!body.mic;
    if (body.cam !== undefined) p.cam = !!body.cam;
    presence(r.id);
    json(res, 200, { ok: true });
  }

  // WebRTC 신호(offer/answer/ice)를 같은 방의 상대 한 명에게 전달
  async function signal(req, res, code) {
    const { auth, r } = memberRoom(req, code);
    const body = await readJson(req, 128 * 1024);
    myPeer(r, auth, body.peerId);
    const target = liveOf(r.id, false)?.peers.get(String(body.to || ''));
    if (!target) fail(404, '상대가 나갔습니다');
    send(target.res, 'signal', { from: String(body.peerId), data: body.data });
    json(res, 200, { ok: true });
  }

  // 발표권: 가진 사람이 책 위치를 옮기면 모두 같은 곳을 본다
  async function baton(req, res, code) {
    const { auth, r, st } = memberRoom(req, code);
    const body = await readJson(req);
    const peerId = String(body.peerId || '');
    const p = myPeer(r, auth, peerId);
    const l = liveOf(r.id);
    const holder = l.baton && l.peers.get(l.baton);
    switch (body.action) {
      case 'take':
        if (holder && l.baton !== peerId && st !== 'owner') fail(409, `${holder.name || holder.username} 님이 발표권을 가지고 있습니다. 요청하세요`);
        l.baton = peerId;
        break;
      case 'release':
        if (l.baton === peerId) l.baton = null;
        break;
      case 'request':
        if (!holder) {
          l.baton = peerId;
          break;
        }
        send(holder.res, 'baton-request', { from: peerId, name: p.name || p.username });
        return json(res, 200, { ok: true, requested: true });
      case 'give': {
        if (l.baton !== peerId) fail(403, '발표권을 가진 사람만 넘길 수 있습니다');
        const to = l.peers.get(String(body.to || ''));
        if (!to) fail(404, '상대가 나갔습니다');
        l.baton = String(body.to);
        break;
      }
      default:
        fail(400, 'action 이 올바르지 않습니다');
    }
    presence(r.id);
    json(res, 200, { ok: true });
  }

  async function pos(req, res, code) {
    const { auth, r } = memberRoom(req, code);
    const body = await readJson(req);
    const p = myPeer(r, auth, body.peerId);
    const l = liveOf(r.id);
    if (l.baton !== String(body.peerId)) fail(403, '발표권이 없습니다');
    l.pos = {
      position: int(body.position),
      anchor: clean(body.anchor, 80),
      frac: Math.min(1, Math.max(0, Number(body.frac) || 0)),
      by: String(body.peerId),
      name: p.name || p.username,
      at: now(),
    };
    broadcast(r.id, 'pos', l.pos);
    json(res, 200, { ok: true });
  }

  // ---------- 방 ----------
  function listRooms(req, res) {
    const auth = requireAuth(req);
    json(res, 200, {
      rooms: q.myRooms.all(auth.user.id).map((r) => roomOut(r, req, r.owner_id === auth.user.id ? 'owner' : r.my_status)),
    });
  }

  async function createRoom(req, res) {
    const auth = requireAuth(req);
    const body = await readJson(req);
    const b = getBookFor(auth, body.bookId);
    const title = clean(body.title, 80) || b.title;
    const description = clean(body.description, 500);
    const mode = JOIN_MODES.includes(body.joinMode) ? body.joinMode : 'open';
    let pw = null;
    if (mode === 'password') {
      const p = typeof body.password === 'string' ? body.password : '';
      if (p.length < 4) fail(400, '참가 비밀번호는 4자 이상이어야 합니다');
      pw = hashPassword(p);
    }
    const t = now();
    let id;
    for (let i = 0; i < 5 && !id; i++) {
      try {
        id = Number(q.insertRoom.run(newCode(), b.id, auth.user.id, title, description, mode, pw, t, t).lastInsertRowid);
      } catch (e) {
        if (!String(e.message).includes('UNIQUE')) throw e;
      }
    }
    q.upsertMember.run(id, auth.user.id, 'active', t);
    const r = db.prepare(`SELECT ${ROOM_COLS} ${ROOM_FROM} WHERE r.id = ?`).get(id);
    json(res, 201, { room: roomOut(r, req, 'owner') });
  }

  // 링크로 들어온 사람에게 보여 줄 방 정보 (로그인하지 않아도 제목·책·참가 방식은 보인다)
  function getRoomInfo(req, res, code) {
    const auth = getAuth(req);
    const r = getRoom(code);
    const st = statusOf(r, auth);
    const out = roomOut(r, req, st);
    if (st !== 'owner' && st !== 'active') out.book.coverUrl = null;
    json(res, 200, { room: out });
  }

  async function patchRoom(req, res, code) {
    const { r } = ownerRoom(req, code);
    const body = await readJson(req);
    const title = body.title !== undefined ? clean(body.title, 80) || r.title : r.title;
    const description = body.description !== undefined ? clean(body.description, 500) : r.description;
    const mode = body.joinMode !== undefined ? body.joinMode : r.join_mode;
    if (!JOIN_MODES.includes(mode)) fail(400, '참가 방식은 open, password, approval 중 하나입니다');
    let pw = mode === 'password' ? r.pw : null;
    if (mode === 'password' && typeof body.password === 'string' && body.password) {
      if (body.password.length < 4) fail(400, '참가 비밀번호는 4자 이상이어야 합니다');
      pw = hashPassword(body.password);
    }
    if (mode === 'password' && !pw) fail(400, '참가 비밀번호를 정하세요');
    q.updateRoom.run(title, description, mode, pw, now(), r.id);
    const nr = getRoom(code);
    broadcast(r.id, 'room', roomOut(nr, req, null));
    json(res, 200, { room: roomOut(nr, req, 'owner') });
  }

  function deleteRoom(req, res, code) {
    const { r } = ownerRoom(req, code);
    q.deleteRoom.run(r.id);
    kickUser(r.id, null, '방장이 독서토론방을 지웠습니다');
    json(res, 200, { ok: true });
  }

  // 참가 비밀번호 실패 제한: 사용자·방마다 15분에 10번
  const joinFails = new Map();

  async function joinRoom(req, res, code) {
    const auth = requireAuth(req);
    const r = getRoom(code);
    const st = statusOf(r, auth);
    if (st === 'owner' || st === 'active') return json(res, 200, { status: 'active', room: roomOut(r, req, st) });
    const body = await readJson(req);
    let status = 'active';
    if (r.join_mode === 'password') {
      const key = `${auth.user.id}:${r.id}`;
      const f = joinFails.get(key);
      if (f && f.count >= 10 && f.until > Date.now()) fail(429, '비밀번호를 너무 많이 틀렸습니다. 15분 뒤에 다시 시도하세요');
      if (!verifyPassword(String(body.password || ''), r.pw || '')) {
        const cur = f && f.until > Date.now() ? f : { count: 0, until: Date.now() + 15 * 60 * 1000 };
        joinFails.set(key, { count: cur.count + 1, until: cur.until });
        fail(403, '참가 비밀번호가 맞지 않습니다');
      }
      joinFails.delete(key);
    } else if (r.join_mode === 'approval') {
      status = 'pending';
    }
    if (st === 'pending' && status === 'pending') return json(res, 200, { status, room: roomOut(r, req, status) });
    q.upsertMember.run(r.id, auth.user.id, status, now());
    if (status === 'active') systemMessage(r, `${nameOf(auth.user)} 님이 들어왔습니다`);
    broadcast(r.id, 'members', { pending: status === 'pending' ? nameOf(auth.user) : undefined });
    json(res, 200, { status, room: roomOut(getRoom(code), req, status) });
  }

  function listMembers(req, res, code) {
    const { r, st } = memberRoom(req, code);
    const rows = q.members.all(r.id).filter((m) => st === 'owner' || m.status === 'active');
    const online = new Set([...(liveOf(r.id, false)?.peers.values() || [])].map((p) => p.userId));
    json(res, 200, {
      members: rows.map((m) => ({
        userId: m.user_id, username: m.username, name: m.name || '', status: m.status,
        isOwner: m.user_id === r.owner_id, online: online.has(m.user_id), joinedAt: m.created_at,
      })),
    });
  }

  async function approveMember(req, res, code, uid) {
    const { r } = ownerRoom(req, code);
    const m = q.member.get(r.id, Number(uid));
    if (!m) fail(404, '참가 신청이 없습니다');
    if (m.status !== 'active') {
      q.upsertMember.run(r.id, m.user_id, 'active', now());
      const u = db.prepare('SELECT username, name FROM users WHERE id = ?').get(m.user_id);
      systemMessage(r, `${nameOf(u)} 님이 들어왔습니다`);
      broadcast(r.id, 'members', {});
    }
    json(res, 200, { ok: true });
  }

  // 방장이 내보내기·거절, 또는 본인이 나가기
  function removeMember(req, res, code, uid) {
    const auth = requireAuth(req);
    const r = getRoom(code);
    const target = Number(uid);
    const self = target === auth.user.id;
    if (!self && r.owner_id !== auth.user.id) fail(403, '방장만 내보낼 수 있습니다');
    if (target === r.owner_id) fail(400, '방장은 나갈 수 없습니다. 방을 지우세요');
    const m = q.member.get(r.id, target);
    if (!m) fail(404, '참가자가 아닙니다');
    q.deleteMember.run(r.id, target);
    if (m.status === 'active') {
      const u = db.prepare('SELECT username, name FROM users WHERE id = ?').get(target);
      systemMessage(r, `${nameOf(u)} 님이 ${self ? '나갔습니다' : '내보내졌습니다'}`);
    }
    kickUser(r.id, target, self ? '독서토론방에서 나갔습니다' : '방장이 내보냈습니다');
    broadcast(r.id, 'members', {});
    json(res, 200, { ok: true });
  }

  // ---------- 대화 ----------
  function listMessages(req, res, code, url) {
    const { r } = memberRoom(req, code);
    const before = int(url.searchParams.get('before'), 0) || Number.MAX_SAFE_INTEGER;
    const limit = Math.min(200, int(url.searchParams.get('limit'), 80) || 80);
    json(res, 200, { messages: q.messages.all(r.id, before, limit).reverse().map(messageOut) });
  }

  async function postMessage(req, res, code) {
    const { auth, r } = memberRoom(req, code);
    const body = await readJson(req);
    const kind = body.kind === 'location' ? 'location' : 'text';
    const text = typeof body.text === 'string' ? body.text.replace(/\r/g, '').trim().slice(0, MAX_TEXT) : '';
    if (kind === 'text' && !text) fail(400, '내용을 적으세요');
    const position = kind === 'location' ? int(body.position) : null;
    const anchor = kind === 'location' ? clean(body.anchor, 80) : null;
    const label = kind === 'location' ? clean(body.label, 120) : null;
    const id = Number(q.insertMessage.run(r.id, auth.user.id, kind, text, position, anchor, label, now()).lastInsertRowid);
    q.touchRoom.run(now(), r.id);
    const m = messageOut(q.message.get(id));
    broadcast(r.id, 'message', m);
    json(res, 201, { message: m });
  }

  // ---------- 코멘트 ----------
  // 책을 읽다가 언제든 남긴다 (나만 보기). 독서토론방에 공유하면 그 방 참가자에게 보인다
  const commentText = (v) => (typeof v === 'string' ? v.replace(/\r/g, '').trim().slice(0, MAX_TEXT) : '');

  // 코멘트를 볼 수 있는 사람: 쓴 사람, 또는 공유된 방의 참가자
  function canSeeComment(c, auth) {
    if (c.user_id === auth.user.id) return true;
    if (!c.room_id) return false;
    return c.room_owner === auth.user.id || q.member.get(c.room_id, auth.user.id)?.status === 'active';
  }

  // 방 코드로 공유할 방을 찾는다: 참가자이고 같은 책이어야 한다
  function shareRoom(auth, code, book) {
    const r = getRoom(code);
    const st = statusOf(r, auth);
    if (st !== 'owner' && st !== 'active') fail(403, '이 독서토론방의 참가자가 아닙니다');
    if (!sameBook(q.bookRow.get(r.book_id), book)) fail(400, '다른 책의 독서토론방에는 공유할 수 없습니다');
    return r;
  }

  function listRoomComments(req, res, code) {
    const { r } = memberRoom(req, code);
    json(res, 200, { comments: q.roomComments.all(r.id).map(commentOut) });
  }

  // 방에서 바로 남기는 코멘트 (예전 방식, 그대로 둔다)
  async function postComment(req, res, code) {
    const { auth, r } = memberRoom(req, code);
    const body = await readJson(req);
    const text = commentText(body.text);
    if (!text) fail(400, '코멘트를 적으세요');
    let parent = null;
    let position = int(body.position);
    let anchor = clean(body.anchor, 80);
    if (body.parentId) {
      parent = q.comment.get(int(body.parentId));
      if (!parent || parent.room_id !== r.id) fail(404, '답할 코멘트가 없습니다');
      position = parent.position;
      anchor = parent.anchor;
    }
    const quote = clean(body.quote, 300);
    const id = Number(q.insertComment.run(r.id, r.book_id, auth.user.id, parent ? parent.id : null, position, anchor, quote, text, now()).lastInsertRowid);
    q.touchRoom.run(now(), r.id);
    const c = commentOut(q.comment.get(id));
    broadcast(r.id, 'comment', c);
    json(res, 201, { comment: c });
  }

  // 책에 코멘트 남기기: room 을 주면 그 방에 공유, 없으면 나만 보기. parentId 면 답글 (원 코멘트와 같은 곳에)
  async function postBookComment(req, res, id) {
    const auth = requireAuth(req);
    const b = getReadable(auth, id);
    const body = await readJson(req);
    json(res, 201, { comment: addBookComment(auth, b, body) });
  }

  // 읽다가 남기는 코멘트 (웹·앱·MCP 가 함께 쓴다)
  function addBookComment(auth, b, body) {
    const text = commentText(body.text);
    if (!text) fail(400, '코멘트를 적으세요');
    let roomId = null;
    let bookId = b.id;
    let position = int(body.position);
    let anchor = clean(body.anchor, 80);
    let parentId = null;
    if (body.parentId) {
      const parent = q.comment.get(int(body.parentId));
      if (!parent || !canSeeComment(parent, auth)) fail(404, '답할 코멘트가 없습니다');
      parentId = parent.id;
      roomId = parent.room_id;
      bookId = parent.book_id;
      position = parent.position;
      anchor = parent.anchor;
    } else if (body.room) {
      const r = shareRoom(auth, String(body.room), b);
      roomId = r.id;
      bookId = r.book_id;
    }
    if (q.myCommentCount.get(auth.user.id, bookId).n >= 2000) fail(400, '코멘트는 책마다 2000개까지입니다');
    const cid = Number(q.insertMyComment.run(roomId, bookId, auth.user.id, parentId, position, anchor, clean(body.quote, 300), text, now()).lastInsertRowid);
    const c = commentOut(q.comment.get(cid));
    if (roomId) {
      q.touchRoom.run(now(), roomId);
      broadcast(roomId, 'comment', c);
    }
    // 쓴 사람의 다른 화면에도 (AI 가 커넥터로 남긴 코멘트가 바로 보이게)
    ctx.live?.toUser(auth.user.id, 'comment-added', c);
    return c;
  }

  // 코멘트 고치기·옮기기 (쓴 사람만). room: 방 코드 = 그 방에 공유, null = 나만 보기로
  async function patchComment(req, res, id) {
    const auth = requireAuth(req);
    const c = q.comment.get(Number(id));
    if (!c || !canSeeComment(c, auth)) fail(404, '코멘트가 없습니다');
    if (c.user_id !== auth.user.id) fail(403, '쓴 사람만 고칠 수 있습니다');
    const body = await readJson(req);
    const t = now();
    if (typeof body.text === 'string') {
      const text = commentText(body.text);
      if (!text) fail(400, '코멘트를 적으세요');
      q.setCommentText.run(text, t, c.id);
    }
    const oldRoom = c.room_id;
    if ('room' in body) {
      if (c.parent_id) fail(400, '답글은 옮길 수 없습니다');
      if (body.room) {
        const r = shareRoom(auth, String(body.room), q.bookRow.get(c.book_id));
        q.moveComment.run(r.id, r.book_id, t, c.id);
      } else {
        // 나만 보기로 돌릴 때는 내 사본이 있으면 그 책에 붙인다 (토론방 책이 지워져도 남도록)
        const own = q.myCopy.get(auth.user.id, q.bookRow.get(c.book_id)?.sha256 || '');
        q.moveComment.run(null, own ? own.id : c.book_id, t, c.id);
      }
    }
    const out = commentOut(q.comment.get(c.id));
    const newRoom = q.comment.get(c.id).room_id;
    if (oldRoom && oldRoom !== newRoom) broadcast(oldRoom, 'comment-delete', { id: c.id });
    if (newRoom) {
      q.touchRoom.run(t, newRoom);
      broadcast(newRoom, 'comment', out);
    }
    json(res, 200, { comment: out });
  }

  function deleteComment(req, res, id) {
    const auth = requireAuth(req);
    const c = q.comment.get(Number(id));
    if (!c || !canSeeComment(c, auth)) fail(404, '코멘트가 없습니다');
    if (c.user_id !== auth.user.id && c.room_owner !== auth.user.id) fail(403, '쓴 사람이나 방장만 지울 수 있습니다');
    q.deleteComment.run(c.id);
    if (c.room_id) broadcast(c.room_id, 'comment-delete', { id: c.id });
    json(res, 200, { ok: true });
  }

  // 리더용: 이 책의 내 코멘트와 내가 참가한 방의 코멘트, 공유할 수 있는 방 목록
  // MCP(Claude 커넥터)에서 쓰는 것
  ctx.roomApi = {
    bookComments: (auth, b) => ({
      rooms: q.roomsOfBook.all(auth.user.id, b.id, b.sha256 || '').map((r) => ({ code: r.code, title: r.title, memberCount: r.member_count })),
      comments: q.bookComments.all({ book: b.id, sha: b.sha256 || '', user: auth.user.id }).map(commentOut),
    }),
    bookmarks: (auth, b) => q.bookmarks.all(auth.user.id, b.id, b.sha256 || '').map(bookmarkOut),
    addComment: addBookComment,
  };

  function bookComments(req, res, id) {
    const auth = requireAuth(req);
    const b = getReadable(auth, id);
    json(res, 200, {
      rooms: q.roomsOfBook.all(auth.user.id, b.id, b.sha256 || '').map((r) => roomOut(r, req, r.owner_id === auth.user.id ? 'owner' : r.my_status)),
      comments: q.bookComments.all({ book: b.id, sha: b.sha256 || '', user: auth.user.id }).map(commentOut),
    });
  }

  // ---------- 책갈피 (내 것만) ----------
  function listBookmarks(req, res, id) {
    const auth = requireAuth(req);
    const b = getReadable(auth, id);
    json(res, 200, { bookmarks: q.bookmarks.all(auth.user.id, b.id, b.sha256 || '').map(bookmarkOut) });
  }

  async function addBookmark(req, res, id) {
    const auth = requireAuth(req);
    const b = getReadable(auth, id);
    const body = await readJson(req);
    const name = clean(body.name, 120) || `${int(body.position) + 1}번째 위치`;
    if (q.bookmarks.all(auth.user.id, b.id, b.sha256 || '').length >= 500) fail(400, '책갈피는 책마다 500개까지입니다');
    const bid = Number(q.insertBookmark.run(auth.user.id, b.id, int(body.position), int(body.offset), clean(body.anchor, 80), name, now()).lastInsertRowid);
    json(res, 201, { bookmark: bookmarkOut(q.bookmark.get(bid, auth.user.id)) });
  }

  async function patchBookmark(req, res, id) {
    const auth = requireAuth(req);
    const bm = q.bookmark.get(Number(id), auth.user.id);
    if (!bm) fail(404, '책갈피가 없습니다');
    const body = await readJson(req);
    const name = clean(body.name, 120);
    if (!name) fail(400, '이름을 적으세요');
    q.renameBookmark.run(name, bm.id);
    json(res, 200, { bookmark: bookmarkOut(q.bookmark.get(bm.id, auth.user.id)) });
  }

  function deleteBookmark(req, res, id) {
    const auth = requireAuth(req);
    const bm = q.bookmark.get(Number(id), auth.user.id);
    if (!bm) fail(404, '책갈피가 없습니다');
    q.deleteBookmark.run(bm.id);
    json(res, 200, { ok: true });
  }

  // ---------- 화상 중계(TURN) 임시 계정 ----------
  function turn(req, res) {
    const auth = requireAuth(req);
    const iceServers = [];
    if (TURN_HOST) {
      iceServers.push({ urls: [`stun:${TURN_HOST}:${TURN_PORT}`] });
      if (TURN_SECRET) {
        const username = `${Math.floor(Date.now() / 1000) + 12 * 3600}:${auth.user.id}`;
        const credential = crypto.createHmac('sha1', TURN_SECRET).update(username).digest('base64');
        iceServers.push({
          urls: [`turn:${TURN_HOST}:${TURN_PORT}?transport=udp`, `turn:${TURN_HOST}:${TURN_PORT}?transport=tcp`],
          username, credential,
        });
      }
    } else {
      iceServers.push({ urls: ['stun:stun.l.google.com:19302'] });
    }
    json(res, 200, { iceServers });
  }

  const C = CODE_RE;
  return [
    ['GET', /^\/api\/rooms$/, listRooms],
    ['POST', /^\/api\/rooms$/, createRoom],
    ['GET', new RegExp(`^/api/rooms/${C}$`), (req, res, url, code) => getRoomInfo(req, res, code)],
    ['PATCH', new RegExp(`^/api/rooms/${C}$`), (req, res, url, code) => patchRoom(req, res, code)],
    ['DELETE', new RegExp(`^/api/rooms/${C}$`), (req, res, url, code) => deleteRoom(req, res, code)],
    ['POST', new RegExp(`^/api/rooms/${C}/join$`), (req, res, url, code) => joinRoom(req, res, code)],
    ['GET', new RegExp(`^/api/rooms/${C}/members$`), (req, res, url, code) => listMembers(req, res, code)],
    ['POST', new RegExp(`^/api/rooms/${C}/members/(\\d+)$`), (req, res, url, code, uid) => approveMember(req, res, code, uid)],
    ['DELETE', new RegExp(`^/api/rooms/${C}/members/(\\d+)$`), (req, res, url, code, uid) => removeMember(req, res, code, uid)],
    ['GET', new RegExp(`^/api/rooms/${C}/messages$`), (req, res, url, code) => listMessages(req, res, code, url)],
    ['POST', new RegExp(`^/api/rooms/${C}/messages$`), (req, res, url, code) => postMessage(req, res, code)],
    ['GET', new RegExp(`^/api/rooms/${C}/comments$`), (req, res, url, code) => listRoomComments(req, res, code)],
    ['POST', new RegExp(`^/api/rooms/${C}/comments$`), (req, res, url, code) => postComment(req, res, code)],
    ['GET', new RegExp(`^/api/rooms/${C}/events$`), (req, res, url, code) => events(req, res, code)],
    ['POST', new RegExp(`^/api/rooms/${C}/live$`), (req, res, url, code) => live(req, res, code)],
    ['POST', new RegExp(`^/api/rooms/${C}/signal$`), (req, res, url, code) => signal(req, res, code)],
    ['POST', new RegExp(`^/api/rooms/${C}/baton$`), (req, res, url, code) => baton(req, res, code)],
    ['POST', new RegExp(`^/api/rooms/${C}/pos$`), (req, res, url, code) => pos(req, res, code)],
    ['DELETE', /^\/api\/comments\/(\d+)$/, (req, res, url, id) => deleteComment(req, res, id)],
    ['PATCH', /^\/api\/comments\/(\d+)$/, (req, res, url, id) => patchComment(req, res, id)],
    ['POST', /^\/api\/books\/(\d+)\/comments$/, (req, res, url, id) => postBookComment(req, res, id)],
    ['GET', /^\/api\/books\/(\d+)\/comments$/, (req, res, url, id) => bookComments(req, res, id)],
    ['GET', /^\/api\/books\/(\d+)\/bookmarks$/, (req, res, url, id) => listBookmarks(req, res, id)],
    ['POST', /^\/api\/books\/(\d+)\/bookmarks$/, (req, res, url, id) => addBookmark(req, res, id)],
    ['PATCH', /^\/api\/bookmarks\/(\d+)$/, (req, res, url, id) => patchBookmark(req, res, id)],
    ['DELETE', /^\/api\/bookmarks\/(\d+)$/, (req, res, url, id) => deleteBookmark(req, res, id)],
    ['GET', /^\/api\/turn$/, turn],
  ];
}
