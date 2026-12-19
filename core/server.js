// Integrax - server (multi-pengguna)
const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('node:fs');
const express = require('express');
const store = require('./src/db');
const mail = require('./src/mailsync');
const auth = require('./src/auth');
const mailer = require('./src/mailer');
const { BANKS, byId: bankById } = require('./src/banks');
const { parseEmail, htmlToText } = require('./src/bankparse');
const { parseStatement } = require('./src/statement');
const insights = require('./src/insights');

let LOGOS = {};
try { LOGOS = JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'logos', 'index.json'), 'utf8')); } catch {}

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
// Mode terpisah: bila ADMIN_PORT diisi, situs pengguna (PORT) tidak punya fitur admin sama sekali,
// dan situs admin (ADMIN_PORT, selalu hanya 127.0.0.1) hanya untuk akun admin + dikunci Cloudflare Access.
const ADMIN_PORT = Number(process.env.ADMIN_PORT) || 0;
const SPLIT = !!ADMIN_PORT && ADMIN_PORT !== PORT;
const cfaccess = require('./src/cfaccess');

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {   // situs mana: 'all' (mode biasa), 'app' (pengguna) atau 'admin'
  req.site = !SPLIT ? 'all' : req.socket.localPort === ADMIN_PORT ? 'admin' : 'app';
  next();
});
const accessGate = cfaccess.middleware(auth.isLocal);
app.use((req, res, next) => (req.site === 'admin' ? accessGate(req, res, next) : next()));
app.use((req, res, next) => {   // header keamanan dasar
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (auth.isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  next();
});
app.use(express.json({ limit: '2mb' }));
app.use(auth.csrf);
app.use(express.static(path.join(__dirname, 'public')));

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg) => { throw new HttpError(400, msg); };
const num = (v) => (v === '' || v == null ? null : Number(v));
const ymNow = () => mail.localIso(new Date()).slice(0, 7);
/** Di situs pengguna (mode terpisah) hak admin tidak berlaku sama sekali. */
const adminHere = (req, isAdmin) => !!isAdmin && req.site !== 'app';
/** Di situs admin hanya akun admin yang boleh masuk (dan, bila Access aktif, emailnya harus sama). */
function assertAdminSite(req, user) {
  if (req.site !== 'admin') return;
  if (!user?.is_admin) throw new HttpError(403, 'Halaman ini khusus admin. Pengguna biasa silakan buka situs aplikasi.');
  if (req.accessEmail && req.accessEmail !== String(user.email).toLowerCase()) {
    throw new HttpError(403, 'Akun ini tidak cocok dengan email yang diverifikasi Cloudflare Access.');
  }
}
const noAdminSite = (req) => { if (req.site === 'admin') throw new HttpError(403, 'Pendaftaran tidak tersedia di situs admin.'); };
/** Bungkus handler (async) agar error ber-status (mis. dari modul) diteruskan apa adanya. */
const h = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { throw e instanceof HttpError ? e : new HttpError(e.status || 500, e.message); }
};

