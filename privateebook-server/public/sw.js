// 앱 화면 파일을 보관해 두고(오프라인에서도 열림) 새 버전이 있으면 받아 둔다. API 와 책 파일은 건드리지 않는다.
const SHELL = 'pe-shell-v8';
const FILES = ['/', '/app.js', '/reader.js', '/room.js', '/ai.js', '/lookup.js', '/style.css', '/icon.png', '/icon-192.png', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('pe-shell-') && k !== SHELL).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  const isPage = e.request.mode === 'navigate';
  const key = isPage ? '/' : url.pathname;
  if (!isPage && !FILES.includes(key)) return;
  // 네트워크 먼저, 안 되면 보관본
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(SHELL).then((c) => c.put(key, copy)); }
    return r;
  }).catch(() => caches.match(key)));
});
