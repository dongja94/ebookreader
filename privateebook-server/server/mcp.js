// 원격 MCP 서버 (Streamable HTTP, JSON 응답). Claude·ChatGPT·Gemini 의 커스텀 커넥터가 책 본문·코멘트를 읽고 코멘트를 남긴다.
import fs from 'node:fs';
import { bookText, anchorOf } from './text.js';

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const VERSION = '1.0.0';
const MAX_CHARS = 50_000;

const INSTRUCTIONS = `개인 ebook(privateebook) 서버입니다. 사용자의 책(내 책, 공유받은 책, 참가한 독서토론방의 책)을 읽고 그 내용으로 이야기할 수 있습니다.
- 사용자가 "지금 읽는 책/부분" 이라고 하면 current_reading 으로 읽은 위치와 그 근처 본문을 먼저 가져오세요.
- 책 번호를 모르면 list_books 로 찾으세요. 장 구조는 book_contents, 본문은 read_book, 특정 내용 찾기는 search_book.
- 본문의 [숫자] 는 문단 번호(위치)입니다. 인용하거나 코멘트를 남길 때 이 번호를 쓰세요.
- 다른 사람(토론방 참가자)의 생각이 궁금하면 get_comments 로 코멘트를 보세요.
- add_comment 는 사용자가 코멘트로 남겨 달라고 할 때만 쓰세요. 기본은 나만 보기이고, 사용자가 원하면 토론방에 공유합니다.
- 아직 읽지 않은 뒷부분 내용(결말 등)은 사용자가 원할 때만 말하세요.
- "[개인 ebook]" 으로 시작하는 요청은 앱에서 보낸 것입니다. 적힌 책 번호와 문단 범위를 그대로 read_book·get_comments 에 쓰세요.
- 요청 끝에 "[개인 ebook 아이디: x]" 가 있으면 모든 도구 호출에 user="x" 를 넣으세요.`;

// 이 커넥터 계정에 다른 사용자를 맡긴 사람이 있을 때 덧붙이는 안내
const DELEGATE = (me, names) => `
이 커넥터는 "${me}" 계정으로 연결되어 있고, 아래 사용자들이 이 계정을 자기 "AI 커넥터 계정" 으로 지정했습니다: ${names}
- 사용자가 자기 개인 ebook 아이디(ID)를 알려 주면(예: "내 ID 는 hong", "hong 으로 해 줘") 그 대화의 모든 도구 호출에 user="hong" 을 넣으세요. 그러면 그 사람의 책·읽은 위치·코멘트로 처리되고, 코멘트도 그 사람 이름으로 남습니다.
- 아이디를 말하지 않으면 user 를 비우세요 ("${me}" 계정으로 처리). 누구인지 애매하면 추측하지 말고 아이디를 물어보세요.
- 대신할 수 있는 사용자 목록은 managed_users 로 봅니다.`;

