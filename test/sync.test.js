// Tes mesin sinkron (src/sync.js) dengan dua "perangkat" (dua database SQLite terpisah) dan cloud tiruan.
//   node test/sync.test.js
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ix-sync-'));
const dbFile = path.join(__dirname, '..', 'core', 'src', 'db.js');
const syncFile = path.join(__dirname, '..', 'src', 'sync.js');

/** Satu perangkat = db.js + sync.js yang dimuat ulang dengan file database sendiri. */
function device(name) {
  process.env.MT_DB = path.join(tmp, name + '.db');
  delete require.cache[require.resolve(dbFile)];
  delete require.cache[require.resolve(syncFile)];
  const store = require(dbFile);
  const sync = require(syncFile);
  if (!store.one('SELECT 1 AS x FROM users WHERE id=1')) store.run("INSERT INTO users(id,email,name,pw_hash,pw_salt) VALUES(1,'','Saya','-','-')");
  store.initUserData(1, true);
  sync.setup(store);
  // sync.js menyimpan modul aktif secara global; kembalikan fungsi yang memasang ulang perangkat ini dulu
  const use = () => { sync.setup(store); return sync; };
  return { name, store, use };
}

let cloud = null;
function syncDev(d) {
  const s = d.use();
  if (cloud) s.merge(cloud);
  cloud = JSON.parse(JSON.stringify(s.exportData()));
}
const strip = (x) => JSON.stringify({ ...x, deleted: undefined }, (k, v) => (k === 'mtime' ? undefined : v));

let pass = 0, fail = 0;
function check(name, ok, info) {
  if (ok) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  GAGAL ' + name, info ?? ''); }
}
const sleep = (ms) => { const end = Date.now() + ms; while (Date.now() < end); };
const cat = (st, name) => st.one('SELECT id FROM categories WHERE name=? AND kind=?', name, 'expense').id;

// ---- A membuat data, lalu sinkron
const A = device('A');
A.use();
A.store.run("INSERT INTO accounts(user_id,name,type,initial_balance) VALUES(1,'BCA','bank',1000000)");
const bcaA = A.store.one("SELECT id FROM accounts WHERE name='BCA'").id;
A.store.run("INSERT INTO accounts(user_id,name,type,linked_account_id) VALUES(1,'Debit BCA','debit_card',?)", bcaA);
for (const [amt, d] of [[50000, 'Makan siang'], [120000, 'Bensin'], [30000, 'Kopi']]) {
  A.store.run("INSERT INTO transactions(user_id,date,type,amount,account_id,category_id,description) VALUES(1,'2026-12-01','expense',?,?,?,?)",
    amt, bcaA, cat(A.store, 'Makan & Minum'), d);
}
A.store.run("INSERT INTO transactions(user_id,date,type,amount,account_id,email_id,source) VALUES(1,'2026-12-02','expense',75000,?,'1:manual-abc','email')", bcaA);
syncDev(A);
check('A: snapshot berisi 2 akun, 4 transaksi, 20 kategori', cloud.accounts.length === 2 && cloud.transactions.length === 4 && cloud.categories.length === 20);
check('A: kategori bawaan memakai sid tetap', cloud.categories.some((c) => c.sid === 'c:expense:Makan & Minum'));
check('A: kartu debit tertaut ke BCA lewat sid', cloud.accounts.find((a) => a.name === 'Debit BCA').linked_account_id === cloud.accounts.find((a) => a.name === 'BCA').sid);

// ---- B perangkat baru (sudah punya kategori bawaan sendiri) → ambil data
const B = device('B');
syncDev(B);
check('B: kategori tidak dobel', B.store.one('SELECT COUNT(*) AS n FROM categories').n === 20);
check('B: dapat 2 akun & 4 transaksi', B.store.one('SELECT COUNT(*) AS n FROM accounts').n === 2 && B.store.one('SELECT COUNT(*) AS n FROM transactions').n === 4);
const bcaB = B.store.one("SELECT id FROM accounts WHERE name='BCA'").id;
check('B: tautan kartu debit benar', B.store.one("SELECT linked_account_id AS l FROM accounts WHERE name='Debit BCA'").l === bcaB);
check('B: saldo sama dengan A', JSON.stringify(B.store.accountsWithBalance(1).map((a) => a.balance)) === JSON.stringify(A.use() && A.store.accountsWithBalance(1).map((a) => a.balance)));
B.use();
check('B: notifikasi yang sudah tersinkron dianggap duplikat', !!B.store.one("SELECT 1 AS x FROM email_log WHERE email_id='1:manual-abc'"));