// ============================================================ unduh APK Android (bila sudah dibuild di mobile/dist)
app.get('/download/integrax.apk', (req, res) => {
  const dir = path.join(__dirname, 'mobile', 'dist');
  const apk = fs.existsSync(dir) && fs.readdirSync(dir).filter((f) => /^Integrax-[\d.]+\.apk$/.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
  if (!apk) return res.status(404).type('text').send('APK belum dibuat. Jalankan: cd mobile && npm run apk');
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', `attachment; filename="${apk}"`);
  res.send(fs.readFileSync(path.join(dir, apk)));
});

// ============================================================ autentikasi (publik)
app.get('/api/auth/status', (req, res) => {
  const s = auth.getSession(req), smtp = mailer.getConfig();
  res.json({
    hasUsers: auth.userCount() > 0,
    authenticated: !!s,
    user: s ? { id: s.user_id, email: s.email, name: s.name, is_admin: adminHere(req, s.is_admin) } : null,
    site: req.site,
    canSetup: auth.isLocal(req),
    registrationOpen: req.site !== 'admin' && smtp.ready && smtp.allowRegistration,
    forgotAvailable: smtp.ready,
    minPassword: auth.MIN_PASSWORD,
  });
});

// Admin pertama: hanya dari komputer yang menjalankan aplikasi (belum ada email sistem untuk OTP).
app.post('/api/auth/setup', h((req, res) => {
  if (auth.userCount() > 0) bad('Admin sudah dibuat. Silakan login.');
  if (!auth.isLocal(req)) throw new HttpError(403, 'Akun admin pertama hanya bisa dibuat dari komputer yang menjalankan aplikasi.');
  const { pw_hash, pw_salt } = auth.hashPassword(req.body.password);
  const id = auth.createUser({ email: req.body.email, name: req.body.name, pw_hash, pw_salt, isAdmin: true });
  auth.createSession(req, res, id, true);
  res.json({ ok: true });
}));

// Daftar: data disimpan sementara (password sudah di-hash) sampai OTP dari email pengguna diverifikasi.
app.post('/api/auth/register', h(async (req, res) => {
  noAdminSite(req);
  const smtp = mailer.getConfig();
  if (!smtp.ready || !smtp.allowRegistration) throw new HttpError(403, 'Pendaftaran sedang ditutup.');
  const email = auth.normEmail(req.body.email);
  if (!auth.validEmail(email)) bad('Alamat email tidak valid');
  if (auth.findUser(email)) throw new HttpError(409, 'Email sudah terdaftar. Silakan login atau gunakan "Lupa password".');
  const name = String(req.body.name || '').trim().slice(0, 60);
  if (!name) bad('Nama wajib diisi');
  const { pw_hash, pw_salt } = auth.hashPassword(req.body.password);
  res.json(await mailer.issueOtp({ purpose: 'register', email, ip: auth.clientIp(req), name, payload: { name, pw_hash, pw_salt } }));
}));
app.post('/api/auth/register/verify', h((req, res) => {
  noAdminSite(req);
  const email = auth.normEmail(req.body.email), ip = auth.clientIp(req);
  auth.checkRate(`ip:${ip}`);
  let p;
  try { p = mailer.verifyOtp('register', email, req.body.code); } catch (e) { auth.recordFail(`ip:${ip}`); throw e; }
  const id = auth.createUser({ email, name: p.name, pw_hash: p.pw_hash, pw_salt: p.pw_salt });
  auth.createSession(req, res, id, !!req.body.remember);
  res.json({ ok: true });
}));

app.post('/api/auth/login', h((req, res) => {
  const email = auth.normEmail(req.body.email), ip = auth.clientIp(req);
  auth.checkRate(`ip:${ip}`, `email:${email}`);
  const user = auth.findUser(email);
  if (!auth.passwordMatches(user, req.body.password || '')) {
    auth.recordFail(`ip:${ip}`, `email:${email}`);
    console.warn(`Login gagal (${email}) dari ${ip}`);
    throw new HttpError(401, 'Email atau password salah');
  }
  assertAdminSite(req, user);
  auth.clearFails(`ip:${ip}`, `email:${email}`);
  auth.createSession(req, res, user.id, !!req.body.remember);
  res.json({ ok: true });
}));

// Lupa password: OTP dikirim ke email pengguna itu sendiri. Respons sama walau email tak terdaftar.
app.post('/api/auth/forgot', h(async (req, res) => {
  const email = auth.normEmail(req.body.email);
  if (!auth.validEmail(email)) bad('Alamat email tidak valid');
  if (!mailer.getConfig().ready) throw new HttpError(503, 'Reset lewat email belum tersedia. Hubungi admin.');
  const user = auth.findUser(email);
  if (user && (req.site !== 'admin' || user.is_admin)) await mailer.issueOtp({ purpose: 'reset', email, ip: auth.clientIp(req), name: user.name });
  res.json({ sentTo: mailer.maskEmail(email), expiresInMinutes: 10 });
}));
app.post('/api/auth/reset', h((req, res) => {
  const email = auth.normEmail(req.body.email), ip = auth.clientIp(req);
  auth.checkRate(`ip:${ip}`);
  auth.checkPassword(req.body.password);
  try { mailer.verifyOtp('reset', email, req.body.code); } catch (e) { auth.recordFail(`ip:${ip}`); throw e; }
  const user = auth.findUser(email);
  if (!user) bad('Akun tidak ditemukan');
  assertAdminSite(req, user);
  auth.setUserPassword(user.id, req.body.password);
  store.run('DELETE FROM sessions WHERE user_id=?', user.id);   // semua perangkat pengguna ini keluar
  auth.clearFails(`email:${email}`);
  auth.createSession(req, res, user.id, !!req.body.remember);
  console.warn(`Password ${email} direset via OTP dari ${ip}`);
  res.json({ ok: true });
}));
app.post('/api/auth/logout', (req, res) => { auth.destroySession(req, res); res.json({ ok: true }); });

app.use(auth.guard);   // ============ semua /api/* di bawah ini wajib login (req.user tersedia)
app.use((req, res, next) => {
  if (!req.user) return next();
  req.user.is_admin = adminHere(req, req.user.is_admin);
  if (req.site === 'admin') {
    try { assertAdminSite(req, req.user); } catch (e) { return res.status(e.status).json({ error: e.message, auth: true }); }
    // situs admin hanya melayani konsol admin, profil & keamanan; data keuangan hanya lewat situs aplikasi
    if (!/^\/api\/(me|meta|security\/|admin\/)/.test(req.path)) return res.status(404).json({ error: 'Tidak tersedia di situs admin' });
  }
  next();
});

// ============================================================ profil & keamanan
app.get('/api/me', (req, res) => res.json(req.user));
app.put('/api/me', (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 60);
  if (!name) bad('Nama wajib diisi');
  store.run('UPDATE users SET name=? WHERE id=?', name, req.user.id);
  res.json({ ok: true });
});
app.post('/api/security/password', h((req, res) => {
  const user = store.one('SELECT * FROM users WHERE id=?', req.user.id);
  if (!auth.passwordMatches(user, req.body.current || '')) bad('Password lama salah');
  auth.setUserPassword(user.id, req.body.next);
  store.run('DELETE FROM sessions WHERE user_id=? AND id<>?', user.id, req.session.id);   // keluarkan perangkat lain
  res.json({ ok: true });
}));
app.get('/api/security/sessions', (req, res) => {
  res.json({
    sessions: store.all(`SELECT id, remember, created_at, last_seen, expires_at, user_agent, ip FROM sessions
      WHERE user_id=? ORDER BY last_seen DESC`, req.user.id).map((s) => ({ ...s, current: s.id === req.session.id })),
    lanUrls: HOST === '0.0.0.0' ? auth.lanUrls(PORT) : [],
  });
});
app.delete('/api/security/sessions/:id', (req, res) => {
  store.run('DELETE FROM sessions WHERE id=? AND user_id=?', Number(req.params.id), req.user.id);
  res.json({ ok: true });
});
app.post('/api/security/logout-others', (req, res) => {
  const r = store.run('DELETE FROM sessions WHERE user_id=? AND id<>?', req.user.id, req.session.id);
  res.json({ removed: Number(r.changes) });
});

