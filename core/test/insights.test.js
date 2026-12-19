// Tes wawasan: aturan kategori, deteksi transfer, langganan, pengingat, laporan, rekonsiliasi.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');

// modul IMAP tidak dipakai di tes ini (dan tidak terpasang di core): ganti dengan modul kosong
const Module = require('node:module');
const origLoad = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'imapflow') return { ImapFlow: class {} };
  if (req === 'mailparser') return { simpleParser: async () => ({}) };
  return origLoad.call(this, req, ...rest);
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ix-ins-'));
process.env.MT_DB = path.join(tmp, 'ins.db');
const store = require('../src/db');
const ins = require('../src/insights');
const mail = require('../src/mailsync');

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('  GAGAL ' + name + '\n       ' + (e.stack || e.message)); } };

store.run("INSERT INTO users(id,email,name,pw_hash,pw_salt) VALUES(1,'a@x','A','-','-')");
store.initUserData(1);
const cat = (name, kind = 'expense') => store.one('SELECT id FROM categories WHERE user_id=1 AND name=? AND kind=?', name, kind).id;
const acc = (name, type, extra = {}) => Number(store.run(`INSERT INTO accounts(user_id,name,type,institution,initial_balance,due_day,credit_limit) VALUES(1,?,?,?,?,?,?)`,
  name, type, extra.institution || '', extra.initial || 0, extra.due || null, extra.limit || 0).lastInsertRowid);
const tx = (date, type, amount, account, desc = '', merchant = '', extra = {}) => Number(store.run(`INSERT INTO transactions(user_id,date,type,amount,account_id,description,merchant,category_id,status)
  VALUES(1,?,?,?,?,?,?,?,?)`, date, type, amount, account, desc, merchant, extra.cat ?? null, extra.status || 'confirmed').lastInsertRowid);
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };

const bca = acc('BCA', 'bank', { institution: 'BCA', initial: 10000000 });
const gopay = acc('GoPay', 'ewallet', { institution: 'GoPay' });
const cc = acc('Kartu Kredit BNI', 'credit_card', { institution: 'BNI', due: new Date().getDate(), limit: 10000000 });

t('aturan kategori: tambah, pola terpanjang menang, terapkan ke transaksi lama', () => {
  const old = tx(daysAgo(5), 'expense', 25000, bca, 'GRAB* A-123 JAKARTA', 'GRAB');
  const r = ins.addRule(1, 'grab', cat('Transportasi'), { applyExisting: true });
  assert.equal(r.applied, 1);
  assert.equal(store.one('SELECT category_id c FROM transactions WHERE id=?', old).c, cat('Transportasi'));
  ins.addRule(1, 'grabfood', cat('Makan & Minum'));
  assert.equal(ins.ruleCategory(1, 'GRABFOOD MCD', 'expense'), cat('Makan & Minum'));
  assert.equal(ins.ruleCategory(1, 'GRAB CAR', 'expense'), cat('Transportasi'));
  assert.equal(ins.ruleCategory(1, 'GRAB CAR', 'income'), null);   // aturan pengeluaran tidak berlaku untuk pemasukan
  ins.addRule(1, 'GRAB', cat('Belanja Online'));   // pola sama → diperbarui, tidak dobel
  assert.equal(ins.listRules(1).filter((x) => x.pattern.toLowerCase() === 'grab').length, 1);
  assert.throws(() => ins.addRule(1, 'x', cat('Transportasi')));
});

t('aturan kategori dipakai saat email bank masuk', () => {
  ins.addRule(1, 'indomaret', cat('Belanja Harian'));
  const r = mail.ingestEmail({ uid: 1, emailId: 'm1', sender: 'bca@bca.co.id', subject: 'Transaksi', date: daysAgo(1) + 'T10:00:00',
    text: 'Transaksi Debit BCA Rp 45.000 di INDOMARET KEMANG berhasil', allowUnknownSender: true });
  assert.equal(r.status, 'created', JSON.stringify(r));
  const row = store.one("SELECT category_id c FROM transactions WHERE email_id='1:m1'");
  assert.equal(row.c, cat('Belanja Harian'));
});

