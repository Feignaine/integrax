// Bangun versi web offline (PWA) untuk iPhone / browser: hasil build www/ + manifest + service worker.
//   node build-web.js            → docs/app (ditayangkan GitHub Pages)
//   node build-web.js <folder>   → folder lain
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const WWW = path.join(__dirname, 'www');
const OUT = path.resolve(process.argv[2] || path.join(__dirname, 'docs', 'app'));

execFileSync(process.execPath, [path.join(__dirname, 'build.js')], { stdio: 'inherit' });

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(WWW, OUT, { recursive: true });

// manifest: alamat relatif agar jalan di sub-folder (mis. /integrax/app/)
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({
  name: 'Integrax', short_name: 'Integrax', id: './', start_url: './', scope: './', display: 'standalone',
  description: 'Track income, expenses, and cash flow. Data is stored on your device.',
  background_color: '#f5f6fb', theme_color: '#5b3df5', lang: 'en',
  icons: [
    { src: 'icon-512.png', type: 'image/png', sizes: '512x512', purpose: 'any' },
    { src: 'icon-180.png', type: 'image/png', sizes: '180x180', purpose: 'any' },
  ],
}, null, 2));

// daftar semua file → di-cache service worker agar tetap jalan tanpa internet
const files = [];
(function walk(dir, rel) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) walk(path.join(dir, e.name), r); else files.push(r);
  }
})(OUT, '');
const hash = crypto.createHash('sha256');
for (const f of files.sort()) hash.update(f).update(fs.readFileSync(path.join(OUT, f)));
const version = hash.digest('hex').slice(0, 12);
// vendor/ (pembaca PDF & OCR, ±7 MB) tidak diunduh di awal; disimpan ke cache saat pertama dipakai
const assets = ['./', ...files.filter((f) => f !== 'index.html' && !f.startsWith('vendor/'))];

fs.writeFileSync(path.join(OUT, 'sw.js'), `// Integrax web offline — dibuat otomatis oleh build-web.js
const CACHE = 'integrax-${version}';
const ASSETS = ${JSON.stringify(assets)};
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
`);

const idx = path.join(OUT, 'index.html');
let html = fs.readFileSync(idx, 'utf8');
html = html.replace('</head>', `  <link rel="manifest" href="manifest.json" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-title" content="Integrax" />
  <meta name="apple-mobile-web-app-status-bar-style" content="default" />
  <script>if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));</script>
</head>`);
fs.writeFileSync(idx, html);
console.log(`web siap di ${OUT} (${files.length + 1} file, cache ${version})`);
