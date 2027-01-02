'use strict';
// 앱 AI 연동 계층 (app-ai-integration 스킬의 템플릿을 이 앱에 맞춘 것)
//  (1) 커넥터 방식 — 사용자의 AI(Claude·ChatGPT·Gemini) 앱/웹으로 짧은 요청을 넘기면 AI 가 개인 ebook 커넥터(MCP)로
//      책 본문·코멘트를 읽고, 원하면 add_comment 로 코멘트를 남긴다 (구독 그대로, API 요금 없음)
//  (2) API 키 방식 — 설정(AI 연결)에 넣은 Claude·GPT·Gemini API 키로 브라우저가 직접 부른다 (키는 이 기기에만)
// 화면에서는 한 select 에 apiOptions()(value "api:<p>") + aiOptions()(value "ai:<k>") 를 같이 넣고,
// pickApi(value) 가 값을 주면 *WithApi({ p }) 를, pickAi(value) 가 true 면 sendToAi(connectorPrompt.x(...)) 를 부른다.
// app.js 의 h·toast·api 를 쓴다 (app.js 다음에 불러온다).
const PEAI = (() => {
  const NS = 'pe';
  const APP = '개인 ebook';
  const PROVIDER = `${NS}.ai`;          // 마지막으로 고른 커넥터 AI (예전 "AI 에게 묻기" 의 값과 같은 키)
  const ENABLED = `${NS}.ais`;          // 쓰는 커넥터 AI 들
  const SEEN = `${NS}.aisSeen`;         // 연결을 보고 자동으로 켠 적 있는 AI
  const CONNECTED = `${NS}.aisConnected`; // 서버가 알려 준 커넥터가 연결된 AI (마지막으로 본 값)
  const FOR = `${NS}.connectorFor`;     // 대리 커넥터 계정을 쓸 때 내 아이디
  const LAST_API = `${NS}.apiAi`;       // 마지막으로 고른 API
  const PASTE_HINT = `${NS}.pasteHint.`;
  const keyName = (p) => `${NS}.apiKey.${p}`;
  const modelName = (p) => `${NS}.model.${p}`;
  const URL_MAX = 6000; // 이보다 긴 글은 주소에 싣지 않고 붙여넣는다
  // 안드로이드 앱 안(WebView)에서는 앱이 넣어 준 window.PEApp 으로 AI 설정을 앱 저장소에 둔다.
  // 그래서 여기서 넣은 API 키·켠 AI 를 앱의 네이티브 리더도 그대로 쓴다. 브라우저에서는 localStorage.
  const native = window.PEApp || null;
  const store = native ? {
    getItem: (k) => native.get(k) ?? null,
    setItem: (k, v) => native.set(k, String(v)),
    removeItem: (k) => native.set(k, null),
  } : localStorage;
  const readJson = (k, d) => { try { const v = JSON.parse(store.getItem(k)); return v ?? d; } catch { return d; } };

  // ---------- API 키 방식에서 쓸 AI ----------
  // 모델 ID·가격: 풀고(pulgo, 2027-01-01 운영 확인) 와 같은 값. 바꿀 때는 각 회사 공식 문서로 먼저 확인한다. 가격: 토큰 100만 개당 입력/출력
  const API_AIS = {
    claude: {
      name: 'Claude', icon: '🟠', keyHint: 'sk-ant-...', keyUrl: 'https://platform.claude.com/settings/keys', vendor: 'Anthropic',
      models: [
        ['claude-sonnet-5-6', 'Claude Sonnet 5.6 — 추천, 빠르고 똑똑함', '$2 / $10'],
        ['claude-haiku-5-5', 'Claude Haiku 5.5 — 가장 저렴', '$0.10 / $0.50'],
        ['claude-opus-5-6', 'Claude Opus 5.6 — 가장 똑똑함, 비쌈', '$4 / $20'],
      ],
      cost: { 'claude-sonnet-5-6': '약 20~30원', 'claude-haiku-5-5': '약 1~2원', 'claude-opus-5-6': '약 40~60원' },
    },
    chatgpt: {
      name: 'GPT', icon: '🟢', keyHint: 'sk-...', keyUrl: 'https://platform.openai.com/api-keys', vendor: 'OpenAI',
      models: [
        ['gpt-6.2-sol', 'GPT-6.2 Sol — 추천, 빠르고 똑똑함', '$2 / $10'],
        ['gpt-6-luna', 'GPT-6 Luna — 가장 저렴', '$0.10 / $0.50'],
        ['gpt-6.3-astra', 'GPT-6.3 Astra — 가장 똑똑함, 비쌈', '$8 / $40'],
      ],
      cost: { 'gpt-6.2-sol': '약 20~30원', 'gpt-6-luna': '약 1~2원', 'gpt-6.3-astra': '약 80~120원' },
    },
    gemini: {
      name: 'Gemini', icon: '🔵', keyHint: 'AIza...', keyUrl: 'https://aistudio.google.com/apikey', vendor: 'Google',
      models: [
        ['gemini-helium', 'Gemini Helium — 추천, 빠르고 똑똑함', '$1.50 / $7.50'],
        ['gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite — 가장 저렴', '$0.30 / $2.50'],
        ['gemini-4-carbon', 'Gemini 4 Carbon — 가장 똑똑함, 비쌈', '$4 / $20'],
      ],
      cost: { 'gemini-helium': '약 15~25원', 'gemini-3.5-flash-lite': '약 5~8원', 'gemini-4-carbon': '약 40~60원' },
    },
  };

  // ---------- 커넥터 방식에서 쓸 AI ----------
  // caps: connector — MCP 로 데이터를 읽을 수 있음 / write — 쓰기 도구(add_comment)를 쓸 수 있음 / prefill — 주소로 질문을 채워 열 수 있음
  const AIS = {
    claude: {
      name: 'Claude', icon: '🟠', pkg: 'com.anthropic.claude',
      open: (t) => `https://claude.ai/new${t && t.length <= URL_MAX ? `?q=${encodeURIComponent(t)}` : ''}`,
      caps: { connector: true, write: true, prefill: true }, verified: true,
      summary: `${APP} 커넥터로 내 책 본문·읽은 위치·코멘트를 직접 읽고 이야기합니다. 부탁하면 그 문단에 코멘트도 남겨 줍니다.`,
      limits: ['무료 요금제도 커스텀 커넥터를 1개까지 쓸 수 있습니다.', '회사·단체(Team·Enterprise)는 소유자가 먼저 조직 설정 → 커넥터에 추가해야 합니다.'],
      steps: [
        'PC 브라우저나 Claude Desktop 에서 claude.ai → 맞춤 설정 → 커넥터 를 엽니다. 휴대폰 앱에서는 추가가 잘 안 되므로 PC 에서 하세요.',
        `"커스텀 커넥터 추가" 에서 이름은 ${APP}, 주소는 위의 커넥터 주소를 넣습니다. 로그인 방식을 물으면 OAuth (클라이언트 ID 는 비워 둠).`,
        '"연결" 을 누르고 Begent 계정으로 로그인·허용하면 끝! 같은 Claude 계정이면 휴대폰 앱·Claude Desktop 에서도 바로 씁니다.',
      ],
      setupUrl: 'https://claude.ai/customize/connectors',
    },
    chatgpt: {
      name: 'ChatGPT', icon: '🟢', pkg: 'com.openai.chatgpt',
      open: (t) => `https://chatgpt.com/${t && t.length <= URL_MAX ? `?q=${encodeURIComponent(t)}` : ''}`,
      caps: { connector: true, write: true, prefill: true }, verified: false,
      summary: `ChatGPT 에 ${APP} 를 MCP 서버(앱)로 연결하면 책 본문과 코멘트를 읽고 이야기할 수 있습니다.`,
      limits: ['쓰기 도구(코멘트 남기기)는 요금제에 따라 막힐 수 있습니다.', '연결은 PC 웹(chatgpt.com)에서 합니다.'],
      steps: [
        'PC 브라우저에서 chatgpt.com → 설정 → 앱(커넥터) 을 엽니다. 없으면 "고급 → 개발자 모드" 를 켭니다.',
        `"사용자 지정 MCP 서버/앱 만들기" 에서 이름은 ${APP}, 주소는 위의 커넥터 주소, 인증은 OAuth.`,
        '로그인 화면이 나오면 Begent 계정으로 로그인하고 허용합니다.',
      ],
      setupUrl: 'https://chatgpt.com/#settings',
    },
    gemini: {
      name: 'Gemini', icon: '🔵', pkg: 'com.google.android.apps.bard',
      open: () => 'https://gemini.google.com/app',
      caps: { connector: true, write: true, prefill: false }, verified: false,
      summary: `Gemini 에 ${APP} 를 커스텀 앱(MCP)으로 연결하면 책 본문과 코멘트를 읽고 이야기할 수 있습니다.`,
      limits: ['주소로 질문을 채워 열 수 없어서, 질문을 복사해 두고 Gemini 를 엽니다. 입력창에 붙여넣기 하면 질문이 들어갑니다.'],
      steps: [
        'PC 브라우저에서 gemini.google.com → 설정 → 연결된 앱 을 엽니다.',
        '"커스텀 앱 추가" 에 위의 커넥터 주소를 넣습니다.',
        '로그인 화면이 나오면 Begent 계정으로 로그인하고 허용합니다.',
      ],
      setupUrl: 'https://gemini.google.com/app',
    },
  };

  const aiConf = {
    // API 키 방식
    keyOf(p) { return store.getItem(keyName(p)) || ''; },
    setKey(p, v) { if (v && v.trim()) store.setItem(keyName(p), v.trim()); else store.removeItem(keyName(p)); },
    modelOf(p) { const m = store.getItem(modelName(p)); const ms = API_AIS[p].models; return ms.some(([id]) => id === m) ? m : ms[0][0]; },
    setModel(p, v) { store.setItem(modelName(p), v); },
    get apiList() { return Object.keys(API_AIS).filter((p) => this.keyOf(p)); },
    get hasKey() { return this.apiList.length > 0; },
    get api() { const l = this.apiList; const p = store.getItem(LAST_API); return l.includes(p) ? p : l[0] || 'claude'; },
    set api(p) { store.setItem(LAST_API, p); },
    // 커넥터 방식
    get provider() { const p = store.getItem(PROVIDER); return AIS[p] ? p : 'claude'; },
    set provider(v) { store.setItem(PROVIDER, v); if (!this.enabled.includes(v)) this.enabled = [...this.enabled, v]; },
    get enabled() {
      let v = readJson(ENABLED, []);
      v = Array.isArray(v) ? v.filter((k) => AIS[k]) : [];
      return v.length ? v : [this.provider];
    },
    set enabled(list) {
      const v = Object.keys(AIS).filter((k) => list.includes(k));
      store.setItem(ENABLED, JSON.stringify(v));
      if (v.length && !v.includes(this.provider)) store.setItem(PROVIDER, v[0]);
    },
    get ai() { return AIS[this.provider]; },
    // 커넥터가 연결된 AI (서버 /api/ai/grants 의 connected)
    get connected() { const v = readJson(CONNECTED, []); return Array.isArray(v) ? v : []; },
    set connected(v) { store.setItem(CONNECTED, JSON.stringify(v || [])); },
    get forUser() { return store.getItem(FOR) || ''; },
    set forUser(v) { if (v) store.setItem(FOR, v); else store.removeItem(FOR); },
  };
  const aiName = () => aiConf.ai.name;
  const aiCan = (cap) => aiConf.ai.caps[cap] !== false;
  // 고른 AI 가 지금 커넥터로 책을 읽을 수 있나 (기능이 있고 실제로 연결되어 있음)
  const aiLinked = (k = aiConf.provider) => AIS[k].caps.connector !== false && aiConf.connected.includes(k);

  // 서버에 커넥터가 연결된 AI 를 처음 보면 쓰는 AI 에 자동으로 더한다 (사용자가 끈 것은 다시 켜지 않음). 새로 켠 것을 돌려준다
  function syncConnectedAis(keys) {
    aiConf.connected = keys || [];
    const seen = readJson(SEEN, []);
    const fresh = (keys || []).filter((k) => AIS[k] && !seen.includes(k));
    if (!fresh.length) return [];
    const before = aiConf.enabled;
    const had = !!store.getItem(ENABLED);
    const base = had || keys.includes(aiConf.provider) ? before : [];
    aiConf.enabled = [...base, ...fresh];
    store.setItem(SEEN, JSON.stringify([...seen, ...fresh]));
    return fresh.filter((k) => !before.includes(k));
  }
  // 로그인 뒤·AI 연결 화면에서 부른다. { grants, connected } 를 돌려준다
  async function refreshConnected({ quiet = false } = {}) {
    const r = await api('GET', '/api/ai/grants');
    const added = syncConnectedAis(r.connected);
    if (added.length && !quiet) toast(`커넥터가 연결된 ${added.map((k) => AIS[k].name).join('·')} 를 쓰는 AI 에 더했습니다`);
    return r;
  }

  // ---------- 고르기 (두 방식 공통 규칙) ----------
  // 이 앱의 dialog() 는 select 옵션을 { value, label } 로 받는다
  function aiOptions({ label = (a, k) => `${a.icon} ${a.name} 에서 이야기하기${aiLinked(k) ? ' (커넥터)' : ''}` } = {}) {
    return aiConf.enabled.map((k) => ({ value: `ai:${k}`, label: label(AIS[k], k) }));
  }
  function apiOptions({ label = (a) => `⚡ ${a.name} API 로 바로 답 받기 (내 키)` } = {}) {
    return aiConf.apiList.map((p) => ({ value: `api:${p}`, label: label(API_AIS[p], p) }));
  }
  // 기본 선택: API 키가 있으면 마지막 API, 아니면 마지막 커넥터 AI
  const defaultChoice = () => (aiConf.hasKey ? `api:${aiConf.api}` : `ai:${aiConf.provider}`);
  function pickAi(value) {
    const k = String(value || '').startsWith('ai:') ? value.slice(3) : null;
    if (!k || !AIS[k]) return false;
    aiConf.provider = k;
    return true;
  }
  function pickApi(value) {
    const p = String(value || '').startsWith('api:') ? value.slice(4) : null;
    if (!p || !API_AIS[p] || !aiConf.keyOf(p)) return null;
    aiConf.api = p;
    return p;
  }
  const apiLabel = (p) => `${API_AIS[p].name} (${aiConf.modelOf(p).replace(/^claude-/, '')})`;

  // ---------- 작은 창 (#dlg 를 dialog() 와 함께 쓴다) ----------
  // buttons: [{ label, kind, onClick }] — onClick 이 false 를 돌려주면 닫지 않는다. { el, body, close } 를 돌려준다
  function modal(title, body, buttons = [{ label: '닫기' }], { onClose } = {}) {
    const dlg = document.getElementById('dlg');
    const btns = h('div', { class: 'btns' });
    const close = () => { if (dlg.open) dlg.close(); };
    const paint = (list) => btns.replaceChildren(...list.filter(Boolean).map((b) => h('button', {
      type: 'button', class: `btn${b.kind ? ` ${b.kind}` : ''}`, text: b.label, disabled: b.disabled,
      onclick: async () => { const r = b.onClick ? await b.onClick() : undefined; if (r !== false) close(); },
    })));
    paint(buttons);
    dlg.replaceChildren(h('div', { class: 'ai-modal' }, h('h3', { text: title }), body, btns));
    dlg.onclose = () => { onClose && onClose(); };
    if (!dlg.open) dlg.showModal();
    return { el: dlg, body, close, setButtons: paint };
  }

  // ---------- (1) 커넥터 방식: 고른 AI 앱·웹으로 요청을 넘긴다 ----------
  // 대리 커넥터 계정을 쓰면 요청 글 끝에 내 아이디 (AI 가 MCP 도구에 user 로 넘긴다)
  function withMyId(prompt, linked) {
    const id = aiConf.forUser;
    return id && linked ? `${prompt}\n\n[${APP} 아이디: ${id}] ${APP} 커넥터 도구를 부를 때마다 user:"${id}" 를 꼭 넣어 줘.` : prompt;
  }
  async function copyText(t) { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } }
  const openExternal = (url) => window.open(url, '_blank', 'noopener');

  // 토스트로 보여 줄 글을 돌려준다. null 이면 안내 창이 대신 알린다
  async function sendToAi(text, { linked = aiLinked() } = {}) {
    const ai = aiConf.ai;
    const prompt = withMyId(text, linked);
    const copied = await copyText(prompt);
    if (native && native.askAi) { // 안드로이드 앱: 그 AI 앱으로 공유 (없으면 웹). 앱이 안내를 띄운다
      native.askAi(aiConf.provider, prompt);
      return null;
    }
    if (ai.caps.prefill && prompt.length <= URL_MAX) {
      openExternal(ai.open(prompt));
      return `${ai.name} 를 열었습니다. 보내기를 누르세요`;
    }
    if (store.getItem(PASTE_HINT + aiConf.provider)) {
      openExternal(ai.open(''));
      return copied ? '질문을 복사해 두었습니다. 입력창에 붙여넣고 보내세요 (Ctrl+V)' : '복사하지 못했습니다';
    }
    pasteHint(ai, aiConf.provider, prompt.length > URL_MAX && ai.caps.prefill);
    return null;
  }
  function pasteHint(ai, key, tooLong) {
    const skip = h('input', { type: 'checkbox' });
    modal(`${ai.icon} ${ai.name} 에 질문 붙여넣기`, h('div', { class: 'paste-hint' },
      h('p', {}, tooLong ? '글이 길어서 주소로 넣을 수 없어, 질문을 ' : `${ai.name} 는 ${APP}에서 질문을 바로 넣어 줄 수 없어서, 질문을`, h('strong', { text: ' 복사해 두었어요.' })),
      h('ol', {},
        h('li', { text: `아래 "${ai.name} 열기" 를 눌러요.` }),
        h('li', {}, `${ai.name} 입력창을 누르고 `, h('strong', { text: '붙여넣기' }), ' 를 하면 질문이 들어가요.'),
        h('li', { text: '보내기를 누르면 끝!' })),
      h('p', { class: 'muted', text: 'PC: 입력창 클릭 → Ctrl+V · 휴대폰·태블릿: 입력창을 길게 눌러 "붙여넣기"' }),
      h('label', { class: 'check' }, skip, ' 다음에 보지 않기')), [
      { label: '취소' },
      { label: `${ai.name} 열기`, kind: 'primary', onClick: () => {
        if (skip.checked) store.setItem(PASTE_HINT + key, '1');
        openExternal(ai.open(''));
      } },
    ]);
  }

  // 기능마다 AI 에게 줄 요청 글
  // talk: 책의 한 부분으로 이야기하기. 커넥터가 연결되어 있으면 책 번호·문단 범위만 주고 AI 가 직접 읽게,
  //       아니면(또는 PC 파일) 본문을 글에 직접 넣는다
  const connectorPrompt = {
    talk({ book, what, range, question, text, notes, linked, position }) {
      if (linked && book.id && !book.local) {
        const [a, b] = range;
        return [
          `[${APP}] 『${book.title}』(책 번호 ${book.id})의 ${what}(문단 [${a}]~[${b - 1}])에 대해 이야기하고 싶어.`,
          `${APP} 커넥터의 read_book(book_id=${book.id}, from=${a}, to=${b - 1}) 로 본문을 읽고, get_comments(book_id=${book.id}, from=${a}, to=${b - 1}) 로 그 부분의 코멘트도 봐 줘.`,
          '', question,
          aiCan('write') ? `\n이야기가 끝나고 내가 "코멘트로 남겨 줘" 라고 하면 add_comment(book_id=${book.id}, position=${position}) 로 정리해서 남겨 줘.` : '',
        ].join('\n').trim();
      }
      return [
        `『${book.title}』${book.author ? ` (${book.author})` : ''}의 ${what}입니다.`,
        question, '', '[본문]', text,
        ...(notes.length ? ['', '[독자들이 남긴 코멘트]', ...notes] : []),
      ].join('\n');
    },
  };

  // ---------- (2) API 키 방식 ----------
  async function apiError(res, p) {
    const name = API_AIS[p]?.name || 'AI';
    let msg = `${name} API 오류 (${res.status})`;
    try { const j = await res.json(); const e = Array.isArray(j) ? j[0]?.error : j.error; if (e?.message) msg += `: ${e.message}`; } catch { /* 본문 없음 */ }
    if (res.status === 401 || res.status === 403) msg = `${name} API 키가 올바르지 않거나 쓸 수 없습니다. AI 연결 화면에서 확인하세요 (${res.status})`;
    if (res.status === 429) msg = `${name}: 요청이 너무 많거나 사용 한도를 넘었습니다. 잠시 뒤 다시 해 보세요`;
    return new Error(msg);
  }

  // SSE 읽기: data: 줄마다 JSON 을 넘긴다
  async function readSse(res, onEvent) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const line = chunk.split('\n').find((l) => l.startsWith('data: '));
        if (!line || line === 'data: [DONE]') continue;
        let ev;
        try { ev = JSON.parse(line.slice(6)); } catch { continue; }
        onEvent(ev);
      }
    }
  }
  const stripFence = (t) => String(t || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const parseJson = (t) => JSON.parse(stripFence(t));

  // 공통: AI 하나에 한 번 묻는다. schema 가 있으면 그 JSON 으로 답하게. onText 가 있으면 조금씩 받는다 → { text, model }
  async function llm(p, { system, text, image = null, schema = null, onText = null, maxTokens = 16000, effort = 'medium', signal }) {
    const key = aiConf.keyOf(p);
    if (!key) throw new Error(`${API_AIS[p]?.name || 'AI'} API 키가 없습니다. AI 연결 화면에서 넣어 주세요`);
    const model = aiConf.modelOf(p);
    const b64 = image ? image.split(',')[1] : null;
    if (p === 'claude') return callClaude({ key, model, system, text, b64, schema, onText, maxTokens, effort, signal });
    if (p === 'chatgpt') return callOpenAI({ key, model, system, text, image, schema, onText, maxTokens, signal });
    if (p === 'gemini') return callGemini({ key, model, system, text, b64, schema, onText, maxTokens, signal });
    throw new Error('알 수 없는 AI 입니다');
  }

  // Claude (Anthropic Messages API)
  function claudeHeaders(key, model) {
    const hd = { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' };
    // 안전 분류기가 거절하면 서버가 다른 모델로 이어 답한다 (Haiku 는 지원하지 않음)
    if (!model.startsWith('claude-haiku')) hd['anthropic-beta'] = 'server-side-fallback-2026-07-01';
    return hd;
  }
  async function callClaude({ key, model, system, text, b64, schema, onText, maxTokens, effort, signal }) {
    const content = [];
    if (b64) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: b64 } });
    content.push({ type: 'text', text });
    const body = {
      model, max_tokens: maxTokens, system, stream: !!onText,
      output_config: { effort, ...(schema ? { format: { type: 'json_schema', schema } } : {}) },
      messages: [{ role: 'user', content }],
      ...(model.startsWith('claude-haiku') ? {} : { fallbacks: 'default' }),
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal, headers: claudeHeaders(key, model), body: JSON.stringify(body) });
      if (!res.ok) throw await apiError(res, 'claude');
      let out = '';
      let stop = null;
      if (onText) {
        await readSse(res, (ev) => {
          if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') { out += ev.delta.text; onText(out); }
          else if (ev.type === 'message_delta' && ev.delta?.stop_reason) stop = ev.delta.stop_reason;
          else if (ev.type === 'error') throw new Error(ev.error?.message || 'Claude API 오류');
        });
      } else {
        const msg = await res.json();
        stop = msg.stop_reason;
        out = (msg.content || []).filter((x) => x.type === 'text').map((x) => x.text).join('');
      }
      if (stop === 'schema_enforcement_failed') continue; // 다시 시도
      if (stop === 'refusal' && !out) throw new Error('Claude 가 이 요청에는 답하지 않았습니다. 내용을 바꿔 보세요');
      if (stop === 'max_tokens' && schema) throw new Error('답이 너무 길어 잘렸습니다. 양을 줄여 보세요');
      return { text: out, model };
    }
    throw new Error('Claude 가 형식에 맞게 답하지 못했습니다. 다시 해 보세요');
  }

  // GPT (OpenAI Responses API)
  async function callOpenAI({ key, model, system, text, image, schema, onText, maxTokens, signal }) {
    const content = [];
    if (image) content.push({ type: 'input_image', image_url: image });
    content.push({ type: 'input_text', text });
    const body = {
      model, instructions: system, max_output_tokens: maxTokens, stream: !!onText,
      input: [{ role: 'user', content }],
      ...(schema ? { text: { format: { type: 'json_schema', name: 'answer', schema, strict: true } } } : {}),
    };
    const res = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(body),
    });
    if (!res.ok) throw await apiError(res, 'chatgpt');
    let out = '';
    let status = 'completed';
    let reason = '';
    const fromResponse = (r) => {
      status = r.status || status;
      reason = r.incomplete_details?.reason || '';
      if (typeof r.output_text === 'string') return r.output_text;
      return (r.output || []).filter((o) => o.type === 'message').flatMap((o) => o.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('');
    };
    if (onText) {
      await readSse(res, (ev) => {
        if (ev.type === 'response.output_text.delta') { out += ev.delta || ''; onText(out); }
        else if (ev.type === 'response.completed' || ev.type === 'response.incomplete') { const t = fromResponse(ev.response || {}); if (t && t.length >= out.length) out = t; }
        else if (ev.type === 'response.failed' || ev.type === 'error') throw new Error(ev.response?.error?.message || ev.message || ev.error?.message || 'GPT API 오류');
      });
    } else out = fromResponse(await res.json());
    if (status === 'incomplete' && !out) throw new Error(reason === 'content_filter' ? 'GPT 가 이 요청에는 답하지 않았습니다. 내용을 바꿔 보세요' : '답이 너무 길어 잘렸습니다. 양을 줄여 보세요');
    if (status === 'incomplete' && schema) throw new Error('답이 너무 길어 잘렸습니다. 양을 줄여 보세요');
    return { text: out, model };
  }

  // Gemini (generateContent). JSON 스키마를 받지 않는 모델이면 스키마를 글로 알려 주고 다시. 스트리밍 없이 끝에 한 번 onText
  async function callGemini({ key, model, system, text, b64, schema, onText, maxTokens, signal }) {
    const send = async (withSchema) => {
      const parts = [];
      if (b64) parts.push({ inlineData: { mimeType: 'image/png', data: b64 } });
      parts.push({ text: schema && !withSchema ? `${text}\n\n아래 JSON 스키마에 맞는 JSON 하나로만 답하세요 (설명 없이):\n${JSON.stringify(schema)}` : text });
      const generationConfig = { maxOutputTokens: maxTokens, ...(schema ? { responseMimeType: 'application/json' } : {}), ...(schema && withSchema ? { responseJsonSchema: schema } : {}) };
      return fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST', signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts }], generationConfig }),
      });
    };
    let res = await send(true);
    if (!res.ok && res.status === 400 && schema) res = await send(false);
    if (!res.ok) throw await apiError(res, 'gemini');
    const r = await res.json();
    const c = r.candidates?.[0];
    const out = (c?.content?.parts || []).filter((x) => typeof x.text === 'string' && !x.thought).map((x) => x.text).join('');
    const fin = c?.finishReason || r.promptFeedback?.blockReason || '';
    if (!out && /SAFETY|PROHIBITED|BLOCK|RECITATION|SPII/i.test(fin)) throw new Error('Gemini 가 이 요청에는 답하지 않았습니다. 내용을 바꿔 보세요');
    if (fin === 'MAX_TOKENS' && (schema || !out)) throw new Error('답이 너무 길어 잘렸습니다. 양을 줄여 보세요');
    onText?.(out);
    return { text: out, model };
  }

  // ---------- 기능 함수 ----------
  const READER = `당신은 ${APP} 독자와 함께 책을 읽는 친절한 독서 친구입니다. 한국어로, 짧은 문단으로 답하세요. ` +
    '본문에 근거해 설명하고, 인용할 때는 짧게 따옴표로 씁니다. 독자가 아직 읽지 않은 뒷부분(결말 등)은 먼저 말하지 마세요. ' +
    '마지막에 함께 생각해 볼 질문을 2~3개 던지세요. 마크다운 제목(#)은 쓰지 말고 목록(-)과 굵게(**)만 씁니다.';

  // 책의 한 부분으로 이야기하기 (스트리밍). prompt 는 본문을 넣은 글 (connectorPrompt.talk 의 linked=false 모양)
  async function talkWithApi({ p = aiConf.api, prompt, onText, signal }) {
    const r = await llm(p, { system: READER, text: prompt, onText, signal, maxTokens: 4000, effort: 'low' });
    return { text: r.text, model: r.model, p, author: apiLabel(p) };
  }

  return {
    APP, API_AIS, AIS, aiConf, aiName, aiCan, aiLinked, syncConnectedAis, refreshConnected,
    aiOptions, apiOptions, defaultChoice, pickAi, pickApi, apiLabel, modal,
    withMyId, sendToAi, copyText, connectorPrompt, llm, parseJson, talkWithApi,
  };
})();
