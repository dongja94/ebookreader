'use strict';

const SITE = location.origin;
const state = { me: null, owner: '', users: null, signup: false };
const displayName = (u) => (u && (u.name || u.username)) || '';
const ownerText = (b) => (b.ownerName ? `${b.ownerName} (${b.owner})` : b.owner);

// ---------- 도우미 ----------
const $ = (s, el = document) => el.querySelector(s);

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style') el.style.cssText = v; // CSP 가 style 속성을 막으므로 CSSOM 으로 넣는다
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}

async function api(method, url, body) {
  const opt = { method, headers: { 'x-requested-with': 'pe' }, credentials: 'same-origin' };
  if (body !== undefined) {
    opt.headers['content-type'] = 'application/json';
    opt.body = JSON.stringify(body);
  }
  const r = await fetch(url, opt);
  const data = (r.headers.get('content-type') || '').includes('json') ? await r.json() : null;
  if (r.status === 401 && !['/api/login', '/api/auth/sso/link', '/api/auth/sso/pending'].includes(url)) {
    state.me = null;
    render();
    throw new Error((data && data.error) || '로그인이 필요합니다');
  }
  if (!r.ok) throw new Error((data && data.error) || `오류가 났습니다 (${r.status})`);
  return data;
}

let toastTimer;
function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `show${isErr ? ' err' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, 3200);
}

function fmtSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
const fmtDate = (t) => (t ? new Date(t).toLocaleDateString('ko-KR', { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
const fmtDateTime = (t) => (t ? new Date(t).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

function randomPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const a = new Uint32Array(14);
  crypto.getRandomValues(a);
  return Array.from(a, (x) => chars[x % chars.length]).join('');
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('복사했습니다');
  } catch {
    toast('복사하지 못했습니다. 직접 선택해서 복사하세요', true);
  }
}

// 대화상자: fields = [{name,label,type,value,options}] → 입력값 객체 또는 null
function dialog(title, fields, okText = '확인', note, validate) {
  const dlg = $('#dlg');
  return new Promise((resolve) => {
    const inputs = {};
    const form = h('form', { method: 'dialog' },
      h('h3', { text: title }),
      note && h('p', { class: 'muted', text: note }),
      fields.map((f) => {
        let input;
        if (f.type === 'select') {
          input = h('select', { name: f.name }, f.options.map((o) => {
            const [value, label] = typeof o === 'object' ? [o.value, o.label] : [o, o];
            return h('option', { value, text: label, selected: value === f.value });
          }));
          if (f.onchange) input.addEventListener('change', () => f.onchange(input.value, inputs));
        } else if (f.type === 'textarea') {
          input = h('textarea', { name: f.name, rows: f.rows || 4, required: f.required, maxlength: 2000 });
          input.value = f.value ?? '';
        } else if (f.type === 'users') {
          input = userPicker(f.value || []);
          inputs[f.name] = input;
          return h('div', { class: 'field' }, h('span', { text: f.label }), input);
        } else if (f.type === 'checkbox') {
          input = h('input', { type: 'checkbox', name: f.name, checked: !!f.value });
          inputs[f.name] = input;
          return h('label', { class: 'check' }, input, f.label);
        } else {
          input = h('input', { type: f.type || 'text', name: f.name, value: f.value ?? '', required: f.required, minlength: f.minlength, autocomplete: f.autocomplete || 'off' });
        }
        inputs[f.name] = input;
        return h('label', { class: 'field' }, f.label, input);
      }),
      h('p', { class: 'error' }),
      h('div', { class: 'btns' },
        h('button', { type: 'button', class: 'btn', text: '취소', onclick: () => { dlg.close(); resolve(null); } }),
        h('button', { type: 'submit', class: 'btn primary', text: okText })));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const out = {};
      for (const [k, el] of Object.entries(inputs)) out[k] = el.type === 'checkbox' ? el.checked : el.value;
      const bad = validate && validate(out);
      if (bad) { form.querySelector('p.error').textContent = bad; return; }
      dlg.close();
      resolve(out);
    });
    dlg.replaceChildren(form);
    dlg.onclose = () => resolve(null);
    dlg.showModal();
    for (const f of fields) if (f.onchange) f.onchange(inputs[f.name].value, inputs);
    const first = form.querySelector('input,select,textarea');
    if (first) first.focus();
  });
}

// 공유할 사용자 고르기: 아이디·이름으로 검색해서 결과를 눌러 추가한다 (직접 친 글자는 쓰지 않는다)
// 반환한 요소의 .value 는 고른 아이디 배열
function userPicker(initial, { single = false } = {}) {
  const picked = new Map(initial.map((u) => (typeof u === 'string' ? [u, { username: u, name: '' }] : [u.username, u])));
  const chips = h('div', { class: 'chips' });
  const input = h('input', { type: 'search', placeholder: '아이디 또는 이름으로 검색 (2자 이상)', autocomplete: 'off', spellcheck: 'false' });
  const results = h('div', { class: 'upick-results', hidden: true });
  const el = h('div', { class: 'upick' }, chips, input, results);
  Object.defineProperty(el, 'value', { get: () => [...picked.keys()] });
  let timer = 0;
  let seq = 0;
  let found = [];

  function paintChips() {
    chips.replaceChildren(...[...picked.values()].map((u) => h('span', { class: 'chip' },
      h('b', { text: u.username }), u.name && h('span', { text: u.name }),
      h('button', { type: 'button', title: '빼기', 'aria-label': `${u.username} 빼기`, text: '×', onclick: () => { picked.delete(u.username); paintChips(); input.focus(); } }))));
    if (!picked.size) chips.append(h('span', { class: 'muted', text: '아직 고른 사람이 없습니다' }));
  }
  function add(u) {
    if (single) picked.clear();
    picked.set(u.username, u);
    const err = el.closest('form')?.querySelector('p.error');
    if (err) err.textContent = '';
    input.value = '';
    results.hidden = true;
    paintChips();
    input.focus();
  }
  function paintResults(term) {
    results.hidden = false;
    if (!found.length) return results.replaceChildren(h('p', { class: 'muted', text: `"${term}" 와(과) 맞는 사용자가 없습니다` }));
    results.replaceChildren(...found.map((u, i) => {
      const on = picked.has(u.username);
      return h('button', { type: 'button', class: `upick-item${i === 0 ? ' first' : ''}`, disabled: on, onclick: () => add(u) },
        h('b', { text: u.username }), u.name && h('span', { text: u.name }), on && h('em', { text: '추가됨' }));
    }));
  }
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const term = input.value.trim();
    if (term.length < 2) { results.hidden = true; found = []; return; }
    timer = setTimeout(async () => {
      const my = ++seq;
      try {
        const r = await api('GET', `/api/users/search?q=${encodeURIComponent(term)}`);
        if (my !== seq) return;
        found = r.users;
        paintResults(term);
      } catch (e) { results.hidden = false; results.replaceChildren(h('p', { class: 'error', text: e.message })); }
    }, 250);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); // 엔터로 폼이 저장되지 않게. 결과가 하나뿐이면 그 사람을 고른다
    const avail = found.filter((u) => !picked.has(u.username));
    if (!results.hidden && avail.length === 1) add(avail[0]);
  });
  paintChips();
  return el;
}

async function loadUsers(force) {
  if (!state.me.isAdmin) return [];
  if (!state.users || force) state.users = (await api('GET', '/api/users')).users;
  return state.users;
}

// ---------- 화면 ----------
const VIEWS = { books: '내 ebook', shared: '공유받은 ebook', public: '공개 ebook', free: '무료 ebook', local: 'PC 파일 열기', rooms: '독서토론', ai: 'AI 연결', upload: '올리기', deploy: '배포 방법', users: '사용자 관리', account: '내 정보' };
const HIDDEN_VIEWS = ['account', 'local'];
const ANON_VIEWS = ['public', 'free', 'local'];
const VIS_LABEL = { private: '비공개', users: '특정 사용자', public: '전체 공개' };
const VIS_OPTIONS = [
  { value: 'private', label: '비공개 — 나만 보기' },
  { value: 'users', label: '특정 사용자에게 공유' },
  { value: 'public', label: '전체 공개 — 로그인하지 않은 사람도 보기' },
];

function route() { render(); }
window.addEventListener('hashchange', route);

// 안드로이드 앱 안(WebView)에서 열면 사이트 메뉴를 숨긴다 (?app=1, 이 탭에서 계속 유지)
if (new URLSearchParams(location.search).get('app') === '1') sessionStorage.setItem('pe.app', '1');
if (sessionStorage.getItem('pe.app') === '1') document.documentElement.classList.add('embed');

const roomCodeOf = () => (location.pathname.match(/^\/r\/([A-Za-z0-9]{6,16})\/?$/) || [])[1];

function currentView() {
  const v = location.hash.slice(1);
  if (/^read\/\d+$/.test(v)) return 'read';
  if (v === 'users' && !(state.me && state.me.isAdmin)) return 'books';
  return VIEWS[v] ? v : 'books';
}

// ---------- 내 계정 실시간 (AI 가 커넥터로 남긴 코멘트 등) ----------
// 서버 GET /api/me/events (SSE). 화면은 onLive(이름, fn) 으로 듣고, 떠날 때 돌려받은 함수로 끊는다
const liveBus = new EventTarget();
const LIVE_EVENTS = ['hello', 'comment-added'];
let liveEs = null;
function startLive() {
  if (liveEs || !state.me || !window.EventSource) return;
  const es = new EventSource('/api/me/events');
  liveEs = es;
  for (const ev of LIVE_EVENTS) {
    es.addEventListener(ev, (e) => { let d = {}; try { d = JSON.parse(e.data); } catch { /* 빈 값 */ } liveBus.dispatchEvent(new CustomEvent(ev, { detail: d })); });
  }
  es.onerror = () => { if (es.readyState === EventSource.CLOSED && liveEs === es) { liveEs = null; setTimeout(startLive, 5000); } };
}
function stopLive() { if (liveEs) liveEs.close(); liveEs = null; }
function onLive(ev, fn) {
  const f = (e) => fn(e.detail);
  liveBus.addEventListener(ev, f);
  return () => liveBus.removeEventListener(ev, f);
}

// 로그인 뒤 한 번: 커넥터가 연결된 AI 를 켜고, 대리 커넥터 계정을 쓰면 요청 글에 붙일 내 아이디를 기억한다
async function syncAi() {
  if (!window.PEAI || !state.me) return;
  try { await PEAI.refreshConnected(); } catch { /* 다음에 */ }
  try { const r = await api('GET', '/api/me/claude'); PEAI.aiConf.forUser = r.agent ? r.me.username : ''; } catch { /* 다음에 */ }
}
let aiSyncedFor = null;
// 다른 탭에서 커넥터를 연결하고 돌아왔을 때
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !state.me || !window.PEAI) return;
  PEAI.refreshConnected().catch(() => {});
  startLive();
});

function render() {
  if (window.PE && PE.leaveView) PE.leaveView();
  if (state.me) {
    startLive();
    if (aiSyncedFor !== state.me.id) { aiSyncedFor = state.me.id; syncAi(); }
  } else { stopLive(); aiSyncedFor = null; }
  const root = $('#app');
  // 초대 링크 /r/<code>: 로그인하지 않아도 방 소개는 보이고, 로그인·가입 후 같은 주소로 돌아온다
  if (location.hash === '#sso-link') {
    if (!state.me) { root.replaceChildren(ssoLinkView()); return; }
    history.replaceState(null, '', '/#books');
  }
  const code = roomCodeOf();
  if (code) {
    if (!state.me && (location.hash === '#login' || location.hash === '#signup')) { root.replaceChildren(loginView()); return; }
    if (state.me && location.hash) history.replaceState(null, '', location.pathname + location.search);
    const main = h('main', { class: 'main' });
    root.replaceChildren(topBar('rooms'), main);
    PE.roomView(main, code);
    return;
  }
  const view = currentView();
  if (!state.me && !ANON_VIEWS.includes(view)) {
    root.replaceChildren(loginView());
    return;
  }
  const main = h('main', { class: 'main' });
  root.replaceChildren(topBar(view), main);
  ({
    books: (m) => booksView(m, 'mine'),
    shared: (m) => booksView(m, 'shared'),
    public: (m) => booksView(m, 'public'),
    upload: uploadView, deploy: deployView, users: usersView, account: accountView, ai: aiView,
    rooms: (m) => PE.roomsView(m),
    free: freeView,
    local: (m) => localView(m),
    read: (m) => PE.readView(m, location.hash.split('/')[1]),
  })[view](main);
}

// 로그인: Begent 계정(SSO). 로그인 뒤 돌아올 주소를 return 으로 넘긴다
function loginReturnPath() {
  const code = roomCodeOf();
  if (code) return location.pathname;
  const hash = location.hash;
  return !hash || hash === '#login' || hash === '#signup' || hash === '#sso-link' ? '/#books' : '/' + hash;
}

function loginView() {
  const err = h('p', { class: 'error' });
  const user = h('input', { type: 'text', name: 'username', autocomplete: 'username', required: true });
  const pw = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
  const btn = h('button', { type: 'submit', class: 'btn', text: '관리자 로그인' });
  const admin = h('form', {}, h('label', { class: 'field' }, '아이디', user), h('label', { class: 'field' }, '비밀번호', pw), err, btn);
  admin.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true;
    err.textContent = '';
    try {
      const r = await api('POST', '/api/login', { username: user.value, password: pw.value, client: 'web' });
      state.me = r.user;
      state.users = null;
      state.owner = '';
      if (roomCodeOf()) history.replaceState(null, '', location.pathname);
      else if (!location.hash || location.hash === '#public' || location.hash === '#login') location.hash = '#books';
      render();
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
      pw.select();
    }
  });
  return h('div', { class: 'login' }, h('div', { class: 'login-card' },
    h('div', { class: 'logo' }, h('img', { src: '/icon.png', alt: '' }), h('div', {}, h('h1', { text: '개인 ebook' }), h('p', { class: 'sub', text: '내 계정에 등록된 ebook 을 보고 받습니다' }))),
    h('a', { class: 'btn primary block', href: `/auth/sso/start?return=${encodeURIComponent(loginReturnPath())}`, text: 'Begent 계정으로 로그인' }),
    h('p', { class: 'muted center', text: '계정이 없으면 로그인 화면에서 바로 만들 수 있습니다. 예전에 개인 ebook 아이디로 쓰던 분은 로그인한 뒤 기존 계정을 연결하면 책과 공유가 그대로 이어집니다.' }),
    h('p', { class: 'center' }, h('a', { href: '/#public', text: '로그인하지 않고 공개 ebook 둘러보기 →' })),
    h('details', { class: 'admin-login' }, h('summary', { text: '관리자 비상 로그인' }), admin)));
}

// Begent 계정으로 처음 들어왔을 때: 기존 개인 ebook 계정 연결 또는 새로 시작
function ssoLinkView() {
  const box = h('div', { class: 'login-card' }, h('p', { class: 'loading', text: '불러오는 중…' }));
  (async () => {
    let p;
    try { p = await api('GET', '/api/auth/sso/pending'); } catch (e) {
      box.replaceChildren(h('h2', { text: '다시 로그인하세요' }), h('p', { class: 'error', text: e.message }),
        h('a', { class: 'btn primary block', href: '/auth/sso/start?return=%2F%23books', text: 'Begent 계정으로 로그인' }));
      return;
    }
    const err = h('p', { class: 'error' });
    const user = h('input', { type: 'text', name: 'username', autocomplete: 'username', required: true });
    const pw = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
    const linkBtn = h('button', { type: 'submit', class: 'btn primary', text: '기존 계정 연결' });
    const form = h('form', {}, h('label', { class: 'field' }, '개인 ebook 아이디', user), h('label', { class: 'field' }, '비밀번호', pw), err, linkBtn);
    const newBtn = h('button', { type: 'button', class: 'btn', text: '새로 시작하기' });
    const done = (r) => {
      state.me = r.user;
      state.users = null;
      state.owner = '';
      history.replaceState(null, '', r.returnTo && r.returnTo !== '/' ? r.returnTo : '/#books');
      render();
      toast(`${displayName(r.user)} 님, 환영합니다`);
    };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      linkBtn.disabled = true;
      try { done(await api('POST', '/api/auth/sso/link', { mode: 'existing', username: user.value.trim(), password: pw.value })); } catch (ex) {
        err.textContent = ex.message; linkBtn.disabled = false; pw.select();
      }
    });
    newBtn.addEventListener('click', async () => {
      if (!confirm('새 개인 ebook 계정을 만들까요?\n예전에 쓰던 개인 ebook 아이디가 있다면 "기존 계정 연결" 을 하세요. 새로 만들면 예전 책·공유와 이어지지 않습니다.')) return;
      newBtn.disabled = true;
      try { done(await api('POST', '/api/auth/sso/link', { mode: 'new' })); } catch (ex) { toast(ex.message, true); newBtn.disabled = false; }
    });
    box.replaceChildren(
      h('div', { class: 'logo' }, h('img', { src: '/icon.png', alt: '' }), h('div', {}, h('h1', { text: `${p.name || p.username} 님, 환영합니다` }), h('p', { class: 'sub', text: `Begent 계정 ${p.username}${p.email ? ` · ${p.email}` : ''}` }))),
      h('h3', { text: '개인 ebook 을 예전에 쓰셨나요?' }),
      h('p', { class: 'muted', text: '예전 아이디와 비밀번호를 한 번만 확인하면 그 계정의 책·공유·읽은 위치·코멘트가 Begent 계정과 연결됩니다. 다음부터는 Begent 계정으로만 로그인합니다.' }),
      form,
      h('hr'),
      h('h3', { text: '처음이라면' }),
      h('p', { class: 'muted', text: `새 개인 ebook 계정을 만듭니다. 아이디는 ${p.username || 'Begent 아이디'} 를 씁니다(이미 있으면 뒤에 숫자가 붙습니다).` }),
      newBtn);
  })();
  return h('div', { class: 'login' }, box);
}

function topBar(view) {
  const links = Object.entries(VIEWS)
    .filter(([k]) => !HIDDEN_VIEWS.includes(k))
    .filter(([k]) => (state.me ? k !== 'users' : ANON_VIEWS.includes(k)))
    .map(([k, label]) => h('a', { href: `/#${k}`, class: k === view ? 'active' : null, text: label }));
  const brand = h('a', { class: 'brand', href: state.me ? '/#books' : '/#public' }, h('img', { src: '/icon.png', alt: '' }), h('span', { text: '개인 ebook' }));
  if (!state.me) {
    return h('header', { class: 'top' }, brand, h('nav', {}, links),
      h('div', { class: 'user' }, installBtn(), h('button', { class: 'btn small primary', text: '로그인', onclick: () => { location.hash = roomCodeOf() ? '#login' : '#books'; } })));
  }
  return h('header', { class: 'top' },
    brand,
    h('nav', {}, links),
    h('div', { class: 'user' },
      installBtn(),
      h('a', { class: `name${view === 'account' ? ' active' : ''}`, href: '/#account', title: '내 정보', text: displayName(state.me) }),
      state.me.isAdmin && h('a', { class: `btn small${view === 'users' ? ' active' : ''}`, href: '/#users', title: '가입한 사용자 보기·계정 관리 (관리자)', text: '사용자 관리' }),
      h('a', { class: 'btn small', href: '/#account', text: '내 정보' }),
      h('button', { class: 'btn small', text: '로그아웃', onclick: logout })));
}

