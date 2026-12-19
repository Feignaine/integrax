// Database layer (SQLite bawaan Node: node:sqlite). Multi-pengguna: semua data milik satu user_id.
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.MT_DB || path.join(__dirname, '..', 'data', 'money.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL DEFAULT '',
  pw_hash TEXT NOT NULL,
  pw_salt TEXT NOT NULL,
  is_admin INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS accounts(
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('bank','ewallet','cash','debit_card','credit_card')),
  institution TEXT DEFAULT '',
  bank_id TEXT DEFAULT '',
  last4 TEXT DEFAULT '',
  initial_balance REAL DEFAULT 0,
  credit_limit REAL DEFAULT 0,
  statement_day INTEGER,
  due_day INTEGER,
  linked_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  color TEXT DEFAULT '#5b3df5',
  archived INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS categories(
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('income','expense')),
  icon TEXT DEFAULT '',
  UNIQUE(user_id, name, kind)
);
CREATE TABLE IF NOT EXISTS transactions(
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('income','expense','transfer')),
  amount REAL NOT NULL CHECK(amount > 0),
  account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  to_account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  description TEXT DEFAULT '',
  merchant TEXT DEFAULT '',
  source TEXT DEFAULT 'manual',
  status TEXT DEFAULT 'confirmed' CHECK(status IN ('confirmed','pending')),
  email_id TEXT UNIQUE,
  bank TEXT DEFAULT '',
  last4 TEXT DEFAULT '',
  is_cc INTEGER DEFAULT 0,
  email_account_id INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS budgets(
  category_id INTEGER PRIMARY KEY REFERENCES categories(id) ON DELETE CASCADE,
  amount REAL NOT NULL CHECK(amount > 0)
);
-- aturan kategori: transaksi yang merchant/keterangannya mengandung pola otomatis masuk kategori ini
CREATE TABLE IF NOT EXISTS category_rules(
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  pattern TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS user_settings(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL, value TEXT,
  PRIMARY KEY(user_id, key)
);
CREATE TABLE IF NOT EXISTS email_accounts(
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  password TEXT NOT NULL,
  host TEXT DEFAULT '',
  port INTEGER DEFAULT 993,
  folder TEXT DEFAULT '',
  enabled INTEGER DEFAULT 1,
  state TEXT DEFAULT '{}',
  last_sync_at TEXT,
  last_error TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, email)
);
CREATE TABLE IF NOT EXISTS email_log(
  email_id TEXT PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  email_account_id INTEGER,
  sender TEXT, subject TEXT, received TEXT, result TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

// ------------------------------------------------------------ migrasi database versi lama
function columns(table) { return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name); }
function addColumn(table, col, def) { if (!columns(table).includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); }
function tableSql(table) { return db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table)?.sql || ''; }

/** Bangun ulang tabel (untuk mengubah constraint UNIQUE) sambil mempertahankan data. */
function rebuild(table, createSql) {
  const keep = columns(table);
  db.exec('PRAGMA foreign_keys=OFF; BEGIN;');
  try {
    db.exec(createSql.replace(`CREATE TABLE IF NOT EXISTS ${table}(`, `CREATE TABLE ${table}__new(`));
    const cols = columns(`${table}__new`).filter((c) => keep.includes(c)).join(',');
    db.exec(`INSERT INTO ${table}__new(${cols}) SELECT ${cols} FROM ${table}; DROP TABLE ${table};
      ALTER TABLE ${table}__new RENAME TO ${table}; COMMIT;`);
  } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec('PRAGMA foreign_keys=ON'); }
}

