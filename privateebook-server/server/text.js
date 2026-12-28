// EPUB → 블록(문단)·장. public/reader.js·앱의 EpubParser.kt 와 같은 규칙이라 블록 번호(읽은 위치·코멘트 위치)가 맞는다.
// 서버에는 DOM 이 없어서 태그를 차례로 읽으며 같은 일을 한다.
import posix from 'node:path/posix';
import { openZip } from './zip.js';

const SKIP = new Set(['script', 'style', 'head', 'title', 'noscript']);
const BLOCK = new Set(['p', 'div', 'section', 'article', 'blockquote', 'li', 'ul', 'ol', 'table', 'tr', 'td', 'th',
  'tbody', 'thead', 'pre', 'figure', 'figcaption', 'header', 'footer', 'aside', 'main', 'body',
  'dl', 'dt', 'dd', 'center', 'hr', 'nav', 'address']);
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', shy: '\u00ad', mdash: '—', ndash: '–',
  hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', middot: '·', copy: '©', reg: '®',
  trade: '™', deg: '°', times: '×', bull: '•', zwsp: '\u200b', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009' };

export function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(n); } catch { return m; }
    }
    return NAMED[e] ?? NAMED[e.toLowerCase()] ?? m;
  });
}

const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? decode(m[1] ?? m[2] ?? m[3]) : null;
};
const localName = (n) => n.replace(/^.*:/, '').toLowerCase();
const normText = (s) => s.replace(/[\u200b\u00ad]/g, '').replace(/[ \t\n\f\r\u00a0]+/g, ' ');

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