// ============================================================ admin
app.get('/api/admin/settings', auth.adminOnly, (req, res) => res.json(mailer.getConfig()));
app.put('/api/admin/settings', auth.adminOnly, (req, res) => { mailer.saveConfig(req.body); res.json(mailer.getConfig()); });
app.post('/api/admin/smtp-test', auth.adminOnly, h(async (req, res) => {
  await mailer.sendTest(req.user.email);
  res.json({ ok: true, sentTo: req.user.email });
}));
app.get('/api/admin/users', auth.adminOnly, (req, res) => {
  res.json(store.all(`SELECT u.id, u.email, u.name, u.is_admin, u.created_at, u.last_login_at,
      (SELECT COUNT(*) FROM transactions t WHERE t.user_id=u.id) tx_count
    FROM users u ORDER BY u.id`));
});
app.delete('/api/admin/users/:id', auth.adminOnly, (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) bad('Tidak bisa menghapus akun sendiri');
  for (const { id: eid } of store.all('SELECT id FROM email_accounts WHERE user_id=?', id)) mail.stopRealtime(eid);
  store.run('DELETE FROM budgets WHERE category_id IN (SELECT id FROM categories WHERE user_id=?)', id);
  store.run('DELETE FROM transactions WHERE user_id=?', id);
  store.run('DELETE FROM users WHERE id=?', id);   // akun, kategori, email, sesi ikut terhapus (cascade)
  res.json({ ok: true });
});

// ============================================================ meta
app.get('/api/meta', (req, res) => {
  res.json({
    banks: BANKS.map(({ id, name, kind, color }) => ({ id, name, kind, color, logo: LOGOS[id] ? `logos/${LOGOS[id]}` : null })),
    providers: mail.PROVIDERS,
  });
});

// ============================================================ helper kepemilikan
const ownAccount = (uid, id) => id && store.one('SELECT * FROM accounts WHERE id=? AND user_id=?', Number(id), uid);
const ownCategory = (uid, id) => id && store.one('SELECT * FROM categories WHERE id=? AND user_id=?', Number(id), uid);
const ownTx = (uid, id) => store.one('SELECT * FROM transactions WHERE id=? AND user_id=?', Number(id), uid);

// ============================================================ akun & kartu
const ACC_TYPES = ['bank', 'ewallet', 'cash', 'debit_card', 'credit_card'];
function accountPayload(uid, b) {
  if (!b.name?.trim()) bad('Nama akun wajib diisi');
  if (!ACC_TYPES.includes(b.type)) bad('Tipe akun tidak valid');
  const last4 = String(b.last4 || '').replace(/\D/g, '').slice(-4);
  const bank = bankById.get(b.bank_id);
  let initial = Number(b.initial_balance) || 0;
  if (b.type === 'credit_card') initial = -Math.abs(initial);     // tagihan awal = utang
  if (b.type === 'debit_card') initial = 0;
  const linked = b.type === 'debit_card' && num(b.linked_account_id);
  if (linked && !ownAccount(uid, linked)) bad('Rekening tautan tidak ditemukan');
  return [b.name.trim(), b.type, bank ? bank.name : (b.institution || '').trim(), bank ? bank.id : '', last4, initial,
    Number(b.credit_limit) || 0, num(b.statement_day), num(b.due_day), linked || null,
    b.color || bank?.color || '#5b3df5', b.archived ? 1 : 0];
}

