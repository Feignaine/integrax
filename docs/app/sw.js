// Integrax web offline — dibuat otomatis oleh build-web.js
const CACHE = 'integrax-287f996d3ecb';
const ASSETS = ["./","app.js","favicon.ico","features.js","i18n.js","icon-180.png","icon-512.png","local.js","logo.svg","logos/amar.png","logos/astrapay.png","logos/bankdki.png","logos/bca.png","logos/bjb.png","logos/bni.png","logos/bri.png","logos/bsi.png","logos/btn.png","logos/cimb.png","logos/citi.png","logos/dana.png","logos/danamon.png","logos/dbs.png","logos/gopay.png","logos/hibank.png","logos/hsbc.png","logos/index.json","logos/jago.png","logos/jenius.png","logos/kbbank.png","logos/krom.png","logos/linebank.png","logos/mandiri.png","logos/maybank.png","logos/mega.png","logos/ocbc.png","logos/panin.png","logos/permata.png","logos/raya.png","logos/seabank.png","logos/shopeepay.png","logos/sinarmas.png","logos/superbank.png","logos/tmrw.png","manifest.json","sql-wasm-browser.wasm","style.css"];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((ks) => Promise.all(ks.filter((k) => k.startsWith('integrax-') && k !== CACHE).map((k) => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // halaman: coba internet dulu (dapat versi baru), kalau offline pakai cache
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('./', { cacheName: CACHE })));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((r) => r || fetch(req).then((res) => {
    if (res.ok && new URL(req.url).pathname.includes('/vendor/')) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  })));
});
