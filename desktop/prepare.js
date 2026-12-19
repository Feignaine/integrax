// Bangun tampilan + "server" offline (../www) lalu salin ke desktop/www untuk dibungkus Electron.
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
execFileSync(process.execPath, [path.join(ROOT, 'build.js')], { stdio: 'inherit', cwd: ROOT });
const out = path.join(__dirname, 'www');
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'www'), out, { recursive: true });
console.log('desktop/www siap');