app.get('/api/accounts', (req, res) => {
  const accounts = store.accountsWithBalance(req.user.id);
  res.json({ accounts, netWorth: store.netWorth(accounts) });
});
app.post('/api/accounts', (req, res) => {
  const info = store.run(`INSERT INTO accounts(name,type,institution,bank_id,last4,initial_balance,credit_limit,
    statement_day,due_day,linked_account_id,color,archived,user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ...accountPayload(req.user.id, req.body), req.user.id);
  res.json({ id: Number(info.lastInsertRowid) });
});
app.put('/api/accounts/:id', (req, res) => {
  if (!ownAccount(req.user.id, req.params.id)) throw new HttpError(404, 'Akun tidak ditemukan');
  store.run(`UPDATE accounts SET name=?,type=?,institution=?,bank_id=?,last4=?,initial_balance=?,credit_limit=?,statement_day=?,
    due_day=?,linked_account_id=?,color=?,archived=? WHERE id=? AND user_id=?`,
  ...accountPayload(req.user.id, req.body), Number(req.params.id), req.user.id);
  res.json({ ok: true });
});
app.delete('/api/accounts/:id', (req, res) => {
  if (!store.run('DELETE FROM accounts WHERE id=? AND user_id=?', Number(req.params.id), req.user.id).changes) throw new HttpError(404, 'Akun tidak ditemukan');
  res.json({ ok: true });
});

// ============================================================ kategori
app.get('/api/categories', (req, res) =>
  res.json(store.all('SELECT * FROM categories WHERE user_id=? ORDER BY kind, name', req.user.id)));
app.post('/api/categories', (req, res) => {
  const { name, kind, icon } = req.body;
  if (!name?.trim() || !['income', 'expense'].includes(kind)) bad('Nama & jenis kategori wajib');
  const info = store.run('INSERT INTO categories(user_id,name,kind,icon) VALUES(?,?,?,?)', req.user.id, name.trim(), kind, icon || '');
  res.json({ id: Number(info.lastInsertRowid) });
});
app.delete('/api/categories/:id', (req, res) => {
  if (!store.run('DELETE FROM categories WHERE id=? AND user_id=?', Number(req.params.id), req.user.id).changes) throw new HttpError(404, 'Kategori tidak ditemukan');
  res.json({ ok: true });
});

// ============================================================ transaksi
function txPayload(uid, b, { requireAccount = true } = {}) {
  if (!['income', 'expense', 'transfer'].includes(b.type)) bad('Jenis transaksi tidak valid');
  const amount = Number(b.amount);
  if (!(amount > 0)) bad('Nominal harus lebih dari 0');
  if (!/^\d{4}-\d{2}-\d{2}/.test(b.date || '')) bad('Tanggal tidak valid');
  const account = num(b.account_id), to = b.type === 'transfer' ? num(b.to_account_id) : null;
  if (requireAccount && !account) bad('Pilih akun');
  if (account && !ownAccount(uid, account)) bad('Akun tidak ditemukan');
  if (b.type === 'transfer' && (!to || to === account || !ownAccount(uid, to))) bad('Pilih akun tujuan transfer yang berbeda');
  const cat = b.type === 'transfer' ? null : num(b.category_id);
  if (cat && !ownCategory(uid, cat)) bad('Kategori tidak ditemukan');
  return [String(b.date).replace('T', ' ').slice(0, 16), b.type, amount, account, to, cat,
    (b.description || '').trim(), (b.merchant || '').trim()];
}

app.get('/api/transactions', (req, res) => {
  const { month, account, type, status = 'confirmed', q, category } = req.query;
  const where = ['t.user_id=?'], p = [req.user.id];
  if (status !== 'all') { where.push('t.status=?'); p.push(status); }
  if (month) { where.push('substr(t.date,1,7)=?'); p.push(month); }
  if (account) { where.push('(t.account_id=? OR t.to_account_id=?)'); p.push(Number(account), Number(account)); }
  if (type) { where.push('t.type=?'); p.push(type); }
  if (category) { where.push('t.category_id=?'); p.push(Number(category)); }
  if (q) { where.push('(t.description LIKE ? OR t.merchant LIKE ?)'); p.push(`%${q}%`, `%${q}%`); }
  res.json(store.all(`SELECT t.*, a.name account_name, a.type account_type, a.bank_id account_bank_id, a.color account_color,
      ta.name to_account_name, c.name category_name, c.icon category_icon
    FROM transactions t LEFT JOIN accounts a ON a.id=t.account_id LEFT JOIN accounts ta ON ta.id=t.to_account_id
    LEFT JOIN categories c ON c.id=t.category_id
    WHERE ${where.join(' AND ')} ORDER BY t.date DESC, t.id DESC LIMIT 1000`, ...p));
});
app.post('/api/transactions', (req, res) => {
  const info = store.run(`INSERT INTO transactions(date,type,amount,account_id,to_account_id,category_id,description,merchant,user_id)
    VALUES(?,?,?,?,?,?,?,?,?)`, ...txPayload(req.user.id, req.body), req.user.id);
  res.json({ id: Number(info.lastInsertRowid) });
});
app.put('/api/transactions/:id', (req, res) => {
  const cur = ownTx(req.user.id, req.params.id);
  if (!cur) throw new HttpError(404, 'Transaksi tidak ditemukan');
  const status = req.body.status === 'confirmed' ? 'confirmed' : cur.status;
  const vals = txPayload(req.user.id, req.body, { requireAccount: status === 'confirmed' });
  store.run(`UPDATE transactions SET date=?,type=?,amount=?,account_id=?,to_account_id=?,category_id=?,description=?,
    merchant=?,status=? WHERE id=?`, ...vals, status, cur.id);
  res.json({ ok: true });
});
app.post('/api/transactions/:id/confirm', (req, res) => {
  const t = ownTx(req.user.id, req.params.id);
  if (!t) throw new HttpError(404, 'Transaksi tidak ditemukan');
  if (!t.account_id) bad('Tentukan akun dulu sebelum konfirmasi');
  store.run("UPDATE transactions SET status='confirmed' WHERE id=?", t.id);
  res.json({ ok: true });
});
app.delete('/api/transactions/:id', (req, res) => {
  if (!store.run('DELETE FROM transactions WHERE id=? AND user_id=?', Number(req.params.id), req.user.id).changes) throw new HttpError(404, 'Transaksi tidak ditemukan');
  res.json({ ok: true });
});

// ============================================================ laporan & budget
app.get('/api/summary', (req, res) => res.json(store.monthSummary(req.user.id, req.query.month || ymNow())));
app.get('/api/cashflow', (req, res) => {
  const n = Math.min(36, Math.max(1, Number(req.query.months) || 6));
  const [y, m] = (req.query.end || ymNow()).split('-').map(Number);
  const months = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(y, m - 1 - i, 1);
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  res.json(store.cashflow(req.user.id, months));
});
app.get('/api/budgets', (req, res) => res.json(store.budgetStatus(req.user.id, req.query.month || ymNow())));
app.put('/api/budgets/:categoryId', h((req, res) => {
  store.setBudget(req.user.id, Number(req.params.categoryId), Number(req.body.amount) || 0);
  res.json({ ok: true });
}));
app.get('/api/export.csv', (req, res) => {
  const rows = store.all(`SELECT t.date, t.type, t.amount, a.name account, ta.name to_account, c.name category,
      t.merchant, t.description, t.source FROM transactions t
    LEFT JOIN accounts a ON a.id=t.account_id LEFT JOIN accounts ta ON ta.id=t.to_account_id
    LEFT JOIN categories c ON c.id=t.category_id WHERE t.user_id=? AND t.status='confirmed' ORDER BY t.date`, req.user.id);
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['date', 'type', 'amount', 'account', 'to_account', 'category', 'merchant', 'description', 'source'];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="integrax-transaksi.csv"');
  res.send('\ufeff' + [head.join(','), ...rows.map((r) => head.map((k) => esc(r[k])).join(','))].join('\n'));
});

// ============================================================ integrasi email bank
const ownEmail = (req) => mail.getEmailAccount(req.params.id, req.user.id);   // 404 jika bukan milik pengguna

app.get('/api/email/accounts', (req, res) => {
  const cfg = mail.userCfg(req.user.id);
  res.json({ accounts: mail.listEmailAccounts(req.user.id).map((a) => ({ ...a, job: mail.publicJob(a.job) })),
    settings: { autoConfirm: cfg.autoConfirm, autoSyncMinutes: cfg.autoSyncMinutes, realtime: cfg.realtime, extraSenders: cfg.extraSendersRaw } });
});
app.post('/api/email/accounts', h((req, res) => res.json({ id: mail.saveEmailAccount(req.user.id, req.body) })));
app.put('/api/email/accounts/:id', h((req, res) => res.json({ id: mail.saveEmailAccount(req.user.id, req.body, Number(req.params.id)) })));
app.delete('/api/email/accounts/:id', h((req, res) => { mail.deleteEmailAccount(req.user.id, req.params.id); res.json({ ok: true }); }));
app.post('/api/email/test', h(async (req, res) => {
  try { res.json(await mail.testConnection(req.user.id, req.body)); }
  catch (e) { throw new HttpError(e.status || 400, `Koneksi gagal: ${e.message}`); }
}));
// Impor riwayat email lama. body: { months: 1|3|6|12|24|0 }  (0 = semua email)
app.post('/api/email/accounts/:id/import', h((req, res) => {
  ownEmail(req);
  const months = Number(req.body.months) || 0;
  const since = months ? new Date(new Date().setMonth(new Date().getMonth() - months)) : null;
  res.json(mail.publicJob(mail.importHistory(req.params.id, since)));
}));
app.post('/api/email/accounts/:id/sync', h((req, res) => { ownEmail(req); res.json(mail.publicJob(mail.syncNew(req.params.id))); }));
app.post('/api/email/accounts/:id/cancel', h((req, res) => {
  ownEmail(req);
  const j = mail.jobs.get(Number(req.params.id));
  if (j && j.status === 'running') j.cancel = true;
  res.json({ ok: true });
}));
app.post('/api/email/sync-all', h(async (req, res) => res.json(await mail.syncAll(req.user.id))));
app.put('/api/email/settings', (req, res) => {
  const map = { autoConfirm: 'auto_confirm', autoSyncMinutes: 'auto_sync_minutes', realtime: 'realtime', extraSenders: 'extra_senders' };
  for (const [k, key] of Object.entries(map)) {
    if (k in req.body) store.setUserSetting(req.user.id, key, typeof req.body[k] === 'boolean' ? (req.body[k] ? '1' : '0') : req.body[k]);
  }
  mail.refreshUser(req.user.id);
  res.json({ ok: true });
});
app.post('/api/email/parse', (req, res) => {
  // Tempel isi email secara manual. save=true -> simpan sebagai transaksi pending.
  const { sender = '', subject = '', text = '', save = false } = req.body;
  const body = /<\w+[^>]*>/.test(text) ? htmlToText(text) : text;
  if (!save) {
    const parsed = parseEmail({ sender, subject, text: body, allowUnknownSender: true });
    const acc = parsed.isTransaction ? mail.matchAccount(req.user.id, parsed) : null;
    return res.json({ parsed, account: acc ? acc.name : null });
  }
  const emailId = 'manual-' + crypto.createHash('sha1').update(sender + subject + text).digest('hex');
  res.json(mail.ingestEmail({ uid: req.user.id, emailId, sender, subject, text: body, date: mail.localIso(new Date()),
    allowUnknownSender: true, forceConfirm: false }));
});
app.get('/api/email/log', (req, res) =>
  res.json(store.all(`SELECT l.*, e.email account_email FROM email_log l LEFT JOIN email_accounts e ON e.id=l.email_account_id
    WHERE l.user_id=? ORDER BY l.created_at DESC, l.rowid DESC LIMIT 200`, req.user.id)));

// ============================================================ impor mutasi / e-statement
// Pratinjau: baca tabel (CSV/Excel) atau teks (tempel, PDF, OCR) -> daftar transaksi + tanda duplikat.
// Simpan: hanya baris yang dipilih pengguna. ID tiap baris tetap sama untuk impor ulang file yang sama
// (dan antar perangkat lewat sinkron), jadi tidak tercatat dua kali.
const importKeys = (account, list) => {
  const seen = new Map();
  return list.map((t) => {
    const base = `${account || 0}|${t.date}|${t.type}|${Math.round(t.amount * 100)}|${String(t.description || '').toLowerCase().replace(/\s+/g, ' ').trim()}`;
    const n = (seen.get(base) || 0) + 1; seen.set(base, n);
    return crypto.createHash('sha1').update(base + '|' + n).digest('hex').slice(0, 24);
  });
};
const dayShift = (d, n) => { const x = new Date(d.slice(0, 10) + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
function markDuplicates(uid, account, list) {
  const keys = importKeys(account, list);
  const used = new Set();
  return list.map((t, i) => {
    const key = keys[i];
    if (store.one('SELECT 1 FROM transactions WHERE email_id=?', `${uid}:imp:${key}`)) return { ...t, key, dup: 'sudah diimpor' };
    // transaksi yang sama dari email / catatan manual (tanggal bisa beda 1-2 hari dengan tanggal pembukuan)
    const near = store.all(`SELECT id FROM transactions WHERE user_id=? AND type=? AND abs(amount-?)<0.01 AND substr(date,1,10) BETWEEN ? AND ?
      ${account ? 'AND (account_id=? OR account_id IS NULL)' : ''} ORDER BY abs(julianday(substr(date,1,10))-julianday(?))`,
      uid, t.type, t.amount, dayShift(t.date, -2), dayShift(t.date, 2), ...(account ? [account] : []), t.date).find((r) => !used.has(r.id));
    if (near) { used.add(near.id); return { ...t, key, dup: 'mirip transaksi yang sudah ada' }; }
    return { ...t, key, dup: null };
  });
}
app.post('/api/import/preview', (req, res) => {
  const { rows, text, csv } = req.body;
  const account = Number(req.body.account_id) || null;
  if (account && !store.one('SELECT 1 FROM accounts WHERE id=? AND user_id=?', account, req.user.id)) bad('Akun tidak ditemukan');
  const r = parseStatement({ rows: Array.isArray(rows) ? rows.slice(0, 20000) : undefined, text: text != null ? String(text).slice(0, 3e6) : undefined,
    csv: csv != null ? String(csv).slice(0, 3e6) : undefined });
  const uid = req.user.id;
  const catName = new Map(store.all('SELECT id, name FROM categories WHERE user_id=?', uid).map((c) => [c.id, c.name]));
  const list = markDuplicates(uid, account, r.transactions.slice(0, 5000)).map((t) => {
    const ruled = insights.ruleCategory(uid, `${t.merchant || ''} ${t.description || ''}`, t.type);
    return ruled ? { ...t, category: catName.get(ruled) || t.category, rule: true } : t;
  });
  // saldo akhir mutasi vs saldo di Integrax (untuk rekonsiliasi)
  let closing = null;
  const withBal = list.filter((t) => t.balance != null);
  if (withBal.length) {
    const asc = list[0].date <= list[list.length - 1].date;
    const last = asc ? withBal[withBal.length - 1] : withBal[0];
    closing = { date: last.date, balance: last.balance, appBalance: account ? insights.balanceAt(uid, account, last.date) : null };
  }
  res.json({ ...r, transactions: list, closing });
});
app.post('/api/import/commit', (req, res) => {
  const uid = req.user.id;
  const account = Number(req.body.account_id) || null;
  const acc = account ? store.one('SELECT * FROM accounts WHERE id=? AND user_id=?', account, uid) : null;
  if (account && !acc) bad('Akun tidak ditemukan');
  const items = (Array.isArray(req.body.items) ? req.body.items : []).slice(0, 5000).filter((t) =>
    /^\d{4}-\d{2}-\d{2}$/.test(t.date) && ['income', 'expense'].includes(t.type) && Number(t.amount) > 0);
  const keys = importKeys(account, items.map((t) => ({ ...t, amount: Number(t.amount) })));
  const cats = new Map(store.all('SELECT id, name, kind FROM categories WHERE user_id=?', uid).map((c) => [`${c.kind}|${c.name}`, c.id]));
  let created = 0, skipped = 0;
  items.forEach((t, i) => {
    const emailId = `${uid}:imp:${keys[i]}`;
    if (store.one('SELECT 1 FROM transactions WHERE email_id=?', emailId)) { skipped++; return; }
    const merchant = String(t.merchant || '').slice(0, 80);
    const learned = merchant && store.one(`SELECT category_id FROM transactions WHERE user_id=? AND status='confirmed' AND category_id IS NOT NULL
      AND lower(merchant)=lower(?) AND type=? ORDER BY date DESC LIMIT 1`, uid, merchant, t.type);
    const cat = insights.ruleCategory(uid, `${merchant} ${t.description || ''}`, t.type)
      ?? learned?.category_id ?? (t.category ? cats.get(`${t.type}|${t.category}`) ?? null : null);
    store.run(`INSERT INTO transactions(user_id,date,type,amount,account_id,category_id,description,merchant,source,status,email_id,bank,last4,is_cc)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, uid, t.date, t.type, Math.round(Number(t.amount) * 100) / 100, account, cat,
      String(t.description || '').slice(0, 160), merchant, 'import', acc ? 'confirmed' : 'pending', emailId,
      acc?.institution || '', acc?.last4 || '', acc?.type === 'credit_card' ? 1 : 0);
    created++;
  });
  res.json({ created, skipped });
});