for (const t of ['accounts', 'transactions', 'email_accounts', 'email_log']) addColumn(t, 'user_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
addColumn('accounts', 'bank_id', "TEXT DEFAULT ''");
addColumn('transactions', 'is_cc', 'INTEGER DEFAULT 0');
addColumn('transactions', 'email_account_id', 'INTEGER');
addColumn('email_log', 'email_account_id', 'INTEGER');
addColumn('email_accounts', 'smtp_host', "TEXT DEFAULT ''");
addColumn('email_accounts', 'smtp_port', 'INTEGER');
if (!/UNIQUE\(user_id, name, kind\)/.test(tableSql('categories'))) {
  rebuild('categories', `CREATE TABLE IF NOT EXISTS categories(
    id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('income','expense')), icon TEXT DEFAULT '', UNIQUE(user_id, name, kind))`);
}
if (/email TEXT NOT NULL UNIQUE/.test(tableSql('email_accounts'))) {
  rebuild('email_accounts', `CREATE TABLE IF NOT EXISTS email_accounts(
    id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, email TEXT NOT NULL, password TEXT NOT NULL,
    host TEXT DEFAULT '', port INTEGER DEFAULT 993, folder TEXT DEFAULT '', enabled INTEGER DEFAULT 1, state TEXT DEFAULT '{}',
    last_sync_at TEXT, last_error TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    smtp_host TEXT DEFAULT '', smtp_port INTEGER, UNIQUE(user_id, email))`);
}
db.exec(`CREATE INDEX IF NOT EXISTS ix_tx_user_date ON transactions(user_id, date);
  CREATE INDEX IF NOT EXISTS ix_tx_status ON transactions(user_id, status);
  CREATE INDEX IF NOT EXISTS ix_acc_user ON accounts(user_id);`);

const all = (sql, ...p) => db.prepare(sql).all(...p).map((r) => ({ ...r }));
const one = (sql, ...p) => { const r = db.prepare(sql).get(...p); return r ? { ...r } : null; };
const run = (sql, ...p) => db.prepare(sql).run(...p);

// ------------------------------------------------------------ pengaturan global & per pengguna
function getSetting(key, def = null) { const r = one('SELECT value FROM settings WHERE key=?', key); return r ? r.value : def; }
function setSetting(key, value) {
  run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value == null ? '' : String(value));
}
function getUserSetting(uid, key, def = null) {
  const r = one('SELECT value FROM user_settings WHERE user_id=? AND key=?', uid, key);
  return r ? r.value : def;
}
function setUserSetting(uid, key, value) {
  run(`INSERT INTO user_settings(user_id,key,value) VALUES(?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value`,
    uid, key, value == null ? '' : String(value));
}
// sisa versi satu-pengguna: password lama & email pemulihan tidak dipakai lagi
run("DELETE FROM settings WHERE key IN ('auth_hash','auth_salt','recovery_email','recovery_via','imap_user','imap_pass','imap_host','imap_port','imap_folder')");

// ------------------------------------------------------------ pengguna baru
const DEFAULT_CATEGORIES = [
  ['Gaji', 'income', '💼'], ['Bonus', 'income', '🎁'], ['Bisnis', 'income', '🏪'],
  ['Investasi', 'income', '📈'], ['Refund/Cashback', 'income', '↩️'], ['Lainnya', 'income', '➕'],
  ['Makan & Minum', 'expense', '🍜'], ['Belanja Harian', 'expense', '🛒'], ['Transportasi', 'expense', '🚗'],
  ['Tagihan & Utilitas', 'expense', '💡'], ['Pulsa & Internet', 'expense', '📶'], ['Belanja Online', 'expense', '📦'],
  ['Hiburan & Langganan', 'expense', '🎬'], ['Kesehatan', 'expense', '💊'], ['Pendidikan', 'expense', '📚'],
  ['Rumah', 'expense', '🏠'], ['Biaya Bank & Admin', 'expense', '🏦'], ['Cicilan', 'expense', '🧾'],
  ['Donasi', 'expense', '🤲'], ['Lainnya', 'expense', '➖'],
];
/** Siapkan data awal pengguna. Pengguna pertama (admin) juga mewarisi data versi lama yang belum punya pemilik. */
function initUserData(uid, adoptOrphans = false) {
  if (adoptOrphans) {
    for (const t of ['accounts', 'categories', 'transactions', 'email_accounts', 'email_log']) {
      run(`UPDATE ${t} SET user_id=? WHERE user_id IS NULL`, uid);
    }
  }
  if (!one('SELECT 1 FROM categories WHERE user_id=?', uid)) {
    const ins = db.prepare('INSERT INTO categories(user_id,name,kind,icon) VALUES(?,?,?,?)');
    for (const c of DEFAULT_CATEGORIES) ins.run(uid, ...c);
  }
}

// ------------------------------------------------------------ saldo
// Semua saldo disimpan dengan tanda "aset": kartu kredit bernilai negatif = utang.
// Kartu debit tidak punya saldo sendiri; transaksinya dibukukan ke rekening induknya.
function accountsWithBalance(uid) {
  const accs = all(`SELECT * FROM accounts WHERE user_id=? ORDER BY archived,
    CASE type WHEN 'bank' THEN 0 WHEN 'debit_card' THEN 1 WHEN 'ewallet' THEN 2 WHEN 'cash' THEN 3 ELSE 4 END, name`, uid);
  const byId = new Map(accs.map((a) => [a.id, a]));
  const eff = (id) => {
    const a = byId.get(id);
    return a && a.type === 'debit_card' && byId.has(a.linked_account_id) ? a.linked_account_id : id;
  };
  const flow = new Map(accs.map((a) => [a.id, 0]));
  const add = (id, v) => { if (flow.has(id)) flow.set(id, flow.get(id) + v); };
  for (const t of all("SELECT type,amount,account_id,to_account_id FROM transactions WHERE user_id=? AND status='confirmed'", uid)) {
    const src = eff(t.account_id);
    if (t.type === 'income') add(src, t.amount);
    else if (t.type === 'expense') add(src, -t.amount);
    else { add(src, -t.amount); add(eff(t.to_account_id), t.amount); }
  }
  for (const a of accs) a.balance = (a.initial_balance || 0) + flow.get(a.id);
  for (const a of accs) {
    if (a.type === 'debit_card' && byId.has(a.linked_account_id)) {
      const p = byId.get(a.linked_account_id);
      a.balance = p.balance;
      a.linked_account_name = p.name;
    }
    if (a.type === 'credit_card') {
      a.outstanding = Math.max(0, -a.balance);
      a.available = (a.credit_limit || 0) - a.outstanding;
    }
  }
  return accs;
}

