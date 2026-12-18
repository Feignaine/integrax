// Pengganti kecil modul Node yang tidak ada di HP.
const LOGOS = require('@core/public/logos/index.json');

// ---- node:fs (hanya yang dipakai server.js / db.js)
const fs = {
  mkdirSync() {}, existsSync: () => false,
  readFileSync(p) {
    if (/logos[\\/]index\.json$/.test(String(p))) return JSON.stringify(LOGOS);
    throw new Error('ENOENT ' + p);
  },
};

// ---- node:crypto: hanya createHash (sha1/sha256 -> untuk ID email tempelan) & randomBytes
function sha1(str) {
  const b = new TextEncoder().encode(str);
  const words = [];
  for (let i = 0; i < b.length; i++) words[i >> 2] |= b[i] << (24 - (i % 4) * 8);
  const bits = b.length * 8;
  words[bits >> 5] |= 0x80 << (24 - (bits % 32));
  words[(((bits + 64) >> 9) << 4) + 15] = bits;
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Array(80);
  const rol = (x, n) => (x << n) | (x >>> (32 - n));
  for (let i = 0; i < words.length; i += 16) {
    let a = h0, bb = h1, c = h2, d = h3, e = h4;
    for (let t = 0; t < 80; t++) {
      w[t] = t < 16 ? (words[i + t] | 0) : rol(w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16], 1);
      const f = t < 20 ? (bb & c) | (~bb & d) : t < 40 ? bb ^ c ^ d : t < 60 ? (bb & c) | (bb & d) | (c & d) : bb ^ c ^ d;
      const k = t < 20 ? 0x5a827999 : t < 40 ? 0x6ed9eba1 : t < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const tmp = (rol(a, 5) + f + e + k + w[t]) | 0;
      e = d; d = c; c = rol(bb, 30); bb = a; a = tmp;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + bb) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
  }
  return [h0, h1, h2, h3, h4].map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}
const crypto = {
  createHash() {
    let data = '';
    const h = { update(s) { data += String(s); return h; }, digest() { return sha1(data); } };
    return h;
  },
  randomBytes(n) {
    const a = new Uint8Array(n); globalThis.crypto.getRandomValues(a);
    return { toString: () => [...a].map((x) => x.toString(16).padStart(2, '0')).join('') };
  },
};

// ---- modul email/SMTP server: tidak dipakai di HP
const unavailable = () => { const e = new Error('Sinkron email otomatis hanya ada di versi server. Gunakan menu Tempel Notifikasi.'); e.status = 400; throw e; };
class ImapFlow { constructor() { unavailable(); } }
const imapflow = { ImapFlow };
const mailparser = { simpleParser: unavailable };
const mailer = {
  APP_NAME: 'Integrax',
  getConfig: () => ({ ready: false, allowRegistration: false }),
  saveConfig: unavailable, issueOtp: unavailable, verifyOtp: unavailable, sendTest: unavailable,
  maskEmail: (e) => e,
};
const cfaccess = { enabled: false, TEAM: '', AUD: '', middleware: () => (req, res, next) => next(), verify: unavailable };

module.exports = { fs, crypto, imapflow, mailparser, mailer, cfaccess, sha1 };