// ============================================================ wawasan: aturan kategori, transfer, langganan, pengingat, laporan
app.get('/api/rules', (req, res) => res.json(insights.listRules(req.user.id)));
app.post('/api/rules', (req, res) => res.json(insights.addRule(req.user.id, req.body.pattern, req.body.category_id, { applyExisting: !!req.body.apply })));
app.delete('/api/rules/:id', (req, res) => {
  store.run('DELETE FROM category_rules WHERE id=? AND user_id=?', Number(req.params.id), req.user.id);
  res.json({ ok: true });
});
app.get('/api/transfers/candidates', (req, res) => res.json(insights.transferCandidates(req.user.id)));
app.post('/api/transfers/merge', (req, res) => res.json(insights.mergeTransfer(req.user.id, req.body.out_id, req.body.in_id)));
app.post('/api/transfers/dismiss', (req, res) => res.json(insights.dismissTransfer(req.user.id, req.body.key)));
app.get('/api/recurring', (req, res) => res.json(insights.recurring(req.user.id)));
app.get('/api/reminders', (req, res) => res.json(insights.reminders(req.user.id)));
app.get('/api/reminders/schedule', (req, res) => res.json(insights.schedule(req.user.id)));
app.get('/api/report', (req, res) => {
  const { month, year } = req.query;
  res.json(year ? insights.yearReport(req.user.id, year) : insights.report(req.user.id, String(month || new Date().toISOString().slice(0, 7))));
});
app.get('/api/accounts/:id/balance-at', (req, res) => res.json({ balance: insights.balanceAt(req.user.id, Number(req.params.id), String(req.query.date || '9999-12-31')) }));
app.post('/api/accounts/:id/reconcile', (req, res) => res.json(insights.reconcile(req.user.id, Number(req.params.id), Number(req.body.balance), req.body.date || null)));

