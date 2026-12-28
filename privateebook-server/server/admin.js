// 서버 관리 명령 (컨테이너 안에서 실행)
//   node server/admin.js user <이름> [--admin]   비밀번호는 표준 입력으로 받는다 (없으면 만들고, 있으면 바꾼다)
//   node server/admin.js token <이름> <토큰 이름>  API 토큰을 새로 만들어 출력한다
//   node server/admin.js list                      계정 목록
import { db, now, hashPassword, newToken, hashToken, USERNAME_RE, MIN_PASSWORD } from './db.js';

const [cmd, ...args] = process.argv.slice(2);

async function readStdin() {
  let s = '';
  for await (const c of process.stdin) s += c;
  return s.replace(/\r?\n$/, '');
}

function die(msg) {
  console.error(`오류: ${msg}`);
  process.exit(1);
}

if (cmd === 'user') {
  const name = args[0];
  if (!name || !USERNAME_RE.test(name)) die('계정 이름은 영문·숫자·._- 2~32자');
  const pw = await readStdin();
  if (pw.length < MIN_PASSWORD) die(`비밀번호는 ${MIN_PASSWORD}자 이상`);
  const isAdmin = args.includes('--admin') ? 1 : 0;
  const u = db.prepare('SELECT id FROM users WHERE username = ?').get(name);
  if (u) {
    db.prepare('UPDATE users SET pw = ?, is_admin = MAX(is_admin, ?) WHERE id = ?').run(hashPassword(pw), isAdmin, u.id);
    db.prepare("DELETE FROM tokens WHERE user_id = ? AND kind = 'session'").run(u.id);
    console.log(`비밀번호를 바꿨습니다: ${name}`);
  } else {
    db.prepare('INSERT INTO users (username, pw, is_admin, created_at) VALUES (?, ?, ?, ?)').run(name, hashPassword(pw), isAdmin, now());
    console.log(`계정을 만들었습니다: ${name}${isAdmin ? ' (관리자)' : ''}`);
  }
} else if (cmd === 'token') {
  const [name, label = 'cli'] = args;
  const u = db.prepare('SELECT id FROM users WHERE username = ?').get(name || '');
  if (!u) die('계정이 없습니다');
  const t = newToken('pet');
  db.prepare("INSERT INTO tokens (hash, user_id, kind, name, created_at) VALUES (?, ?, 'api', ?, ?)").run(hashToken(t), u.id, label, now());
  console.log(t);
} else if (cmd === 'list') {
  for (const u of db.prepare('SELECT u.username, u.is_admin, (SELECT COUNT(*) FROM books b WHERE b.owner_id = u.id) AS n FROM users u ORDER BY u.id').all()) {
    console.log(`${u.username}\t${u.is_admin ? 'admin' : 'user'}\t${u.n}권`);
  }
} else {
  die('사용법: admin.js user <이름> [--admin] | token <이름> <토큰 이름> | list');
}