// PWA: 브라우저가 설치를 허락하면 "앱 설치" 버튼을 보인다 (PC·휴대폰에서 앱처럼 창으로 열림)
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; document.querySelectorAll('.install-btn').forEach((b) => { b.hidden = false; }); });
window.addEventListener('appinstalled', () => { installPrompt = null; document.querySelectorAll('.install-btn').forEach((b) => { b.hidden = true; }); });
function installBtn() {
  return h('button', {
    class: 'btn small install-btn', text: '앱 설치', hidden: !installPrompt, title: '이 사이트를 PC·휴대폰에 앱으로 설치합니다',
    onclick: async () => { if (!installPrompt) return; installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; render(); },
  });
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

async function logout() {
  let r = null;
  try { r = await api('POST', '/api/logout'); } catch { /* 무시 */ }
  state.me = null;
  if (r && r.redirect) { location.href = r.redirect; return; } // Begent 계정에서도 로그아웃
  history.replaceState(null, '', '/');
  render();
}

// ----- 내 정보: Begent 계정 -----
function accountView(main) {
  const me = state.me;
  main.append(h('div', { class: 'account' }, h('div', { class: 'panel form' },
    h('h3', { text: 'Begent 계정' }),
    h('p', { class: 'muted', text: '로그인은 Begent 통합 계정으로 합니다. 이름·이메일·비밀번호 변경과 Begent 계정 탈퇴는 Begent 계정 관리에서 합니다. 이름은 다음 로그인 때 이곳에도 반영되며, 공유·공개한 ebook 에 소유자로 보입니다.' }),
    h('label', { class: 'field' }, '개인 ebook 아이디 (공유할 때 다른 사람이 검색하는 이름)', h('input', { type: 'text', value: me.username, disabled: true })),
    h('label', { class: 'field' }, '이름', h('input', { type: 'text', value: me.name || '', disabled: true })),
    me.ssoLinked
      ? h('p', { text: '✓ Begent 계정과 연결되어 있습니다.' })
      : h('p', { class: 'notice', text: '이 계정은 아직 Begent 계정과 연결되지 않았습니다. 로그아웃한 뒤 "Begent 계정으로 로그인" → "기존 계정 연결" 을 하세요.' }),
    h('div', { class: 'btns' }, h('a', { class: 'btn primary', href: state.ssoAccountUrl, target: '_blank', rel: 'noopener', text: 'Begent 계정 관리' })))));
}

// ----- 내 ebook / 공유받은 ebook / 공개 ebook -----
async function booksView(main, scope) {
  const isAdmin = !!(state.me && state.me.isAdmin);
  const mine = scope === 'mine';
  const grid = h('div', { class: 'grid' });
  const count = h('span', { class: 'count' });
  const titleText = h('span', { text: VIEWS[mine ? 'books' : scope] });
  const search = h('input', { type: 'search', placeholder: '제목·저자 검색' });
  let ownerSel = null;
  if (isAdmin && mine) {
    ownerSel = h('select', { 'aria-label': '보기' }, h('option', { value: '', text: '내 ebook' }), h('option', { value: 'all', text: '모든 계정' }));
    loadUsers().then((users) => {
      for (const u of users) if (u.id !== state.me.id) ownerSel.append(h('option', { value: u.username, text: `${u.username} 의 ebook` }));
      ownerSel.value = state.owner;
    }).catch(() => {});
    ownerSel.addEventListener('change', () => { state.owner = ownerSel.value; load(); });
  }
  const intro = {
    shared: '다른 사람이 나에게 공유한 ebook 입니다.',
    public: '누구나 보고 받을 수 있게 공개된 ebook 입니다.',
  }[scope];
  main.append(
    h('div', { class: 'head' }, h('h2', {}, titleText, count), ownerSel, search, openLocalBtn(), state.me && h('a', { class: 'btn primary', href: '#upload', text: '+ 올리기' })),
    intro ? h('p', { class: 'muted intro', text: intro }) : '',
    grid);

  let books = [];
  const paint = () => {
    const k = search.value.trim().toLowerCase();
    const list = k ? books.filter((b) => `${b.title} ${b.author}`.toLowerCase().includes(k)) : books;
    count.textContent = `${list.length}권`;
    if (!books.length) {
      grid.replaceChildren(h('div', { class: 'empty' }, mine
        ? [h('p', { text: '아직 등록된 ebook 이 없습니다.' }),
          h('p', {}, h('a', { href: '#upload', text: '올리기' }), ' 에서 EPUB·PDF 를 올리거나, ', h('a', { href: '#deploy', text: '배포 방법' }), ' 을 보고 Claude 에서 바로 배포하세요.')]
        : h('p', { text: scope === 'shared' ? '나에게 공유된 ebook 이 없습니다.' : '공개된 ebook 이 없습니다.' })));
      grid.className = '';
      return;
    }
    grid.className = 'grid';
    grid.replaceChildren(...list.map((b) => bookCard(b, !mine || state.owner === 'all' || (state.owner && state.owner !== state.me.username))));
  };
  search.addEventListener('input', paint);

  async function load() {
    if (mine) titleText.textContent = !state.owner ? '내 ebook' : state.owner === 'all' ? '모든 계정의 ebook' : `${state.owner} 의 ebook`;
    grid.replaceChildren(h('p', { class: 'loading', text: '불러오는 중…' }));
    try {
      const url = !mine ? `/api/books?scope=${scope}` : state.owner ? `/api/books?owner=${encodeURIComponent(state.owner)}` : '/api/books';
      books = (await api('GET', url)).books;
      paint();
    } catch (e) {
      grid.replaceChildren(h('p', { class: 'error', text: e.message }));
    }
  }
  load();

  function bookCard(b, showOwner) {
    const cover = b.coverUrl
      ? h('img', { src: b.coverUrl, alt: '', loading: 'lazy' })
      : h('div', { class: 'ph' }, h('span', { text: b.title }));
    const pct = b.progress ? Math.round(b.progress.percent * 100) : null;
    const visText = b.visibility === 'users' && b.sharedWith ? `공유: ${b.sharedWith.join(', ')}` : VIS_LABEL[b.visibility];
    return h('article', { class: 'card' },
      h('div', { class: 'cover' }, cover, h('span', { class: 'fmt', text: b.format.toUpperCase() }),
        b.canEdit && h('span', { class: `vis vis-${b.visibility}`, text: VIS_LABEL[b.visibility] })),
      pct != null && h('div', { class: 'prog', title: `${pct}% 읽음 · ${fmtDateTime(b.progress.updatedAt)}${b.progress.device ? ` · ${b.progress.device}` : ''}` }, h('i', { style: `width:${pct}%` })),
      h('div', { class: 'info' },
        h('h3', { text: b.title, title: b.title }),
        h('p', { text: b.author || '저자 미상', title: b.author }),
        h('p', { text: `${fmtSize(b.size)} · ${fmtDate(b.createdAt)}` }),
        pct != null && h('p', { class: 'read', text: `${pct}% 읽음` }),
        showOwner && h('p', { class: 'owner', text: `소유자: ${ownerText(b)}` }),
        b.canEdit && b.visibility !== 'private' && h('p', { class: 'owner', text: visText, title: visText })),
      h('div', { class: 'actions' },
        state.me && h('a', { class: 'btn primary small', href: `/#read/${b.id}`, text: '읽기' }),
        h('a', { class: `btn small${state.me ? '' : ' primary'}`, href: b.fileUrl, download: b.fileName, text: '받기' }),
        b.mine && h('button', { class: 'btn small', text: '독서토론방 만들기', onclick: () => PE.createRoom(b.id) }),
        b.canEdit && h('button', { class: 'btn small', text: '공개 설정', onclick: () => editSharing(b) }),
        b.canEdit && h('button', { class: 'btn small', text: '수정', onclick: () => editBook(b) }),
        b.canEdit && h('button', { class: 'btn small danger', text: '삭제', onclick: () => removeBook(b) }),
        b.visibility === 'public' && h('button', { class: 'btn small', text: '링크 복사', onclick: () => copy(SITE + b.fileUrl) }),
        scope === 'shared' && h('button', { class: 'btn small', text: '목록에서 빼기', onclick: () => leave(b) })));
  }

  async function editSharing(b) {
    const v = await dialog(`공개 설정 — ${b.title}`, [
      {
        name: 'visibility', label: '누가 볼 수 있나요?', type: 'select', value: b.visibility, options: VIS_OPTIONS,
        onchange: (val, inputs) => { if (inputs.sharedWith) inputs.sharedWith.closest('.field').hidden = val !== 'users'; },
      },
      { name: 'sharedWith', label: '공유할 사용자 — 검색해서 고르세요', type: 'users', value: b.sharedWith || [] },
    ], '저장', '전체 공개는 로그인하지 않은 사람도 목록에서 보고 받을 수 있습니다.',
    (v) => (v.visibility === 'users' && !v.sharedWith.length ? '공유할 사용자를 검색해서 한 명 이상 고르세요' : ''));
    if (!v) return;
    try {
      await api('PUT', `/api/books/${b.id}/sharing`, { visibility: v.visibility, sharedWith: v.visibility === 'users' ? v.sharedWith : [] });
      toast(v.visibility === 'private' ? '비공개로 바꿨습니다' : v.visibility === 'public' ? '전체 공개했습니다' : '공유했습니다');
      load();
    } catch (e) { toast(e.message, true); }
  }

  async function leave(b) {
    if (!confirm(`"${b.title}" 을(를) 공유받은 목록에서 뺄까요?\n소유자가 다시 공유하면 돌아옵니다.`)) return;
    try {
      await api('DELETE', `/api/books/${b.id}/share`);
      toast('목록에서 뺐습니다');
      load();
    } catch (e) { toast(e.message, true); }
  }

  async function editBook(b) {
    const fields = [
      { name: 'title', label: '제목', value: b.title, required: true },
      { name: 'author', label: '저자', value: b.author },
    ];
    if (isAdmin) {
      const users = await loadUsers();
      fields.push({ name: 'owner', label: '소유자', type: 'select', value: b.owner, options: users.map((u) => u.username) });
    }
    const v = await dialog('ebook 정보 수정', fields, '저장');
    if (!v) return;
    try {
      await api('PATCH', `/api/books/${b.id}`, v);
      toast('저장했습니다');
      load();
    } catch (e) { toast(e.message, true); }
  }

  async function removeBook(b) {
    if (!confirm(`"${b.title}" 을(를) 삭제할까요?\n서버에서 파일이 지워지며 되돌릴 수 없습니다.`)) return;
    try {
      await api('DELETE', `/api/books/${b.id}`);
      toast('삭제했습니다');
      load();
    } catch (e) { toast(e.message, true); }
  }
}

// ----- 무료 ebook (Project Gutenberg) -----
const FREE_LANGS = [['en', '영어'], ['', '모든 언어'], ['ko', '한국어'], ['fr', '프랑스어'], ['de', '독일어'], ['es', '스페인어'], ['it', '이탈리아어'], ['ja', '일본어'], ['zh', '중국어'], ['pt', '포르투갈어'], ['nl', '네덜란드어'], ['ru', '러시아어']];
const freeState = { q: '', lang: localStorage.getItem('pe.freeLang') ?? 'en', added: new Map() };

function freeView(main) {
  const input = h('input', { type: 'search', placeholder: '제목·저자 검색 (영어로)', value: freeState.q, 'aria-label': '검색어' });
  const lang = h('select', { 'aria-label': '언어' }, FREE_LANGS.map(([v, label]) => h('option', { value: v, text: label })));
  lang.value = freeState.lang;
  const grid = h('div', { class: 'grid' });
  const more = h('button', { class: 'btn', text: '더 보기', hidden: true });
  const form = h('form', { class: 'free-search' }, input, lang, h('button', { type: 'submit', class: 'btn primary', text: '검색' }));
  main.append(
    h('div', { class: 'head' }, h('h2', {}, h('span', { text: '무료 ebook' })), openLocalBtn()),
    h('p', { class: 'muted intro' }, 'Project Gutenberg 의 저작권이 끝난 책입니다. ',
      state.me ? '"내 ebook 에 담기" 를 누르면 내 계정에 들어가 PC·휴대폰 어디서나 이어 읽을 수 있습니다.'
        : h('span', {}, h('a', { href: '#login', text: '로그인' }), ' 하면 내 ebook 에 담아 PC·휴대폰에서 이어 읽을 수 있습니다.')),
    form, grid, h('div', { class: 'center more' }, more));

  let next = null;
  let seq = 0;
  async function load(start) {
    const my = ++seq;
    if (start === 1) grid.replaceChildren(h('p', { class: 'loading', text: '불러오는 중…' }));
    more.disabled = true;
    try {
      const p = new URLSearchParams({ q: freeState.q, lang: freeState.lang, start: String(start) });
      const r = await api('GET', `/api/free/search?${p}`);
      if (my !== seq) return;
      if (start === 1) grid.replaceChildren();
      if (start === 1 && !r.books.length) grid.replaceChildren(h('div', { class: 'empty' }, h('p', { text: '찾는 책이 없습니다. 영어 제목이나 저자 이름으로 찾아 보세요.' })));
      grid.append(...r.books.map(freeCard));
      next = r.next;
      more.hidden = !next;
    } catch (e) {
      if (my !== seq) return;
      if (start === 1) grid.replaceChildren(h('p', { class: 'error', text: e.message }));
      else toast(e.message, true);
    }
    more.disabled = false;
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); freeState.q = input.value.trim(); load(1); });
  lang.addEventListener('change', () => { freeState.lang = lang.value; localStorage.setItem('pe.freeLang', lang.value); load(1); });
  more.addEventListener('click', () => next && load(next));
  load(1);
}

