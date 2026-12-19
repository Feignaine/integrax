// Bangun folder www/ untuk aplikasi Android: tampilan dari ../public + "server" offline (local.js).
const path = require('node:path');
const fs = require('node:fs');
const esbuild = require('esbuild');

// Kode inti (tampilan public/, server.js, src/): folder core/ di repo Android, atau folder induk di proyek lengkap.
const ROOT = fs.existsSync(path.join(__dirname, 'core', 'server.js')) ? path.join(__dirname, 'core') : path.join(__dirname, '..');
const WWW = path.join(__dirname, 'www');
const SHIMS = path.join(__dirname, 'src', 'shims');
const shim = (f) => path.join(SHIMS, f);

const alias = {
  'node:sqlite': shim('node-sqlite.js'),
  'node:fs': shim('fs.js'), fs: shim('fs.js'),
  'node:crypto': shim('crypto.js'), crypto: shim('crypto.js'),
  'node:path': require.resolve('path-browserify'), path: require.resolve('path-browserify'),
  express: shim('express.js'),
  imapflow: shim('imapflow.js'), mailparser: shim('mailparser.js'), nodemailer: shim('mailer.js'),
};
const srcSwap = { auth: 'auth.js', mailer: 'mailer.js', cfaccess: 'cfaccess.js' };

const offlinePlugin = {
  name: 'integrax-offline',
  setup(b) {
    b.onResolve({ filter: /.*/ }, (args) => {
      if (alias[args.path]) return { path: alias[args.path] };
      if (args.path.startsWith('@core/')) { const p = path.join(ROOT, args.path.slice(6)); return { path: path.extname(p) ? p : p + '.js' }; }
      const m = /^\.\/src\/(auth|mailer|cfaccess)$/.exec(args.path) || /^\.\/(auth|mailer|cfaccess)$/.exec(args.path);
      if (m && path.resolve(args.resolveDir).startsWith(ROOT) && !args.resolveDir.startsWith(SHIMS)) return { path: shim(srcSwap[m[1]]) };
      return undefined;
    });
  },
};

(async () => {
  fs.rmSync(WWW, { recursive: true, force: true });
  fs.cpSync(path.join(ROOT, 'public'), WWW, { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'node_modules', 'sql.js', 'dist', 'sql-wasm-browser.wasm'), path.join(WWW, 'sql-wasm-browser.wasm'));
  // pembaca PDF & OCR: dimuat hanya saat dipakai (tidak memperlambat pembukaan aplikasi)
  const nm = (...p) => path.join(__dirname, 'node_modules', ...p);
  const V = path.join(WWW, 'vendor');
  fs.mkdirSync(path.join(V, 'tesseract'), { recursive: true });
  fs.copyFileSync(nm('pdfjs-dist', 'legacy', 'build', 'pdf.min.mjs'), path.join(V, 'pdf.min.js'));
  fs.copyFileSync(nm('pdfjs-dist', 'legacy', 'build', 'pdf.worker.min.mjs'), path.join(V, 'pdf.worker.min.js'));
  fs.cpSync(nm('pdfjs-dist', 'cmaps'), path.join(V, 'cmaps'), { recursive: true });
  for (const f of ['tesseract.min.js', 'worker.min.js']) fs.copyFileSync(nm('tesseract.js', 'dist', f), path.join(V, 'tesseract', f));
  fs.copyFileSync(nm('tesseract.js-core', 'tesseract-core-simd-lstm.wasm.js'), path.join(V, 'tesseract', 'tesseract-core-simd-lstm.wasm.js'));

  await esbuild.build({
    entryPoints: [path.join(__dirname, 'src', 'entry.js')],
    bundle: true, format: 'iife', platform: 'browser', target: ['chrome100', 'safari15'],
    outfile: path.join(WWW, 'local.js'), minify: true, sourcemap: false, legalComments: 'none',
    define: { __dirname: '"/"', 'process.env.NODE_ENV': '"production"' },
    plugins: [offlinePlugin], logLevel: 'warning',
  });

  // muat local.js sebelum app.js
  const idx = path.join(WWW, 'index.html');
  let html = fs.readFileSync(idx, 'utf8');
  html = html.replace(/<script src="app\.js"/, '<script src="local.js"></script>\n  <script src="app.js"');
  html = html.replace('<link rel="manifest" href="manifest.json" />', '');
  html = html.replace(/<meta name="viewport" content="([^"]*)"/, (m, c) => `<meta name="viewport" content="${c.includes('viewport-fit') ? c : c + ', viewport-fit=cover'}"`);
  fs.writeFileSync(idx, html);
  if (!html.includes('local.js')) throw new Error('Gagal menyisipkan local.js ke index.html');
  const kb = (f) => (fs.statSync(path.join(WWW, f)).size / 1024).toFixed(0) + ' KB';
  console.log(`www siap: local.js ${kb('local.js')}, sql-wasm ${kb('sql-wasm-browser.wasm')}`);
})().catch((e) => { console.error(e); process.exit(1); });
