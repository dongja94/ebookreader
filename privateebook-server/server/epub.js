// EPUB 의 제목·저자·언어·표지 읽기
import path from 'node:path/posix';
import { openZip } from './zip.js';

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(n); } catch { return m; }
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return m ? decode(m[1] ?? m[2]) : null;
}

function textOf(xml, tag) {
  const m = xml.match(new RegExp(`<(?:[\\w-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`, 'i'));
  return m ? decode(m[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim() : '';
}

export function readEpubMeta(file) {
  const z = openZip(file);
  try {
    const container = z.read('META-INF/container.xml');
    if (!container) throw new Error('META-INF/container.xml 이 없습니다');
    const rf = container.toString('utf8').match(/<rootfile\b[^>]*>/i);
    const opfPath = rf && attr(rf[0], 'full-path');
    if (!opfPath || !z.has(opfPath)) throw new Error('OPF 파일이 없습니다');
    const opf = z.read(opfPath).toString('utf8');

    const meta = {
      title: textOf(opf, 'title'),
      author: textOf(opf, 'creator'),
      language: textOf(opf, 'language'),
      cover: null,
    };

    const items = [...opf.matchAll(/<item\b[^>]*>/gi)].map((m) => ({
      id: attr(m[0], 'id') || '',
      href: attr(m[0], 'href') || '',
      type: (attr(m[0], 'media-type') || '').toLowerCase(),
      props: attr(m[0], 'properties') || '',
    }));
    const images = items.filter((i) => i.href && /^image\/(jpeg|png|gif|webp)$/.test(i.type));
    let cover = images.find((i) => /\bcover-image\b/.test(i.props));
    if (!cover) {
      const m = opf.match(/<meta\b[^>]*\bname\s*=\s*["']cover["'][^>]*>/i);
      const id = m && attr(m[0], 'content');
      if (id) cover = images.find((i) => i.id === id);
    }
    if (!cover) cover = images.find((i) => /cover/i.test(i.id) || /cover/i.test(i.href));
    if (!cover) cover = images[0];
    if (cover) {
      try {
        const href = decodeURIComponent(cover.href.split('#')[0]);
        const p = path.normalize(path.join(path.dirname(opfPath), href));
        const data = z.read(p, 10 * 1024 * 1024);
        if (data) meta.cover = { data, type: cover.type };
      } catch {
        // 표지를 못 읽어도 책은 올린다
      }
    }
    return meta;
  } finally {
    z.close();
  }
}