// ============================================================ review massal
// Transaksi email yang akunnya belum cocok, dikelompokkan per bank + 4 digit kartu/rekening.
app.get('/api/review/groups', (req, res) => {
  const groups = store.all(`SELECT bank, last4, MAX(is_cc) is_cc, COUNT(*) n,
      SUM(CASE WHEN type='expense' THEN amount ELSE 0 END) expense, SUM(CASE WHEN type='income' THEN amount ELSE 0 END) income,
      MIN(date) first_date, MAX(date) last_date, GROUP_CONCAT(DISTINCT merchant) merchants
    FROM transactions WHERE user_id=? AND status='pending' AND account_id IS NULL GROUP BY bank, last4 ORDER BY n DESC`, req.user.id);
  const byName = new Map(BANKS.map((b) => [b.name, b]));
  for (const g of groups) {
    const b = byName.get(g.bank);
    g.bank_id = b?.id || '';
    g.kind = b?.kind || '';
    g.merchants = String(g.merchants || '').split(',').filter(Boolean).slice(0, 4);
  }
  const matched = store.one("SELECT COUNT(*) n FROM transactions WHERE user_id=? AND status='pending' AND account_id IS NOT NULL", req.user.id).n;
  res.json({ groups, matched });
});
// Hubungkan satu kelompok ke akun. Akun ikut menyimpan bank & 4 digit agar email berikutnya otomatis cocok.
app.post('/api/review/assign', (req, res) => {
  const uid = req.user.id, { bank = '', last4 = '', confirm = true } = req.body;
  let accountId = num(req.body.account_id);
  if (!accountId && req.body.create) {
    const c = req.body.create, b = BANKS.find((x) => x.name === bank);
    const info = store.run('INSERT INTO accounts(user_id,name,type,institution,bank_id,last4,color) VALUES(?,?,?,?,?,?,?)',
      uid, c.name || `${bank} ${last4 ? '••' + last4 : ''}`.trim(), ACC_TYPES.includes(c.type) ? c.type : 'bank', bank, b?.id || '', last4, b?.color || '#5b3df5');
    accountId = Number(info.lastInsertRowid);
  }
  const acc = ownAccount(uid, accountId);
  if (!acc) bad('Pilih akun');
  if (last4 && !acc.last4) store.run('UPDATE accounts SET last4=? WHERE id=?', last4, acc.id);
  if (bank && !acc.institution) {
    const b = BANKS.find((x) => x.name === bank);
    store.run('UPDATE accounts SET institution=?, bank_id=? WHERE id=?', bank, b?.id || '', acc.id);
  }
  const r = store.run(`UPDATE transactions SET account_id=?, status=? WHERE user_id=? AND status='pending' AND account_id IS NULL
    AND bank=? AND last4=?`, acc.id, confirm ? 'confirmed' : 'pending', uid, bank, last4);
  res.json({ ok: true, updated: Number(r.changes), account_id: acc.id });
});
app.post('/api/review/confirm-matched', (req, res) => {
  const r = store.run("UPDATE transactions SET status='confirmed' WHERE user_id=? AND status='pending' AND account_id IS NOT NULL", req.user.id);
  res.json({ updated: Number(r.changes) });
});
app.post('/api/review/discard', (req, res) => {
  let n = 0;
  for (const id of (req.body.ids || []).map(Number).filter(Boolean)) {
    n += Number(store.run("DELETE FROM transactions WHERE id=? AND user_id=? AND status='pending'", id, req.user.id).changes);
  }
  res.json({ deleted: n });
});