t('deteksi transfer: top-up GoPay dengan biaya admin & bayar kartu kredit', () => {
  const o1 = tx(daysAgo(3), 'expense', 101000, bca, 'TRSF E-BANKING TOPUP GOPAY');
  const i1 = tx(daysAgo(3), 'income', 100000, gopay, 'Isi saldo dari BCA');
  const o2 = tx(daysAgo(2), 'expense', 2000000, bca, 'PEMBAYARAN KARTU KREDIT');
  const i2 = tx(daysAgo(2), 'income', 2000000, cc, 'PAYMENT THANK YOU');
  tx(daysAgo(2), 'income', 37000, gopay, 'Cashback');   // tidak berpasangan
  const c = ins.transferCandidates(1);
  const pairs = c.map((p) => `${p.out.id}>${p.in.id}`);
  assert.ok(pairs.includes(`${o1}>${i1}`), JSON.stringify(c));
  assert.ok(pairs.includes(`${o2}>${i2}`));
  const p1 = c.find((p) => p.out.id === o1);
  assert.equal(p1.fee, 1000);
  ins.mergeTransfer(1, o1, i1);
  const m = store.one('SELECT * FROM transactions WHERE id=?', o1);
  assert.equal(m.type, 'transfer'); assert.equal(m.to_account_id, gopay); assert.equal(m.amount, 100000);
  assert.ok(!store.one('SELECT 1 x FROM transactions WHERE id=?', i1));
  assert.ok(store.one("SELECT 1 x FROM transactions WHERE description='Biaya admin transfer' AND amount=1000 AND category_id=?", cat('Biaya Bank & Admin')));
  // abaikan pasangan kedua → tidak muncul lagi
  ins.dismissTransfer(1, c.find((p) => p.out.id === o2).key);
  assert.ok(!ins.transferCandidates(1).some((p) => p.out.id === o2));
});

t('transaksi rutin: langganan bulanan terdeteksi, belanja acak tidak', () => {
  for (const n of [95, 65, 35, 5]) tx(daysAgo(n), 'expense', 186000, bca, 'NETFLIX.COM', 'Netflix');
  for (const [n, a] of [[80, 50000], [40, 230000], [10, 12000]]) tx(daysAgo(n), 'expense', a, bca, 'TOKO ABC', 'Toko ABC');
  const r = ins.recurring(1);
  const nf = r.items.find((x) => /netflix/i.test(x.name));
  assert.ok(nf, JSON.stringify(r));
  assert.equal(nf.amount, 186000); assert.ok(nf.subscription);
  assert.ok(!r.items.some((x) => /toko abc/i.test(x.name)));
  assert.ok(r.monthlyTotal >= 186000);
});

t('pengingat: tagihan kartu kredit hari ini & budget hampir habis', () => {
  tx(daysAgo(0), 'expense', 2500000, cc, 'Belanja', 'Tokopedia');   // (ada pembayaran 2 jt sebelumnya)
  store.setBudget(1, cat('Makan & Minum'), 100000);
  tx(daysAgo(0), 'expense', 90000, bca, 'Makan', 'Warung', { cat: cat('Makan & Minum') });
  const r = ins.reminders(1);
  assert.ok(r.some((x) => x.kind === 'cc' && x.days === 0), JSON.stringify(r));
  assert.ok(r.some((x) => x.kind === 'budget' && /hampir habis/.test(x.title)));
  const s = ins.schedule(1, { now: new Date(Date.now() - 3 * 86400000) });
  assert.ok(s.some((x) => x.key.startsWith('cc:')));
});

t('laporan bulanan & tahunan', () => {
  const month = daysAgo(0).slice(0, 7);
  const r = ins.report(1, month);
  assert.ok(r.expense > 0);
  assert.ok(Array.isArray(r.expenseByCategory) && r.topMerchants.length > 0);
  assert.equal(r.net, r.income - r.expense);
  const y = ins.yearReport(1, month.slice(0, 4));
  assert.equal(y.months.length, 12);
  assert.throws(() => ins.report(1, 'x'));
});

t('saldo per tanggal & rekonsiliasi', () => {
  const now = store.accountsWithBalance(1).find((a) => a.id === bca).balance;
  assert.equal(ins.balanceAt(1, bca, '9999-12-31'), now);
  assert.equal(ins.balanceAt(1, bca, '2000-01-01'), 10000000);
  const r = ins.reconcile(1, bca, now - 12345);
  assert.equal(r.diff, -12345);
  assert.equal(store.accountsWithBalance(1).find((a) => a.id === bca).balance, now - 12345);
  assert.equal(ins.reconcile(1, bca, now - 12345).diff, 0);
});

console.log(`\n${pass} lulus, ${fail} gagal`);
try { store.db.close(); fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