function netWorth(accs) {
  const live = accs.filter((a) => !a.archived);
  const assets = live.filter((a) => ['bank', 'ewallet', 'cash'].includes(a.type)).reduce((s, a) => s + a.balance, 0);
  const debt = live.filter((a) => a.type === 'credit_card').reduce((s, a) => s + a.outstanding, 0);
  return { assets, debt, net: assets - debt };
}

// ------------------------------------------------------------ laporan
function monthSummary(uid, month) {
  const base = "FROM transactions WHERE user_id=? AND status='confirmed' AND substr(date,1,7)=?";
  const tot = one(`SELECT COALESCE(SUM(CASE WHEN type='income' THEN amount END),0) income,
    COALESCE(SUM(CASE WHEN type='expense' THEN amount END),0) expense ${base}`, uid, month);
  const byCategory = all(`SELECT t.type, COALESCE(c.name,'Tanpa kategori') name, COALESCE(c.icon,'❔') icon,
      SUM(t.amount) total, COUNT(*) n
    FROM transactions t LEFT JOIN categories c ON c.id=t.category_id
    WHERE t.user_id=? AND t.status='confirmed' AND substr(t.date,1,7)=? AND t.type IN ('income','expense')
    GROUP BY t.type, c.id ORDER BY total DESC`, uid, month);
  const daily = all(`SELECT substr(date,1,10) day,
      SUM(CASE WHEN type='income' THEN amount ELSE 0 END) income,
      SUM(CASE WHEN type='expense' THEN amount ELSE 0 END) expense ${base} GROUP BY day ORDER BY day`, uid, month);
  const pending = one("SELECT COUNT(*) n FROM transactions WHERE user_id=? AND status='pending'", uid).n;
  return { month, income: tot.income, expense: tot.expense, net: tot.income - tot.expense, byCategory, daily, pending };
}

function cashflow(uid, months) {
  const data = new Map(all(`SELECT substr(date,1,7) m,
      SUM(CASE WHEN type='income' THEN amount ELSE 0 END) income,
      SUM(CASE WHEN type='expense' THEN amount ELSE 0 END) expense
    FROM transactions WHERE user_id=? AND status='confirmed' GROUP BY m`, uid).map((r) => [r.m, r]));
  return months.map((m) => {
    const r = data.get(m) || { income: 0, expense: 0 };
    return { month: m, income: r.income, expense: r.expense, net: r.income - r.expense };
  });
}

// ------------------------------------------------------------ budget (berulang tiap bulan, per kategori pengeluaran)
function budgetStatus(uid, month) {
  const items = all(`SELECT c.id category_id, c.name, c.icon, b.amount budget,
      COALESCE((SELECT SUM(t.amount) FROM transactions t WHERE t.user_id=c.user_id AND t.category_id=c.id AND t.type='expense'
        AND t.status='confirmed' AND substr(t.date,1,7)=?),0) spent
    FROM categories c LEFT JOIN budgets b ON b.category_id=c.id
    WHERE c.user_id=? AND c.kind='expense' ORDER BY (b.amount IS NULL), c.name`, month, uid);
  for (const i of items) {
    i.remaining = i.budget != null ? i.budget - i.spent : null;
    i.pct = i.budget ? i.spent / i.budget : null;
  }
  const withBudget = items.filter((i) => i.budget != null);
  const totalBudget = withBudget.reduce((s, i) => s + i.budget, 0);
  const totalSpent = withBudget.reduce((s, i) => s + i.spent, 0);
  const unbudgetedSpent = items.filter((i) => i.budget == null).reduce((s, i) => s + i.spent, 0);
  return { month, items, totalBudget, totalSpent, unbudgetedSpent };
}

function setBudget(uid, categoryId, amount) {
  const cat = one("SELECT id FROM categories WHERE id=? AND user_id=? AND kind='expense'", categoryId, uid);
  if (!cat) throw Object.assign(new Error('Kategori pengeluaran tidak ditemukan'), { status: 400 });
  if (!(amount > 0)) run('DELETE FROM budgets WHERE category_id=?', categoryId);
  else run('INSERT INTO budgets(category_id,amount) VALUES(?,?) ON CONFLICT(category_id) DO UPDATE SET amount=excluded.amount',
    categoryId, amount);
}

module.exports = { db, all, one, run, getSetting, setSetting, getUserSetting, setUserSetting, initUserData,
  accountsWithBalance, netWorth, monthSummary, cashflow, budgetStatus, setBudget, DB_PATH };