function freeCard(b) {
  const cover = h('img', { src: `/api/free/${b.id}/cover`, alt: '', loading: 'lazy' });
  const ph = h('div', { class: 'ph', hidden: true }, h('span', { text: b.title }));
  cover.addEventListener('error', () => { cover.remove(); ph.hidden = false; });
  const acts = h('div', { class: 'actions' });
  const paint = () => {
    const mine = freeState.added.get(b.id);
    if (mine) {
      acts.replaceChildren(
        h('a', { class: 'btn primary small', href: `/#read/${mine.id}`, text: '읽기' }),
        h('a', { class: 'btn small', href: mine.fileUrl, download: mine.fileName, text: 'EPUB 받기' }),
        h('button', { class: 'btn small', text: '독서토론방 만들기', onclick: () => PE.createRoom(mine.id) }));
      return;
    }
    const add = h('button', { class: `btn small${state.me ? ' primary' : ''}`, text: '내 ebook 에 담기' });
    add.addEventListener('click', async () => {
      if (!state.me) { location.hash = '#login'; return; }
      add.disabled = true;
      add.textContent = '받는 중…';
      try {
        const r = await api('POST', `/api/free/${b.id}/add`);
        freeState.added.set(b.id, r.book);
        toast(r.duplicate ? '이미 내 ebook 에 있는 책입니다' : `'${r.book.title.slice(0, 30)}' 을(를) 내 ebook 에 담았습니다`);
        paint();
      } catch (e) {
        toast(e.message, true);
        add.disabled = false;
        add.textContent = '내 ebook 에 담기';
      }
    });
    acts.replaceChildren(add, h('a', { class: 'btn small', href: `https://www.gutenberg.org/ebooks/${b.id}`, target: '_blank', rel: 'noopener', text: '소개' }));
  };
  paint();
  return h('article', { class: 'card' },
    h('div', { class: 'cover' }, cover, ph, h('span', { class: 'fmt', text: 'EPUB' })),
    h('div', { class: 'info' }, h('h3', { text: b.title, title: b.title }), h('p', { text: b.author || '저자 미상', title: b.author })),
    acts);
}

