import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export const DATA = process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data');
for (const d of ['books', 'covers', 'tmp']) fs.mkdirSync(path.join(DATA, d), { recursive: true });

export const db = new DatabaseSync(path.join(DATA, 'privateebook.sqlite'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pw TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tokens (
    id INTEGER PRIMARY KEY,
    hash TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,            -- session | api
    name TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    last_used INTEGER,
    expires_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS books (
    id INTEGER PRIMARY KEY,
    owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT '',
    format TEXT NOT NULL,          -- epub | pdf
    file_name TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    cover TEXT,                    -- 표지 파일 확장자 (없으면 NULL)
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS books_owner ON books(owner_id);
  CREATE TABLE IF NOT EXISTS shares (
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (book_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS shares_user ON shares(user_id);
  CREATE TABLE IF NOT EXISTS progress (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,     -- EPUB: 문단(블록) 번호, PDF: 쪽 번호 (0부터)
    offset INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    percent REAL NOT NULL DEFAULT 0,
    device TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, book_id)
  );
`);

// 예전 DB 에 공개 범위 열 추가: private | users | public
if (!db.prepare('PRAGMA table_info(books)').all().some((c) => c.name === 'visibility')) {
  db.exec("ALTER TABLE books ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'");
}
db.exec('CREATE INDEX IF NOT EXISTS books_visibility ON books(visibility)');

// 예전 DB 에 표시 이름 열 추가 (아이디와 별도로 바꿀 수 있다)
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'name')) {
  db.exec("ALTER TABLE users ADD COLUMN name TEXT NOT NULL DEFAULT ''");
}

// Begent 계정(SSO) 연결: OIDC sub. SSO 로 새로 만든 사용자의 pw 는 '!sso' (로컬 로그인 불가)
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'sso_sub')) {
  db.exec('ALTER TABLE users ADD COLUMN sso_sub TEXT');
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_sso_sub ON users(sso_sub) WHERE sso_sub IS NOT NULL');

// Claude 커넥터 계정: 이 사용자를 대신해 Claude 커넥터(MCP)로 책을 읽고 코멘트를 남길 수 있는 다른 계정.
// 비어 있으면 자기 계정으로 Claude 를 연결해 쓴다. 지정하면 그 계정으로 로그인한 Claude 가 user=<내 아이디> 로 나를 대신한다
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'claude_agent_id')) {
  db.exec('ALTER TABLE users ADD COLUMN claude_agent_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
}
db.exec('CREATE INDEX IF NOT EXISTS users_claude_agent ON users(claude_agent_id) WHERE claude_agent_id IS NOT NULL');

// 독서토론방: 책 한 권으로 만들고, 초대 링크(code)로 참가한다
db.exec(`
  CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    join_mode TEXT NOT NULL DEFAULT 'open',   -- open | password | approval
    pw TEXT,                                  -- join_mode = password 일 때 해시
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS rooms_book ON rooms(book_id);
  CREATE TABLE IF NOT EXISTS room_members (
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL,                     -- active | pending
    created_at INTEGER NOT NULL,
    PRIMARY KEY (room_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS room_members_user ON room_members(user_id);
  CREATE TABLE IF NOT EXISTS room_messages (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    kind TEXT NOT NULL DEFAULT 'text',        -- text | location | system
    text TEXT NOT NULL DEFAULT '',
    position INTEGER,                         -- location: 문단(EPUB)·쪽(PDF) 번호
    anchor TEXT,                              -- 그 문단의 앞부분 (번호가 어긋날 때 맞추는 용도)
    label TEXT,                               -- location: 책갈피 이름 등
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS room_messages_room ON room_messages(room_id, id);
  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY,
    room_id INTEGER REFERENCES rooms(id) ON DELETE SET NULL,   -- 없으면 나만 보는 코멘트
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    parent_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    anchor TEXT NOT NULL DEFAULT '',
    quote TEXT NOT NULL DEFAULT '',           -- 코멘트를 단 문장 (선택)
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS comments_room ON comments(room_id, position);
  CREATE INDEX IF NOT EXISTS comments_book ON comments(book_id);
  CREATE TABLE IF NOT EXISTS bookmarks (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    offset INTEGER NOT NULL DEFAULT 0,
    anchor TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS bookmarks_user_book ON bookmarks(user_id, book_id);
`);

// 코멘트는 독서토론방 없이도 남긴다 (room_id 가 없으면 나만 보는 코멘트).
// 예전 DB 는 room_id 가 NOT NULL 이라 표를 다시 만든다. 방을 지우면 코멘트는 쓴 사람의 것으로 남는다
if (db.prepare('PRAGMA table_info(comments)').all().some((c) => c.name === 'room_id' && c.notnull)) {
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec(`
      BEGIN;
      CREATE TABLE comments_new (
        id INTEGER PRIMARY KEY,
        room_id INTEGER REFERENCES rooms(id) ON DELETE SET NULL,
        book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        parent_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        anchor TEXT NOT NULL DEFAULT '',
        quote TEXT NOT NULL DEFAULT '',
        text TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER
      );
      INSERT INTO comments_new (id, room_id, book_id, user_id, parent_id, position, anchor, quote, text, created_at)
        SELECT id, room_id, book_id, user_id, parent_id, position, anchor, quote, text, created_at FROM comments;
      DROP TABLE comments;
      ALTER TABLE comments_new RENAME TO comments;
      CREATE INDEX IF NOT EXISTS comments_room ON comments(room_id, position);
      CREATE INDEX IF NOT EXISTS comments_book ON comments(book_id);
      CREATE INDEX IF NOT EXISTS comments_user ON comments(user_id);
      COMMIT;
    `);
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}
db.exec('CREATE INDEX IF NOT EXISTS books_sha ON books(sha256); CREATE INDEX IF NOT EXISTS comments_user ON comments(user_id)');

// 지운 책의 id 를 다시 쓰지 않는다 (앱이 받은 책을 id 로 기억하므로)
db.exec('CREATE TABLE IF NOT EXISTS seq (name TEXT PRIMARY KEY, value INTEGER NOT NULL)');
const seqGet = db.prepare("SELECT value FROM seq WHERE name = 'books'");
const seqSet = db.prepare("INSERT INTO seq (name, value) VALUES ('books', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value");
const maxBookId = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM books');
export function nextBookId() {
  const id = Math.max(seqGet.get()?.value ?? 0, maxBookId.get().m) + 1;
  seqSet.run(id);
  return id;
}

export const now = () => Date.now();

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export function verifyPassword(pw, stored) {
  const [alg, salt, key] = String(stored).split('$');
  if (alg !== 'scrypt' || !salt || !key) return false;
  const want = Buffer.from(key, 'base64');
  const got = crypto.scryptSync(pw, Buffer.from(salt, 'base64'), want.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(want, got);
}

export const newToken = (prefix) => `${prefix}_${crypto.randomBytes(32).toString('base64url')}`;
export const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

export const USERNAME_RE = /^[A-Za-z0-9._-]{2,32}$/;
export const MIN_PASSWORD = 8;
export const MAX_NAME = 40;