// 태그·글자 토큰. 주석·CDATA·처리 명령을 처리한다
function* tokens(html) {
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<![^>]*>|<\?[\s\S]*?\?>|<(\/?)([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let last = 0;
  let m;
  while ((m = re.exec(html))) {
    if (m.index > last) yield { text: decode(html.slice(last, m.index)) };
    last = re.lastIndex;
    if (m[1] !== undefined) yield { text: m[1] };
    else if (m[3]) yield { tag: localName(m[3]), close: m[2] === '/', selfClose: /\/\s*$/.test(m[4] || ''), raw: m[0] };
  }
  if (last < html.length) yield { text: decode(html.slice(last)) };
}

function docBlocks(html, docDir, zip, blocks) {
  const bodyAt = html.search(/<body[\s>]/i);
  const src = bodyAt >= 0 ? html.slice(bodyAt) : html;
  let sb = '';
  const headings = [];
  let skip = null; // 건너뛰는 중인 태그 이름
  let skipDepth = 0;
  const heading = () => (headings.length ? headings[headings.length - 1] : 0);
  const flush = () => {
    const text = sb.replace(/\u00a0/g, ' ').split(/\r\n|\n|\r/)
      .map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter((l) => l).join('\n');
    sb = '';
    if (text) blocks.push(heading() > 0 ? { t: 'h', text, level: heading() } : { t: 'p', text });
  };
  const image = (s) => {
    if (!s || s.startsWith('data:')) return;
    const p = resolve(docDir, s);
    if (/\.svg$/i.test(p) || !zip.has(p)) return;
    const last = blocks[blocks.length - 1];
    if (last && last.t === 'img' && last.path === p) return;
    blocks.push({ t: 'img', path: p });
  };
  for (const tk of tokens(src)) {
    if (skip) {
      if (tk.tag === skip && !tk.selfClose) skipDepth += tk.close ? -1 : 1;
      if (skipDepth <= 0) skip = null;
      continue;
    }
    if (tk.text !== undefined) { sb += normText(tk.text); continue; }
    const tag = tk.tag;
    if (SKIP.has(tag)) {
      if (!tk.close && !tk.selfClose) { skip = tag; skipDepth = 1; }
      continue;
    }
    if (tag === 'br') { if (!tk.close) sb += '\n'; continue; }
    if (tag === 'img' || tag === 'image') {
      if (tk.close) continue;
      flush();
      image(attr(tk.raw, 'src') || attr(tk.raw, 'xlink:href') || attr(tk.raw, 'href') || '');
      continue;
    }
    if (/^h[1-6]$/.test(tag)) {
      flush();
      if (tk.close) headings.pop();
      else if (!tk.selfClose) headings.push(Number(tag[1]));
      continue;
    }
    if (BLOCK.has(tag)) flush();
  }
  flush();
}

function readToc(zip, items) {
  const toc = new Map();
  const list = [...items.values()];
  try {
    const nav = list.find((i) => i.props.split(/\s+/).includes('nav'));
    const data = nav && zip.read(nav.path);
    if (data) {
      const html = data.toString('utf8');
      const navs = [...html.matchAll(/<nav\b([^>]*)>([\s\S]*?)<\/nav>/gi)];
      const navEl = navs.find((n) => /epub:type\s*=\s*["']toc["']/i.test(n[1])) || navs[0];
      if (navEl) {
        for (const a of navEl[2].matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
          const href = attr(`<a ${a[1]}>`, 'href');
          const label = decode(a[2].replace(/<[^>]+>/g, '')).trim().replace(/\s+/g, ' ');
          if (!href || !label) continue;
          const key = resolve(dirOf(nav.path), href);
          if (!toc.has(key)) toc.set(key, label);
        }
      }
    }
  } catch { /* 목차 없음 */ }
  if (!toc.size) {
    try {
      const ncx = list.find((i) => i.type === 'application/x-dtbncx+xml');
      const data = ncx && zip.read(ncx.path);
      if (data) {
        const xml = data.toString('utf8');
        for (const np of xml.matchAll(/<navPoint\b[\s\S]*?<text>([\s\S]*?)<\/text>[\s\S]*?<content\b([^>]*)>/gi)) {
          const label = decode(np[1].replace(/<[^>]+>/g, '')).trim();
          const s = attr(`<c ${np[2]}>`, 'src') || '';
          const key = resolve(dirOf(ncx.path), s);
          if (label && s && !toc.has(key)) toc.set(key, label);
        }
      }
    } catch { /* 목차 없음 */ }
  }
  return toc;
}

export function parseEpubText(file) {
  const zip = openZip(file);
  try {
    const container = zip.read('META-INF/container.xml');
    if (!container) throw new Error('EPUB 파일이 아닙니다');
    const rf = container.toString('utf8').match(/<(?:\w+:)?rootfile\b[^>]*>/i);
    const opfPath = rf && attr(rf[0], 'full-path');
    const opfData = opfPath && zip.read(opfPath);
    if (!opfData) throw new Error('OPF 파일이 없습니다');
    const opf = opfData.toString('utf8');
    const base = dirOf(opfPath);
    const items = new Map();
    for (const m of opf.matchAll(/<(?:\w+:)?item\b[^>]*>/gi)) {
      const id = attr(m[0], 'id');
      if (!id) continue;
      items.set(id, { id, path: resolve(base, attr(m[0], 'href') || ''), type: attr(m[0], 'media-type') || '', props: attr(m[0], 'properties') || '' });
    }
    const spine = [...opf.matchAll(/<(?:\w+:)?itemref\b[^>]*>/gi)].map((m) => attr(m[0], 'idref'));
    const toc = readToc(zip, items);
    const blocks = [];
    const chapters = [];
    for (const idref of spine) {
      const item = items.get(idref);
      if (!item) continue;
      if (!item.type.includes('html') && !/html$/i.test(item.path)) continue;
      let data;
      try { data = zip.read(item.path); } catch { data = null; }
      if (!data) continue;
      const html = data.toString('utf8');
      const start = blocks.length;
      docBlocks(html, dirOf(item.path), zip, blocks);
      if (blocks.length > start) {
        const firstHeading = blocks.slice(start).find((b) => b.t === 'h')?.text;
        const tm = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
        const docTitle = tm ? decode(tm[1].replace(/<[^>]+>/g, '')).trim() : '';
        const title = toc.get(item.path) || firstHeading || docTitle || `섹션 ${chapters.length + 1}`;
        chapters.push({ title: title.replace(/\s+/g, ' ').slice(0, 80), start });
      }
    }
    chapters.forEach((c, i) => { c.end = i + 1 < chapters.length ? chapters[i + 1].start : blocks.length; });
    return { blocks, chapters };
  } finally {
    zip.close();
  }
}

// 블록 앞부분 (번호가 기기마다 어긋날 때 맞추는 기준). reader.js 의 PE.anchorOf 와 같다
export const anchorOf = (b) => (!b ? '' : b.t === 'img' ? `img:${posix.basename(b.path)}` : b.text.replace(/[ \t\n\x0B\f\r]+/g, ' ').slice(0, 40));

// 최근에 읽은 책 몇 권만 기억한다
const cache = new Map();
export function bookText(file, key) {
  const hit = cache.get(file);
  if (hit && hit.key === key) {
    cache.delete(file);
    cache.set(file, hit);
    return hit.value;
  }
  const value = parseEpubText(file);
  cache.set(file, { key, value });
  while (cache.size > 8) cache.delete(cache.keys().next().value);
  return value;
}
