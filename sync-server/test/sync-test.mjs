// Tes API Integrax Sync terhadap `wrangler dev` lokal (dengan DEV_LOG_CODES=1 di .dev.vars).
//   node test/sync-test.mjs http://127.0.0.1:8788 <file log wrangler dev>
import fs from 'node:fs';

const [BASE = 'http://127.0.0.1:8788', LOG] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, info) => { if (ok) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  GAGAL ' + name, info ?? ''); } };
async function call(path, { method = 'GET', body, token, headers = {} } = {}) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => ({})), headers: r.headers };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function codeFor(email) {
  for (let i = 0; i < 40; i++) {
    const m = [...fs.readFileSync(LOG, 'utf8').matchAll(new RegExp('kode masuk untuk ' + email.replace(/[.+]/g, '\\$&') + ': (\\d{6})', 'g'))].pop();
    if (m) return m[1];
    await sleep(250);
  }
  throw new Error('kode tidak muncul di log');
}

const email = `tes${Date.now()}@contoh.id`;
check('health', (await call('/health')).data.ok === true);
check('CORS preflight', (await fetch(BASE + '/sync', { method: 'OPTIONS' })).headers.get('access-control-allow-headers')?.includes('Authorization'));
check('tanpa token → 401', (await call('/sync')).status === 401);
check('email salah → 400', (await call('/auth/start', { method: 'POST', body: { email: 'bukan-email' } })).status === 400);
check('minta kode', (await call('/auth/start', { method: 'POST', body: { email } })).status === 200);
check('minta ulang terlalu cepat → 429', (await call('/auth/start', { method: 'POST', body: { email } })).status === 429);
const code = await codeFor(email);
const wrong = code === '000000' ? '111111' : '000000';
check('kode salah → 400', (await call('/auth/verify', { method: 'POST', body: { email, code: wrong } })).data.error === 'wrong-code');
const v = await call('/auth/verify', { method: 'POST', body: { email: email.toUpperCase(), code, device: 'Android (aplikasi)' } });
check('masuk dengan kode (email tidak peka huruf besar)', v.status === 200 && v.data.token && v.data.email === email, v.data);
check('kode sekali pakai', (await call('/auth/verify', { method: 'POST', body: { email, code } })).status === 400);
const A = v.data.token;

let r = await call('/sync', { token: A });
check('cloud awal kosong', r.status === 200 && r.data.version === 0 && r.data.data === null);
const snap1 = { v: 1, accounts: [{ sid: 'a1', mtime: 1, name: 'BCA' }], categories: [], transactions: [], budgets: [], deleted: [] };
r = await call('/sync', { method: 'PUT', token: A, body: { base: 0, epoch: 'e1', data: snap1, device: 'Android (aplikasi)' } });
check('simpan pertama → versi 1', r.status === 200 && r.data.version === 1, r.data);
r = await call('/sync', { method: 'PUT', token: A, body: { base: 0, epoch: 'e1', data: snap1 } });
check('simpan dengan versi lama → 409', r.status === 409 && r.data.version === 1, r.data);
r = await call('/sync?have=1', { token: A });
check('tidak berubah → unchanged', r.data.unchanged === true && r.data.version === 1);
r = await call('/sync?have=0', { token: A });
check('ambil data lengkap (gzip dibuka lagi)', r.data.version === 1 && r.data.epoch === 'e1' && r.data.data.accounts[0].name === 'BCA');

r = await call('/me', { token: A });
check('profil: email, cloud, daftar perangkat', r.data.email === email && r.data.cloud.version === 1 && r.data.devices.length === 1 && r.data.devices[0].current, r.data);

const big = { v: 1, accounts: [], categories: [], transactions: Array.from({ length: 20000 }, (_, i) => ({ sid: 't' + i, mtime: i, description: 'Transaksi nomor ' + i, amount: 1000 + i, date: '2026-12-01' })), budgets: [], deleted: [] };
r = await call('/sync', { method: 'PUT', token: A, body: { base: 1, epoch: 'e1', data: big } });
check('20.000 transaksi muat (dikompres)', r.status === 200 && r.data.version === 2, r.data);
r = await call('/sync?have=1', { token: A });
check('ambil 20.000 transaksi utuh', r.data.data.transactions.length === 20000);

r = await call('/sync/history', { token: A });
const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
check('riwayat: isi sebelum ditimpa pertama kali hari ini tersimpan', r.status === 200 && r.data.days.length === 1 && r.data.days[0].day === today, r.data);
await call('/sync', { method: 'PUT', token: A, body: { base: 2, epoch: 'e1', data: snap1 } });
r = await call('/sync/history/' + today, { token: A });
check('riwayat hari ini tetap versi awal (tidak ikut tertimpa)', r.status === 200 && r.data.data.accounts[0].name === 'BCA' && r.data.data.transactions.length === 0, r.status);
check('riwayat tanggal lain → 404', (await call('/sync/history/2001-01-01', { token: A })).status === 404);

check('keluar', (await call('/auth/logout', { method: 'POST', token: A })).status === 200);
check('token lama tidak berlaku', (await call('/sync', { token: A })).status === 401);

console.log(`\n${pass} lulus, ${fail} gagal`);
process.exit(fail ? 1 : 0);
