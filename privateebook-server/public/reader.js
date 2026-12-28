'use strict';
// 웹 리더: EPUB 은 앱(EpubParser.kt)과 같은 규칙으로 문단(블록)을 나눠 위치 번호가 앱과 같게 하고,
// PDF 는 pdf.js 로 쪽 단위로 보여 준다. 위치 = { position: 블록·쪽 번호, frac: 그 안에서 내려간 비율, anchor: 블록 앞부분 }
(() => {
  const PE = (window.PE = window.PE || {});

  // ---------- ZIP (외부 라이브러리 없이) ----------
  async function unzip(buf) {
    const dv = new DataView(buf);
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('EPUB(zip) 파일이 아닙니다');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = new Map();
    const dec = new TextDecoder();
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
      entries.set(name, { method, csize, local });
      p += 46 + nameLen + extraLen + commentLen;
    }
    async function read(name) {
      const e = entries.get(name);
      if (!e) return null;
      const start = e.local + 30 + dv.getUint16(e.local + 26, true) + dv.getUint16(e.local + 28, true);
      const raw = new Uint8Array(buf, start, e.csize);
      if (e.method === 0) return raw;
      if (e.method !== 8) throw new Error('지원하지 않는 압축 방식입니다');
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    return { has: (n) => entries.has(n), read, names: () => [...entries.keys()] };
  }

  // ---------- EPUB → 블록 (EpubParser.kt 와 같은 규칙) ----------
  const SKIP = new Set(['script', 'style', 'head', 'title', 'noscript']);
  const BLOCK = new Set(['p', 'div', 'section', 'article', 'blockquote', 'li', 'ul', 'ol', 'table', 'tr', 'td', 'th',
    'tbody', 'thead', 'pre', 'figure', 'figcaption', 'header', 'footer', 'aside', 'main', 'body',
    'dl', 'dt', 'dd', 'center', 'hr', 'nav', 'address']);
  const local = (el) => (el.localName || el.nodeName || '').replace(/^.*:/, '').toLowerCase();
  const all = (doc, name) => [...doc.getElementsByTagName('*')].filter((e) => local(e) === name);
  const first = (doc, name) => all(doc, name)[0] || null;

  function resolve(base, href) {
    let clean = href.split('#')[0].split('?')[0];
    try { clean = decodeURIComponent(clean); } catch { /* 그대로 */ }
    const joined = clean.startsWith('/') || !base ? clean : `${base}/${clean}`;
    const parts = [];
    for (const s of joined.split('/')) {
      if (s === '' || s === '.') continue;
      if (s === '..') parts.pop();
      else parts.push(s);
    }
    return parts.join('/');
  }
  const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  const utf8 = (u8) => new TextDecoder('utf-8').decode(u8);

  function parseXml(text) {
    return new DOMParser().parseFromString(text, 'application/xml');
  }
  function parseDoc(text, xhtml) {
    if (xhtml) {
      const d = new DOMParser().parseFromString(text, 'application/xhtml+xml');
      if (!d.getElementsByTagName('parsererror').length) return d;
    }
    return new DOMParser().parseFromString(text, 'text/html');
  }

  // jsoup TextNode.text(): 공백 묶음 → 한 칸, 보이지 않는 글자(ZWSP, soft hyphen) 제거
  const normText = (s) => s.replace(/[\u200b\u00ad]/g, '').replace(/[ \t\n\f\r\u00a0]+/g, ' ');

  async function parseEpub(buf) {
    const zip = await unzip(buf);
    const container = await zip.read('META-INF/container.xml');
    if (!container) throw new Error('EPUB 파일이 아닙니다 (container.xml 없음)');
    const opfPath = first(parseXml(utf8(container)), 'rootfile')?.getAttribute('full-path');
    if (!opfPath) throw new Error('EPUB OPF 경로를 찾을 수 없습니다');
    const opfData = await zip.read(opfPath);
    if (!opfData) throw new Error('EPUB OPF 파일이 없습니다');
    const opf = parseXml(utf8(opfData));
    const base = dirOf(opfPath);
    const items = new Map();
    for (const it of all(opf, 'item')) {
      items.set(it.getAttribute('id'), {
        id: it.getAttribute('id'), path: resolve(base, it.getAttribute('href') || ''),
        type: it.getAttribute('media-type') || '', props: it.getAttribute('properties') || '',
      });
    }
    const spine = all(opf, 'itemref').map((e) => e.getAttribute('idref'));
    const meta = first(opf, 'metadata') || opf;
    const dc = (n) => (first(meta, n)?.textContent || '').trim();

    // 목차: 파일 경로 → 제목
    const toc = new Map();
    try {
      const nav = [...items.values()].find((i) => i.props.split(' ').includes('nav'));
      if (nav) {
        const d = parseDoc(utf8(await zip.read(nav.path)), false);
        const navs = [...d.querySelectorAll('nav')];
        const navEl = navs.find((n) => n.getAttribute('epub:type') === 'toc') || navs[0];
        for (const a of navEl ? navEl.querySelectorAll('a[href]') : []) {
          const label = a.textContent.trim().replace(/\s+/g, ' ');
          const key = resolve(dirOf(nav.path), a.getAttribute('href'));
          if (label && !toc.has(key)) toc.set(key, label);
        }
      }
    } catch { /* 목차 없음 */ }
    if (!toc.size) {
      try {
        const ncx = [...items.values()].find((i) => i.type === 'application/x-dtbncx+xml');
        if (ncx) {
          const d = parseXml(utf8(await zip.read(ncx.path)));
          for (const np of all(d, 'navpoint')) {
            const label = (first(np, 'text')?.textContent || '').trim();
            const src = first(np, 'content')?.getAttribute('src') || '';
            const key = resolve(dirOf(ncx.path), src);
            if (label && src && !toc.has(key)) toc.set(key, label);
          }
        }
      } catch { /* 목차 없음 */ }
    }

    const blocks = [];
    const chapters = [];
    const images = new Map(); // zip 경로 → blob URL
    for (const idref of spine) {
      const item = items.get(idref);
      if (!item) continue;
      if (!item.type.includes('html') && !/html$/i.test(item.path)) continue;
      const data = await zip.read(item.path);
      if (!data) continue;
      const xhtml = item.type.includes('xhtml') || /\.xhtml$/i.test(item.path);
      const doc = parseDoc(utf8(data), xhtml);
      const body = first(doc, 'body') || doc.documentElement;
      const start = blocks.length;
      const docDir = dirOf(item.path);
      let sb = '';
      let heading = 0;
      const pendingImages = [];
      const flush = () => {
        const text = sb.replace(/\u00a0/g, ' ').split(/\r\n|\n|\r/)
          .map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter((l) => l).join('\n');
        sb = '';
        if (text) blocks.push(heading > 0 ? { t: 'h', text, level: heading } : { t: 'p', text });
      };
      const image = (src) => {
        if (!src || src.startsWith('data:')) return;
        const path = resolve(docDir, src);
        if (/\.svg$/i.test(path) || !zip.has(path)) return;
        const last = blocks[blocks.length - 1];
        if (last && last.t === 'img' && last.path === path) return;
        const blk = { t: 'img', path, src: null };
        blocks.push(blk);
        pendingImages.push(blk);
      };
      const visit = (node) => {
        if (node.nodeType === 3 || node.nodeType === 4) { sb += normText(node.nodeValue); return; }
        if (node.nodeType !== 1) return;
        const tag = local(node);
        if (SKIP.has(tag)) return;
        if (tag === 'br') { sb += '\n'; return; }
        if (tag === 'img' || tag === 'image') {
          flush();
          image(node.getAttribute('src') || node.getAttribute('xlink:href') ||
            node.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || node.getAttribute('href') || '');
          return;
        }
        if (/^h[1-6]$/.test(tag)) {
          flush();
          const prev = heading;
          heading = Number(tag[1]);
          node.childNodes.forEach(visit);
          flush();
          heading = prev;
          return;
        }
        if (BLOCK.has(tag)) { flush(); node.childNodes.forEach(visit); flush(); return; }
        node.childNodes.forEach(visit);
      };
      visit(body);
      flush();
      for (const blk of pendingImages) {
        if (!images.has(blk.path)) {
          const bytes = await zip.read(blk.path);
          const ext = blk.path.split('.').pop().toLowerCase();
          const type = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' }[ext] || '';
          images.set(blk.path, bytes ? URL.createObjectURL(new Blob([bytes], { type })) : '');
        }
        blk.src = images.get(blk.path);
      }
      if (blocks.length > start) {
        const firstHeading = blocks.slice(start).find((b) => b.t === 'h')?.text;
        const title = toc.get(item.path) || firstHeading || (first(doc, 'title')?.textContent || '').trim() || `섹션 ${chapters.length + 1}`;
        chapters.push({ title: title.slice(0, 80), start });
      }
    }
    return {
      kind: 'epub', title: dc('title'), language: dc('language'), blocks, chapters,
      dispose: () => images.forEach((u) => u && URL.revokeObjectURL(u)),
    };
  }

  // 블록 앞부분 (번호가 기기마다 어긋날 때 맞추는 기준). 앱도 같은 규칙으로 만든다.
  PE.anchorOf = (b) => (!b || b.t === 'page' ? '' : b.t === 'img' ? `img:${b.path.split('/').pop()}` : b.text.replace(/[ \t\n\x0B\f\r]+/g, ' ').slice(0, 40));

  // ---------- PDF (pdf.js) ----------
  let pdfjs = null;
  async function loadPdfJs() {
    if (!pdfjs) {
      pdfjs = await import('/vendor/pdf.min.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs';
    }
    return pdfjs;
  }
  async function parsePdf(buf) {
    const lib = await loadPdfJs();
    const doc = await lib.getDocument({
      data: new Uint8Array(buf), isEvalSupported: false,
      cMapUrl: '/vendor/cmaps/', cMapPacked: true, standardFontDataUrl: '/vendor/standard_fonts/', wasmUrl: '/vendor/wasm/',
    }).promise;
    const sizes = [];
    const firstPage = await doc.getPage(1);
    const vp = firstPage.getViewport({ scale: 1 });
    for (let i = 0; i < doc.numPages; i++) sizes.push({ w: vp.width, h: vp.height });
    let chapters = [];
    try {
      const outline = await doc.getOutline();
      for (const o of outline || []) {
        try {
          const dest = typeof o.dest === 'string' ? await doc.getDestination(o.dest) : o.dest;
          if (dest && dest[0]) chapters.push({ title: o.title.slice(0, 80), start: await doc.getPageIndex(dest[0]) });
        } catch { /* 건너뜀 */ }
      }
    } catch { chapters = []; }
    const blocks = sizes.map((s, i) => ({ t: 'page', index: i, w: s.w, h: s.h }));
    return { kind: 'pdf', doc, blocks, chapters, dispose: () => doc.destroy() };
  }

  // 파일을 받아 열기. 한 번 받은 파일은 Cache Storage 에 둬서 다시 받지 않는다 (PWA 에서 오프라인으로도 열림)
  PE.loadBook = async (book, onProgress) => {
    // PC 파일 열기: 서버를 거치지 않는다
    if (book.file) {
      const data = await book.file.arrayBuffer();
      return book.format === 'pdf' ? parsePdf(data) : parseEpub(data);
    }
    const url = book.fileUrl;
    const key = `${url}?sha=${book.sha256 || book.updatedAt || ''}`;
    let buf = null;
    let cache = null;
    try {
      cache = await caches.open('pe-books');
      const hit = await cache.match(key);
      if (hit) buf = await hit.arrayBuffer();
    } catch { cache = null; }
    if (!buf) {
      const r = await fetch(url, { credentials: 'same-origin' });
      if (!r.ok) throw new Error(r.status === 401 ? '로그인이 필요합니다' : `책을 받지 못했습니다 (${r.status})`);
      const total = Number(r.headers.get('content-length')) || book.size || 0;
      const reader = r.body.getReader();
      const chunks = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
        if (onProgress && total) onProgress(got / total);
      }
      buf = await new Blob(chunks).arrayBuffer();
      if (cache) {
        try {
          for (const k of await cache.keys()) if (k.url.startsWith(new URL(url, location.href).href + '?')) await cache.delete(k);
          await cache.put(key, new Response(buf.slice(0)));
        } catch { /* 저장 공간 부족 등 */ }
      }
    }
    return book.format === 'pdf' ? parsePdf(buf) : parseEpub(buf);
  };

  // ---------- 화면 ----------
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  PE.Reader = class Reader {
    constructor(host, content, opts = {}) {
      this.content = content;
      this.blocks = content.blocks;
      this.kind = content.kind;
      this.opts = opts;
      this.marks = new Map(); // 블록 → { comments, bookmark }
      this.selected = -1;
      this.scroll = el('div', `rd-scroll rd-${content.kind}`);
      this.inner = el('div', 'rd-inner');
      this.scroll.append(this.inner);
      // 페이지 넘기기 단추 (마우스로 쓸 때 보인다)
      this.prevBtn = el('button', 'rd-nav prev', '‹');
      this.nextBtn = el('button', 'rd-nav next', '›');
      this.prevBtn.type = this.nextBtn.type = 'button';
      this.prevBtn.title = '이전 쪽 (←)';
      this.nextBtn.title = '다음 쪽 (→)';
      this.prevBtn.onclick = () => this.turn(-1);
      this.nextBtn.onclick = () => this.turn(1);
      host.replaceChildren(this.scroll, this.prevBtn, this.nextBtn);
      this.nodes = this.blocks.map((b, i) => this.renderBlock(b, i));
      // 장은 새 쪽에서 시작한다 (페이지 방식)
      for (const c of content.chapters || []) if (c.start > 0 && this.nodes[c.start]) this.nodes[c.start].classList.add('rd-chap');
      this.inner.append(...this.nodes);
      this.moveCbs = [];
      this.userCbs = [];
      this.page = 0;
      this.paged = opts.paged !== false;
      this.scroll.classList.toggle('paged', this.paged);
      this.setFont(opts.fontSize || 18);
      this.moveT = 0;
      this.scroll.addEventListener('scroll', () => {
        if (this.paged) { this.scroll.scrollTop = 0; this.scroll.scrollLeft = 0; return; }
        if (this.kind === 'pdf') this.renderVisible();
        this.queueMove();
      }, { passive: true });
      // 직접 움직였음을 알린다 (토론방의 발표자 따라가기를 멈추는 데 쓴다)
      const userScroll = () => { if (!this.paged) this.userCbs.forEach((cb) => cb()); };
      this.scroll.addEventListener('touchmove', userScroll, { passive: true });
      this.scroll.addEventListener('wheel', (e) => {
        if (!this.paged) { userScroll(); return; }
        e.preventDefault();
        const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        const now = Date.now();
        if (Math.abs(d) < 8 || now - (this.wheelAt || 0) < 450) return;
        this.wheelAt = now;
        this.turn(d > 0 ? 1 : -1);
      }, { passive: false });
      // 손가락으로 옆으로 밀어 넘기기
      let sw = null;
      this.scroll.addEventListener('pointerdown', (e) => {
        if (this.paged && e.pointerType !== 'mouse') sw = { x: e.clientX, y: e.clientY };
      });
      this.scroll.addEventListener('pointerup', (e) => {
        if (!sw) return;
        const dx = e.clientX - sw.x;
        const dy = e.clientY - sw.y;
        sw = null;
        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          this.swiped = Date.now();
          this.turn(dx < 0 ? 1 : -1);
        }
      });
      this.scroll.addEventListener('pointercancel', () => { sw = null; });
      this.onKey = (e) => {
        if (!this.paged || !this.scroll.isConnected || e.altKey || e.ctrlKey || e.metaKey) return;
        const t = e.target;
        if (t && t.closest && t.closest('input, textarea, select, [contenteditable]')) return;
        if (document.getElementById('dlg')?.open) return;
        const next = ['ArrowRight', 'PageDown'].includes(e.key) || (e.key === ' ' && !e.shiftKey);
        const prev = ['ArrowLeft', 'PageUp'].includes(e.key) || (e.key === ' ' && e.shiftKey);
        if (!next && !prev) return;
        e.preventDefault();
        this.turn(next ? 1 : -1);
      };
      document.addEventListener('keydown', this.onKey);
      this.ro = new ResizeObserver(() => this.relayout());
      this.ro.observe(this.scroll);
      // 길게 누르기(손가락) · 오른쪽 클릭: 문단 메뉴 (영어 해석 도우미가 켜져 있으면 짧게 누르기는 단어 뜻이다. 앱과 같다)
      let lp = null;
      const lpCancel = () => { if (lp) { clearTimeout(lp.t); lp = null; } };
      this.inner.addEventListener('pointerdown', (e) => {
        lpCancel();
        if (e.pointerType === 'mouse' || !this.opts.longPress || !this.opts.longPress()) return;
        const node = e.target.closest('[data-i]');
        if (!node || e.target.closest('.rd-badge, a')) return;
        lp = { x: e.clientX, y: e.clientY, t: setTimeout(() => { lp = null; this.longPressed = Date.now(); this.select(Number(node.dataset.i)); }, 550) };
      });
      this.inner.addEventListener('pointermove', (e) => { if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) lpCancel(); });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => this.inner.addEventListener(ev, lpCancel));
      this.inner.addEventListener('contextmenu', (e) => {
        if (!this.opts.longPress || !this.opts.longPress()) return;
        const node = e.target.closest('[data-i]');
        if (!node) return;
        e.preventDefault();
        if (!(this.longPressed && Date.now() - this.longPressed < 800)) this.select(Number(node.dataset.i));
      });
      this.inner.addEventListener('click', (e) => {
        if (this.swiped && Date.now() - this.swiped < 400) return;
        if (this.longPressed && Date.now() - this.longPressed < 800) return;
        if (window.getSelection && String(window.getSelection()).length > 1) return;
        // 페이지 방식: 화면 왼쪽·오른쪽 끝을 누르면 넘긴다
        if (this.paged && !e.target.closest('.rd-badge, a')) {
          const r = this.scroll.getBoundingClientRect();
          const x = (e.clientX - r.left) / r.width;
          if (x < 0.15 || x > 0.85) { this.turn(x < 0.15 ? -1 : 1); return; }
        }
        const badge = e.target.closest('.rd-badge');
        const node = e.target.closest('[data-i]');
        if (!node) return;
        const i = Number(node.dataset.i);
        if (badge && this.opts.onBadge) { this.opts.onBadge(i); return; }
        if (e.target.closest('a')) return;
        if (this.opts.onTap && this.opts.onTap(e, i, node)) return;
        this.select(this.selected === i ? -1 : i);
      });
      if (this.kind === 'pdf') this.rendered = new Set();
      this.layout();
    }

    queueMove() {
      if (this.moveT) return;
      this.moveT = setTimeout(() => {
        this.moveT = 0;
        const p = this.position();
        this.lastPos = p;
        this.moveCbs.forEach((cb) => cb(p));
      }, 120);
    }

    // ----- 페이지 방식 -----
    setPaged(on) {
      if (on === this.paged) return;
      const keep = this.position();
      this.paged = on;
      this.scroll.classList.toggle('paged', on);
      this.layout(true);
      this.goTo(keep);
    }

    // 화면 크기에 맞춰 단(column)을 정한다. 넓은 화면은 두 쪽을 펼쳐 보인다.
    layout(force = false) {
      const w = this.scroll.clientWidth;
      const hgt = this.scroll.clientHeight;
      const key = `${this.paged}:${w}x${hgt}:${this.fontSize}`;
      if (!force && key === this.layoutKey) return false;
      this.layoutKey = key;
      const st = this.inner.style;
      if (this.paged) {
        const cols = this.kind === 'epub' && w >= 1000 ? 2 : 1;
        const pad = this.kind === 'pdf' ? 12 : w < 600 ? 20 : 36;
        st.columnCount = String(cols);
        st.columnGap = `${pad * 2}px`;
        st.paddingLeft = st.paddingRight = `${pad}px`;
        this.scroll.style.setProperty('--rd-page-h', `${Math.max(100, hgt - 56)}px`);
      } else {
        st.columnCount = st.columnGap = st.paddingLeft = st.paddingRight = st.transform = st.transition = '';
        this.page = 0;
      }
      if (this.kind === 'pdf') this.layoutPdf();
      return true;
    }

    relayout() {
      const keep = this.lastPos;
      if (!this.layout()) return;
      if (keep) this.goTo(keep);
      else if (this.paged) this.showPage(this.page);
    }

    pageW() { return this.scroll.clientWidth || 1; }

    // 블록 조각(단에 걸쳐 나뉜 부분)들의 화면 사각형
    frags(n) {
      const rs = [...n.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
      return rs.length ? rs : [n.getBoundingClientRect()];
    }

    pageOfX(x) {
      const base = this.inner.getBoundingClientRect().left;
      return Math.max(0, Math.floor((x - base + 1) / this.pageW()));
    }

    pageCount() {
      const last = this.nodes[this.nodes.length - 1];
      if (!last) return 1;
      const fs = this.frags(last);
      return this.pageOfX(fs[fs.length - 1].left) + 1;
    }

    showPage(p, animate = false) {
      const max = this.pageCount() - 1;
      p = Math.min(Math.max(0, p), max);
      const changed = p !== this.page;
      this.page = p;
      this.inner.style.transition = animate ? 'transform .22s ease-out' : 'none';
      this.inner.style.transform = `translateX(${-p * this.pageW()}px)`;
      if (this.kind === 'pdf') this.renderVisible();
      this.lastPos = this.position();
      this.queueMove();
      return changed;
    }

    turn(d) {
      if (!this.paged) {
        this.scroll.scrollBy({ top: d * (this.scroll.clientHeight - 60), behavior: 'smooth' });
        this.userCbs.forEach((cb) => cb());
        return;
      }
      this.goSeq = (this.goSeq || 0) + 1; // 진행 중인 위치 맞추기를 멈춘다
      if (this.showPage(this.page + d, true)) this.userCbs.forEach((cb) => cb());
    }

    onUser(cb) { this.userCbs.push(cb); }

    renderBlock(b, i) {
      let n;
      if (b.t === 'img') {
        n = el('div', 'rd-img');
        const img = el('img');
        img.alt = '';
        if (b.src) img.src = b.src;
        n.append(img);
      } else if (b.t === 'page') {
        n = el('div', 'rd-page');
        n.append(el('div', 'rd-pagenum', `${i + 1}`));
      } else if (b.t === 'h') {
        n = el(`h${Math.min(6, b.level)}`, 'rd-h', b.text);
      } else {
        n = el('p', 'rd-p', b.text);
      }
      n.dataset.i = i;
      return n;
    }

    setFont(px) {
      this.fontSize = px;
      this.scroll.style.setProperty('--rd-font', `${px}px`);
      if (this.layoutKey) this.layout(true);
    }

    setTheme(theme) {
      this.scroll.dataset.theme = theme || 'light';
    }

    // ----- PDF: 화면 폭에 맞춰 쪽 크기를 정하고, 보이는 쪽만 그린다 -----
    // 스크롤: 화면 폭에 맞춘다. 페이지: 한 화면에 한 쪽이 다 들어가게 줄인다.
    layoutPdf() {
      const maxW = Math.min(this.scroll.clientWidth - 24, 1100);
      const maxH = this.scroll.clientHeight - 40;
      if (maxW <= 0) return;
      this.pdfWidth = maxW;
      this.blocks.forEach((b, i) => {
        const n = this.nodes[i];
        const w = this.paged ? Math.max(50, Math.min(maxW, Math.floor((maxH * b.w) / b.h))) : maxW;
        n.style.width = `${w}px`;
        n.style.height = `${Math.round((w * b.h) / b.w)}px`;
      });
      this.rendered.forEach((i) => { const c = this.nodes[i].querySelector('canvas'); if (c) c.remove(); });
      this.rendered.clear();
      this.renderVisible();
    }

    renderVisible() {
      if (!this.pdfWidth) return;
      if (this.paged) {
        // 지금 쪽과 앞뒤 쪽만 그린다 (PDF 는 블록 하나가 한 쪽)
        this.nodes.forEach((n, i) => {
          const near = i >= this.page - 1 && i <= this.page + 2;
          if (near && !this.rendered.has(i)) { this.rendered.add(i); this.drawPage(i); }
          else if (!near && this.rendered.has(i) && Math.abs(i - this.page) > 6) { this.rendered.delete(i); n.querySelector('canvas')?.remove(); }
        });
        return;
      }
      const top = this.scroll.scrollTop - this.scroll.clientHeight;
      const bottom = this.scroll.scrollTop + this.scroll.clientHeight * 2;
      this.nodes.forEach((n, i) => {
        const inView = n.offsetTop + n.offsetHeight > top && n.offsetTop < bottom;
        if (inView && !this.rendered.has(i)) {
          this.rendered.add(i);
          this.drawPage(i);
        } else if (!inView && this.rendered.has(i) && Math.abs(n.offsetTop - this.scroll.scrollTop) > this.scroll.clientHeight * 6) {
          this.rendered.delete(i);
          n.querySelector('canvas')?.remove();
        }
      });
    }

    async drawPage(i) {
      const width = parseFloat(this.nodes[i].style.width) || this.pdfWidth;
      const key = this.layoutKey;
      try {
        const page = await this.content.doc.getPage(i + 1);
        if (!this.rendered.has(i) || key !== this.layoutKey) return;
        const base = page.getViewport({ scale: 1 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const vp = page.getViewport({ scale: (width / base.width) * dpr });
        const canvas = el('canvas');
        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
        if (!this.rendered.has(i) || key !== this.layoutKey) return;
        this.nodes[i].querySelector('canvas')?.remove();
        this.nodes[i].prepend(canvas);
      } catch { this.rendered.delete(i); }
    }

    // ----- 위치 -----
    indexAt(y) {
      let lo = 0;
      let hi = this.nodes.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const n = this.nodes[mid];
        if (n.offsetTop + n.offsetHeight <= y) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }

    position() {
      if (this.paged) return this.pagedPosition();
      const y = this.scroll.scrollTop + 4;
      const i = this.indexAt(y);
      const n = this.nodes[i];
      const frac = n && n.offsetHeight ? Math.min(1, Math.max(0, (y - n.offsetTop) / n.offsetHeight)) : 0;
      const total = this.blocks.length;
      return {
        position: i, frac, anchor: PE.anchorOf(this.blocks[i]), total,
        offset: Math.round(frac * (n ? n.offsetHeight : 0)),
        percent: total > 1 ? i / (total - 1) : 0,
      };
    }

    // 지금 쪽에 처음 보이는 블록과, 그 블록이 앞 쪽에서 얼마나 지나왔는지(frac)
    pagedPosition() {
      const p = this.page;
      const endPage = (n) => { const fs = this.frags(n); return this.pageOfX(fs[fs.length - 1].left); };
      let lo = 0;
      let hi = this.nodes.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (endPage(this.nodes[mid]) < p) lo = mid + 1;
        else hi = mid;
      }
      const n = this.nodes[lo];
      let frac = 0;
      let height = 0;
      if (n) {
        const fs = this.frags(n);
        height = fs.reduce((a, r) => a + r.height, 0);
        const before = fs.filter((r) => this.pageOfX(r.left) < p).reduce((a, r) => a + r.height, 0);
        frac = height ? Math.min(1, before / height) : 0;
      }
      const total = this.blocks.length;
      const pages = this.pageCount();
      return {
        position: lo, frac, anchor: PE.anchorOf(this.blocks[lo]), total,
        offset: Math.round(frac * height),
        percent: pages > 1 ? p / (pages - 1) : (total > 1 ? lo / (total - 1) : 0),
        page: p, pages,
      };
    }

    // frac 만큼 지나간 곳이 있는 쪽
    pageOfBlock(n, frac = 0) {
      const fs = this.frags(n);
      if (!frac) return this.pageOfX(fs[0].left);
      const total = fs.reduce((a, r) => a + r.height, 0);
      let acc = 0;
      for (const r of fs) {
        if (acc + r.height > frac * total + 1) return this.pageOfX(r.left);
        acc += r.height;
      }
      return this.pageOfX(fs[fs.length - 1].left);
    }

    // 번호가 가리키는 블록의 앞부분이 다르면 근처에서 같은 앞부분을 찾는다
    resolve(position, anchor) {
      const max = this.blocks.length - 1;
      let i = Math.min(Math.max(0, position | 0), max);
      if (!anchor || this.kind === 'pdf' || PE.anchorOf(this.blocks[i]) === anchor) return i;
      for (let d = 1; d <= 300; d++) {
        if (i - d >= 0 && PE.anchorOf(this.blocks[i - d]) === anchor) return i - d;
        if (i + d <= max && PE.anchorOf(this.blocks[i + d]) === anchor) return i + d;
      }
      return i;
    }

    // 그림이 늦게 불러와지면 위쪽 높이가 바뀌므로, 옮긴 뒤 잠시 동안 목표 위치를 다시 맞춘다
    goTo({ position = 0, anchor = '', frac = 0 } = {}, smooth = false) {
      const i = this.resolve(position, anchor);
      const n = this.nodes[i];
      if (!n) return;
      const seq = (this.goSeq = (this.goSeq || 0) + 1);
      if (this.paged) {
        this.showPage(this.pageOfBlock(n, frac), smooth);
        let tries = 0;
        const fixPage = () => {
          if (seq !== this.goSeq || ++tries > 12) return;
          const t = this.pageOfBlock(n, frac);
          if (t !== this.page) this.showPage(t);
          setTimeout(fixPage, 100);
        };
        setTimeout(fixPage, 100);
        return;
      }
      const target = () => n.offsetTop + (frac || 0) * n.offsetHeight - 2;
      const far = Math.abs(this.scroll.scrollTop - target()) > this.scroll.clientHeight * 2;
      this.scroll.scrollTo({ top: target(), behavior: smooth && !far ? 'smooth' : 'auto' });
      if (this.kind === 'pdf') this.renderVisible();
      let tries = 0;
      const fix = () => {
        if (seq !== this.goSeq || ++tries > 12) return;
        const t = target();
        if (Math.abs(this.scroll.scrollTop - t) > 3 && !(smooth && !far && tries < 6)) this.scroll.scrollTo({ top: t });
        setTimeout(fix, 100);
      };
      setTimeout(fix, 100);
    }

    flash(position, anchor) {
      const n = this.nodes[this.resolve(position, anchor)];
      if (!n) return;
      n.classList.remove('rd-flash');
      void n.offsetWidth;
      n.classList.add('rd-flash');
    }

    onMove(cb) { this.moveCbs.push(cb); }

    select(i) {
      if (this.selected >= 0) this.nodes[this.selected]?.classList.remove('rd-sel');
      this.selected = i;
      if (i >= 0) this.nodes[i].classList.add('rd-sel');
      if (this.opts.onSelect) this.opts.onSelect(i, i >= 0 ? this.nodes[i] : null);
    }

    // 소리 내어 읽는 문단 표시
    speakMark(i) {
      this.inner.querySelector('.rd-speak')?.classList.remove('rd-speak');
      if (i >= 0 && this.nodes[i]) this.nodes[i].classList.add('rd-speak');
    }

    // 블록이 화면에 보이게 한다 (소리 내어 읽기가 따라간다)
    reveal(i) {
      const n = this.nodes[i];
      if (!n) return;
      if (this.paged) {
        const p = this.pageOfBlock(n);
        if (p !== this.page) this.showPage(p, true);
        return;
      }
      const top = this.scroll.scrollTop;
      const h = this.scroll.clientHeight;
      if (n.offsetTop < top || n.offsetTop + Math.min(n.offsetHeight, h / 2) > top + h) this.scroll.scrollTo({ top: n.offsetTop - h / 4, behavior: 'smooth' });
    }

    // 문단 번역을 문단 바로 아래에 보인다 (세로 스크롤 방식, 앱과 같다). text 가 null 이면 닫는다
    showTranslation(i, text) {
      this.inner.querySelector('.rd-tr')?.remove();
      if (text == null || !this.nodes[i]) return null;
      const t = el('span', 'rd-tr', text);
      this.nodes[i].append(t);
      return t;
    }

    textOf(i) {
      const b = this.blocks[i];
      return !b ? '' : b.text || (b.t === 'page' ? `${i + 1}쪽` : '그림');
    }

    // 코멘트 수·책갈피 표시
    setMarks({ comments = [], bookmarks = [] }) {
      this.marks = { comments, bookmarks };
      for (const n of this.inner.querySelectorAll('.rd-badge, .rd-bm')) n.remove();
      for (const n of this.inner.querySelectorAll('.rd-has')) n.classList.remove('rd-has');
      const counts = new Map();
      for (const c of comments) {
        const i = this.resolve(c.position, c.anchor);
        counts.set(i, (counts.get(i) || 0) + 1);
      }
      counts.forEach((n, i) => {
        const node = this.nodes[i];
        if (!node) return;
        node.classList.add('rd-has');
        const b = el('button', 'rd-badge', `💬 ${n}`);
        b.type = 'button';
        b.title = '코멘트 보기';
        node.append(b);
      });
      for (const bm of bookmarks) {
        const node = this.nodes[this.resolve(bm.position, bm.anchor)];
        if (!node || node.querySelector('.rd-bm')) continue;
        const m = el('span', 'rd-bm', '🔖');
        m.title = bm.name;
        node.append(m);
      }
    }

    destroy() {
      if (this.ro) this.ro.disconnect();
      document.removeEventListener('keydown', this.onKey);
      clearTimeout(this.moveT);
      this.content.dispose?.();
      this.scroll.remove();
    }
  };
})();