// ----- PC 파일 열기: 서버에 올리지 않고 이 브라우저에서 바로 읽는다 -----
const localState = { file: null };
const BOOK_ACCEPT = '.epub,.pdf,application/epub+zip,application/pdf';

function pickLocalFile() {
  const inp = h('input', { type: 'file', accept: BOOK_ACCEPT, hidden: true });
  inp.addEventListener('change', () => { if (inp.files[0]) openLocalFile(inp.files[0]); inp.remove(); });
  document.body.append(inp);
  inp.click();
}

function openLocalBtn() {
  return h('button', { class: 'btn', text: 'PC 파일 열기', title: '내 PC 의 EPUB·PDF 를 올리지 않고 바로 읽습니다', onclick: pickLocalFile });
}

function openLocalFile(file) {
  if (!/\.(epub|pdf)$/i.test(file.name)) { toast('EPUB 또는 PDF 파일만 열 수 있습니다', true); return; }
  localState.file = file;
  if (location.hash === '#local') render();
  else location.hash = '#local';
}

function localView(main) {
  if (!localState.file) {
    main.append(h('div', { class: 'drop-card' },
      h('h2', { text: 'PC 파일 열기' }),
      h('p', { class: 'muted', text: '내 PC 에 있는 EPUB·PDF 를 서버에 올리지 않고 이 브라우저에서 바로 읽습니다. 파일을 이 창에 끌어다 놓아도 됩니다.' }),
      h('p', { class: 'muted', text: '앱으로 설치하면 탐색기에서 .epub·.pdf 파일을 "연결 프로그램 → 개인 ebook" 으로 열 수 있습니다.' }),
      h('button', { class: 'btn primary', text: '파일 고르기', onclick: pickLocalFile })));
    return;
  }
  PE.readLocal(main, localState.file);
}

