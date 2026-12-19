// Tes "teruskan email bank" terhadap `wrangler dev` lokal (DEV_LOG_CODES=1 di .dev.vars).
//   node test/inbox-test.mjs http://127.0.0.1:8788 <file log wrangler dev>
import fs from 'node:fs';

const [BASE = 'http://127.0.0.1:8788', LOG] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, info) => { if (ok) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  GAGAL ' + name, info ?? ''); } };
async function call(path, { method = 'GET', body, token } = {}) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function signIn(email) {
  await call('/auth/start', { method: 'POST', body: { email } });
  for (let i = 0; i < 40; i++) {
    const m = [...fs.readFileSync(LOG, 'utf8').matchAll(new RegExp('kode masuk untuk ' + email.replace(/[.+]/g, '\\$&') + ': (\\d{6})', 'g'))].pop();
    if (m) return (await call('/auth/verify', { method: 'POST', body: { email, code: m[1], device: 'Tes' } })).data.token;
    await sleep(250);
  }
  throw new Error('kode tidak muncul');
}
async function deliver(to, raw, from = 'notifikasi@bca.co.id') {
  const r = await fetch(`${BASE}/cdn-cgi/handler/email?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { method: 'POST', body: raw });
  return { status: r.status, text: await r.text() };
}
const mime = (from, subject, body, id, type = 'text/plain') => [
  `From: ${from}`, 'To: saya@gmail.com', `Subject: ${subject}`, 'Date: Thu, 17 Dec 2026 09:15:00 +0700',
  `Message-ID: <${id}@contoh>`, 'MIME-Version: 1.0', `Content-Type: ${type}; charset=utf-8`, '', body, ''].join('\r\n');

const A = await signIn(`inbox${Date.now()}@contoh.id`);
const B = await signIn(`inboxb${Date.now()}@contoh.id`);
check('tanpa token → 401', (await call('/me/inbox-address')).status === 401);
const a1 = (await call('/me/inbox-address', { token: A })).data.address;
check('alamat dibuat', /^tx-[a-z0-9]{12}@integrax\.web\.id$/.test(a1), a1);
check('alamat tetap sama', (await call('/me/inbox-address', { token: A })).data.address === a1);
const bAddr = (await call('/me/inbox-address', { token: B })).data.address;
check('alamat tiap pengguna beda', bAddr !== a1);

let d = await deliver(a1, mime('BCA <notifikasi@bca.co.id>', 'Notifikasi Transaksi', 'Transaksi Rp 125.000 di TOKO ABC', 'm1'));
check('email diterima', d.status < 300, d);
await deliver(a1.toUpperCase(), mime('BCA <notifikasi@bca.co.id>', 'Notifikasi Transaksi', 'Transaksi Rp 125.000 di TOKO ABC', 'm1'));
await deliver(a1, mime('Mandiri <noreply@bankmandiri.co.id>', 'Transfer', '<p>Transfer <b>Rp 50.000</b></p>', 'm2', 'text/html'));
d = await deliver('tx-tidakada1234@integrax.web.id', mime('x <x@bca.co.id>', 'x', 'x', 'm3'));
check('alamat tak dikenal ditolak', d.status >= 400 || /reject/i.test(d.text), d);
await deliver(a1, mime('Gmail Team <forwarding-noreply@google.com>', '(#123456789) Gmail Forwarding Confirmation - Receive Mail from saya@gmail.com',
  'saya@gmail.com has requested to automatically forward mail to your email address.\nConfirmation code: 123456789\n\nTo allow saya@gmail.com to automatically forward mail to your address, please click the link below to confirm the request:\n\nhttps://mail-settings.google.com/mail/vf-%5BABC%5D-xyz\n', 'g1'), 'forwarding-noreply@google.com');

// format Gmail baru: kode tidak ada di subjek, isi hanya HTML
await deliver(a1, mime('Tim Gmail <forwarding-noreply@google.com>', 'Konfirmasi Penerusan Gmail - Terima Email dari saya@gmail.com',
  '<p>saya@gmail.com meminta untuk meneruskan email ke alamat Anda.</p><p style="font-size:14px">Kode konfirmasi: <b style="color:#202124">987654321</b></p><a href="https://mail-settings.google.com/mail/vf-%5BQ%5D-z">klik</a>', 'g2', 'text/html'), 'forwarding-noreply@google.com');
let r = await call('/inbox', { token: A });
const items = r.data.items || [];
check('4 email (duplikat dibuang)', items.length === 4, items);
const g2 = items.filter((i) => i.kind === 'gmail-confirm').find((i) => i.code === '987654321');
check('kode Gmail dari HTML tanpa subjek', g2 && g2.link.startsWith('https://mail-settings.google.com/mail/vf-'), items.filter((i) => i.kind === 'gmail-confirm'));
const m1 = items.find((i) => i.msgId === '<m1@contoh>');
check('isi email teks', m1 && m1.sender === 'notifikasi@bca.co.id' && /125\.000/.test(m1.text) && m1.subject === 'Notifikasi Transaksi', m1);
const m2 = items.find((i) => i.msgId === '<m2@contoh>');
check('email html', m2 && /<b>Rp 50\.000<\/b>/.test(m2.html), m2);
const g = items.find((i) => i.kind === 'gmail-confirm' && i.code === '123456789');
check('konfirmasi Gmail dikenali', g && g.code === '123456789' && g.link.startsWith('https://mail-settings.google.com/mail/vf-') && g.who === 'saya@gmail.com', g);
check('pengguna lain tidak melihat', (await call('/inbox', { token: B })).data.items.length === 0);
check('pengguna lain tak bisa hapus', (await call('/inbox/ack', { method: 'POST', token: B, body: { ids: items.map((i) => i.id) } })).data.removed === 0);
r = await call('/inbox/ack', { method: 'POST', token: A, body: { ids: [m1.id, m2.id] } });
check('ack menghapus', r.data.removed === 2, r.data);
check('sisa 2', (await call('/inbox', { token: A })).data.items.length === 2);
const a2 = (await call('/me/inbox-address', { method: 'POST', token: A })).data.address;
check('alamat baru', a2 !== a1 && /^tx-/.test(a2));
d = await deliver(a1, mime('BCA <notifikasi@bca.co.id>', 'x', 'x', 'm9'));
check('alamat lama tidak berlaku', d.status >= 400 || /reject/i.test(d.text), d);
check('hapus akun', (await call('/me', { method: 'DELETE', token: A })).status === 200);
d = await deliver(a2, mime('BCA <notifikasi@bca.co.id>', 'x', 'x', 'm10'));
check('alamat akun terhapus ditolak', d.status >= 400 || /reject/i.test(d.text), d);

console.log(`\n${pass} lulus, ${fail} gagal`);
process.exit(fail ? 1 : 0);
