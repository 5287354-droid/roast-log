// 見る用ページ（/roast-log/app/）の Service Worker。機器の電源が切れていても、このページを開けるようにする。
// __BUILD__ は pages.yml が公開時にコミットの印に置き換える。記録（localStorage）には触らない。
const CACHE = 'roastlog-viewer-__BUILD__';
const PRECACHE = ['./', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('roastlog-viewer-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// ネット優先（3秒で見切る）。取れたらキャッシュを更新、取れなければキャッシュ
function networkFirst(req) {
  return new Promise(resolve => {
    let done = false;
    let bad = null;   // ok でない応答。キャッシュにも無ければこれを返す
    const fallback = () => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('./')).then(r => r || bad || Response.error());
    const t = setTimeout(() => { if (!done) { done = true; fallback().then(resolve); } }, 3000);
    fetch(req).then(res => {
      clearTimeout(t);
      if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}); if (!done) { done = true; resolve(res); } return; }
      bad = res;
      if (!done) { done = true; fallback().then(resolve); }
    }).catch(() => { clearTimeout(t); if (!done) { done = true; fallback().then(resolve); } });
  });
}
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const isPage = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
  if (isPage) { e.respondWith(networkFirst(req)); return; }
  e.respondWith(caches.match(req).then(r => r || fetch(req).then(res => {
    if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}); }
    return res;
  })));
});