// 창에 파일을 끌어다 놓으면 바로 연다
window.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
window.addEventListener('drop', (e) => {
  const file = e.dataTransfer && e.dataTransfer.files[0];
  if (!file || roomCodeOf()) return;
  e.preventDefault();
  openLocalFile(file);
});
// 설치한 앱(PWA)에 파일을 연결해 열었을 때 (manifest 의 file_handlers)
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    if (!params.files || !params.files.length) return;
    try { openLocalFile(await params.files[0].getFile()); } catch (e) { toast(e.message, true); }
  });
}

// ----- 올리기 -----
function uploadView(main) {
  const isAdmin = state.me.isAdmin;
  const input = h('input', { type: 'file', accept: '.epub,.pdf,application/epub+zip,application/pdf', multiple: true, class: 'hidden' });
  const drop = h('label', { class: 'drop' }, input,
    h('strong', { text: 'EPUB·PDF 파일을 끌어다 놓거나 눌러서 고르세요' }),
    h('span', { text: '여러 파일을 한 번에 올릴 수 있습니다. 제목·저자·표지는 EPUB 에서 자동으로 읽습니다.' }));
  const ownerSel = isAdmin ? h('select', { name: 'owner' }) : null;
  const title = h('input', { type: 'text', placeholder: '비우면 파일에서 읽음' });
  const author = h('input', { type: 'text', placeholder: '비우면 파일에서 읽음' });
  const queue = h('div', { class: 'queue' });
  const visSel = h('select', {}, VIS_OPTIONS.map((o) => h('option', { value: o.value, text: o.label })));
  const sharePick = userPicker([]);
  const shareField = h('div', { class: 'field', hidden: true }, h('span', { text: '공유할 사용자 — 검색해서 고르세요' }), sharePick);
  visSel.addEventListener('change', () => { shareField.hidden = visSel.value !== 'users'; });

  if (isAdmin) {
    loadUsers().then((users) => {
      ownerSel.replaceChildren(...users.map((u) => h('option', { value: u.username, text: u.username + (u.id === state.me.id ? ' (나)' : ''), selected: u.id === state.me.id })));
    }).catch((e) => toast(e.message, true));
  }

  main.append(
    h('div', { class: 'head' }, h('h2', { text: 'ebook 올리기' })),
    h('div', { class: 'panel' },
      h('div', { class: 'row' },
        isAdmin && h('label', { class: 'field' }, '누구의 ebook 으로 등록할까요?', ownerSel),
        h('label', { class: 'field' }, '제목 (파일 하나일 때만)', title),
        h('label', { class: 'field' }, '저자 (파일 하나일 때만)', author)),
      h('div', { class: 'row' }, h('label', { class: 'field' }, '공개 범위', visSel)),
      shareField,
      h('div', { class: 'muted', text: '같은 계정에 똑같은 파일을 다시 올리면 새로 만들지 않고 기존 것을 그대로 둡니다. 공개 범위는 나중에 "공개 설정" 에서 바꿀 수 있습니다.' }),
      h('p', { class: 'notice', text: '직접 만든 ebook 을 "특정 사용자" 나 "전체 공개" 로 올리면 저작권법 위반이 될 수 있습니다. 저작권이 있는 책은 비공개로 두세요.' })),
    drop, queue, makeEbookGuide());

  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
  drop.addEventListener('drop', (e) => { e.preventDefault(); start([...e.dataTransfer.files]); });
  input.addEventListener('change', () => { start([...input.files]); input.value = ''; });

  async function start(files) {
    files = files.filter((f) => /\.(epub|pdf)$/i.test(f.name));
    if (!files.length) return toast('EPUB 또는 PDF 파일만 올릴 수 있습니다', true);
    if (visSel.value === 'users' && !sharePick.value.length) return toast('공유할 사용자를 검색해서 한 명 이상 고르세요', true);
    const single = files.length === 1;
    for (const f of files) {
      const bar = h('i');
      const st = h('span', { class: 'st', text: '대기 중' });
      const item = h('div', { class: 'qitem' }, h('span', { text: f.name }), st, h('div', { class: 'bar' }, bar));
      queue.prepend(item);
      const params = { name: f.name };
      if (isAdmin && ownerSel.value) params.owner = ownerSel.value;
      if (single && title.value.trim()) params.title = title.value.trim();
      if (single && author.value.trim()) params.author = author.value.trim();
      if (visSel.value !== 'private') params.visibility = visSel.value;
      if (visSel.value === 'users') params.share = sharePick.value.join(',');
      try {
        st.textContent = '올리는 중…';
        const r = await uploadFile(f, params, (p) => { bar.style.width = `${Math.round(p * 100)}%`; st.textContent = `${Math.round(p * 100)}%`; });
        bar.style.width = '100%';
        item.classList.add('done');
        st.textContent = r.duplicate ? `이미 있음: ${r.book.title}` : `완료: ${r.book.title}`;
      } catch (e) {
        item.classList.add('err');
        bar.style.width = '100%';
        st.textContent = e.message;
      }
    }
    title.value = '';
    author.value = '';
  }
}

// 종이책으로 ebook 만드는 방법과 저작권 안내 (안드로이드 앱의 EbookGuide.kt 와 같은 내용)
function makeEbookGuide() {
  return h('div', { class: 'panel' },
    h('h3', { text: '종이책으로 ebook 만드는 방법' }),
    h('ol', {},
      h('li', { text: '밝은 곳에서 책을 펼쳐 놓고 휴대폰으로 동영상 촬영을 시작합니다.' }),
      h('li', { text: '한 페이지씩 천천히 넘기면서, 페이지마다 1~2초씩 글자가 흔들리지 않고 또렷하게 보이도록 찍습니다.' }),
      h('li', { text: '찍은 동영상 파일을 PC 로 옮깁니다 (예: D:\\책\\책제목.mp4).' }),
      h('li', {}, 'PC 의 ', h('a', { href: 'https://claude.ai/download', target: '_blank', rel: 'noopener', text: 'Claude Desktop' }),
        ' 에서 파일 위치를 알려 주고 "D:\\책\\책제목.mp4 는 책을 한 페이지씩 넘기며 찍은 동영상이야. 이 파일로 EPUB ebook 을 만들어 줘" 라고 요청합니다. Claude 가 동영상에서 페이지를 뽑아 글자를 읽고 EPUB 파일을 만들어 줍니다. Gemini 를 쓴다면 ',
        h('a', { href: 'https://antigravity.google', target: '_blank', rel: 'noopener', text: 'Antigravity' }), ' 에서 같은 방법으로 할 수 있습니다.'),
      h('li', { text: '만들어진 EPUB 파일을 위의 올리기 칸에 올리면 됩니다.' })),
    h('h3', { text: '저작권 안내' }),
    h('ul', {},
      h('li', { text: '내가 가진 책을 나 혼자 읽으려고 ebook 으로 만드는 것은 개인적 이용이라 문제가 되지 않습니다.' }),
      h('li', { text: '만든 ebook 을 다른 사람에게 보내거나, "특정 사용자" 공유·"전체 공개" 로 올리면 저작권법 위반이 될 수 있습니다.' }),
      h('li', { text: '독서토론방을 만들면 참가자가 그 ebook 을 받을 수 있습니다. 책을 구매하지 않은 사람이 ebook 을 받으면 저작권법 위반이 될 수 있으니, 참가자는 각자 책을 구매한 뒤 받도록 안내하세요.' })));
}