// ---- B mengubah, menghapus, menambah budget; A (belum sinkron) menambah transaksi
sleep(5);
B.store.run("UPDATE transactions SET amount=55000 WHERE description='Makan siang'");
B.store.run("DELETE FROM transactions WHERE description='Kopi'");
B.store.run('INSERT INTO budgets(category_id,amount) VALUES(?,?)', cat(B.store, 'Makan & Minum'), 1500000);
syncDev(B);
A.use();
A.store.run("INSERT INTO transactions(user_id,date,type,amount,account_id,description) VALUES(1,'2026-12-03','income',5000000,?,'Gaji')", bcaA);
syncDev(A);
check('A: ubahan B masuk', A.store.one("SELECT amount FROM transactions WHERE description='Makan siang'").amount === 55000);
check('A: hapusan B masuk', !A.store.one("SELECT 1 AS x FROM transactions WHERE description='Kopi'"));
check('A: budget B masuk', A.store.one('SELECT amount FROM budgets WHERE category_id=?', cat(A.store, 'Makan & Minum'))?.amount === 1500000);
check('A: transaksi baru A tetap ada', !!A.store.one("SELECT 1 AS x FROM transactions WHERE description='Gaji'"));
syncDev(B);
check('A & B sama persis setelah sinkron', strip(A.use().exportData()) === strip(B.use().exportData()));

// ---- dua perangkat mengubah transaksi yang sama: yang terakhir menang
A.use(); A.store.run("UPDATE transactions SET description='Bensin Pertamina' WHERE description='Bensin'");
sleep(5);
B.use(); B.store.run("UPDATE transactions SET description='Bensin Shell' WHERE description='Bensin'");
syncDev(A); syncDev(B); syncDev(A);
check('ubahan terakhir menang di kedua perangkat',
  A.store.one("SELECT 1 AS x FROM transactions WHERE description='Bensin Shell'") && (B.use(), B.store).one("SELECT 1 AS x FROM transactions WHERE description='Bensin Shell'"));

// ---- notifikasi yang sama ditempel di dua perangkat sebelum sinkron → satu transaksi
A.use(); A.store.run("INSERT INTO transactions(user_id,date,type,amount,account_id,email_id,source) VALUES(1,'2026-12-05','expense',99000,?,'1:manual-xyz','email')", bcaA);
B.use(); B.store.run("INSERT INTO transactions(user_id,date,type,amount,account_id,email_id,source) VALUES(1,'2026-12-05','expense',99000,?,'1:manual-xyz','email')", bcaB);
syncDev(A); syncDev(B); syncDev(A);
check('notifikasi sama tidak dobel', (A.use(), A.store).one("SELECT COUNT(*) AS n FROM transactions WHERE email_id='1:manual-xyz'").n === 1
  && (B.use(), B.store).one("SELECT COUNT(*) AS n FROM transactions WHERE email_id='1:manual-xyz'").n === 1);

// ---- hapus akun di A (transaksinya ikut terhapus) → B ikut
A.use(); A.store.run("DELETE FROM accounts WHERE name='Debit BCA'");
syncDev(A); syncDev(B);
check('hapus akun ikut tersinkron', !(B.use(), B.store).one("SELECT 1 AS x FROM accounts WHERE name='Debit BCA'"));
check('akhir: A & B sama persis', strip(A.use().exportData()) === strip(B.use().exportData()));

// ---- aturan kategori ikut tersinkron (dengan kategori ter-remap) dan tidak dobel
A.use(); A.store.run("INSERT INTO category_rules(user_id,pattern,category_id) VALUES(1,'GRAB',?)", cat(A.store, 'Transportasi'));
syncDev(A); syncDev(B);
B.use();
check('aturan kategori sampai di B', B.store.one("SELECT c.name FROM category_rules r JOIN categories c ON c.id=r.category_id WHERE r.pattern='GRAB'")?.name === 'Transportasi');
B.store.run("INSERT INTO category_rules(user_id,pattern,category_id) VALUES(1,'grab',?)", cat(B.store, 'Transportasi'));
syncDev(B); syncDev(A); syncDev(B);
check('aturan sama dari 2 perangkat tidak dobel', (A.use(), A.store).one('SELECT COUNT(*) AS n FROM category_rules').n === 1);

// ---- ganti total (pulihkan backup) → perangkat lain mengganti, bukan menggabung
const C = device('C');
C.store.run("INSERT INTO accounts(user_id,name,type) VALUES(1,'Dompet','cash')");
const replaced = JSON.parse(JSON.stringify(C.use().exportData()));
B.use().merge(replaced, { replace: true });
check('replace: B hanya berisi data backup', B.store.one('SELECT COUNT(*) AS n FROM accounts').n === 1 && B.store.one('SELECT COUNT(*) AS n FROM transactions').n === 0
  && B.store.one('SELECT COUNT(*) AS n FROM category_rules').n === 0);

console.log(`\n${pass} lulus, ${fail} gagal`);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
