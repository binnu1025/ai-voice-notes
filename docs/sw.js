// 離線快取：一律先向伺服器拿最新版（略過瀏覽器快取），沒網路或逾時時用離線快取
// 每次更新前端時，請同步調整這裡的版本號和 index.html 裡的 ?v=
const CACHE = 'voice-notes-v37';
const SHELL = [
  './', 'index.html', 'style.css?v=37', 'parser.js?v=37', 'app.js?v=37', 'manifest.webmanifest?v=37',
  'icons/cat-app-192.png?v=23', 'icons/cat-app-512.png?v=23',
  'icons/cat-hero.jpg?v=23', 'icons/cat-listen.jpg?v=35', 'icons/cat-think.jpg?v=23',
  'icons/cat-sweat.jpg?v=23', 'icons/cat-sleep.jpg?v=23',
  'icons/cat-amway.jpg?v=34', 'icons/cat-play.jpg?v=34',
  'icons/cat-food.jpg?v=34', 'icons/cat-transport.jpg?v=34', 'icons/cat-shop.jpg?v=34',
  'icons/cat-home.jpg?v=34', 'icons/cat-med.jpg?v=34', 'icons/cat-salary.jpg?v=34',
  'icons/cat-bonus.jpg?v=34', 'icons/cat-other.jpg?v=34'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => Promise.all(SHELL.map(u => fetch(u, { cache: 'reload' }).then(r => c.put(u, r)))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function fetchWithTimeout(url, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, { cache: 'no-cache', signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // API 請求不經過這裡
  e.respondWith(
    fetchWithTimeout(e.request.url, 4000)
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request).then(r => r || caches.match(e.request, { ignoreSearch: true })))
  );
});