function uploadFile(file, params, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/books?${new URLSearchParams(params)}`);
    x.setRequestHeader('x-requested-with', 'pe');
    x.setRequestHeader('content-type', 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onload = () => {
      let d = null;
      try { d = JSON.parse(x.responseText); } catch { /* 무시 */ }
      if (x.status === 401) { state.me = null; render(); }
      if (x.status >= 200 && x.status < 300) resolve(d);
      else reject(new Error((d && d.error) || `오류가 났습니다 (${x.status})`));
    };
    x.onerror = () => reject(new Error('네트워크 오류'));
    x.send(file);
  });
}

// ----- AI 연결: 커넥터 방식(내 Claude·ChatGPT·Gemini 구독) + API 키 방식(내 키로 바로) -----
function aiView(main) {
  const { AIS, API_AIS, aiConf } = PEAI;
  const url = `${SITE}/mcp`;
  const list = h('div');
  const aisBox = h('div', { class: 'ai-list' });
  const apiBox = h('div', { class: 'ai-list' });
  const agentPanel = h('div', { class: 'panel' });
  let connected = aiConf.connected;
  main.append(
    h('div', { class: 'head' }, h('h2', { text: 'AI 연결 — AI 와 책 이야기하기' })),
    h('div', { class: 'panel' },
      h('p', { text: '읽다가 문단을 누르고 "AI 에게 묻기" 를 고르면 AI 와 그 부분을 이야기할 수 있습니다. 두 가지 방법이 있고, 둘 다 켜 두면 물을 때마다 고를 수 있습니다.' }),
      h('ul', {},
        h('li', {}, h('strong', { text: '커넥터 (추천, 추가 요금 없음)' }), ' — 내 Claude·ChatGPT·Gemini 에 이 사이트를 한 번 연결해 두면, 그 AI 가 내 책 본문·읽은 위치·코멘트를 직접 읽고 대화합니다. 휴대폰 앱에서 "지금 읽는 부분 얘기하자" 라고만 해도 됩니다.'),
        h('li', {}, h('strong', { text: 'API 키 (선택)' }), ' — Claude·GPT·Gemini API 키를 넣으면 이 화면을 떠나지 않고 바로 답을 받습니다. 사용한 만큼 그 회사에 요금이 나옵니다.')),
      h('h3', { class: 'mt', text: '커넥터 주소' }),
      h('div', { class: 'row' }, h('code', { class: 'ai-url', text: url }), h('button', { class: 'btn', text: '복사', onclick: () => copy(url) }))),
    h('div', { class: 'panel' },
      h('h3', { text: '쓰는 AI (커넥터)' }),
      h('p', { class: 'muted', text: '켠 AI 가 "AI 에게 묻기" 목록에 나옵니다. 커넥터를 연결하면 자동으로 켜집니다. 연결 방법은 각 AI 를 펼쳐 보세요.' }),
      aisBox),
    agentPanel,
    h('div', { class: 'panel' },
      h('h3', { text: 'AI API 키 (선택)' }),
      h('p', { class: 'muted', text: window.PEApp ? '키는 이 휴대폰(앱)에만 저장되고 서버로 보내지 않습니다. 앱의 책 읽기 화면 "AI 에게 묻기" 에서도 씁니다.' : '키는 이 기기(브라우저)에만 저장되고 서버로 보내지 않습니다. 기기마다 따로 넣어야 합니다.' }),
      apiBox),
    h('div', { class: 'panel' },
      h('h3', { text: '커넥터로 이렇게 말해 보세요' }),
      h('ul', {},
        h('li', { text: '"지금 읽는 책, 읽은 데까지 줄거리 정리해 줘"' }),
        h('li', { text: '"방금 읽은 장면에서 주인공은 왜 그렇게 행동했을까? 같이 토론하자"' }),
        h('li', { text: '"토론방 사람들 코멘트 보고 의견이 어떻게 갈리는지 알려 줘"' }),
        h('li', { text: '"우리가 이야기한 내용 정리해서 이 문단에 코멘트로 남겨 줘" (나만 보기, 원하면 토론방에 공유) — 남긴 코멘트는 열어 둔 책 화면에 바로 나타납니다' })),
      h('p', { class: 'muted', text: 'AI 가 읽을 수 있는 것: 내 책·공유받은 책·참가한 토론방 책의 본문(EPUB), 읽은 위치, 내 코멘트와 참가한 토론방의 코멘트·내 책갈피. 책을 지우거나 공유를 바꾸는 일은 할 수 없습니다. PDF 는 본문 글자를 꺼낼 수 없습니다.' })),
    h('div', { class: 'panel' },
      h('h3', { text: '연결된 AI' }),
      list));

  function drawAis() {
    const on = aiConf.enabled;
    aisBox.replaceChildren(...Object.entries(AIS).map(([k, a]) => {
      const box = h('input', { type: 'checkbox', checked: on.includes(k) });
      box.addEventListener('change', () => {
        const next = box.checked ? [...aiConf.enabled, k] : aiConf.enabled.filter((x) => x !== k);
        if (!next.length) { box.checked = true; toast('AI 를 하나는 켜 두어야 합니다', true); return; }
        aiConf.enabled = next;
      });
      const isOn = connected.includes(k);
      return h('details', { class: 'ai-item' },
        h('summary', {},
          h('label', { class: 'check', onclick: (e) => e.stopPropagation() }, box, ` ${a.icon} ${a.name}`),
          h('span', { class: `tag${isOn ? ' on' : ''}`, text: isOn ? '커넥터 연결됨' : '연결 안 됨' })),
        h('p', { text: a.summary }),
        h('ol', {}, a.steps.map((t) => h('li', { text: t }))),
        a.limits.length ? h('ul', { class: 'muted' }, a.limits.map((t) => h('li', { text: t }))) : '',
        a.verified ? '' : h('p', { class: 'muted', text: '※ 이 AI 의 커넥터 연결은 아직 직접 확인하지 않았습니다. 안 되면 알려 주세요.' }),
        h('div', { class: 'btns left' },
          h('a', { class: 'btn small', href: a.setupUrl, target: '_blank', rel: 'noopener', text: `${a.name} 커넥터 설정 열기` }),
          h('button', { class: 'btn small', text: '커넥터 주소 복사', onclick: () => copy(url) })));
    }));
  }

  function drawApis() {
    apiBox.replaceChildren(...Object.entries(API_AIS).map(([p, a]) => {
      const has = !!aiConf.keyOf(p);
      const key = h('input', { type: 'password', autocomplete: 'off', placeholder: has ? '저장된 키 있음 (바꾸려면 새로 입력)' : a.keyHint, spellcheck: 'false' });
      const model = h('select', {}, a.models.map(([id, label, price]) => h('option', { value: id, text: `${label} (${price})`, selected: id === aiConf.modelOf(p) })));
      const cost = h('p', { class: 'muted' });
      const drawCost = () => { cost.textContent = `질문 한 번에 ${a.cost[model.value] || '조금'} 정도 (본문 양에 따라 다름). 가격은 토큰 100만 개당 입력 / 출력.`; };
      model.addEventListener('change', () => { aiConf.setModel(p, model.value); drawCost(); });
      drawCost();
      return h('details', { class: 'ai-item' },
        h('summary', {}, h('span', { text: `${a.icon} ${a.name}` }), h('span', { class: `tag${has ? ' on' : ''}`, text: has ? '키 있음' : '키 없음' })),
        h('label', { class: 'field' }, `${a.vendor} API 키`, key),
        h('label', { class: 'field' }, '모델', model),
        cost,
        h('div', { class: 'btns left' },
          h('button', { class: 'btn small primary', text: '저장', onclick: () => {
            if (!key.value.trim() && !has) return toast('키를 넣으세요', true);
            if (key.value.trim()) aiConf.setKey(p, key.value);
            aiConf.setModel(p, model.value);
            toast(`${a.name} API 를 저장했습니다 (이 기기에만)`);
            drawApis();
          } }),
          has && h('button', { class: 'btn small danger', text: '키 지우기', onclick: () => { aiConf.setKey(p, ''); toast('지웠습니다'); drawApis(); } }),
          h('a', { class: 'btn small', href: a.keyUrl, target: '_blank', rel: 'noopener', text: '키 받기' })),
        h('p', { class: 'muted', text: `사용한 만큼 ${a.vendor} 에 요금이 나옵니다. 키를 남과 나누지 마세요.` }));
    }));
  }

  async function load() {
    try {
      const r = await PEAI.refreshConnected();
      connected = r.connected;
      drawAis();
      const grants = r.grants;
      if (!grants.length) return list.replaceChildren(h('p', { class: 'muted', text: '연결된 AI 가 없습니다.' }));
      list.replaceChildren(h('table', {},
        h('thead', {}, h('tr', {}, h('th', { text: '앱' }), h('th', { text: '연결한 때' }), h('th', { text: '마지막 사용' }), h('th'))),
        h('tbody', {}, grants.map((c) => h('tr', {},
          h('td', { text: c.ai ? `${AIS[c.ai].icon} ${c.name}` : c.name }), h('td', { text: fmtDateTime(c.createdAt) }), h('td', { text: fmtDateTime(c.lastUsed) }),
          h('td', {}, h('div', { class: 'btns' }, h('button', {
            class: 'btn small danger', text: '연결 끊기',
            onclick: async () => {
              if (!confirm(`"${c.name}" 연결을 끊을까요? 그 AI 는 더 이상 내 책을 읽을 수 없습니다.`)) return;
              try { await api('DELETE', `/api/ai/grants/${c.id}`); toast('연결을 끊었습니다'); load(); } catch (e) { toast(e.message, true); }
            },
          }))))))));
    } catch (e) { list.replaceChildren(h('p', { class: 'error', text: e.message })); }
  }
  drawAis();
  drawApis();
  load();
  loadAgent();

  // ----- AI 커넥터 계정: 비우면 내 계정으로, 지정하면 그 계정으로 연결된 AI 가 내 아이디로 나를 대신한다 -----
  async function loadAgent() {
    let info;
    try { info = await api('GET', '/api/me/claude'); } catch (e) { return agentPanel.replaceChildren(h('p', { class: 'error', text: e.message })); }
    paintAgent(info);
  }
  async function saveAgent(username) {
    try { paintAgent(await api('PUT', '/api/me/claude', { username })); toast(username ? 'AI 커넥터 계정을 지정했습니다' : '지정을 풀었습니다'); } catch (e) { toast(e.message, true); }
  }
  function paintAgent({ me, agent, managed }) {
    PEAI.aiConf.forUser = agent ? me.username : ''; // "AI 에게 묻기" 요청 글 끝에 내 아이디를 붙인다
    const say = `내 개인 ebook 아이디는 ${me.username} 이야. 개인 ebook 커넥터를 쓸 때 이 아이디로 해 줘.`;
    const label = (u) => `${u.name ? `${u.name} ` : ''}(${u.username})`;
    const picker = userPicker([], { single: true });
    const kids = [
      h('h3', { text: 'AI 커넥터 계정 (선택)' }),
      h('p', { class: 'muted', text: '비워 두면 AI 커넥터에 내 계정으로 로그인해서 씁니다. 다른 계정(예: 가족·팀이 함께 쓰는 Claude·ChatGPT·Gemini 에 연결된 계정)을 적으면, 그 AI 에게 내 아이디를 알려 주는 것만으로 AI 가 내 책을 읽고 내 이름으로 코멘트를 남길 수 있습니다.' }),
    ];
    if (agent) {
      kids.push(
        h('p', {}, '지정한 계정: ', h('strong', { text: label(agent) })),
        h('p', { text: `"AI 에게 묻기" 로 보내는 글에는 내 아이디(${me.username})가 자동으로 붙습니다. AI 와 직접 대화할 때는 아래처럼 먼저 말하세요.` }),
        h('div', { class: 'row' }, h('code', { class: 'ai-url', text: say }), h('button', { class: 'btn', text: '복사', onclick: () => copy(say) })),
        h('p', { class: 'muted', text: 'AI 의 개인 설정(예: Claude 의 "맞춤 설정 → 개인 선호")이나 프로젝트 지침에 넣어 두면 매번 말하지 않아도 됩니다. 단, 같은 AI 를 함께 쓰는 사람은 각자 자기 아이디를 말해야 합니다.' }));
    } else {
      kids.push(h('p', {}, '지정한 계정: ', h('strong', { text: '없음 — 내 계정으로 연결해서 씁니다' })));
    }
    kids.push(
      h('div', { class: 'field mt' }, h('span', { text: agent ? '다른 계정으로 바꾸기' : '계정 지정하기' }), picker),
      h('div', { class: 'row' },
        h('button', {
          class: 'btn primary', text: '지정',
          onclick: () => {
            const [name] = picker.value;
            if (!name) return toast('계정을 검색해서 고르세요', true);
            if (!confirm(`"${name}" 계정을 AI 커넥터 계정으로 지정할까요?\n\n그 계정으로 연결된 AI 는 내 아이디만 알면 내 책·공유받은 책·참가한 토론방 책의 본문, 읽은 위치, 내 코멘트(나만 보기 포함)·책갈피를 읽고 내 이름으로 코멘트를 남길 수 있습니다. 믿을 수 있는 계정만 지정하세요.`)) return;
            saveAgent(name);
          },
        }),
        agent && h('button', { class: 'btn', text: '지정 풀기', onclick: () => { if (confirm('지정을 풀까요? 그 계정의 AI 는 더 이상 나를 대신할 수 없습니다.')) saveAgent(''); } })));
    if (managed.length) {
      kids.push(
        h('h3', { class: 'mt', text: `나를 AI 커넥터 계정으로 지정한 사용자 (${managed.length}명)` }),
        h('p', { class: 'muted', text: '내 계정으로 연결한 AI 에게 이 사람들이 자기 아이디를 알려 주면, AI 가 그 사람의 책으로 처리합니다. 맡고 싶지 않으면 빼세요.' }),
        h('table', {},
          h('thead', {}, h('tr', {}, h('th', { text: '아이디' }), h('th', { text: '이름' }), h('th'))),
          h('tbody', {}, managed.map((u) => h('tr', {},
            h('td', { text: u.username }), h('td', { text: u.name }),
            h('td', {}, h('div', { class: 'btns' }, h('button', {
              class: 'btn small danger', text: '빼기',
              onclick: async () => {
                if (!confirm(`${label(u)} 을(를) 뺄까요? 내 AI 커넥터로 그 사람을 대신할 수 없게 됩니다.`)) return;
                try { paintAgent(await api('DELETE', `/api/me/claude/managed/${encodeURIComponent(u.username)}`)); toast('뺐습니다'); } catch (e) { toast(e.message, true); }
              },
            }))))))));
    }
    agentPanel.replaceChildren(...kids.filter(Boolean));
  }
}

// ----- 배포 방법 -----
function deployView(main) {
  const tokenList = h('div');
  const newBox = h('div');
  const nameInput = h('input', { type: 'text', value: 'Claude', placeholder: '토큰 이름 (예: 내 노트북 Claude)' });

  main.append(
    h('div', { class: 'head' }, h('h2', { text: '개인 ebook 등록·배포 방법' })),
    h('div', { class: 'panel' },
      h('h3', { text: '1. 웹에서 올리기' }),
      h('p', {}, h('a', { href: '#upload', text: '올리기' }), ' 화면에 EPUB·PDF 파일을 끌어다 놓으면 이 계정의 개인 ebook 으로 등록됩니다.')),
    h('div', { class: 'panel' },
      h('h3', { text: '2. 이북 리더 앱에서 보기' }),
      h('ol', {},
        h('li', { text: '이북 리더 앱 아래의 "개인 ebook" 탭을 누릅니다.' }),
        h('li', { text: '이 사이트와 같은 아이디·비밀번호로 로그인합니다.' }),
        h('li', { text: '목록에서 "받기" 를 누르면 내 서재에 들어가고 바로 읽을 수 있습니다.' }),
        h('li', { text: '앱에서 휴대폰의 EPUB·PDF 를 바로 올릴 수도 있습니다 (개인 ebook 탭의 + 버튼, 또는 내 서재에서 책을 길게 누르기).' }),
        h('li', { text: '읽은 위치는 서버에도 저장되어, 다른 기기에서 같은 계정으로 열면 이어서 읽습니다.' }))),
    h('div', { class: 'panel' },
      h('h3', { text: '공개 설정' }),
      h('ul', {},
        h('li', {}, h('strong', { text: '비공개' }), ' — 나만 봅니다 (기본).'),
        h('li', {}, h('strong', { text: '특정 사용자' }), ' — 검색해서 고른 사용자에게 "공유받은 ebook" 으로 보입니다.'),
        h('li', {}, h('strong', { text: '전체 공개' }), ' — "공개 ebook" 에 올라가 로그인하지 않은 사람도 보고 받을 수 있습니다.')),
      h('p', { class: 'muted', text: '읽은 위치는 공유한 책이라도 사람마다 따로 저장됩니다.' })),
    h('div', { class: 'panel' },
      h('h3', { text: '3. Claude Code·Claude Desktop 에서 배포하기' }),
      h('p', { text: 'API 토큰을 만들어 PC 에 설정해 두면, Claude 에게 "이 ebook 을 개인 ebook 으로 배포해줘" 라고 말하는 것만으로 이 사이트에 올라갑니다.' }),
      h('ol', {},
        h('li', { text: '아래에서 API 토큰을 만듭니다. 토큰은 만들 때 한 번만 보입니다.' }),
        h('li', {}, 'PC 의 ', h('code', { text: '%USERPROFILE%\\.begent-privateebook\\config.json' }), ' 에 아래처럼 저장합니다.'),
        h('li', { text: 'Claude 에게 파일 경로와 함께 "개인 ebook 으로 배포해줘" 라고 말합니다.' })),
      h('pre', { text: `{\n  "url": "${SITE}",\n  "token": "pet_..."\n}` }),
      h('p', { class: 'muted', text: '직접 올릴 때는 이렇게 할 수도 있습니다:' }),
      h('pre', { text: `curl -H "Authorization: Bearer pet_..." \\\n  --data-binary @book.epub \\\n  "${SITE}/api/books?name=book.epub&visibility=users&share=alice,bob"` }),
      h('p', { class: 'muted', text: 'visibility 는 private(기본)·users·public 중 하나이고, users 일 때 share 에 아이디를 쉼표로 적습니다.' }),
      h('div', { class: 'row' }, h('label', { class: 'field' }, '새 토큰 이름', nameInput),
        h('button', { class: 'btn primary', text: 'API 토큰 만들기', onclick: createToken })),
      newBox,
      h('h3', { class: 'mt', text: '내 API 토큰' }),
      tokenList));

  async function createToken() {
    try {
      const r = await api('POST', '/api/tokens', { name: nameInput.value });
      const cfg = JSON.stringify({ url: SITE, token: r.token }, null, 2);
      newBox.replaceChildren(h('div', { class: 'tokenbox' },
        h('strong', { text: '새 토큰을 만들었습니다. 지금 복사해 두세요. 다시 볼 수 없습니다.' }),
        h('code', { text: r.token }),
        h('pre', { text: cfg }),
        h('div', { class: 'row' },
          h('button', { class: 'btn', text: '토큰 복사', onclick: () => copy(r.token) }),
          h('button', { class: 'btn', text: 'config.json 내용 복사', onclick: () => copy(cfg) }))));
      loadTokens();
    } catch (e) { toast(e.message, true); }
  }

  async function loadTokens() {
    try {
      const { tokens } = await api('GET', '/api/tokens');
      if (!tokens.length) return tokenList.replaceChildren(h('p', { class: 'muted', text: '만든 토큰이 없습니다.' }));
      tokenList.replaceChildren(h('table', {},
        h('thead', {}, h('tr', {}, h('th', { text: '이름' }), h('th', { text: '만든 때' }), h('th', { text: '마지막 사용' }), h('th'))),
        h('tbody', {}, tokens.map((t) => h('tr', {},
          h('td', { text: t.name }), h('td', { text: fmtDateTime(t.createdAt) }), h('td', { text: fmtDateTime(t.lastUsed) }),
          h('td', {}, h('div', { class: 'btns' }, h('button', {
            class: 'btn small danger', text: '폐기',
            onclick: async () => {
              if (!confirm(`"${t.name}" 토큰을 폐기할까요? 이 토큰을 쓰는 Claude 설정은 더 이상 올릴 수 없습니다.`)) return;
              try { await api('DELETE', `/api/tokens/${t.id}`); toast('폐기했습니다'); loadTokens(); } catch (e) { toast(e.message, true); }
            },
          }))))))));
    } catch (e) { tokenList.replaceChildren(h('p', { class: 'error', text: e.message })); }
  }
  loadTokens();
}

// ----- 사용자 관리 (관리자) -----
function usersView(main) {
  const body = h('tbody');
  const filter = h('input', { type: 'search', placeholder: '아이디·이름으로 찾기', autocomplete: 'off' });
  const count = h('span', { class: 'muted' });
  let all = [];
  filter.addEventListener('input', () => paint());

  main.append(
    h('div', { class: 'head' }, h('h2', { text: '사용자 관리' }), count),
    h('p', { class: 'muted intro', text: '사용자는 Begent 계정으로 처음 로그인할 때 만들어집니다. 예전 아이디로 쓰던 사람은 처음 로그인할 때 기존 계정을 연결합니다. 비밀번호는 Begent 계정에서 관리하므로, 비밀번호 재설정은 아직 연결하지 않은 예전 계정에만 있습니다(연결할 때 확인용).' }),
    h('div', { class: 'panel' },
      h('h3', { text: '가입한 사용자' }),
      h('div', { class: 'row' }, h('label', { class: 'field' }, '찾기', filter)),
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', { text: '아이디' }), h('th', { text: '이름' }), h('th', { text: 'Begent' }), h('th', { text: 'ebook' }), h('th', { text: '가입일' }), h('th', { text: '최근 접속' }), h('th'))),
        body))));

  async function load() {
    try {
      all = await loadUsers(true);
      paint();
    } catch (e) { body.replaceChildren(h('tr', {}, h('td', { class: 'error', text: e.message }))); }
  }
  load();

  function paint() {
    const t = filter.value.trim().toLowerCase();
    const users = t ? all.filter((u) => u.username.toLowerCase().includes(t) || (u.name || '').toLowerCase().includes(t)) : all;
    const week = Date.now() - 7 * 86400e3;
    count.textContent = `전체 ${all.length}명 · 최근 7일 가입 ${all.filter((u) => u.createdAt > week).length}명`;
    if (!users.length) return body.replaceChildren(h('tr', {}, h('td', { colspan: 7, class: 'muted', text: '맞는 사용자가 없습니다' })));
    body.replaceChildren(...users.map((u) => h('tr', {},
        h('td', {}, h('b', { text: u.username }), ' ', u.isAdmin && h('span', { class: 'badge', text: '관리자' }), u.id === state.me.id && h('span', { class: 'muted', text: ' (나)' })),
        h('td', { text: u.name || '—' }),
        h('td', {}, u.ssoLinked ? h('span', { class: 'badge', text: '연결됨' }) : h('span', { class: 'muted', text: '미연결' })),
        h('td', { text: `${u.bookCount}권 · ${fmtSize(u.totalSize)}` }),
        h('td', { text: fmtDateTime(u.createdAt) }),
        h('td', { text: u.lastSeen ? fmtDateTime(u.lastSeen) : '—' }),
        h('td', {}, h('div', { class: 'btns' },
          h('button', { class: 'btn small', text: 'ebook 보기', onclick: () => { state.owner = u.id === state.me.id ? '' : u.username; location.hash = '#books'; } }),
          !u.ssoLinked && h('button', { class: 'btn small', text: '비밀번호 재설정', onclick: () => resetPw(u) }),
          u.id !== state.me.id && h('button', { class: 'btn small', text: u.isAdmin ? '관리자 해제' : '관리자 지정', onclick: () => toggleAdmin(u) }),
          u.id !== state.me.id && h('button', { class: 'btn small danger', text: '삭제', onclick: () => removeUser(u) }))))));
  }

  async function resetPw(u) {
    const v = await dialog(`${u.username} 비밀번호 재설정`, [
      { name: 'password', label: '새 비밀번호 (8자 이상)', value: randomPassword(), required: true, minlength: 8 },
    ], '바꾸기', '그 계정의 기존 로그인은 모두 풀립니다.');
    if (!v) return;
    try {
      await api('PATCH', `/api/users/${u.id}`, { password: v.password });
      toast('비밀번호를 바꿨습니다');
    } catch (e) { toast(e.message, true); }
  }

  async function toggleAdmin(u) {
    try {
      await api('PATCH', `/api/users/${u.id}`, { isAdmin: !u.isAdmin });
      load();
    } catch (e) { toast(e.message, true); }
  }

  async function removeUser(u) {
    if (!confirm(`${u.username} 계정을 삭제할까요?\n이 계정의 ebook ${u.bookCount}권도 서버에서 함께 지워집니다.`)) return;
    try {
      await api('DELETE', `/api/users/${u.id}`);
      toast('삭제했습니다');
      load();
    } catch (e) { toast(e.message, true); }
  }
}

// ---------- 시작 ----------
(async () => {
  try {
    const c = await api('GET', '/api/config');
    state.signup = !!c.signup;
    state.ssoAccountUrl = c.ssoAccountUrl || 'https://sso.begentgroup.com/account';
  } catch { state.signup = false; state.ssoAccountUrl = 'https://sso.begentgroup.com/account'; }
  try {
    state.me = (await api('GET', '/api/me')).user;
  } catch { state.me = null; }
  render();
})();
