'use strict';
// 영어 해석 도우미와 소리 내어 읽기 (안드로이드 앱과 같은 기능). app.js 의 h, api, toast 를 쓴다.
//  - 단어를 누르면: 한국어 뜻 · 영영 사전(발음·뜻·예문·유의어) · 단어가 든 문장(듣기·문장 해석)
//  - 문단 메뉴의 "번역": 세로 스크롤이면 문단 아래에, 페이지 방식이면 창으로
//  - 🎧 소리 내어 읽기: 지금 화면 맨 위 글부터 브라우저 음성으로 읽고, 읽는 문단을 칠하고 쪽을 따라 넘긴다
(() => {
  const PE = (window.PE = window.PE || {});
  const WORD_CH = /[\p{L}\p{M}'’-]/u;

  // ---------- 누른 곳의 단어 ----------
  PE.wordAt = (e) => {
    let node;
    let off;
    if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(e.clientX, e.clientY);
      if (p) { node = p.offsetNode; off = p.offset; }
    } else if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(e.clientX, e.clientY);
      if (r) { node = r.startContainer; off = r.startOffset; }
    }
    if (!node || node.nodeType !== Node.TEXT_NODE) return null;
    const host = node.parentElement && node.parentElement.closest('.rd-p, .rd-h');
    if (!host) return null;
    const t = node.data;
    let a = off;
    let b = off;
    while (a > 0 && WORD_CH.test(t[a - 1])) a--;
    while (b < t.length && WORD_CH.test(t[b])) b++;
    // 글자 끝을 누르면 caret 이 단어 바로 뒤에 온다
    if (a === b && off > 0 && WORD_CH.test(t[off - 1])) { a = off - 1; while (a > 0 && WORD_CH.test(t[a - 1])) a--; }
    const word = t.slice(a, b).replace(/^['’-]+|['’-]+$/g, '');
    if (!word || !/\p{L}/u.test(word)) return null;
    // 누른 곳이 실제로 글자 위인지 (줄 끝 빈칸을 누르면 마지막 단어가 잡히지 않게)
    try {
      const r = document.createRange();
      r.setStart(node, a);
      r.setEnd(node, b);
      const ok = [...r.getClientRects()].some((q) => e.clientX >= q.left - 2 && e.clientX <= q.right + 2 && e.clientY >= q.top - 2 && e.clientY <= q.bottom + 2);
      if (!ok) return null;
    } catch { /* 무시 */ }
    // 단어가 든 문장
    let s = a;
    let f = b;
    while (s > 0 && !/[.!?。]\s/.test(t.slice(s - 1, s + 1))) s--;
    while (f < t.length && !/[.!?。]/.test(t[f])) f++;
    const sentence = t.slice(s, Math.min(t.length, f + 1)).trim();
    return { word, sentence };
  };

  // ---------- 말하기 (발음·문장 듣기) ----------
  function speakOnce(text, lang = 'en-US', rate = 0.9) {
    if (!('speechSynthesis' in window)) { toast('이 브라우저는 소리 내어 읽기를 지원하지 않습니다', true); return; }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = rate;
    const v = pickVoice(lang);
    if (v) u.voice = v;
    speechSynthesis.speak(u);
  }

  function pickVoice(lang) {
    const voices = speechSynthesis.getVoices();
    const base = lang.slice(0, 2).toLowerCase();
    return voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase())
      || voices.find((v) => v.lang.toLowerCase().startsWith(base)) || null;
  }

  const trCache = new Map();
  async function translate(text, from = 'en') {
    const key = `${from}\n${text}`;
    if (trCache.has(key)) return trCache.get(key);
    const r = await api('POST', '/api/translate', { text, from, to: 'ko' });
    trCache.set(key, r.text);
    return r.text;
  }
  PE.translate = translate;

  // ---------- 단어 뜻 창 ----------
  PE.showWord = (raw, sentence) => {
    const dlg = document.getElementById('dlg');
    const word = raw.replace(/’/g, "'").replace(/'s$/i, '').toLowerCase();
    const head = h('h2', { class: 'wd-word', text: word });
    const phon = h('span', { class: 'muted wd-phon' });
    const ko = h('p', { class: 'wd-ko muted', text: '번역 중…' });
    const dict = h('div', { class: 'wd-dict' }, h('p', { class: 'muted', text: '사전 검색 중…' }));
    const sentKo = h('p', { class: 'wd-sent-ko' });
    const sentBtn = h('button', { class: 'btn small', text: '문장 해석' });
    sentBtn.addEventListener('click', async () => {
      sentBtn.disabled = true;
      sentKo.textContent = '번역 중…';
      try { sentKo.textContent = await translate(sentence); } catch (e) { sentKo.textContent = e.message; sentKo.classList.add('error'); }
    });
    dlg.replaceChildren(h('div', { class: 'word-sheet' },
      h('div', { class: 'wd-head' }, h('div', {}, head, phon),
        h('button', { class: 'btn small', text: '🔊', title: '발음 듣기', onclick: () => speakOnce(head.textContent) })),
      h('h4', { text: '한국어 뜻' }), ko,
      h('h4', { text: '영영 사전' }), dict,
      sentence ? [h('h4', { text: '문장' }), h('p', { class: 'wd-sent', text: sentence }),
        h('div', { class: 'btns left' }, h('button', { class: 'btn small', text: '🔊 듣기', onclick: () => speakOnce(sentence) }), sentBtn), sentKo] : '',
      h('div', { class: 'btns' }, h('button', { class: 'btn', text: '닫기', onclick: () => dlg.close() }))));
    dlg.showModal();

    translate(word).then((t) => { ko.textContent = t; ko.classList.remove('muted'); }, (e) => { ko.textContent = e.message; ko.className = 'error'; });
    api('GET', `/api/dict/${encodeURIComponent(word)}`).then(({ result }) => {
      if (!result || !result.parts.length) { dict.replaceChildren(h('p', { class: 'muted', text: '사전에서 찾을 수 없는 단어입니다.' })); return; }
      if (result.word) head.textContent = result.word;
      phon.textContent = result.phonetic || '';
      dict.replaceChildren(...result.parts.map((p) => h('div', { class: 'wd-pos' },
        h('em', { class: 'wd-pos-name', text: p.name }),
        h('ol', {}, p.senses.map((s) => h('li', {}, h('span', { text: s.definition }), s.example ? h('div', { class: 'muted wd-ex', text: `“${s.example}”` }) : ''))),
        p.synonyms.length ? h('p', { class: 'muted small', text: `유의어: ${p.synonyms.join(', ')}` }) : '')));
    }, () => dict.replaceChildren(h('p', { class: 'error', text: '사전을 불러오지 못했습니다 (인터넷 연결 확인)' })));
  };

  // ---------- 문단 번역 ----------
  PE.translateBlock = async (reader, i) => {
    const text = reader.blocks[i].text;
    if (!text) return;
    const lang = (reader.content.language || 'en').slice(0, 2).toLowerCase();
    if (reader.paged) {
      // 페이지 방식: 글을 끼워 넣으면 쪽이 바뀌므로 창으로 보인다 (앱은 아래 시트)
      const dlg = document.getElementById('dlg');
      const out = h('p', { class: 'wd-ko muted', text: '번역 중…' });
      dlg.replaceChildren(h('div', { class: 'word-sheet' },
        h('h3', { text: '문단 번역' }), h('p', { class: 'wd-sent', text }), out,
        h('div', { class: 'btns' }, h('button', { class: 'btn', text: '닫기', onclick: () => dlg.close() }))));
      dlg.showModal();
      try { out.textContent = await translate(text, lang); out.classList.remove('muted'); } catch (e) { out.textContent = e.message; out.className = 'error'; }
      return;
    }
    const box = reader.showTranslation(i, '번역 중…');
    try { box.textContent = await translate(text, lang); } catch (e) { box.textContent = e.message; box.classList.add('error'); }
  };

  // ---------- 소리 내어 읽기 ----------
  const RATES = [0.8, 1, 1.2, 1.5, 2];
  // 글자로 본 언어. 한글 책인데 dc:language 가 en 으로 잘못 적힌 EPUB 이 많아, 적힌 언어보다 글자를 먼저 본다
  function scriptLang(text, strict) {
    const n = (re) => (text.match(re) || []).length;
    const hangul = n(/[가-힣ㄱ-ㆎ]/g), kana = n(/[\u3040-\u30ff]/g), han = n(/[\u4e00-\u9fff]/g);
    const words = n(/[A-Za-z]/g) / 4;
    if (hangul && (!strict || hangul >= words)) return 'ko-KR';
    if (kana && (!strict || kana + han >= words)) return 'ja-JP';
    if (strict && han && han >= words) return 'zh-CN';
    return '';
  }
  function guessLang(content) {
    const sample = content.blocks.slice(0, 80).map((b) => b.text || '').join(' ').slice(0, 6000);
    const bySample = scriptLang(sample, true);
    if (bySample) return bySample;
    const l = (content.language || '').trim();
    if (l) return l.length === 2 ? { en: 'en-US', ko: 'ko-KR', ja: 'ja-JP', zh: 'zh-CN' }[l.toLowerCase()] || l : l;
    return 'en-US';
  }
  const sentencesOf = (t) => (t.match(/[^.!?。！？]+[.!?。！？]+["'”’)\]]*\s*|[^.!?。！？]+$/g) || [t]).map((s) => s.trim()).filter(Boolean);

  PE.readAloud = (reader, content, bar, onEnd) => {
    const lang = guessLang(content);
    const warned = new Set();
    let i = reader.position().position;
    let parts = [];
    let k = 0;
    let playing = true;
    let stopped = false;
    let seq = 0;
    let wake = null;
    navigator.wakeLock?.request('screen').then((w) => { wake = w; }, () => {});

    const rateBtn = h('button', { class: 'btn small', onclick: () => {
      const cur = RATES.indexOf(prefsRate());
      const next = RATES[(cur + 1) % RATES.length];
      localStorage.setItem('pe.ttsRate', String(next));
      rateBtn.textContent = `${next}×`;
      if (playing) restart();
    } });
    const prefsRate = () => { const r = Number(localStorage.getItem('pe.ttsRate')) || 1; return RATES.includes(r) ? r : 1; };
    rateBtn.textContent = `${prefsRate()}×`;
    const playBtn = h('button', { class: 'btn small primary', onclick: () => (playing ? pause() : resume()) });
    const paintPlay = () => { playBtn.textContent = playing ? '⏸ 일시정지' : '▶ 읽기'; };
    bar.replaceChildren(
      h('span', { class: 'muted', text: '🎧 소리 내어 읽기' }),
      h('button', { class: 'btn small', text: '⏮ 앞 문단', onclick: () => jump(-1) }),
      playBtn,
      h('button', { class: 'btn small', text: '다음 문단 ⏭', onclick: () => jump(1) }),
      rateBtn,
      h('button', { class: 'btn small', text: '✕ 끄기', onclick: () => stop() }));
    bar.hidden = false;
    paintPlay();

    function nextBlock(from, d = 1) {
      for (let n = from; n >= 0 && n < reader.blocks.length; n += d) if ((reader.blocks[n].text || '').trim()) return n;
      return -1;
    }
    function load(n) {
      i = n;
      parts = sentencesOf(reader.blocks[i].text);
      k = 0;
      reader.speakMark(i);
      reader.reveal(i);
    }
    function speak() {
      if (stopped || !playing) return;
      if (k >= parts.length) {
        const n = nextBlock(i + 1);
        if (n < 0) { stop(); toast('끝까지 읽었습니다'); return; }
        load(n);
      }
      const my = ++seq;
      const u = new SpeechSynthesisUtterance(parts[k]);
      // 문장마다: 영어 책 속 한글 문장은 한국어 음성으로
      const sl = scriptLang(parts[k], false) || lang;
      u.lang = sl;
      u.rate = prefsRate();
      const v = pickVoice(sl);
      if (v) u.voice = v;
      else if (speechSynthesis.getVoices().length && !warned.has(sl)) {
        warned.add(sl);
        toast(`이 기기·브라우저에 ${sl.startsWith('ko') ? '한국어' : sl} 음성이 없습니다. 기기 설정에서 음성 데이터를 설치하세요`);
      }
      u.onend = () => { if (my !== seq) return; k++; speak(); };
      u.onerror = (e) => { if (my !== seq || e.error === 'interrupted' || e.error === 'canceled') return; k++; speak(); };
      speechSynthesis.speak(u);
    }
    function restart() { seq++; speechSynthesis.cancel(); setTimeout(speak, 60); }
    function pause() { playing = false; seq++; speechSynthesis.cancel(); paintPlay(); }
    function resume() { playing = true; paintPlay(); restart(); }
    function jump(d) {
      const n = nextBlock(i + d, d);
      if (n < 0) return;
      load(n);
      if (playing) restart();
    }
    function stop() {
      if (stopped) return;
      stopped = true;
      seq++;
      speechSynthesis.cancel();
      reader.speakMark(-1);
      bar.hidden = true;
      bar.replaceChildren();
      wake?.release?.().catch(() => {});
      onEnd && onEnd();
    }
    const first = nextBlock(i);
    if (first < 0) { stop(); toast('읽을 글이 없습니다', true); return { stop }; }
    load(first);
    speechSynthesis.cancel();
    setTimeout(speak, 60);
    return { stop };
  };
})();