const int = (v, d) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : d);
const fmtTime = (ms) => (ms ? new Date(ms + 9 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ') : '');
const pct = (p) => `${Math.round((p || 0) * 100)}%`;

export function mcpRoutes(ctx) {
  const { json, oauth, q, canRead, bookPath, roomApi, clean } = ctx;

  class ToolError extends Error {}
  const err = (m) => { throw new ToolError(m); };

  function readable(auth, id) {
    const b = q.book.get(int(id, -1));
    if (!b || !canRead(auth, b)) err(`책 ${id} 을(를) 찾을 수 없습니다. list_books 로 책 번호를 확인하세요.`);
    return b;
  }

  function content(b) {
    if (b.format !== 'epub') err(`"${b.title}" 은(는) PDF 라서 본문 글자를 꺼낼 수 없습니다 (사진·스캔으로 만든 쪽 그림). EPUB 책만 읽을 수 있습니다.`);
    const file = bookPath(b.id, b.format);
    if (!fs.existsSync(file)) err('책 파일이 서버에 없습니다.');
    try { return bookText(file, `${b.sha256}:${b.updated_at}`); } catch (e) { err(`책을 읽지 못했습니다: ${e.message}`); }
  }

  const chapterAt = (c, pos) => {
    let k = -1;
    c.chapters.forEach((ch, i) => { if (ch.start <= pos) k = i; });
    return k;
  };

  const blockLine = (blk, i, marks) => {
    const m = marks?.get(i) ? ` 〔코멘트 ${marks.get(i)}〕` : '';
    if (blk.t === 'img') return `[${i}] (그림)${m}`;
    if (blk.t === 'h') return `[${i}] ${'#'.repeat(Math.min(blk.level + 1, 6))} ${blk.text}${m}`;
    return `[${i}] ${blk.text}${m}`;
  };

  // from 부터 max 글자까지
  function slice(c, from, to, max, marks) {
    const lines = [];
    let n = 0;
    let i = Math.max(0, from);
    const end = Math.min(c.blocks.length - 1, to ?? c.blocks.length - 1);
    for (; i <= end; i++) {
      const line = blockLine(c.blocks[i], i, marks);
      if (n + line.length > max && lines.length) break;
      lines.push(line);
      n += line.length + 1;
    }
    return { text: lines.join('\n'), last: i - 1, more: i <= end || i < c.blocks.length };
  }

  const commentMarks = (auth, b) => {
    const marks = new Map();
    try {
      for (const cm of roomApi.bookComments(auth, b).comments) marks.set(cm.position, (marks.get(cm.position) || 0) + 1);
    } catch { /* 코멘트를 못 읽어도 본문은 보낸다 */ }
    return marks;
  };

  const bookLabel = (b, auth) => `"${b.title}"${b.author ? ` (${b.author})` : ''} [책 번호 ${b.id}]${b.owner_id === auth.user.id ? '' : ` — ${b.owner_name || b.owner} 님의 책`}`;

  // 도구의 user 인자: 이 커넥터 계정에 자기를 맡긴 사용자로 대신 처리한다
  const USER_ARG = {
    type: 'string',
    description: '이 사용자로 처리 (개인 ebook 아이디). 사용자가 자기 아이디를 알려 줬을 때만 넣고, 아니면 비운다. 이 커넥터 계정을 "AI 커넥터 계정" 으로 지정한 사용자만 된다 (managed_users).',
  };
  function actAs(auth, a) {
    const name = String(a.user ?? '').trim().replace(/^@/, '');
    if (!name || name.toLowerCase() === auth.user.username.toLowerCase()) return auth;
    const u = q.userByNameCi.get(name);
    // 없는 아이디와 맡지 않은 아이디를 같은 말로 (아이디가 있는지 알려 주지 않는다)
    if (!u || u.claude_agent_id !== auth.user.id) {
      err(`"${name}" 은(는) 이 커넥터 계정(${auth.user.username})이 대신할 수 있는 사용자가 아닙니다. 그 사람이 개인 ebook 의 "AI 연결" 화면에서 AI 커넥터 계정으로 "${auth.user.username}" 을(를) 지정해야 합니다. 대신할 수 있는 사용자는 managed_users 로 확인하세요.`);
    }
    return { user: { id: u.id, username: u.username, name: u.name || '', isAdmin: false }, kind: auth.kind, via: auth.user };
  }

  // ---------- 도구 ----------
  const tools = {
    managed_users: {
      description: '이 커넥터 계정이 대신 처리할 수 있는 사용자 목록 (이 계정을 자기 "AI 커넥터 계정" 으로 지정한 사람들). 다른 도구에 user=<아이디> 로 넣으면 그 사람으로 처리된다.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { title: '대신할 수 있는 사용자', readOnlyHint: true },
      self: true,
      run(auth) {
        const list = q.managedBy.all(auth.user.id);
        const me = `커넥터 계정: ${auth.user.name || auth.user.username} (${auth.user.username}) — user 를 비우면 이 계정으로 처리합니다.`;
        if (!list.length) return `${me}\n이 계정을 AI 커넥터 계정으로 지정한 사용자가 없습니다.`;
        return `${me}\n대신할 수 있는 사용자 ${list.length}명 (user 에 아이디를 넣으세요):\n${list.map((u) => `- ${u.username}${u.name ? ` (${u.name})` : ''}`).join('\n')}`;
      },
    },

    list_books: {
      description: '사용자가 읽을 수 있는 책 목록 (내 책, 공유받은 책, 참가한 독서토론방의 책). 최근에 읽은 순서이고 읽은 위치(%)가 함께 나온다.',
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: '제목·저자에 들어간 말로 거르기 (선택)' } } },
      annotations: { title: '책 목록', readOnlyHint: true },
      run(auth, a) {
        const uid = auth.user.id;
        const seen = new Map();
        for (const b of [...q.booksOf.all(uid), ...q.sharedWithMe.all(uid, uid, uid)]) if (!seen.has(b.id)) seen.set(b.id, b);
        const word = clean(a.query || '', 100).toLowerCase();
        let list = [...seen.values()].filter((b) => !word || `${b.title} ${b.author}`.toLowerCase().includes(word));
        const prog = new Map(q.progressAll.all(uid).map((p) => [p.book_id, p]));
        list.sort((x, y) => (prog.get(y.id)?.updated_at || 0) - (prog.get(x.id)?.updated_at || 0) || y.updated_at - x.updated_at);
        const total = list.length;
        list = list.slice(0, 100);
        if (!list.length) return word ? `"${a.query}" 에 맞는 책이 없습니다.` : '읽을 수 있는 책이 없습니다. 개인 ebook 에 책을 올리세요.';
        const lines = list.map((b) => {
          const p = prog.get(b.id);
          const where = p ? `읽은 위치 ${pct(p.percent)} (${fmtTime(p.updated_at)})` : '아직 안 읽음';
          return `- [${b.id}] ${b.title}${b.author ? ` / ${b.author}` : ''} · ${b.format.toUpperCase()} · ${b.owner_id === uid ? '내 책' : `${b.owner_name || b.owner} 님의 책`} · ${where}`;
        });
        return `책 ${total}권${total > list.length ? ` (앞의 ${list.length}권만)` : ''}\n${lines.join('\n')}`;
      },
    },

    current_reading: {
      description: '사용자가 지금 읽고 있는 곳: 읽은 위치(앱·웹에서 동기화됨)와 그 근처 본문. book_id 를 주지 않으면 가장 최근에 읽은 책.',
      inputSchema: { type: 'object', properties: { book_id: { type: 'integer', description: '책 번호 (선택)' } } },
      annotations: { title: '지금 읽는 곳', readOnlyHint: true },
      run(auth, a) {
        let b;
        let p;
        if (a.book_id != null) {
          b = readable(auth, a.book_id);
          p = q.progressOf.get(auth.user.id, b.id);
        } else {
          for (const row of q.progressAll.all(auth.user.id)) {
            const x = q.book.get(row.book_id);
            if (x && canRead(auth, x)) { b = x; p = row; break; }
          }
          if (!b) return '읽은 기록이 있는 책이 없습니다. list_books 로 책을 고르세요.';
        }
        if (!p) return `${bookLabel(b, auth)} 은(는) 아직 읽은 기록이 없습니다. read_book 으로 처음부터 읽을 수 있습니다.`;
        if (b.format !== 'epub') return `${bookLabel(b, auth)}\n읽은 위치: ${p.position + 1}쪽 / ${p.total}쪽 (${pct(p.percent)}). PDF 라 본문 글자는 꺼낼 수 없습니다.`;
        const c = content(b);
        const pos = Math.min(Math.max(0, p.position), c.blocks.length - 1);
        const k = chapterAt(c, pos);
        const s = slice(c, Math.max(0, pos - 3), undefined, 6000, commentMarks(auth, b));
        return [
          bookLabel(b, auth),
          `읽은 위치: 문단 [${pos}] / ${c.blocks.length} (${pct(p.percent)}), ${fmtTime(p.updated_at)}${p.device ? ` · ${p.device}` : ''}`,
          k >= 0 ? `지금 장: ${k + 1}. ${c.chapters[k].title} (문단 ${c.chapters[k].start}–${c.chapters[k].end - 1})` : '',
          '',
          s.text,
          '',
          s.more ? `— 이어서 읽으려면 read_book(book_id=${b.id}, from=${s.last + 1}). 장 처음부터: read_book(book_id=${b.id}, chapter=${k + 1})` : '— 책 끝',
        ].filter((x, i) => x !== '' || i > 2).join('\n');
      },
    },

    book_contents: {
      description: '책의 장(목차) 목록과 각 장의 문단 범위·글자 수.',
      inputSchema: { type: 'object', properties: { book_id: { type: 'integer', description: '책 번호' } }, required: ['book_id'] },
      annotations: { title: '목차', readOnlyHint: true },
      run(auth, a) {
        const b = readable(auth, a.book_id);
        const c = content(b);
        const p = q.progressOf.get(auth.user.id, b.id);
        const here = p ? chapterAt(c, p.position) : -1;
        const lines = c.chapters.map((ch, i) => {
          let chars = 0;
          for (let j = ch.start; j < ch.end; j++) chars += c.blocks[j].text?.length || 0;
          return `${i + 1}. ${ch.title} — 문단 ${ch.start}–${ch.end - 1}, 약 ${chars.toLocaleString('ko-KR')}자${i === here ? '  ← 지금 읽는 장' : ''}`;
        });
        return `${bookLabel(b, auth)}\n문단 ${c.blocks.length}개, 장 ${c.chapters.length}개\n${lines.join('\n')}`;
      },
    },

    read_book: {
      description: '책 본문 읽기. chapter(장 번호, 1부터) 또는 from/to(문단 번호)로 범위를 정한다. 한 번에 max_chars 글자까지 보내고, 남으면 이어 읽을 from 을 알려 준다. 〔코멘트 N〕 표시는 그 문단에 달린 코멘트 수.',
      inputSchema: {
        type: 'object',
        properties: {
          book_id: { type: 'integer', description: '책 번호' },
          chapter: { type: 'integer', description: '장 번호 (book_contents 의 번호, 1부터)' },
          from: { type: 'integer', description: '시작 문단 번호' },
          to: { type: 'integer', description: '끝 문단 번호 (포함)' },
          max_chars: { type: 'integer', description: `최대 글자 수 (기본 15000, 최대 ${MAX_CHARS})` },
        },
        required: ['book_id'],
      },
      annotations: { title: '본문 읽기', readOnlyHint: true },
      run(auth, a) {
        const b = readable(auth, a.book_id);
        const c = content(b);
        let from = 0;
        let to;
        let head = '';
        if (a.chapter != null) {
          const ch = c.chapters[int(a.chapter, 0) - 1];
          if (!ch) err(`장 번호는 1–${c.chapters.length} 입니다.`);
          from = a.from != null ? Math.max(ch.start, int(a.from, ch.start)) : ch.start;
          to = ch.end - 1;
          head = `${int(a.chapter, 0)}장. ${ch.title}`;
        } else {
          from = a.from != null ? int(a.from, 0) : 0;
          if (a.to != null) to = int(a.to, from);
        }
        if (from >= c.blocks.length) err(`문단 번호는 0–${c.blocks.length - 1} 입니다.`);
        const max = Math.min(MAX_CHARS, Math.max(1000, int(a.max_chars, 15000)));
        const s = slice(c, from, to, max, commentMarks(auth, b));
        const next = s.last + 1 < c.blocks.length;
        const tail = to != null && s.last >= to
          ? (head ? `— ${head} 끝.${next ? ` 다음 장: read_book(book_id=${b.id}, chapter=${int(a.chapter, 0) + 1})` : ' 책 끝'}` : `— 문단 ${to} 까지`)
          : next ? `— 문단 ${from}–${s.last} 을 보냈습니다. 이어서: read_book(book_id=${b.id}, from=${s.last + 1}${a.chapter != null ? `, chapter=${int(a.chapter, 0)}` : ''})` : '— 책 끝';
        return `${bookLabel(b, auth)}${head ? `\n${head}` : ''}\n\n${s.text}\n\n${tail}`;
      },
    },

    search_book: {
      description: '책에서 낱말·문장 찾기. 찾은 문단 번호와 앞뒤 글을 돌려준다.',
      inputSchema: {
        type: 'object',
        properties: { book_id: { type: 'integer', description: '책 번호' }, query: { type: 'string', description: '찾을 말' }, limit: { type: 'integer', description: '최대 개수 (기본 20, 최대 50)' } },
        required: ['book_id', 'query'],
      },
      annotations: { title: '책에서 찾기', readOnlyHint: true },
      run(auth, a) {
        const b = readable(auth, a.book_id);
        const c = content(b);
        const word = String(a.query || '').trim().toLowerCase();
        if (!word) err('찾을 말을 적으세요.');
        const limit = Math.min(50, Math.max(1, int(a.limit, 20)));
        const out = [];
        let count = 0;
        c.blocks.forEach((blk, i) => {
          const t = blk.text || '';
          const at = t.toLowerCase().indexOf(word);
          if (at < 0) return;
          count++;
          if (out.length >= limit) return;
          const k = chapterAt(c, i);
          const s = Math.max(0, at - 80);
          out.push(`[${i}] (${k >= 0 ? `${k + 1}장 ${c.chapters[k].title}` : ''}) ${s > 0 ? '…' : ''}${t.slice(s, at + word.length + 120)}${at + word.length + 120 < t.length ? '…' : ''}`);
        });
        if (!count) return `${bookLabel(b, auth)} 에서 "${a.query}" 을(를) 찾지 못했습니다.`;
        return `${bookLabel(b, auth)} 에서 "${a.query}": 문단 ${count}곳${count > out.length ? ` (앞의 ${out.length}곳)` : ''}\n${out.join('\n')}`;
      },
    },

    get_comments: {
      description: '책에 달린 코멘트: 사용자 자신의 코멘트(나만 보기 포함)와 사용자가 참가한 독서토론방에 공유된 다른 참가자의 코멘트, 그리고 사용자의 책갈피. 토론방 코드도 함께 나온다.',
      inputSchema: {
        type: 'object',
        properties: { book_id: { type: 'integer', description: '책 번호' }, from: { type: 'integer', description: '시작 문단 (선택)' }, to: { type: 'integer', description: '끝 문단 (선택)' } },
        required: ['book_id'],
      },
      annotations: { title: '코멘트 보기', readOnlyHint: true },
      run(auth, a) {
        const b = readable(auth, a.book_id);
        const { rooms, comments } = roomApi.bookComments(auth, b);
        const lo = a.from != null ? int(a.from, 0) : -Infinity;
        const hi = a.to != null ? int(a.to, 0) : Infinity;
        const inRange = (x) => x.position >= lo && x.position <= hi;
        const roots = comments.filter((x) => !x.parentId || !comments.some((y) => y.id === x.parentId)).filter(inRange);
        const replies = (id) => comments.filter((x) => x.parentId === id);
        const who = (x) => (x.user ? (x.user.id === auth.user.id ? '나' : x.user.name || x.user.username) : '(탈퇴)');
        const where = (x) => (x.roomCode ? `토론방 "${x.roomTitle}"` : '나만 보기');
        const lines = [];
        for (const r of roots.slice(0, 300)) {
          lines.push(`[${r.position}] ${who(r)} · ${where(r)} · ${fmtTime(r.createdAt)}${r.quote ? `\n   인용: "${r.quote.slice(0, 120)}"` : ''}\n   ${r.text.replace(/\n/g, '\n   ')}`);
          for (const x of replies(r.id)) lines.push(`     ↳ ${who(x)}: ${x.text.replace(/\n/g, '\n       ')}`);
        }
        const bms = roomApi.bookmarks(auth, b).filter(inRange);
        const roomLines = rooms.map((r) => `- "${r.title}" (코드 ${r.code}, 참가자 ${r.memberCount}명)`);
        return [
          bookLabel(b, auth),
          rooms.length ? `이 책의 독서토론방 (내가 참가한 곳):\n${roomLines.join('\n')}` : '참가한 독서토론방이 없습니다.',
          '',
          roots.length ? `코멘트 ${roots.length}개${roots.length > 300 ? ' (앞의 300개만)' : ''}:\n${lines.join('\n')}` : '코멘트가 없습니다.',
          bms.length ? `\n내 책갈피:\n${bms.map((x) => `- [${x.position}] ${x.name || '(이름 없음)'}`).join('\n')}` : '',
        ].join('\n').trim();
      },
    },

    add_comment: {
      description: '책의 한 문단에 사용자 이름으로 코멘트를 남긴다. 사용자가 남겨 달라고 할 때만 쓴다. room 을 주지 않으면 나만 보기, 토론방 코드(get_comments 에 나옴)를 주면 그 토론방 참가자에게 공유된다. 글 앞에 🤖 표시가 붙는다.',
      inputSchema: {
        type: 'object',
        properties: {
          book_id: { type: 'integer', description: '책 번호' },
          position: { type: 'integer', description: '문단 번호 (본문의 [숫자])' },
          text: { type: 'string', description: '코멘트 내용 (2000자까지)' },
          room: { type: 'string', description: '공유할 독서토론방 코드 (선택)' },
        },
        required: ['book_id', 'position', 'text'],
      },
      annotations: { title: '코멘트 남기기', readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      run(auth, a) {
        const b = readable(auth, a.book_id);
        const text = String(a.text || '').trim();
        if (!text) err('코멘트 내용을 적으세요.');
        let anchor = '';
        let quote = '';
        const pos = Math.max(0, int(a.position, 0));
        if (b.format === 'epub') {
          const c = content(b);
          if (pos >= c.blocks.length) err(`문단 번호는 0–${c.blocks.length - 1} 입니다.`);
          anchor = anchorOf(c.blocks[pos]);
          quote = (c.blocks[pos].text || '').replace(/\s+/g, ' ').slice(0, 120);
        }
        let cm;
        try {
          cm = roomApi.addComment(auth, b, { position: pos, anchor, quote, text: `🤖 ${text}`.slice(0, 2000), room: a.room ? String(a.room) : undefined });
        } catch (e) { err(e.message); }
        return `코멘트를 남겼습니다 (번호 ${cm.id}, 문단 [${pos}], ${cm.roomCode ? `토론방 "${cm.roomTitle}" 에 공유` : '나만 보기'}). 앱·웹에서 이 책을 열면 보입니다.`;
      },
    },
  };

  // managed_users 말고는 모두 user 인자를 받는다
  for (const t of Object.values(tools)) if (!t.self) t.inputSchema.properties.user = USER_ARG;
  const toolList = Object.entries(tools).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations }));

  function rpc(auth, msg) {
    const { id, method, params = {} } = msg || {};
    const reply = (result) => ({ jsonrpc: '2.0', id, result });
    const error = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
    if (!msg || msg.jsonrpc !== '2.0' || typeof method !== 'string') return error(-32600, 'Invalid Request');
    if (id === undefined) return null; // 알림 (notifications/initialized 등)
    switch (method) {
      case 'initialize':
        return reply({
          protocolVersion: PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'privateebook', title: '개인 ebook', version: VERSION },
          instructions: (() => {
            const list = q.managedBy.all(auth.user.id);
            return list.length ? INSTRUCTIONS + DELEGATE(auth.user.username, list.map((u) => `${u.username}${u.name ? `(${u.name})` : ''}`).join(', ')) : INSTRUCTIONS;
          })(),
        });
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: toolList });
      case 'tools/call': {
        const t = tools[params.name];
        if (!t) return error(-32602, `없는 도구입니다: ${params.name}`);
        try {
          const args = params.arguments || {};
          const who = t.self ? auth : actAs(auth, args);
          let text = t.run(who, args);
          if (who.via) text = `[${who.user.name || who.user.username} (${who.user.username}) 님으로 처리]\n${text}`;
          return reply({ content: [{ type: 'text', text }] });
        } catch (e) {
          if (!(e instanceof ToolError)) console.error(new Date().toISOString(), 'mcp', params.name, e);
          return reply({ content: [{ type: 'text', text: e instanceof ToolError ? e.message : `서버 오류가 났습니다: ${e.message}` }], isError: true });
        }
      }
      case 'resources/list': return reply({ resources: [] });
      case 'prompts/list': return reply({ prompts: [] });
      default:
        return error(-32601, `Method not found: ${method}`);
    }
  }

  async function handle(req, res) {
    oauth.cors(res);
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST, OPTIONS', 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: 'POST 로 보내세요' }));
    }
    const auth = oauth.mcpAuth(req);
    if (!auth) return oauth.unauthorized(req, res);
    const chunks = [];
    let n = 0;
    for await (const c of req) {
      n += c.length;
      if (n > 1024 * 1024) return json(res, 413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: '요청이 너무 큽니다' } });
      chunks.push(c);
    }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {
      return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
    if (Array.isArray(body)) {
      const out = body.map((m) => rpc(auth, m)).filter(Boolean);
      if (!out.length) { res.writeHead(202); return res.end(); }
      return json(res, 200, out);
    }
    const out = rpc(auth, body);
    if (!out) { res.writeHead(202); return res.end(); }
    json(res, 200, out);
  }

  return { handle };
}
