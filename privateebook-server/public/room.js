'use strict';
// 읽기 화면과 독서토론방 (app.js 의 h, api, toast, dialog, state, displayName 을 쓴다)
(() => {
  const PE = (window.PE = window.PE || {});
  const JOIN_LABEL = { open: '신청 즉시 참가', password: '비밀번호 입력 후 참가', approval: '방장이 승인하면 참가' };
  PE.JOIN_LABEL = JOIN_LABEL;
  const fmtTime = (ms) => {
    const d = new Date(ms);
    const today = new Date().toDateString() === d.toDateString();
    const p = (n) => String(n).padStart(2, '0');
    return today ? `${p(d.getHours())}:${p(d.getMinutes())}` : `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const excerpt = (s, n = 60) => {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length > n ? `${t.slice(0, n)}…` : t;
  };
  const userName = (u) => (u ? u.name || u.username : '알 수 없음');
  const prefs = {
    get font() { return Number(localStorage.getItem('pe.font')) || 18; },
    set font(v) { localStorage.setItem('pe.font', String(v)); },
    get theme() { return localStorage.getItem('pe.theme') || 'light'; },
    set theme(v) { localStorage.setItem('pe.theme', v); },
    // 기본은 페이지 방식
    get paged() { return localStorage.getItem('pe.paged') !== '0'; },
    set paged(v) { localStorage.setItem('pe.paged', v ? '1' : '0'); },
    // 영어 해석 도우미: 정하지 않았으면 영어 책에서만 켠다 (앱과 같다)
    lookup(lang) { const v = localStorage.getItem('pe.lookup'); return v == null ? /^en/i.test(lang || '') : v === '1'; },
    setLookup(v) { localStorage.setItem('pe.lookup', v ? '1' : '0'); },
  };

  let cleanup = null; // 화면을 떠날 때 정리할 것 (리더, 실시간 연결, 카메라)
  PE.leaveView = () => {
    if (cleanup) {
      const c = cleanup;
      cleanup = null;
      try { c(); } catch { /* 무시 */ }
    }
  };

  // ---------- 리더 패널 (읽기 화면과 토론방이 함께 쓴다) ----------
  async function mountReader(host, book, opts = {}) {
    const bar = h('div', { class: 'rd-bar' });
    const body = h('div', { class: 'rd-body' }, h('div', { class: 'rd-loading' }, h('div', { class: 'spin' }), h('span', { text: '책을 여는 중…' })));
    const selBar = h('div', { class: 'rd-selbar', hidden: true });
    host.replaceChildren(bar, body, selBar);
    let content;
    try {
      content = await PE.loadBook(book, (p) => { body.querySelector('span').textContent = `책을 받는 중… ${Math.round(p * 100)}%`; });
    } catch (e) {
      body.replaceChildren(h('p', { class: 'error center', text: e.message }));
      return null;
    }
    if (!content.blocks.length) {
      body.replaceChildren(h('p', { class: 'muted center', text: '표시할 내용이 없습니다' }));
      return null;
    }
    const api_ = { selected: -1 };
    const isEpub = content.kind === 'epub';
    const lookupOn = () => isEpub && prefs.lookup(content.language);
    let tts = null; // 소리 내어 읽기
    const reader = new PE.Reader(body, content, {
      fontSize: prefs.font,
      paged: prefs.paged,
      // 단어를 누르면 뜻 (영어 해석 도우미), 문단을 길게 누르거나 오른쪽 클릭하면 문단 메뉴 — 앱과 같다
      onTap: (e, i) => {
        if (!lookupOn()) return false;
        const w = PE.wordAt(e);
        if (!w) return false;
        if (tts) tts.stop();
        reader.select(-1);
        PE.showWord(w.word, w.sentence);
        return true;
      },
      longPress: lookupOn,
      onSelect: (i) => {
        api_.selected = i;
        if (i < 0) { selBar.hidden = true; reader.showTranslation(-1, null); return; }
        const acts = [
          ...(lookupOn() && reader.blocks[i].text ? [{ label: '번역', run: (k) => PE.translateBlock(reader, k) }] : []),
          ...(opts.selActions || []),
        ];
        selBar.replaceChildren(
          h('span', { class: 'quote', text: excerpt(reader.textOf(i), 50) }),
          ...acts.map((a) => h('button', { class: 'btn small', text: a.label, onclick: () => a.run(i) })),
          h('button', { class: 'btn small ghost', text: '✕', title: '선택 해제', onclick: () => reader.select(-1) }));
        selBar.hidden = false;
      },
      onBadge: (i) => opts.onBadge && opts.onBadge(i),
    });
    reader.setTheme(prefs.theme);
    const pct = h('span', { class: 'rd-pct' });
    const showPct = (p) => {
      pct.textContent = p.pages ? `${p.page + 1} / ${p.pages}` : `${Math.round(p.percent * 100)}%`;
      pct.title = `${Math.round(p.percent * 100)}% 읽음`;
    };
    reader.onMove(showPct);
    const setPaged = (on) => {
      prefs.paged = on;
      reader.setPaged(on);
      setModeLabel();
      showPct(reader.position());
    };
    const modeBtn = h('button', { class: 'btn small rd-mode', onclick: () => setPaged(!reader.paged) });
    const setModeLabel = () => {
      modeBtn.textContent = reader.paged ? '📖' : '📜';
      modeBtn.title = reader.paged ? '페이지로 넘겨 읽는 중 (누르면 세로 스크롤)' : '세로로 스크롤해 읽는 중 (누르면 페이지 넘기기)';
    };
    setModeLabel();
    const tocBtn = content.chapters.length > 1 && h('button', { class: 'btn small', text: '목차', onclick: () => showToc(reader, content) });
    // 툴바: 앱과 같은 구성 — (소리 내어 읽기) · 독서토론방 · 책갈피·코멘트 · AI · 목차 · 보기 설정 (PDF 는 넘기는 방식 단추)
    const ttsBar = h('div', { class: 'rd-ttsbar', hidden: true });
    const ttsBtn = isEpub && 'speechSynthesis' in window && h('button', { class: 'btn small', text: '🎧', title: '소리 내어 읽기', onclick: () => {
      if (tts) { tts.stop(); return; }
      tts = PE.readAloud(reader, content, ttsBar, () => { tts = null; });
    } });
    bar.append(
      opts.back || '',
      h('strong', { class: 'rd-title', text: (book.local && content.title) || book.title }),
      ttsBtn || '',
      opts.barExtra || '',
      tocBtn || '',
      isEpub ? h('button', { class: 'btn small', text: '가A', title: '보기 설정', onclick: showSettings }) : modeBtn,
      pct);
    host.insertBefore(ttsBar, body);
    function setFont(v) {
      const keep = reader.position();
      reader.setFont(v);
      prefs.font = v;
      reader.goTo(keep);
    }
    // 보기 설정: 글자 크기 · 배경 · 넘기는 방식 · 영어 해석 도우미 (앱의 보기 설정과 같은 항목)
    function showSettings() {
      const dlg = document.getElementById('dlg');
      const size = h('strong', { class: 'set-val', text: String(reader.fontSize) });
      const fontStep = (d) => { const v = Math.min(32, Math.max(12, reader.fontSize + d)); setFont(v); size.textContent = String(v); };
      const choice = (items, cur, pick) => {
        const row = h('div', { class: 'set-chips' });
        const paint = (val) => row.replaceChildren(...items.map(([v, label]) => h('button', {
          class: `chip${v === val ? ' on' : ''}`, text: label, onclick: () => { pick(v); paint(v); },
        })));
        paint(cur);
        return row;
      };
      const look = h('input', { type: 'checkbox' });
      look.checked = lookupOn();
      look.addEventListener('change', () => { prefs.setLookup(look.checked); reader.select(-1); });
      dlg.replaceChildren(h('div', { class: 'settings' },
        h('h3', { text: '보기 설정' }),
        h('div', { class: 'set-row' }, h('span', { text: '글자 크기' }),
          h('span', { class: 'set-ctl' }, h('button', { class: 'btn small', text: '가−', onclick: () => fontStep(-1) }), size, h('button', { class: 'btn small', text: '가+', onclick: () => fontStep(1) }))),
        h('div', { class: 'set-row' }, h('span', { text: '배경' }),
          choice([['light', '밝게'], ['sepia', '세피아'], ['dark', '어둡게']], prefs.theme, (v) => { prefs.theme = v; reader.setTheme(v); })),
        h('div', { class: 'set-row' }, h('span', { text: '넘기는 방식' }),
          choice([[true, '페이지 넘기기'], [false, '세로 스크롤']], reader.paged, (v) => setPaged(v))),
        h('label', { class: 'set-row set-check' },
          h('span', {}, h('span', { text: '영어 해석 도우미' }), h('small', { class: 'muted', text: '단어 누르기 → 뜻 보기 · 문단 길게 누르기(오른쪽 클릭) → 한국어 번역' })),
          look),
        h('div', { class: 'btns' }, h('button', { class: 'btn', text: '닫기', onclick: () => dlg.close() }))));
      dlg.showModal();
    }
    // 처음 위치: 지정한 곳, 없으면 내가 읽던 곳
    requestAnimationFrame(() => {
      const start = opts.start || (book.progress ? { position: book.progress.position, frac: 0 } : null);
      if (start) reader.goTo(start);
      showPct(reader.position());
    });
    // 읽은 위치를 서버에 저장 (앱과 같은 진행률)
    let saveT = 0;
    reader.onMove((p) => {
      clearTimeout(saveT);
      saveT = setTimeout(() => {
        if (book.local) {
          try { localStorage.setItem(book.localKey, JSON.stringify({ position: p.position, at: Date.now() })); } catch { /* 저장 공간 부족 */ }
          return;
        }
        api('PUT', `/api/books/${book.id}/progress`, {
          position: p.position, offset: p.offset, total: p.total, percent: p.percent, at: Date.now(), device: 'Web',
        }).catch(() => {});
      }, 2500);
    });
    api_.reader = reader;
    api_.content = content;
    api_.selBar = selBar;
    api_.bar = bar;
    api_.destroy = () => { clearTimeout(saveT); if (tts) tts.stop(); reader.destroy(); };
    return api_;
  }

  function showToc(reader, content) {
    const cur = reader.position().position;
    const dlg = document.getElementById('dlg');
    const list = h('div', { class: 'toc' }, content.chapters.map((c, idx) => {
      const next = content.chapters[idx + 1];
      const active = c.start <= cur && (!next || next.start > cur);
      return h('button', { class: `toc-item${active ? ' active' : ''}`, text: c.title, onclick: () => { dlg.close(); reader.goTo({ position: c.start }); } });
    }));
    dlg.replaceChildren(h('div', {}, h('h3', { text: '목차' }), list,
      h('div', { class: 'btns' }, h('button', { class: 'btn', text: '닫기', onclick: () => dlg.close() }))));
    dlg.showModal();
    list.querySelector('.active')?.scrollIntoView({ block: 'center' });
  }

  async function addBookmark(book, reader, i, list) {
    const p = i >= 0 ? { position: i, frac: 0 } : reader.position();
    const idx = i >= 0 ? i : p.position;
    const v = await dialog('책갈피 만들기', [
      { name: 'name', label: '이름 (나중에 이 이름으로 찾습니다)', value: excerpt(reader.textOf(idx), 30), required: true },
    ], '만들기');
    if (!v) return null;
    try {
      const r = await api('POST', `/api/books/${book.id}/bookmarks`, {
        position: idx, offset: 0, anchor: PE.anchorOf(reader.blocks[idx]), name: v.name,
      });
      list.push(r.bookmark);
      toast('책갈피를 만들었습니다');
      return r.bookmark;
    } catch (e) { toast(e.message, true); return null; }
  }

  function bookmarkPanel(book, readerApi, bookmarks, opts = {}) {
    const box = h('div', { class: 'list' });
    const render = () => {
      readerApi.reader.setMarks({ comments: opts.comments ? opts.comments() : [], bookmarks });
      if (!bookmarks.length) {
        box.replaceChildren(h('p', { class: 'muted pad', text: '책갈피가 없습니다. 문단을 눌러 "책갈피"를 고르거나 위의 버튼으로 지금 위치에 만드세요.' }));
        return;
      }
      const sorted = [...bookmarks].sort((a, b) => a.position - b.position || a.id - b.id);
      box.replaceChildren(...sorted.map((bm) => h('div', { class: 'item' },
        h('button', { class: 'item-main', onclick: () => { readerApi.reader.goTo(bm, true); readerApi.reader.flash(bm.position, bm.anchor); opts.onJump && opts.onJump(bm); } },
          h('strong', { text: `🔖 ${bm.name}` }),
          h('span', { class: 'muted', text: excerpt(readerApi.reader.textOf(readerApi.reader.resolve(bm.position, bm.anchor)), 50) })),
        h('div', { class: 'item-acts' },
          opts.share && h('button', { class: 'btn small', text: '대화에 공유', onclick: () => opts.share(bm) }),
          h('button', { class: 'btn small', text: '이름', onclick: () => rename(bm) }),
          h('button', { class: 'btn small danger', text: '삭제', onclick: () => remove(bm) })))));
    };
    async function rename(bm) {
      const v = await dialog('책갈피 이름 바꾸기', [{ name: 'name', label: '이름', value: bm.name, required: true }], '저장');
      if (!v) return;
      try {
        const r = await api('PATCH', `/api/bookmarks/${bm.id}`, { name: v.name });
        Object.assign(bm, r.bookmark);
        render();
      } catch (e) { toast(e.message, true); }
    }
    async function remove(bm) {
      try {
        await api('DELETE', `/api/bookmarks/${bm.id}`);
        bookmarks.splice(bookmarks.indexOf(bm), 1);
        render();
      } catch (e) { toast(e.message, true); }
    }
    const addBtn = h('button', { class: 'btn small primary', text: '+ 지금 위치에 책갈피', onclick: async () => { if (await addBookmark(book, readerApi.reader, -1, bookmarks)) render(); } });
    return { el: h('div', { class: 'panel-col' }, h('div', { class: 'panel-tools' }, addBtn), box), render };
  }

  // ---------- 읽기 화면 (#read/<id>) ----------
  PE.readView = async (main, id) => {
    main.classList.add('full');
    const wrap = h('div', { class: 'read-wrap' });
    const pane = h('div', { class: 'read-pane' });
    const side = h('aside', { class: 'read-side', hidden: true });
    wrap.append(pane, side);
    main.replaceChildren(wrap);
    let book;
    try { book = (await api('GET', `/api/books/${id}`)).book; } catch (e) { pane.replaceChildren(h('p', { class: 'error center', text: e.message })); return; }
    const [bms, cm] = await Promise.all([
      api('GET', `/api/books/${id}/bookmarks`).catch(() => ({ bookmarks: [] })),
      api('GET', `/api/books/${id}/comments`).catch(() => ({ comments: [], rooms: [] })),
    ]);
    const bookmarks = bms.bookmarks;
    const store = { list: cm.comments, rooms: cm.rooms };
    let bmPanel;
    let cmPanel;
    const sideTabs = h('div', { class: 'tabs' });
    const sideBody = h('div', { class: 'tab-body' });
    const tabBtn = {};
    const showSide = (k) => {
      side.hidden = false;
      for (const [key, b] of Object.entries(tabBtn)) b.classList.toggle('active', key === k);
      sideBody.replaceChildren((k === 'comments' ? cmPanel : bmPanel).el);
    };
    tabBtn.bookmarks = h('button', { class: 'tab', text: '책갈피', onclick: () => showSide('bookmarks') });
    tabBtn.comments = h('button', { class: 'tab', text: '코멘트', onclick: () => showSide('comments') });
    sideTabs.append(tabBtn.bookmarks, tabBtn.comments, h('button', { class: 'tab close', text: '✕', title: '닫기', onclick: () => { side.hidden = true; } }));
    side.append(sideTabs, sideBody);
    const sideBtn = h('button', { class: 'btn small', text: '🔖 책갈피·코멘트', onclick: () => { if (side.hidden) showSide('comments'); else side.hidden = true; } });
    const room = store.rooms[0];
    const ra = await mountReader(pane, book, {
      back: h('a', { class: 'btn small', href: '#books', text: '← 목록' }),
      barExtra: h('span', {}, sideBtn, aiButton(book, () => ra), room ? h('a', { class: 'btn small', href: `/r/${room.code}`, text: `💬 ${room.title}` }) : ''),
      selActions: [
        { label: '책갈피 만들기', run: async (i) => { if (await addBookmark(book, ra.reader, i, bookmarks)) bmPanel.render(); ra.reader.select(-1); } },
        { label: '코멘트 남기기', run: (i) => { cmPanel.add(i); } },
        { label: 'AI 에게 묻기', run: (i) => askAI(book, ra, i) },
      ],
      onBadge: (i) => { showSide('comments'); cmPanel.filter(i); },
    });
    if (!ra) return;
    cmPanel = commentPanel(book, ra, store, {
      bookmarks: () => bookmarks,
      onCount: (n) => { tabBtn.comments.textContent = n ? `코멘트 ${n}` : '코멘트'; },
    });
    bmPanel = bookmarkPanel(book, ra, bookmarks, { comments: cmPanel.visible });
    cmPanel.render();
    bmPanel.render();
    // AI 가 커넥터로 남긴 코멘트(다른 기기·API 답 저장 포함)를 바로 보여 주고, 실시간 연결이 다시 맺어지면 빠진 것을 다시 불러온다
    const reloadComments = async () => {
      try { const r = await api('GET', `/api/books/${id}/comments`); store.list = r.comments; store.rooms = r.rooms; cmPanel.render(); } catch { /* 다음에 */ }
    };
    const offs = [
      onLive('comment-added', (c) => { if (c.bookId === book.id || (c.roomCode && store.rooms.some((r) => r.code === c.roomCode))) cmPanel.upsert(c); }),
      onLive('hello', reloadComments),
    ];
    cleanup = () => { offs.forEach((off) => off()); ra.destroy(); };
  };

  // PC 의 파일을 서버에 올리지 않고 읽는다. 읽던 위치는 이 브라우저에 둔다
  PE.readLocal = async (main, file) => {
    main.classList.add('full');
    const pane = h('div', { class: 'read-pane' });
    main.replaceChildren(h('div', { class: 'read-wrap' }, pane));
    const format = /\.pdf$/i.test(file.name) ? 'pdf' : 'epub';
    const localKey = `pe.local.${file.name}:${file.size}`;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(localKey)); } catch { /* 무시 */ }
    const book = { local: true, file, format, localKey, title: file.name.replace(/\.(epub|pdf)$/i, ''), progress: saved };
    let ra = null;
    const upBtn = state.me && h('button', { class: 'btn small', text: '내 ebook 에 올리기', title: '내 계정에 올려 다른 기기에서도 이어 읽습니다' });
    if (upBtn) {
      upBtn.addEventListener('click', async () => {
        upBtn.disabled = true;
        try {
          const r = await uploadFile(file, { name: file.name }, (p) => { upBtn.textContent = `올리는 중 ${Math.round(p * 100)}%`; });
          const p = ra && ra.reader.position();
          if (p && !r.duplicate) {
            await api('PUT', `/api/books/${r.book.id}/progress`, {
              position: p.position, offset: p.offset, total: p.total, percent: p.percent, at: Date.now(), device: 'Web',
            }).catch(() => {});
          }
          toast(r.duplicate ? '이미 내 ebook 에 있는 책입니다' : '내 ebook 에 올렸습니다');
          location.hash = `#read/${r.book.id}`;
        } catch (e) {
          toast(e.message, true);
          upBtn.disabled = false;
          upBtn.textContent = '내 ebook 에 올리기';
        }
      });
    }
    ra = await mountReader(pane, book, {
      back: h('span', {},
        h('a', { class: 'btn small', href: state.me ? '#books' : '#free', text: '← 목록' }),
        h('button', { class: 'btn small', text: '다른 파일', onclick: () => pickLocalFile() })),
      barExtra: h('span', {}, upBtn || '', aiButton(book, () => ra)),
      selActions: [{ label: 'AI 에게 묻기', run: (i) => askAI(book, ra, i) }],
    });
    if (!ra) return;
    cleanup = () => ra.destroy();
  };

  // ---------- 코멘트 (읽기 화면과 토론방이 함께 쓴다) ----------
  // 책을 읽다가 언제든 남긴다. 처음에는 나만 보고, 같은 책의 독서토론방에 공유하면 참가자들이 본다.
  // store = { list: 코멘트들, rooms: 공유할 수 있는 방들 }. opts.roomCode 가 있으면 그 방 + 내 나만 보기 코멘트만 보인다
  const SHARE_PRIVATE = '';
  const roomLabel = (c) => (c.roomCode ? `💬 ${c.roomTitle || '독서토론방'}` : '🔒 나만 보기');

  function commentPanel(book, readerApi, store, opts = {}) {
    const box = h('div', { class: 'list' });
    const tools = h('div', { class: 'panel-tools' });
    let only = -1;
    const reader = () => readerApi.reader;
    const me = () => (state.me ? state.me.id : -1);
    const mine = (c) => !!c.user && c.user.id === me();
    const inRoom = opts.roomCode;
    const isRoomOwner = (code) => !!code && store.rooms.some((r) => r.code === code && r.myStatus === 'owner');
    const visible = () => store.list.filter((c) => !inRoom || c.roomCode === inRoom || (!c.roomCode && mine(c)));
    const at = (c) => reader().resolve(c.position, c.anchor);
    const jump = opts.jump || ((c) => { reader().goTo(c, true); setTimeout(() => reader().flash(c.position, c.anchor), 350); });
    const shareOptions = () => [{ value: SHARE_PRIVATE, label: '🔒 나만 보기' }, ...store.rooms.map((r) => ({ value: r.code, label: `💬 ${r.title} 에 공유` }))];

    function render() {
      const list = visible();
      reader().setMarks({ comments: list, bookmarks: opts.bookmarks ? opts.bookmarks() : [] });
      opts.onCount && opts.onCount(list.length);
      const ids = new Set(list.map((c) => c.id));
      // 원 코멘트가 안 보이는 답글은 따로 한 줄로
      const roots = list.filter((c) => (!c.parentId || !ids.has(c.parentId)) && (only < 0 || at(c) === only));
      const myPrivate = inRoom ? list.filter((c) => !c.roomCode && !c.parentId && mine(c)) : [];
      tools.replaceChildren(
        h('button', { class: 'btn small primary', text: '+ 지금 위치에 코멘트', onclick: () => add(reader().position().position) }),
        myPrivate.length ? h('button', { class: 'btn small', text: `내 코멘트 ${myPrivate.length}개 모두 이 방에 공유`, onclick: () => shareAll(myPrivate) }) : '',
        only >= 0 ? h('span', { class: 'muted', text: `"${excerpt(reader().textOf(only), 24)}" 의 코멘트` }) : '',
        only >= 0 ? h('button', { class: 'btn small', text: '전체 보기', onclick: () => filter(-1) }) : '');
      if (!roots.length) {
        box.replaceChildren(h('p', { class: 'muted pad', text: inRoom
          ? '코멘트가 없습니다. 책에서 문단을 누르고 "코멘트"를 고르세요. 전에 이 책을 읽으며 남긴 내 코멘트도 여기 보이고, 이 방에 공유할 수 있습니다.'
          : '코멘트가 없습니다. 문단을 누르고 "코멘트"를 고르면 나만 보는 코멘트가 남습니다. 같은 책의 독서토론방에 공유할 수도 있습니다.' }));
        return;
      }
      roots.sort((a, b) => at(a) - at(b) || a.id - b.id);
      box.replaceChildren(...roots.map((c) => {
        const replies = list.filter((x) => x.parentId === c.id).sort((a, b) => a.id - b.id);
        return h('div', { class: `cm-thread${c.roomCode ? '' : ' private'}` },
          h('button', { class: 'cm-quote', text: `📖 ${excerpt(c.quote || reader().textOf(at(c)), 70)}`, onclick: () => jump(c) }),
          commentItem(c, acts(c), !inRoom || !c.roomCode ? roomLabel(c) : ''),
          replies.map((r) => commentItem(r, acts(r))));
      }));
    }

    function acts(c) {
      const root = !c.parentId;
      const own = mine(c);
      let share = '';
      if (own && root) {
        if (inRoom) {
          share = c.roomCode === inRoom
            ? h('button', { class: 'link', text: '나만 보기로', title: '이 방에서 빼고 나만 봅니다', onclick: () => move(c, SHARE_PRIVATE) })
            : h('button', { class: 'link', text: '이 방에 공유', onclick: () => move(c, inRoom) });
        } else if (store.rooms.length) {
          share = h('button', { class: 'link', text: c.roomCode ? '공유 바꾸기' : '토론방에 공유', onclick: () => chooseShare(c) });
        }
      }
      return h('div', { class: 'cm-acts' },
        root && (c.roomCode || own) && h('button', { class: 'link', text: '답글', onclick: () => reply(c) }),
        share,
        own && h('button', { class: 'link', text: '고치기', onclick: () => edit(c) }),
        (own || isRoomOwner(c.roomCode)) && h('button', { class: 'link danger', text: '삭제', onclick: () => del(c) }));
    }

    function upsert(c) {
      const i = store.list.findIndex((x) => x.id === c.id);
      if (i >= 0) store.list[i] = c; else store.list.push(c);
      render();
    }
    function remove(id) {
      store.list = store.list.filter((x) => x.id !== id && x.parentId !== id);
      render();
    }

    async function add(i) {
      const fields = [{ name: 'text', label: `"${excerpt(reader().textOf(i), 40)}" 에 남길 코멘트`, type: 'textarea', required: true }];
      if (store.rooms.length) fields.push({ name: 'room', label: '누가 볼까요?', type: 'select', value: inRoom || SHARE_PRIVATE, options: shareOptions() });
      const v = await dialog('코멘트 남기기', fields, '남기기',
        store.rooms.length ? '나만 보기로 남겨도 나중에 독서토론방에 공유할 수 있습니다.' : '나만 보는 코멘트입니다. 이 책으로 독서토론방을 만들면 거기에 공유할 수 있습니다.');
      if (!v) return;
      try {
        const r = await api('POST', `/api/books/${book.id}/comments`, {
          position: i, anchor: PE.anchorOf(reader().blocks[i]), quote: excerpt(reader().textOf(i), 200), text: v.text, room: v.room || null,
        });
        reader().select(-1);
        upsert(r.comment);
        toast(r.comment.roomCode ? '코멘트를 남겨 토론방에 공유했습니다' : '코멘트를 남겼습니다 (나만 보기)');
      } catch (e) { toast(e.message, true); }
    }
    async function reply(c) {
      const v = await dialog('답글', [{ name: 'text', label: `${userName(c.user)} 님의 코멘트에 답글`, type: 'textarea', required: true }], '남기기');
      if (!v) return;
      try { upsert((await api('POST', `/api/books/${book.id}/comments`, { parentId: c.id, text: v.text })).comment); } catch (e) { toast(e.message, true); }
    }
    async function edit(c) {
      const v = await dialog('코멘트 고치기', [{ name: 'text', label: '코멘트', type: 'textarea', value: c.text, required: true }], '저장');
      if (!v) return;
      try { upsert((await api('PATCH', `/api/comments/${c.id}`, { text: v.text })).comment); } catch (e) { toast(e.message, true); }
    }
    async function chooseShare(c) {
      const v = await dialog('코멘트 공유', [{ name: 'room', label: '누가 볼까요?', type: 'select', value: c.roomCode || SHARE_PRIVATE, options: shareOptions() }], '저장',
        '독서토론방에 공유하면 그 방 참가자들이 이 코멘트를 보고 답글을 달 수 있습니다.');
      if (v) move(c, v.room);
    }
    async function move(c, code) {
      try {
        upsert((await api('PATCH', `/api/comments/${c.id}`, { room: code || null })).comment);
        toast(code ? '독서토론방에 공유했습니다' : '나만 보기로 바꿨습니다');
      } catch (e) { toast(e.message, true); }
    }
    async function shareAll(list) {
      if (!confirm(`나만 보던 코멘트 ${list.length}개를 이 방 참가자들과 공유할까요?`)) return;
      let n = 0;
      for (const c of list) {
        try { upsert((await api('PATCH', `/api/comments/${c.id}`, { room: inRoom })).comment); n++; } catch (e) { toast(e.message, true); break; }
      }
      if (n) toast(`코멘트 ${n}개를 공유했습니다`);
    }
    async function del(c) {
      if (!confirm('이 코멘트를 지울까요?')) return;
      try { await api('DELETE', `/api/comments/${c.id}`); remove(c.id); } catch (e) { toast(e.message, true); }
    }
    function filter(i) { only = i; render(); }

    return { el: h('div', { class: 'panel-col' }, tools, box), render, visible, add, filter, upsert, remove };
  }

  function commentItem(c, acts, badge) {
    return h('div', { class: `cm${c.parentId ? ' reply' : ''}` },
      h('div', { class: 'cm-head' }, h('strong', { text: userName(c.user) }),
        h('span', { class: 'muted', text: ` · ${fmtTime(c.createdAt)}${c.updatedAt ? ' (고침)' : ''}` }),
        badge ? h('span', { class: `cm-badge${c.roomCode ? '' : ' private'}`, text: badge }) : ''),
      h('div', { class: 'cm-text', text: c.text }),
      acts || '');
  }

  // ---------- AI 와 이야기하기 ----------
  // 두 방식 (ai.js): ⚡ API 키 방식 — 내 키로 이 화면에서 바로 답을 받고, 원하면 그 문단에 코멘트로 남긴다
  //                  🤖 커넥터 방식 — 내 Claude·ChatGPT·Gemini 대화창으로 넘긴다. 커넥터가 연결되어 있으면 책 번호·문단만 주고
  //                     AI 가 개인 ebook 커넥터로 직접 읽는다 (코멘트도 add_comment 로 남기면 실시간으로 이 화면에 보인다)
  const AI_TEXT_MAX = 60000;
  const AI_COPY = 'copy';

  function aiButton(book, getRa) {
    return h('button', { class: 'btn small', text: '🤖 AI', title: 'AI 와 이야기하기 — 지금 읽는 장을 AI 와 이야기합니다', onclick: () => {
      let ra = null;
      try { ra = getRa(); } catch { /* 아직 책을 여는 중 */ }
      if (ra) askAI(book, ra, -1);
    } });
  }

  function chapterRange(content, i) {
    const ch = content.chapters || [];
    let start = 0;
    let end = content.blocks.length;
    let title = '';
    for (let k = 0; k < ch.length; k++) {
      if (ch[k].start <= i) { start = ch[k].start; title = ch[k].title; end = k + 1 < ch.length ? ch[k + 1].start : content.blocks.length; }
    }
    return { start, end, title };
  }

  function blockText(reader, from, to) {
    const out = [];
    let len = 0;
    for (let k = Math.max(0, from); k < Math.min(to, reader.blocks.length) && len < AI_TEXT_MAX; k++) {
      const t = reader.blocks[k].text;
      if (t) { out.push(t); len += t.length + 2; }
    }
    const s = out.join('\n\n');
    return s.length > AI_TEXT_MAX ? `${s.slice(0, AI_TEXT_MAX)}\n…(이하 생략)` : s;
  }

  async function askAI(book, ra, i) {
    const { aiConf, API_AIS, AIS } = PEAI;
    const reader = ra.reader;
    const here = i >= 0 ? i : reader.position().position;
    if (!reader.blocks.some((b) => b.text)) { toast('이 책은 글자를 꺼낼 수 없습니다 (사진으로 된 PDF 등)', true); return; }
    const scopes = i >= 0
      ? [{ value: 'para', label: '이 문단' }, { value: 'near', label: '이 문단과 앞뒤 문맥' }, { value: 'chapter', label: '이 장 전체' }]
      : [{ value: 'chapter', label: '지금 읽는 장 전체' }, { value: 'near', label: '지금 보이는 곳 근처' }];
    const ask = {
      para: '이 문단의 뜻과 앞뒤 맥락을 쉽게 설명해 주고, 함께 생각해 볼 질문을 2~3개 던져 주세요.',
      near: '이 부분의 내용을 정리해 주고, 함께 토론할 만한 질문을 3개 던져 주세요. 제가 답하면 이어서 토론해 주세요.',
      chapter: '이 장의 핵심 내용을 정리해 주고, 저와 토론할 질문을 3개 던져 주세요. 제가 답하면 이어서 토론해 주세요.',
    };
    // API(내 키, 바로) + 커넥터 AI(대화창으로) + 복사만. 키가 있으면 API 가 먼저 선택된다
    const targets = [...PEAI.apiOptions(), ...PEAI.aiOptions(), { value: AI_COPY, label: '📋 복사만 하기' }];
    const hint = (to) => {
      const p = to.startsWith('api:') ? to.slice(4) : '';
      const k = to.startsWith('ai:') ? to.slice(3) : '';
      if (p) return `${API_AIS[p].name} API 로 이 화면에서 바로 답을 받습니다 (${aiConf.modelOf(p)}, 한 번에 ${API_AIS[p].cost[aiConf.modelOf(p)] || '조금'}). 사용한 만큼 ${API_AIS[p].vendor} 에 요금이 나옵니다.`;
      if (k && PEAI.aiLinked(k) && !book.local) return `${AIS[k].name} 에 커넥터가 연결되어 있어, 책 번호와 위치만 보내고 ${AIS[k].name} 가 본문을 직접 읽습니다. 구독 그대로라 추가 요금이 없습니다.`;
      if (k) return `본문과 질문을 담은 글을 ${AIS[k].name} 대화창으로 보냅니다. 구독 그대로라 추가 요금이 없습니다 (로그인되어 있어야 합니다).`;
      return '본문과 질문을 담은 글을 복사합니다. 원하는 AI 대화창에 붙여넣으세요.';
    };
    const v = await dialog('AI 와 이야기하기', [
      { name: 'scope', label: '보낼 본문', type: 'select', value: scopes[0].value, options: scopes },
      { name: 'q', label: '묻고 싶은 것 (비워 두면 기본 질문)', type: 'textarea', rows: 3 },
      { name: 'to', label: '어떤 AI 와 이야기할까요?', type: 'select', value: PEAI.defaultChoice(), options: targets,
        onchange: (val, inputs) => { const n = inputs.to.closest('form').querySelector('p.muted'); if (n) n.textContent = hint(val); } },
    ], '보내기', ' ');
    if (!v) return;
    const content = ra.content;
    let ch = chapterRange(content, here);
    // 표지·그림만 있는 장이면 글이 있는 다음 장으로
    for (let n = 0; n < 5 && ch.end < content.blocks.length && !blockText(reader, ch.start, ch.end).trim(); n++) ch = chapterRange(content, ch.end);
    let text;
    let what;
    if (v.scope === 'para') { text = reader.blocks[here].text || ''; what = '한 문단'; }
    else if (v.scope === 'near') { text = blockText(reader, here - 4, here + 5); what = '일부'; }
    else { text = blockText(reader, ch.start, ch.end); what = ch.title ? `「${ch.title}」 장` : '한 부분'; }
    if (!text.trim()) { toast('보낼 글이 없습니다', true); return; }
    const range = v.scope === 'para' ? [here, here + 1] : v.scope === 'near' ? [Math.max(0, here - 4), here + 5] : [ch.start, ch.end];
    // 그 범위에 남긴 코멘트도 함께 보낸다
    const notes = (reader.marks?.comments || []).filter((c) => { const k = reader.resolve(c.position, c.anchor); return k >= range[0] && k < range[1]; }).slice(0, 30)
      .map((c) => `- "${excerpt(c.quote || reader.textOf(reader.resolve(c.position, c.anchor)), 60)}" → ${c.text} (${userName(c.user)})`);
    const question = (v.q || '').trim() || ask[v.scope];
    const full = PEAI.connectorPrompt.talk({ book, what, range, question, text, notes, linked: false });

    const p = PEAI.pickApi(v.to);
    if (p) return answerWithApi(book, ra, { p, prompt: full, position: v.scope === 'chapter' ? ch.start : here, question });
    if (v.to === AI_COPY) {
      toast(await PEAI.copyText(full) ? '복사했습니다. 원하는 AI 대화창에 붙여넣으세요' : '복사하지 못했습니다', false);
      return;
    }
    if (!PEAI.pickAi(v.to)) return;
    const linked = PEAI.aiLinked() && !book.local && book.format === 'epub';
    const prompt = linked ? PEAI.connectorPrompt.talk({ book, what, range, question, linked, position: here }) : full;
    const msg = await PEAI.sendToAi(prompt, { linked });
    if (msg) toast(msg);
  }

  // API 키 방식: 이 화면에서 답을 조금씩 받아 보여 주고, 원하면 그 문단에 코멘트(나만 보기)로 남긴다
  function answerWithApi(book, ra, { p, prompt, position, question }) {
    const { API_AIS } = PEAI;
    const out = h('div', { class: 'ai-answer', text: '생각하는 중…' });
    const ctl = new AbortController();
    let answer = null;
    const m = PEAI.modal(`⚡ ${API_AIS[p].name} 의 답`, h('div', {},
      h('p', { class: 'muted', text: question }), out), [{ label: '그만', onClick: () => ctl.abort() }], { onClose: () => ctl.abort() });
    PEAI.talkWithApi({ p, prompt, signal: ctl.signal, onText: (t) => { out.textContent = t; out.scrollTop = out.scrollHeight; } })
      .then((r) => {
        answer = r;
        out.textContent = r.text || '(답이 비었습니다)';
        m.setButtons([
          { label: '복사', onClick: async () => { toast(await PEAI.copyText(r.text) ? '복사했습니다' : '복사하지 못했습니다'); return false; } },
          !book.local && { label: '이 문단에 코멘트로 남기기', onClick: () => saveAnswer(book, ra, position, answer) },
          { label: '닫기', kind: 'primary' },
        ]);
      })
      .catch((e) => {
        if (e.name === 'AbortError') return;
        out.textContent = '';
        out.append(h('span', { class: 'error', text: e.message }));
        m.setButtons([{ label: '닫기' }]);
      });
  }

  // 커넥터로 AI 가 남긴 코멘트(MCP add_comment)와 같은 모양: 나만 보기, 🤖 표시. 화면은 'comment-added' 실시간 이벤트로 갱신된다
  async function saveAnswer(book, ra, position, r) {
    const reader = ra.reader;
    const head = `🤖 ${r.author}: `;
    const body = r.text.length + head.length > 2000 ? `${r.text.slice(0, 2000 - head.length - 2)}…` : r.text;
    try {
      await api('POST', `/api/books/${book.id}/comments`, {
        position, anchor: PE.anchorOf(reader.blocks[position]), quote: excerpt(reader.textOf(position), 200), text: head + body, room: null,
      });
      toast('코멘트로 남겼습니다 (나만 보기)');
    } catch (e) { toast(e.message, true); return false; }
  }

  // ---------- 독서토론방 (/r/<code>) ----------
  PE.roomView = async (main, code) => {
    main.classList.add('full');
    main.replaceChildren(h('p', { class: 'muted center', text: '독서토론방을 여는 중…' }));
    let info;
    try { info = (await api('GET', `/api/rooms/${code}`)).room; } catch (e) {
      main.replaceChildren(h('div', { class: 'join-card' }, h('h2', { text: '독서토론방' }), h('p', { class: 'error', text: e.message }),
        h('a', { class: 'btn', href: '/#rooms', text: '내 독서토론방으로' })));
      return;
    }
    if (info.myStatus === 'owner' || info.myStatus === 'active') return openRoom(main, info);
    joinCard(main, info);
  };

  function joinCard(main, room) {
    const err = h('p', { class: 'error' });
    const pw = h('input', { type: 'password', autocomplete: 'off', placeholder: '참가 비밀번호' });
    const btn = h('button', { class: 'btn primary', text: room.joinMode === 'approval' ? '참가 신청' : '참가하기' });
    const card = h('div', { class: 'join-card' },
      h('p', { class: 'muted', text: '독서토론방에 초대받았습니다' }),
      h('h2', { text: room.title }),
      room.description && h('p', { text: room.description }),
      h('div', { class: 'join-book' },
        h('div', { class: 'ph small' }, h('span', { text: room.book.title })),
        h('div', {}, h('strong', { text: room.book.title }), h('div', { class: 'muted', text: room.book.author || '' }),
          h('div', { class: 'muted', text: `방장 ${room.ownerName || room.owner} · 참가자 ${room.memberCount}명` }))),
      h('p', { class: 'muted', text: `참가 방식: ${JOIN_LABEL[room.joinMode]}` }),
      h('p', { class: 'notice', text: '참가하면 이 책의 ebook 을 받아 읽을 수 있습니다. 책을 구매하지 않고 ebook 을 받으면 저작권법 위반이 될 수 있으니, 책을 구매한 뒤 참가하세요.' }));
    if (!state.me) {
      card.append(h('p', { text: '참가하려면 Begent 계정으로 로그인하세요. 계정이 없으면 로그인 화면에서 만들 수 있습니다.' }),
        h('div', { class: 'btns' },
          h('a', { class: 'btn primary', href: `/auth/sso/start?return=${encodeURIComponent(location.pathname)}`, text: 'Begent 계정으로 로그인' })));
      main.replaceChildren(card);
      return;
    }
    if (room.myStatus === 'pending') {
      card.append(h('p', { class: 'notice', text: '참가 신청을 보냈습니다. 방장이 승인하면 들어갈 수 있습니다.' }));
      main.replaceChildren(card);
      const t = setInterval(async () => {
        try {
          const r = (await api('GET', `/api/rooms/${room.code}`)).room;
          if (r.myStatus === 'active') { clearInterval(t); openRoom(main, r); }
          else if (!r.myStatus) { clearInterval(t); PE.roomView(main, room.code); }
        } catch { /* 다음에 */ }
      }, 5000);
      cleanup = () => clearInterval(t);
      return;
    }
    if (room.joinMode === 'password') card.append(h('label', { class: 'field' }, '참가 비밀번호', pw));
    card.append(err, btn);
    btn.onclick = async () => {
      btn.disabled = true;
      err.textContent = '';
      try {
        const r = await api('POST', `/api/rooms/${room.code}/join`, { password: pw.value });
        if (r.status === 'active') { toast('독서토론방에 들어왔습니다'); openRoom(main, r.room); } else PE.roomView(main, room.code);
      } catch (e) { err.textContent = e.message; btn.disabled = false; }
    };
    main.replaceChildren(card);
  }

  async function openRoom(main, room) {
    const code = room.code;
    let book;
    try { book = (await api('GET', `/api/books/${room.book.id}`)).book; } catch (e) {
      main.replaceChildren(h('p', { class: 'error center', text: e.message }));
      return;
    }
    const isOwner = room.myStatus === 'owner';
    const S = {
      peerId: null, peers: [], baton: null, follow: true, inCall: false,
      bookmarks: [], messages: [], members: [], destroyed: false,
    };
    const store = { list: [], rooms: [room] };
    let cm = null;

    // ----- 레이아웃 -----
    const videos = h('div', { class: 'videos', hidden: true });
    const bookPane = h('div', { class: 'room-book' });
    const tabs = h('div', { class: 'tabs' });
    const tabBody = h('div', { class: 'tab-body' });
    const side = h('aside', { class: 'room-side' }, videos, tabs, tabBody);
    const callBtn = h('button', { class: 'btn small primary', text: '🎥 화상토론 참가' });
    const micBtn = h('button', { class: 'btn small', text: '🎤 끄기', hidden: true });
    const camBtn = h('button', { class: 'btn small', text: '📷 끄기', hidden: true });
    const batonBox = h('span', { class: 'baton' });
    const followChk = h('input', { type: 'checkbox', checked: true });
    const followLbl = h('label', { class: 'check small', title: '발표권을 가진 사람이 보는 곳을 함께 봅니다' }, followChk, '발표자 따라가기');
    const onlineLbl = h('span', { class: 'muted small' });
    const head = h('div', { class: 'room-head' },
      h('a', { class: 'btn small', href: '/#rooms', text: '←' }),
      h('div', { class: 'room-title' }, h('strong', { text: room.title }), h('span', { class: 'muted', text: ` · ${book.title}` }), ' ', onlineLbl),
      h('div', { class: 'room-acts' }, batonBox, followLbl, callBtn, micBtn, camBtn,
        aiButton(book, () => ra),
        h('button', { class: 'btn small', text: '🔗 초대 링크', onclick: () => inviteDialog(room) })));
    main.replaceChildren(h('div', { class: 'room' }, head, h('div', { class: 'room-body' }, bookPane, side)));

    // ----- 리더 -----
    const ra = await mountReader(bookPane, book, {
      selActions: [
        { label: '책갈피 만들기', run: async (i) => { if (await addBookmark(book, ra.reader, i, S.bookmarks)) { bm.render(); } ra.reader.select(-1); } },
        { label: '코멘트 남기기', run: (i) => cm && cm.add(i) },
        { label: '이 위치 공유', run: (i) => { shareLocation(i); ra.reader.select(-1); } },
        { label: 'AI 에게 묻기', run: (i) => askAI(book, ra, i) },
      ],
      onBadge: (i) => { showTab('comments'); cm && cm.filter(i); },
    });
    if (!ra) return;
    const reader = ra.reader;

    // ----- 탭 -----
    const TABS = { chat: '대화', comments: '코멘트', bookmarks: '책갈피', members: '참가자' };
    let current = 'chat';
    const tabBtns = {};
    for (const [k, label] of Object.entries(TABS)) {
      tabBtns[k] = h('button', { class: 'tab', text: label, onclick: () => showTab(k) });
      tabs.append(tabBtns[k]);
    }
    const panes = {};
    function showTab(k) {
      current = k;
      for (const [key, b] of Object.entries(tabBtns)) b.classList.toggle('active', key === k);
      tabBody.replaceChildren(panes[k].el);
      if (k === 'chat') { panes.chat.unread = 0; updateBadges(); panes.chat.scrollEnd(); }
    }
    function updateBadges() {
      tabBtns.chat.textContent = panes.chat.unread ? `대화 (${panes.chat.unread})` : '대화';
      tabBtns.comments.textContent = `코멘트 ${(cm && cm.visible().length) || ''}`.trim();
      const pending = S.members.filter((m) => m.status === 'pending').length;
      tabBtns.members.textContent = `참가자 ${S.members.filter((m) => m.status === 'active').length}${pending ? ` (+${pending})` : ''}`;
    }

    // 대화
    const msgList = h('div', { class: 'chat-list' });
    const msgInput = h('textarea', { rows: 2, placeholder: '메시지 (Enter 보내기, Shift+Enter 줄바꿈)', maxlength: 2000 });
    const sendBtn = h('button', { class: 'btn primary small', text: '보내기' });
    const locBtn = h('button', { class: 'btn small', text: '📍 지금 위치', title: '내가 보고 있는 위치를 대화에 공유' });
    panes.chat = {
      unread: 0,
      el: h('div', { class: 'panel-col chat' }, msgList, h('div', { class: 'chat-input' }, msgInput, h('div', { class: 'chat-btns' }, locBtn, sendBtn))),
      scrollEnd: () => { msgList.scrollTop = msgList.scrollHeight; },
    };
    function msgNode(m) {
      if (m.kind === 'system') return h('div', { class: 'msg sys', text: `${m.text} · ${fmtTime(m.createdAt)}` });
      const mine = m.user && m.user.id === state.me.id;
      const loc = m.kind === 'location' && h('button', { class: 'loc', onclick: () => jump(m) },
        h('strong', { text: `📍 ${m.label || '위치'}` }),
        h('span', { text: '이 위치로 이동' }));
      return h('div', { class: `msg${mine ? ' mine' : ''}` },
        !mine && h('div', { class: 'msg-who', text: userName(m.user) }),
        h('div', { class: 'msg-bubble' }, m.text && h('div', { class: 'msg-text', text: m.text }), loc),
        h('div', { class: 'msg-time', text: fmtTime(m.createdAt) }));
    }
    function addMessage(m, fromLive) {
      if (S.messages.some((x) => x.id === m.id)) return;
      S.messages.push(m);
      const atEnd = msgList.scrollHeight - msgList.scrollTop - msgList.clientHeight < 60;
      msgList.append(msgNode(m));
      if (atEnd || (m.user && m.user.id === state.me.id)) panes.chat.scrollEnd();
      if (fromLive && current !== 'chat' && m.kind !== 'system') { panes.chat.unread++; updateBadges(); }
    }
    async function send() {
      const text = msgInput.value.trim();
      if (!text) return;
      sendBtn.disabled = true;
      try {
        const r = await api('POST', `/api/rooms/${code}/messages`, { text });
        msgInput.value = '';
        addMessage(r.message);
      } catch (e) { toast(e.message, true); }
      sendBtn.disabled = false;
      msgInput.focus();
    }
    sendBtn.onclick = send;
    msgInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
    });
    async function shareLocation(i, label) {
      const idx = i >= 0 ? i : reader.position().position;
      try {
        const r = await api('POST', `/api/rooms/${code}/messages`, {
          kind: 'location', position: idx, anchor: PE.anchorOf(reader.blocks[idx]),
          label: label || excerpt(reader.textOf(idx), 50), text: msgInput.value.trim(),
        });
        msgInput.value = '';
        addMessage(r.message);
        showTab('chat');
      } catch (e) { toast(e.message, true); }
    }
    locBtn.onclick = () => shareLocation(-1);
    function jump(p) {
      if (S.follow && !iHoldBaton() && S.baton) { followChk.checked = false; S.follow = false; toast('발표자 따라가기를 멈췄습니다'); }
      reader.goTo(p, true);
      setTimeout(() => reader.flash(p.position, p.anchor), 350);
      if (iHoldBaton()) setTimeout(sendPos, 500);
    }

    // 코멘트: 이 방에 공유된 것 + 이 책을 읽으며 남긴 내 나만 보기 코멘트 (이 방으로 옮길 수 있다)
    cm = commentPanel(book, ra, store, {
      roomCode: code, jump,
      bookmarks: () => S.bookmarks,
      onCount: () => updateBadges(),
    });
    panes.comments = cm;
    async function reloadComments() {
      try {
        const r = await api('GET', `/api/books/${book.id}/comments`);
        store.list = r.comments;
        store.rooms = r.rooms;
        cm.render();
      } catch { /* 다음에 */ }
    }

    // 책갈피 (내 것, 대화에 공유 가능)
    const bm = bookmarkPanel(book, ra, S.bookmarks, {
      comments: () => cm.visible(),
      share: (b) => shareLocation(reader.resolve(b.position, b.anchor), `🔖 ${b.name}`),
    });
    panes.bookmarks = bm;

    // 참가자
    const memList = h('div', { class: 'list' });
    panes.members = { el: h('div', { class: 'panel-col' }, memList) };
    async function loadMembers() {
      try {
        S.members = (await api('GET', `/api/rooms/${code}/members`)).members;
        renderMembers();
      } catch { /* 무시 */ }
    }
    function renderMembers() {
      updateBadges();
      const online = new Set(S.peers.map((p) => p.userId));
      const inCall = new Set(S.peers.filter((p) => p.inCall).map((p) => p.userId));
      const pending = S.members.filter((m) => m.status === 'pending');
      const active = S.members.filter((m) => m.status === 'active');
      memList.replaceChildren(
        pending.length ? h('div', { class: 'sub-head', text: `참가 신청 ${pending.length}` }) : '',
        ...pending.map((m) => h('div', { class: 'item' },
          h('div', { class: 'item-main' }, h('strong', { text: m.name || m.username }), h('span', { class: 'muted', text: m.username })),
          h('div', { class: 'item-acts' },
            h('button', { class: 'btn small primary', text: '승인', onclick: () => memberAct(m, 'approve') }),
            h('button', { class: 'btn small', text: '거절', onclick: () => memberAct(m, 'remove') })))),
        h('div', { class: 'sub-head', text: `참가자 ${active.length}` }),
        ...active.map((m) => h('div', { class: 'item' },
          h('div', { class: 'item-main' },
            h('strong', {}, h('i', { class: `dot${online.has(m.userId) ? ' on' : ''}` }), m.name || m.username,
              m.isOwner ? h('span', { class: 'badge', text: '방장' }) : '', inCall.has(m.userId) ? ' 🎥' : ''),
            h('span', { class: 'muted', text: m.username })),
          h('div', { class: 'item-acts' },
            isOwner && !m.isOwner && h('button', { class: 'btn small', text: '내보내기', onclick: () => memberAct(m, 'remove') })))),
        h('div', { class: 'panel-tools end' },
          isOwner ? h('button', { class: 'btn small', text: '방 설정', onclick: settings }) : '',
          isOwner ? h('button', { class: 'btn small danger', text: '방 지우기', onclick: delRoom })
            : h('button', { class: 'btn small danger', text: '방 나가기', onclick: leaveRoom })));
    }
    async function memberAct(m, act) {
      try {
        if (act === 'approve') await api('POST', `/api/rooms/${code}/members/${m.userId}`, {});
        else {
          if (m.status === 'active' && !confirm(`${m.name || m.username} 님을 내보낼까요?`)) return;
          await api('DELETE', `/api/rooms/${code}/members/${m.userId}`);
        }
        loadMembers();
      } catch (e) { toast(e.message, true); }
    }
    async function settings() {
      const v = await dialog('방 설정', [
        { name: 'title', label: '방 이름', value: room.title, required: true },
        { name: 'description', label: '소개 (선택)', value: room.description },
        { name: 'joinMode', label: '참가 방식', type: 'select', value: room.joinMode, options: Object.entries(JOIN_LABEL).map(([value, label]) => ({ value, label })),
          onchange: (val, inputs) => { inputs.password.closest('label').hidden = val !== 'password'; } },
        { name: 'password', label: '참가 비밀번호 (바꿀 때만)', type: 'password', autocomplete: 'new-password' },
      ], '저장');
      if (!v) return;
      try {
        const r = await api('PATCH', `/api/rooms/${code}`, v);
        Object.assign(room, r.room);
        toast('저장했습니다');
      } catch (e) { toast(e.message, true); }
    }
    async function delRoom() {
      if (!confirm('독서토론방을 지울까요? 대화와 코멘트도 모두 지워집니다. (책은 남습니다)')) return;
      try { await api('DELETE', `/api/rooms/${code}`); location.href = '/#rooms'; } catch (e) { toast(e.message, true); }
    }
    async function leaveRoom() {
      if (!confirm('독서토론방에서 나갈까요?')) return;
      try { await api('DELETE', `/api/rooms/${code}/members/${state.me.id}`); location.href = '/#rooms'; } catch (e) { toast(e.message, true); }
    }

    // ----- 처음 불러오기 -----
    showTab('chat');
    const [msgs, cms, bms] = await Promise.all([
      api('GET', `/api/rooms/${code}/messages`).catch(() => ({ messages: [] })),
      api('GET', `/api/books/${book.id}/comments`).catch(() => ({ comments: [], rooms: [room] })),
      api('GET', `/api/books/${book.id}/bookmarks`).catch(() => ({ bookmarks: [] })),
    ]);
    msgs.messages.forEach((m) => addMessage(m));
    store.list = cms.comments;
    store.rooms = cms.rooms.length ? cms.rooms : [room];
    S.bookmarks.push(...bms.bookmarks);
    cm.render();
    bm.render();
    loadMembers();

    // ----- 실시간 -----
    const iHoldBaton = () => S.baton && S.baton.peerId === S.peerId;
    let es = null;
    function connect() {
      es = new EventSource(`/api/rooms/${code}/events`);
      es.addEventListener('hello', (e) => {
        const d = JSON.parse(e.data);
        const reconnect = !!S.peerId;
        S.peerId = d.peerId;
        if (d.pos && S.follow) reader.goTo(d.pos);
        // 연결이 다시 맺어졌거나, 연결되기 전에 화상토론 참가를 눌렀으면 이제 알린다
        if (S.inCall) {
          if (reconnect) rtc.closeAll();
          live('join-call', { mic: micOn, cam: camOn });
        }
      });
      es.addEventListener('presence', (e) => {
        const d = JSON.parse(e.data);
        S.peers = d.peers;
        S.baton = d.baton;
        onlineLbl.textContent = `· 접속 ${new Set(d.peers.map((p) => p.userId)).size}명`;
        renderBaton();
        rtc.sync();
        if (current === 'members') renderMembers();
      });
      es.addEventListener('message', (e) => addMessage(JSON.parse(e.data), true));
      es.addEventListener('comment', (e) => cm.upsert(JSON.parse(e.data)));
      // 내 코멘트가 방에서 빠졌으면(다른 기기에서 나만 보기로) 지우지 않고 다시 불러온다
      es.addEventListener('comment-delete', (e) => {
        const id = JSON.parse(e.data).id;
        const c = store.list.find((x) => x.id === id);
        if (c && c.user && c.user.id === state.me.id) reloadComments(); else cm.remove(id);
      });
      es.addEventListener('members', (e) => {
        const d = JSON.parse(e.data);
        if (d.pending && isOwner) toast(`${d.pending} 님이 참가를 신청했습니다 (참가자 탭)`);
        loadMembers();
      });
      es.addEventListener('pos', (e) => {
        const p = JSON.parse(e.data);
        if (S.follow && p.by !== S.peerId) reader.goTo(p, true);
      });
      es.addEventListener('signal', (e) => rtc.onSignal(JSON.parse(e.data)));
      es.addEventListener('baton-request', async (e) => {
        const d = JSON.parse(e.data);
        if (confirm(`${d.name} 님이 발표권을 요청합니다. 넘길까요?`)) batonAct('give', d.from);
      });
      es.addEventListener('room', (e) => Object.assign(room, JSON.parse(e.data)));
      es.addEventListener('kicked', (e) => {
        const d = JSON.parse(e.data);
        es.close();
        alert(d.reason);
        location.href = '/#rooms';
      });
      es.onerror = () => { if (es.readyState === EventSource.CLOSED && !S.destroyed) setTimeout(connect, 3000); };
    }
    connect();

    async function live(action, extra = {}) {
      if (!S.peerId) return;
      try { await api('POST', `/api/rooms/${code}/live`, { peerId: S.peerId, action, ...extra }); } catch (e) { toast(e.message, true); }
    }

    // ----- 발표권 -----
    function renderBaton() {
      const b = S.baton;
      const others = S.peers.filter((p) => p.peerId !== S.peerId);
      let content;
      if (!b) {
        content = [h('button', { class: 'btn small', text: '🎙 발표권 가져오기', title: '내가 보는 위치를 모두가 함께 봅니다', onclick: () => batonAct('take') })];
      } else if (b.peerId === S.peerId) {
        const sel = h('select', { class: 'small' }, h('option', { value: '', text: '넘기기…' }),
          others.map((p) => h('option', { value: p.peerId, text: p.name || p.username })));
        sel.onchange = () => { if (sel.value) batonAct('give', sel.value); };
        content = [h('span', { class: 'pill on', text: '🎙 내가 발표 중' }), others.length ? sel : '',
          h('button', { class: 'btn small', text: '내려놓기', onclick: () => batonAct('release') })];
      } else {
        content = [h('span', { class: 'pill', text: `🎙 ${b.name} 발표 중` }),
          h('button', { class: 'btn small', text: isOwner ? '가져오기' : '발표권 요청', onclick: () => batonAct(isOwner ? 'take' : 'request') })];
      }
      batonBox.replaceChildren(...content);
      followLbl.hidden = !b || b.peerId === S.peerId;
      document.querySelectorAll('.tile').forEach((t) => t.classList.toggle('speaker', !!b && (t.dataset.peer === b.peerId || (t.dataset.peer === 'local' && b.peerId === S.peerId))));
    }
    async function batonAct(action, to) {
      try {
        const r = await api('POST', `/api/rooms/${code}/baton`, { peerId: S.peerId, action, to });
        if (r.requested) toast('발표권을 요청했습니다');
        if (action === 'take') setTimeout(sendPos, 300);
      } catch (e) { toast(e.message, true); }
    }
    let lastPos = '';
    function sendPos() {
      if (!iHoldBaton()) return;
      const p = reader.position();
      const key = `${p.position}:${p.frac.toFixed(2)}`;
      if (key === lastPos) return;
      lastPos = key;
      api('POST', `/api/rooms/${code}/pos`, { peerId: S.peerId, position: p.position, anchor: p.anchor, frac: Number(p.frac.toFixed(3)) }).catch(() => {});
    }
    reader.onMove(sendPos);
    followChk.onchange = () => { S.follow = followChk.checked; if (S.follow) api('GET', `/api/rooms/${code}`).catch(() => {}); };
    // 따라가는 중에 직접 스크롤하면 따라가기를 멈춘다
    const manual = () => {
      if (S.follow && S.baton && !iHoldBaton()) {
        S.follow = false;
        followChk.checked = false;
        toast('직접 움직여서 발표자 따라가기를 멈췄습니다. 다시 켜면 발표자 위치로 갑니다');
      }
    };
    reader.onUser(manual);

    // ----- 화상토론 (WebRTC, 참가자끼리 직접 연결) -----
    const rtc = {
      local: null,
      pcs: new Map(), // peerId → { pc, pendingIce, tile }
      ice: null,
      async start() {
        try {
          rtc.local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: { width: { ideal: 640 }, height: { ideal: 360 }, facingMode: 'user' } });
        } catch {
          try { rtc.local = await navigator.mediaDevices.getUserMedia({ audio: true }); toast('카메라를 쓸 수 없어 음성으로만 참가합니다'); } catch (e) {
            toast('카메라·마이크를 쓸 수 없습니다. 브라우저 권한을 확인하세요', true);
            return false;
          }
        }
        if (!rtc.ice) rtc.ice = (await api('GET', '/api/turn').catch(() => ({ iceServers: [] }))).iceServers;
        rtc.tile('local', `${displayName(state.me)} (나)`, rtc.local, true);
        return true;
      },
      stop() {
        rtc.closeAll();
        rtc.local?.getTracks().forEach((t) => t.stop());
        rtc.local = null;
        videos.replaceChildren();
      },
      closeAll() {
        for (const id of [...rtc.pcs.keys()]) rtc.close(id);
      },
      close(id) {
        const x = rtc.pcs.get(id);
        if (!x) return;
        x.pc.close();
        rtc.pcs.delete(id);
        videos.querySelector(`.tile[data-peer="${id}"]`)?.remove();
      },
      tile(id, name, stream, muted) {
        let t = videos.querySelector(`.tile[data-peer="${id}"]`);
        if (!t) {
          const v = h('video', { autoplay: true, playsinline: true });
          v.muted = !!muted;
          t = h('div', { class: `tile${id === 'local' ? ' me' : ''}`, 'data-peer': id }, v, h('span', { class: 'tile-name', text: name }), h('span', { class: 'tile-mic' }));
          videos.append(t);
        }
        const v = t.querySelector('video');
        if (v.srcObject !== stream) v.srcObject = stream;
        v.play().catch(() => {});
        return t;
      },
      peer(id) {
        let x = rtc.pcs.get(id);
        if (x) return x;
        const pc = new RTCPeerConnection({ iceServers: rtc.ice || [] });
        x = { pc, pendingIce: [] };
        rtc.pcs.set(id, x);
        rtc.local?.getTracks().forEach((t) => pc.addTrack(t, rtc.local));
        pc.onicecandidate = (e) => { if (e.candidate) rtc.signal(id, { type: 'ice', candidate: e.candidate }); };
        pc.ontrack = (e) => {
          const p = S.peers.find((q) => q.peerId === id);
          rtc.tile(id, p ? p.name || p.username : '참가자', e.streams[0] || new MediaStream([e.track]));
          rtc.updateTiles();
        };
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'failed') {
            rtc.close(id);
            setTimeout(() => rtc.sync(), 1500);
          }
        };
        return x;
      },
      signal(to, data) {
        api('POST', `/api/rooms/${code}/signal`, { peerId: S.peerId, to, data }).catch(() => {});
      },
      // 화상토론 중인 사람 목록에 맞춰 연결을 만들고 끊는다. 두 사람 중 peerId 가 작은 쪽이 먼저 연결을 청한다.
      async sync() {
        if (!S.inCall || !rtc.local) return;
        const inCall = new Map(S.peers.filter((p) => p.inCall && p.peerId !== S.peerId).map((p) => [p.peerId, p]));
        for (const id of [...rtc.pcs.keys()]) if (!inCall.has(id)) rtc.close(id);
        for (const id of inCall.keys()) {
          if (!rtc.pcs.has(id) && S.peerId < id) {
            const { pc } = rtc.peer(id);
            try {
              await pc.setLocalDescription(await pc.createOffer());
              rtc.signal(id, { type: 'offer', sdp: pc.localDescription });
            } catch { rtc.close(id); }
          }
        }
        rtc.updateTiles();
      },
      async onSignal({ from, data }) {
        if (!S.inCall || !rtc.local || !data) return;
        try {
          if (data.type === 'offer') {
            rtc.close(from);
            const x = rtc.peer(from);
            await x.pc.setRemoteDescription(data.sdp);
            await x.pc.setLocalDescription(await x.pc.createAnswer());
            rtc.signal(from, { type: 'answer', sdp: x.pc.localDescription });
            for (const c of x.pendingIce.splice(0)) await x.pc.addIceCandidate(c).catch(() => {});
          } else if (data.type === 'answer') {
            const x = rtc.pcs.get(from);
            if (!x) return;
            await x.pc.setRemoteDescription(data.sdp);
            for (const c of x.pendingIce.splice(0)) await x.pc.addIceCandidate(c).catch(() => {});
          } else if (data.type === 'ice') {
            const x = rtc.pcs.get(from) || rtc.peer(from);
            if (x.pc.remoteDescription) await x.pc.addIceCandidate(data.candidate).catch(() => {});
            else x.pendingIce.push(data.candidate);
          }
        } catch (e) { console.warn('rtc', e); }
      },
      updateTiles() {
        for (const t of videos.querySelectorAll('.tile')) {
          const id = t.dataset.peer;
          const p = id === 'local' ? { mic: micOn, cam: camOn, name: `${displayName(state.me)} (나)` } : S.peers.find((q) => q.peerId === id);
          if (!p) continue;
          t.querySelector('.tile-mic').textContent = p.mic === false ? '🔇' : '';
          t.classList.toggle('nocam', p.cam === false);
          if (id !== 'local') t.querySelector('.tile-name').textContent = p.name || p.username;
        }
        videos.dataset.n = String(videos.children.length);
        renderBaton();
      },
    };
    let micOn = true;
    let camOn = true;
    callBtn.onclick = async () => {
      if (!S.inCall) {
        callBtn.disabled = true;
        if (await rtc.start()) {
          S.inCall = true;
          videos.hidden = false;
          main.querySelector('.room').classList.add('in-call');
          callBtn.textContent = '나가기';
          callBtn.classList.remove('primary');
          callBtn.classList.add('danger');
          micBtn.hidden = camBtn.hidden = false;
          micOn = true;
          camOn = rtc.local.getVideoTracks().length > 0;
          camBtn.textContent = camOn ? '📷 끄기' : '📷 없음';
          await live('join-call', { mic: true, cam: camOn });
        }
        callBtn.disabled = false;
      } else {
        leaveCall();
      }
    };
    function leaveCall() {
      S.inCall = false;
      rtc.stop();
      videos.hidden = true;
      main.querySelector('.room')?.classList.remove('in-call');
      callBtn.textContent = '🎥 화상토론 참가';
      callBtn.classList.add('primary');
      callBtn.classList.remove('danger');
      micBtn.hidden = camBtn.hidden = true;
      live('leave-call');
    }
    micBtn.onclick = () => {
      micOn = !micOn;
      rtc.local?.getAudioTracks().forEach((t) => { t.enabled = micOn; });
      micBtn.textContent = micOn ? '🎤 끄기' : '🎤 켜기';
      live('media', { mic: micOn, cam: camOn });
      rtc.updateTiles();
    };
    camBtn.onclick = () => {
      if (!rtc.local?.getVideoTracks().length) return;
      camOn = !camOn;
      rtc.local.getVideoTracks().forEach((t) => { t.enabled = camOn; });
      camBtn.textContent = camOn ? '📷 끄기' : '📷 켜기';
      live('media', { mic: micOn, cam: camOn });
      rtc.updateTiles();
    };

    // 앱에서 열었을 때: ?call=1 이면 바로 화상토론에 들어간다
    if (new URLSearchParams(location.search).get('call') === '1') setTimeout(() => callBtn.click(), 800);

    // 이 방 코멘트는 방 실시간(comment)으로 온다. AI 가 커넥터로 남긴 내 나만 보기 코멘트는 내 계정 실시간으로
    const offs = [
      onLive('comment-added', (c) => { if (c.roomCode === code || (!c.roomCode && c.bookId === book.id)) cm.upsert(c); }),
      onLive('hello', reloadComments),
    ];
    cleanup = () => {
      S.destroyed = true;
      offs.forEach((off) => off());
      if (S.inCall) leaveCall();
      es?.close();
      ra.destroy();
    };
  }

  function inviteDialog(room) {
    const dlg = document.getElementById('dlg');
    const input = h('input', { type: 'text', value: room.url, readonly: true });
    dlg.replaceChildren(h('div', {},
      h('h3', { text: '초대 링크' }),
      h('p', { class: 'muted', text: `이 링크를 받은 사람이 들어오면 참가할 수 있습니다. 참가 방식: ${JOIN_LABEL[room.joinMode]}` }),
      input,
      h('div', { class: 'btns' },
        navigator.share && h('button', { class: 'btn', text: '공유…', onclick: () => navigator.share({ title: room.title, text: `독서토론방 "${room.title}" 에 초대합니다`, url: room.url }).catch(() => {}) }),
        h('button', { class: 'btn primary', text: '복사', onclick: async () => { await copy(room.url); dlg.close(); } }),
        h('button', { class: 'btn', text: '닫기', onclick: () => dlg.close() }))));
    dlg.showModal();
    input.select();
  }
  PE.inviteDialog = inviteDialog;

  // ---------- 내 독서토론방 목록 (#rooms) ----------
  PE.roomsView = async (main) => {
    const list = h('div', { class: 'room-list' }, h('p', { class: 'muted', text: '불러오는 중…' }));
    main.append(h('div', { class: 'toolbar' },
      h('h2', { text: '내 독서토론방' }),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn primary', text: '+ 독서토론방 만들기', onclick: () => PE.createRoom() })),
    h('p', { class: 'muted', text: '내 ebook 한 권으로 방을 만들고 초대 링크를 보내세요. 참가한 사람은 그 책을 함께 읽고, 대화·코멘트·화상토론을 할 수 있습니다.' }),
    list);
    try {
      const rooms = (await api('GET', '/api/rooms')).rooms;
      if (!rooms.length) {
        list.replaceChildren(h('p', { class: 'muted center pad', text: '아직 참가한 독서토론방이 없습니다.' }));
        return;
      }
      list.replaceChildren(...rooms.map((r) => h('a', { class: 'room-card', href: `/r/${r.code}` },
        r.book.coverUrl ? h('img', { src: r.book.coverUrl, alt: '' }) : h('div', { class: 'ph small' }, h('span', { text: r.book.title })),
        h('div', { class: 'rc-body' },
          h('strong', { text: r.title }),
          h('div', { class: 'muted', text: `📖 ${r.book.title}` }),
          h('div', { class: 'muted small', text: `방장 ${r.ownerName || r.owner} · 참가자 ${r.memberCount}명${r.online ? ` · 지금 ${r.online}명 접속` : ''}` }),
          h('div', { class: 'tags' },
            h('span', { class: 'tag', text: JOIN_LABEL[r.joinMode] }),
            r.myStatus === 'owner' && h('span', { class: 'tag on', text: '방장' }),
            r.myStatus === 'pending' && h('span', { class: 'tag warn', text: '승인 대기' }),
            r.pendingCount ? h('span', { class: 'tag warn', text: `참가 신청 ${r.pendingCount}` }) : '')))));
    } catch (e) { list.replaceChildren(h('p', { class: 'error', text: e.message })); }
  };

  PE.createRoom = async (bookId) => {
    let books;
    try { books = (await api('GET', '/api/books?scope=mine')).books; } catch (e) { toast(e.message, true); return; }
    if (!books.length) { toast('먼저 내 ebook 을 올리세요. 독서토론방은 내 ebook 으로 만듭니다', true); return; }
    const pick = books.find((b) => b.id === Number(bookId)) || books[0];
    let autoTitle = `${pick.title} 독서토론`;
    const v = await dialog('독서토론방 만들기', [
      { name: 'bookId', label: '함께 읽을 책', type: 'select', value: String(pick.id), options: books.map((b) => ({ value: String(b.id), label: b.title })),
        onchange: (val, inputs) => {
          const b = books.find((x) => String(x.id) === val);
          if (b && (!inputs.title.value || inputs.title.value === autoTitle)) { autoTitle = `${b.title} 독서토론`; inputs.title.value = autoTitle; }
        } },
      { name: 'title', label: '방 이름', value: `${pick.title} 독서토론`, required: true },
      { name: 'description', label: '소개 (선택)' },
      { name: 'joinMode', label: '참가 방식', type: 'select', value: 'open', options: Object.entries(JOIN_LABEL).map(([value, label]) => ({ value, label })),
        onchange: (val, inputs) => { inputs.password.closest('label').hidden = val !== 'password'; } },
      { name: 'password', label: '참가 비밀번호 (4자 이상)', type: 'password', autocomplete: 'new-password' },
    ], '만들기', '방에 참가한 사람은 이 책을 받아 읽을 수 있습니다. 책을 구매하지 않은 사람이 ebook 을 받으면 저작권법 위반이 될 수 있으니, 참가자에게 각자 책을 구매하도록 안내하세요.');
    if (!v) return;
    try {
      const r = await api('POST', '/api/rooms', { ...v, bookId: Number(v.bookId) });
      inviteDialog(r.room);
      const dlg = document.getElementById('dlg');
      dlg.addEventListener('close', () => { location.href = `/r/${r.room.code}`; }, { once: true });
    } catch (e) { toast(e.message, true); }
  };
})();
