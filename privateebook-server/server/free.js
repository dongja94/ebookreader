// 무료 ebook: Project Gutenberg 목록 검색, 표지 중계, 내 ebook 에 담기
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const SITE = 'https://www.gutenberg.org';
const UA = 'privateebook/1.0';
const LANGS = ['en', 'ko', 'fr', 'de', 'es', 'it', 'ja', 'zh', 'pt', 'nl', 'ru'];
const SEARCH_TTL = 10 * 60 * 1000;
const MAX_FREE_BOOK = 200 * 1024 * 1024;

const searchCache = new Map(); // key → { at, data }
const hits = new Map(); // `${kind}:${who}` → { count, until }

// 같은 사람(IP 또는 계정)이 window 안에 limit 번까지
function limit(kind, who, max, windowMs, fail) {
  const key = `${kind}:${who}`;
  const t = Date.now();
  const h = hits.get(key);
  if (!h || h.until < t) return void hits.set(key, { count: 1, until: t + windowMs });
  if (h.count >= max) fail(429, '요청이 너무 많습니다. 잠시 뒤에 다시 시도하세요');
  h.count++;
}
setInterval(() => {
  const t = Date.now();
  for (const [k, h] of hits) if (h.until < t) hits.delete(k);
  for (const [k, c] of searchCache) if (t - c.at > SEARCH_TTL) searchCache.delete(k);
}, 10 * 60 * 1000).unref();

const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function parseFeed(xml) {
  const books = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const id = e.match(/<id>[^<]*\/ebooks\/(\d+)\.opds<\/id>/)?.[1];
    if (!id) continue;
    const title = decode(e.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '').trim();
    const author = decode(e.match(/<content[^>]*>([\s\S]*?)<\/content>/)?.[1] || '').trim();
    if (title) books.push({ id: Number(id), title, author });
  }
  const next = xml.match(/<link[^>]*rel="next"[^>]*href="[^"]*start_index=(\d+)/)?.[1];
  return { books, next: next ? Number(next) : null };
}

async function upstream(url, ms = 20000) {
  const r = await fetch(url, { headers: { 'user-agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(ms) });
  return r;
}

export function freeRoutes({ requireAuth, json, fail, clean, clientIp, storeBook, bookOut, getBook, DATA }) {
  const coverDir = path.join(DATA, 'free-covers');
  fs.mkdirSync(coverDir, { recursive: true });

  async function search(req, res, url) {
    const q = clean(url.searchParams.get('q') || '', 100);
    const lang = LANGS.includes(url.searchParams.get('lang')) ? url.searchParams.get('lang') : '';
    const start = Math.max(1, Math.min(10000, Number(url.searchParams.get('start')) || 1));
    const key = `${q}\n${lang}\n${start}`;
    const hit = searchCache.get(key);
    if (hit && Date.now() - hit.at < SEARCH_TTL) return json(res, 200, hit.data);
    limit('search', clientIp(req), 60, 60 * 1000, fail);

    const query = [q, lang && `l.${lang}`].filter(Boolean).join(' ');
    const u = new URL(`${SITE}/ebooks/search.opds/`);
    u.searchParams.set('sort_order', 'downloads');
    if (query) u.searchParams.set('query', query);
    if (start > 1) u.searchParams.set('start_index', String(start));
    let r;
    try { r = await upstream(u); } catch { fail(502, 'Gutenberg 에 연결하지 못했습니다'); }
    if (!r.ok) fail(502, `Gutenberg 응답 오류 (${r.status})`);
    const data = parseFeed(await r.text());
    searchCache.set(key, { at: Date.now(), data });
    json(res, 200, data);
  }

  // 표지: 처음 한 번 받아 디스크에 두고 그 뒤로는 그대로 보낸다
  async function cover(req, res, url, id) {
    const file = path.join(coverDir, `${Number(id)}.jpg`);
    const none = path.join(coverDir, `${Number(id)}.none`);
    if (!fs.existsSync(file)) {
      if (fs.existsSync(none)) fail(404, '표지가 없습니다');
      limit('cover', clientIp(req), 300, 60 * 1000, fail);
      let r;
      try { r = await upstream(`${SITE}/cache/epub/${Number(id)}/pg${Number(id)}.cover.medium.jpg`, 15000); } catch { fail(502, '표지를 받지 못했습니다'); }
      const type = r.headers.get('content-type') || '';
      if (r.status === 404 || (r.ok && !type.startsWith('image/'))) {
        await fsp.writeFile(none, '');
        fail(404, '표지가 없습니다');
      }
      if (!r.ok) fail(502, '표지를 받지 못했습니다');
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 2 * 1024 * 1024) fail(502, '표지가 너무 큽니다');
      const tmp = `${file}.${crypto.randomUUID()}`;
      await fsp.writeFile(tmp, buf);
      await fsp.rename(tmp, file);
    }
    const data = await fsp.readFile(file);
    res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': data.length, 'cache-control': 'public, max-age=604800' });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  // 내 ebook 에 담기: EPUB 을 받아 계정에 넣는다. 같은 파일이면 있던 책을 돌려준다
  async function add(req, res, url, id) {
    const auth = requireAuth(req);
    limit('add', auth.user.id, 30, 3600 * 1000, fail);
    let r;
    try { r = await upstream(`${SITE}/ebooks/${Number(id)}.epub3.images`, 120000); } catch { fail(502, 'Gutenberg 에서 받지 못했습니다'); }
    if (r.status === 404) fail(404, '이 책의 EPUB 이 없습니다');
    if (!r.ok || !r.body) fail(502, `Gutenberg 응답 오류 (${r.status})`);
    if (Number(r.headers.get('content-length') || 0) > MAX_FREE_BOOK) fail(413, '파일이 너무 큽니다');

    const tmp = path.join(DATA, 'tmp', crypto.randomUUID());
    try {
      const hash = crypto.createHash('sha256');
      let size = 0;
      const counter = new Transform({
        transform(chunk, _enc, cb) {
          size += chunk.length;
          if (size > MAX_FREE_BOOK) return cb(Object.assign(new Error('too big'), { tooBig: true }));
          hash.update(chunk);
          cb(null, chunk);
        },
      });
      try {
        await pipeline(Readable.fromWeb(r.body), counter, fs.createWriteStream(tmp));
      } catch (e) {
        fail(e.tooBig ? 413 : 502, e.tooBig ? '파일이 너무 큽니다' : 'Gutenberg 에서 받는 중에 끊겼습니다');
      }
      if (!size) fail(502, '빈 파일을 받았습니다');
      const { id: bookId, duplicate } = await storeBook(tmp, {
        size, sha: hash.digest('hex'), owner: auth.user, name: `pg${Number(id)}.epub`,
      });
      json(res, duplicate ? 200 : 201, { book: bookOut(getBook(bookId), auth), duplicate });
    } finally {
      await fsp.rm(tmp, { force: true });
    }
  }

  return [
    ['GET', /^\/api\/free\/search$/, search],
    ['GET', /^\/api\/free\/(\d{1,7})\/cover$/, cover],
    ['POST', /^\/api\/free\/(\d{1,7})\/add$/, add],
  ];
}