// ============================================================ error handler
app.use((err, req, res, next) => {
  const status = err.status || (/constraint/i.test(err.message) ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 && !err.status ? 'Terjadi kesalahan di server' : err.message });
});

app.listen(PORT, HOST, () => {
  console.log(`Integrax jalan di http://localhost:${PORT}`);
  if (HOST === '0.0.0.0') {
    console.log('Buka dari HP (Wi-Fi yang sama):');
    for (const u of auth.lanUrls(PORT)) console.log('   ' + u);
  }
  if (!auth.userCount()) console.log(`Belum ada akun: buka http://localhost:${PORT} di komputer ini untuk membuat akun admin.`);
  else if (!mailer.getConfig().ready) console.log('Email sistem belum diatur: pendaftaran & lupa password (OTP) belum aktif. Atur di Pengaturan → Admin.');
  console.log(`Database: ${store.DB_PATH}`);
  mail.startBackground();
});
if (SPLIT) {
  // Situs admin hanya mendengarkan di 127.0.0.1: dari luar hanya bisa lewat tunnel (+ Cloudflare Access) atau SSH.
  app.listen(ADMIN_PORT, '127.0.0.1', () => {
    console.log(`Situs admin: http://127.0.0.1:${ADMIN_PORT} (pengguna biasa tidak bisa masuk; fitur admin tidak ada di port ${PORT})`);
    if (cfaccess.enabled) console.log(`   dikunci Cloudflare Access (tim: ${cfaccess.TEAM})`);
    else console.warn('   PERINGATAN: CF_ACCESS_TEAM / CF_ACCESS_AUD belum diisi - situs admin hanya dilindungi password.');
  });
}
