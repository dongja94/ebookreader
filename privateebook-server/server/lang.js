// 영어 해석 도우미 (웹): 단어 뜻(영영사전)과 번역을 중계한다. 안드로이드 앱과 같은 기능.
//  - 사전: Free Dictionary API (https://dictionaryapi.dev, 앱과 같은 곳). running → run 같은 원형도 찾아 본다
//  - 번역: Google 번역 공개 엔드포인트 (translate.googleapis.com, client=gtx, 키 없음·무료). 앱은 휴대폰 안의 ML Kit 를 쓴다
// 브라우저의 CSP 가 바깥 주소를 막으므로 서버가 대신 받는다. 같은 요청은 기억해 두고 IP 당 횟수를 제한한다.

const UA = 'privateebook/1.0';
const CACHE_MAX = 3000;
const MAX_TEXT = 4500;
const LANGS = new Set(['en', 'ko', 'ja', 'zh', 'fr', 'de', 'es', 'it', 'pt', 'nl', 'ru', 'auto']);

const dictCache = new Map(); // 단어 → 결과 (null = 없음)
const trCache = new Map(); // `${sl}>${tl}\n${text}` → 번역
const hits = new Map(); // `${kind}:${ip}` → { count, until }

function remember(map, key, value) {
  if (map.size >= CACHE_MAX) map.delete(map.keys().next().value);
  map.set(key, value);
}

function limit(kind, who, max, fail) {
  const key = `${kind}:${who}`;
  const t = Date.now();
  const h = hits.get(key);
  if (!h || h.until < t) return void hits.set(key, { count: 1, until: t + 60 * 1000 });
  if (h.count >= max) fail(429, '요청이 너무 많습니다. 잠시 뒤에 다시 시도하세요');
  h.count++;
}
setInterval(() => {
  const t = Date.now();
  for (const [k, h] of hits) if (h.until < t) hits.delete(k);
}, 5 * 60 * 1000).unref();

export function normalizeWord(raw) {
  return String(raw || '').replace(/’/g, "'").replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').replace(/'s$/, '').toLowerCase();
}

// 굴절형 → 원형 후보 (앱의 DictionaryService.candidates 와 같은 규칙)
export function candidates(w) {
  const list = new Set([w]);
  const stem = (suffix, ...reps) => {
    if (w.length > suffix.length + 2 && w.endsWith(suffix)) {
      const base = w.slice(0, -suffix.length);
      for (const r of reps) list.add(base + r);
      if (base.length >= 3 && base[base.length - 1] === base[base.length - 2]) list.add(base.slice(0, -1));
    }
  };
  stem('ies', 'y');
  stem('ied', 'y');
  stem('es', '');
  stem('s', '');
  stem('ing', '', 'e');
  stem('ed', '', 'e');
  stem('ly', '');
  stem('er', '', 'e');
  stem('est', '', 'e');
  if (w.includes('-')) for (const p of w.split('-')) if (p.length > 1) list.add(p);
  return [...list].slice(0, 6);
}

export function parseDict(arr) {
  if (!Array.isArray(arr) || !arr.length) return null;
  const first = arr[0];
  let phonetic = first.phonetic || '';
  const parts = new Map();
  for (const entry of arr) {
    if (!phonetic) phonetic = (entry.phonetics || []).map((p) => p.text).find(Boolean) || '';
    for (const m of entry.meanings || []) {
      const name = m.partOfSpeech || '';
      if (!parts.has(name)) parts.set(name, { name, senses: [], synonyms: new Set() });
      const p = parts.get(name);
      for (const d of m.definitions || []) p.senses.push({ definition: d.definition || '', example: d.example || '' });
      for (const s of m.synonyms || []) p.synonyms.add(s);
    }
  }
  return {
    word: first.word || '',
    phonetic,
    parts: [...parts.values()].map((p) => ({ name: p.name, senses: p.senses.slice(0, 4), synonyms: [...p.synonyms].slice(0, 6) })),
  };
}

async function fetchDict(word) {
  const r = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, {
    headers: { 'user-agent': UA }, signal: AbortSignal.timeout(10000),
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`사전 서버 오류 (${r.status})`);
  return parseDict(await r.json());
}

async function translateChunk(text, sl, tl) {
  const u = new URL('https://translate.googleapis.com/translate_a/single');
  u.searchParams.set('client', 'gtx');
  u.searchParams.set('sl', sl);
  u.searchParams.set('tl', tl);
  u.searchParams.set('dt', 't');
  const r = await fetch(u, {
    method: 'POST',
    headers: { 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: new URLSearchParams({ q: text }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`번역 서버 오류 (${r.status})`);
  const data = await r.json();
  return (data[0] || []).map((s) => s[0] || '').join('');
}

export function langRoutes({ json, fail, clientIp, readJson }) {
  async function dict(req, res, url, raw) {
    const word = normalizeWord(decodeURIComponent(raw));
    if (!word || word.length > 40) fail(400, '단어를 알 수 없습니다');
    if (dictCache.has(word)) return json(res, 200, { result: dictCache.get(word) });
    limit('dict', clientIp(req), 120, fail);
    let result = null;
    try {
      for (const c of candidates(word)) {
        result = await fetchDict(c);
        if (result) break;
      }
    } catch { fail(502, '사전을 불러오지 못했습니다'); }
    remember(dictCache, word, result);
    json(res, 200, { result });
  }

  async function translate(req, res) {
    const body = await readJson(req);
    const text = String(body.text || '').trim();
    const sl = LANGS.has(body.from) ? body.from : 'auto';
    const tl = LANGS.has(body.to) && body.to !== 'auto' ? body.to : 'ko';
    if (!text) fail(400, '번역할 글이 없습니다');
    if (text.length > MAX_TEXT * 4) fail(413, '글이 너무 깁니다');
    const key = `${sl}>${tl}\n${text}`;
    if (trCache.has(key)) return json(res, 200, { text: trCache.get(key) });
    limit('tr', clientIp(req), 60, fail);
    // 긴 글은 문단·문장 단위로 잘라 보낸다
    const chunks = [];
    let cur = '';
    for (const piece of text.split(/(?<=[.!?。]\s+|\n+)/)) {
      if (cur && cur.length + piece.length > MAX_TEXT) { chunks.push(cur); cur = ''; }
      cur += piece;
    }
    if (cur) chunks.push(cur);
    let out = '';
    try {
      for (const c of chunks) out += await translateChunk(c.slice(0, MAX_TEXT), sl, tl);
    } catch { fail(502, '번역하지 못했습니다. 잠시 뒤에 다시 시도하세요'); }
    remember(trCache, key, out);
    json(res, 200, { text: out });
  }

  return [
    ['GET', /^\/api\/dict\/([^/]{1,200})$/, dict],
    ['POST', /^\/api\/translate$/, translate],
  ];
}
