// Analisis data keuangan: aturan kategori, deteksi transfer antar rekening sendiri, transaksi rutin & langganan,
// pengingat, laporan bulanan/tahunan, dan saldo per tanggal (rekonsiliasi). Semua dihitung dari tabel lokal.
const store = require('./db');

const DAY = 86400000;
const dayOf = (d) => String(d || '').slice(0, 10);
const toMs = (d) => Date.parse(dayOf(d) + 'T00:00:00Z');
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

// ── aturan kategori ──
function listRules(uid) {
  return store.all(`SELECT r.id, r.pattern, r.category_id, c.name category, c.icon, c.kind FROM category_rules r
    JOIN categories c ON c.id=r.category_id WHERE r.user_id=? ORDER BY lower(r.pattern)`, uid);
}
/** Kategori dari aturan (pola terpanjang yang cocok menang), untuk jenis transaksi yang sesuai. */
function ruleCategory(uid, text, type) {
  const t = String(text || '').toLowerCase();
  if (!t.trim()) return null;
  let best = null;
  for (const r of listRules(uid)) {
    if (r.kind !== type) continue;
    const p = r.pattern.toLowerCase().trim();
    if (p && t.includes(p) && (!best || p.length > best.pattern.length)) best = r;
  }
  return best ? best.category_id : null;
}
function addRule(uid, pattern, categoryId, { applyExisting = false } = {}) {
  pattern = String(pattern || '').trim().slice(0, 60);
  if (pattern.length < 2) throw Object.assign(new Error('Pola minimal 2 huruf'), { status: 400 });
  const cat = store.one('SELECT id, kind FROM categories WHERE id=? AND user_id=?', Number(categoryId), uid);
  if (!cat) throw Object.assign(new Error('Kategori tidak ditemukan'), { status: 400 });
  const dup = store.one('SELECT id FROM category_rules WHERE user_id=? AND lower(pattern)=lower(?)', uid, pattern);
  if (dup) store.run('UPDATE category_rules SET category_id=? WHERE id=?', cat.id, dup.id);
  else store.run('INSERT INTO category_rules(user_id, pattern, category_id) VALUES(?,?,?)', uid, pattern, cat.id);
  let applied = 0;
  if (applyExisting) {
    applied = store.run(`UPDATE transactions SET category_id=? WHERE user_id=? AND type=? AND (category_id IS NULL OR category_id<>?)
      AND instr(lower(coalesce(merchant,'') || ' ' || coalesce(description,'')), lower(?)) > 0`, cat.id, uid, cat.kind, cat.id, pattern).changes;
  }
  return { ok: true, applied };
}

// ── deteksi transfer antar rekening sendiri ──
// Pengeluaran di akun A + pemasukan di akun B (A≠B) dengan nominal sama (atau selisih kecil = biaya admin),
// tanggal berdekatan. Contoh: BCA -51.000 & GoPay +50.000 (top-up), BCA -2.000.000 & Kartu Kredit +2.000.000 (bayar tagihan).
const TRANSFER_WORDS = /\b(top ?up|isi saldo|transfer|trsf|trf|tf|kirim|pindah dana|pemindahbukuan|bi-?fast|pembayaran kartu|bayar tagihan|pembayaran tagihan|payment|gopay|ovo|dana|shopeepay|linkaja|jenius|jago|seabank|blu|flazz|e-?money|brizzi|tapcash)\b/i;
const MAX_FEE = 10000;

function dismissedPairs(uid) {
  try { return new Set(JSON.parse(store.getUserSetting(uid, 'transfer_dismissed', '[]'))); } catch { return new Set(); }
}
function transferCandidates(uid, { limit = 50 } = {}) {
  const txs = store.all(`SELECT t.*, a.name account_name, a.type account_type, a.institution FROM transactions t
    JOIN accounts a ON a.id=t.account_id
    WHERE t.user_id=? AND t.type IN ('income','expense') AND t.account_id IS NOT NULL AND t.date >= date('now','-400 days')
    ORDER BY t.date`, uid);
  const accs = new Map(store.all('SELECT id, name, institution, type, linked_account_id FROM accounts WHERE user_id=?', uid).map((a) => [a.id, a]));
  const root = (id) => { const a = accs.get(id); return a && a.type === 'debit_card' && a.linked_account_id ? a.linked_account_id : id; };
  const outs = txs.filter((t) => t.type === 'expense'), ins = txs.filter((t) => t.type === 'income');
  const dismissed = dismissedPairs(uid);
  const pairs = [];
  for (const o of outs) {
    const om = toMs(o.date);
    for (const i of ins) {
      if (root(i.account_id) === root(o.account_id)) continue;
      const fee = Math.round((o.amount - i.amount) * 100) / 100;
      if (fee < 0 || fee > MAX_FEE) continue;
      const gap = Math.abs(toMs(i.date) - om) / DAY;
      if (gap > 3) continue;
      if (dismissed.has(`${o.sid || o.id}|${i.sid || i.id}`)) continue;
      const text = `${o.description} ${o.merchant} ${i.description} ${i.merchant}`;
      const target = accs.get(i.account_id), source = accs.get(o.account_id);
      const named = [target?.name, target?.institution].filter(Boolean).some((n) => n.length > 2 && text.toLowerCase().includes(n.toLowerCase()))
        || [source?.name, source?.institution].filter(Boolean).some((n) => n.length > 2 && `${i.description} ${i.merchant}`.toLowerCase().includes(n.toLowerCase()));
      const words = TRANSFER_WORDS.test(text);
      const cc = target?.type === 'credit_card';
      if (fee > 0 && !words && !named && !cc) continue;   // nominal beda harus ada bukti lain
      if (fee === 0 && gap > 1 && !words && !named && !cc) continue;
      const score = (fee === 0 ? 3 : 1) + (gap < 1 ? 2 : gap <= 1 ? 1 : 0) + (words ? 2 : 0) + (named ? 3 : 0) + (cc ? 2 : 0);
      pairs.push({ score, gap, fee, out: o, in: i });
    }
  }
  pairs.sort((a, b) => b.score - a.score || a.gap - b.gap);
  const used = new Set(), result = [];
  for (const p of pairs) {
    if (used.has(p.out.id) || used.has(p.in.id)) continue;
    used.add(p.out.id); used.add(p.in.id);
    const pick = (t) => ({ id: t.id, date: t.date, amount: t.amount, account_id: t.account_id, account: t.account_name, description: t.description, merchant: t.merchant, status: t.status });
    result.push({ key: `${p.out.sid || p.out.id}|${p.in.sid || p.in.id}`, fee: p.fee, score: p.score, out: pick(p.out), in: pick(p.in) });
    if (result.length >= limit) break;
  }
  return result;
}
function mergeTransfer(uid, outId, inId) {
  const o = store.one("SELECT * FROM transactions WHERE id=? AND user_id=? AND type='expense'", Number(outId), uid);
  const i = store.one("SELECT * FROM transactions WHERE id=? AND user_id=? AND type='income'", Number(inId), uid);
  if (!o || !i) throw Object.assign(new Error('Transaksi tidak ditemukan'), { status: 404 });
  if (!o.account_id || !i.account_id || o.account_id === i.account_id) throw Object.assign(new Error('Akun asal & tujuan harus berbeda'), { status: 400 });
  const fee = Math.round((o.amount - i.amount) * 100) / 100;
  if (fee < 0) throw Object.assign(new Error('Nominal masuk lebih besar dari nominal keluar'), { status: 400 });
  const desc = o.description || i.description || 'Transfer';
  store.run(`UPDATE transactions SET type='transfer', amount=?, to_account_id=?, category_id=NULL, description=?, status='confirmed' WHERE id=?`,
    i.amount, i.account_id, desc, o.id);
  if (fee > 0) {
    const cat = store.one("SELECT id FROM categories WHERE user_id=? AND kind='expense' AND name='Biaya Bank & Admin'", uid);
    store.run(`INSERT INTO transactions(user_id,date,type,amount,account_id,category_id,description,merchant,source,status)
      VALUES(?,?,'expense',?,?,?,?,?,'manual','confirmed')`, uid, o.date, fee, o.account_id, cat?.id ?? null, 'Biaya admin transfer', o.merchant || '');
  }
  store.run('DELETE FROM transactions WHERE id=?', i.id);
  return { ok: true, fee };
}
function dismissTransfer(uid, key) {
  const s = dismissedPairs(uid);
  s.add(String(key).slice(0, 80));
  store.setUserSetting(uid, 'transfer_dismissed', JSON.stringify([...s].slice(-500)));
  return { ok: true };
}

// ── transaksi rutin & langganan ──
const SUBSCRIPTION_WORDS = /\b(netflix|spotify|youtube|disney|vidio|viu|wetv|iqiyi|prime video|apple|icloud|google|microsoft|office ?365|chatgpt|openai|claude|canva|adobe|pln|listrik|token|pdam|air|indihome|biznet|first ?media|myrepublic|internet|wifi|telkomsel|xl|indosat|tri|smartfren|pulsa|paket data|bpjs|asuransi|insurance|cicilan|kpr|angsuran|sewa|kos|iuran|zakat|gym|langganan|subscription)\b/i;
const normKey = (t) => String(t.merchant || t.description || '').toLowerCase()
  .replace(/\d+/g, ' ').replace(/[^a-z& ]+/g, ' ').replace(/\b(pembayaran|bayar|payment|transaksi|debit|kartu|qris|trsf|e-banking|ke|di|dan)\b/g, ' ')
  .replace(/\s+/g, ' ').trim().slice(0, 40);

function recurring(uid) {
  const txs = store.all(`SELECT t.id, t.date, t.amount, t.merchant, t.description, t.category_id, t.account_id, c.name category, c.icon
    FROM transactions t LEFT JOIN categories c ON c.id=t.category_id
    WHERE t.user_id=? AND t.type='expense' AND t.status='confirmed' AND t.date >= date('now','-400 days') ORDER BY t.date`, uid);
  const groups = new Map();
  for (const t of txs) {
    const k = normKey(t);
    if (k.length < 3) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const today = toMs(new Date().toISOString());
  const out = [];
  for (const [key, list] of groups) {
    // satu transaksi per bulan (ambil yang terbesar bila ada beberapa di bulan yang sama)
    const perMonth = new Map();
    for (const t of list) { const m = dayOf(t.date).slice(0, 7); if (!perMonth.has(m) || perMonth.get(m).amount < t.amount) perMonth.set(m, t); }
    const items = [...perMonth.values()].sort((a, b) => toMs(a.date) - toMs(b.date));
    const sub = SUBSCRIPTION_WORDS.test(`${items[0].merchant} ${items[0].description} ${items[0].category || ''}`);
    if (items.length < (sub ? 2 : 3)) continue;
    const gaps = items.slice(1).map((t, i) => (toMs(t.date) - toMs(items[i].date)) / DAY);
    const monthly = gaps.filter((g) => g >= 24 && g <= 38).length;
    if (monthly < Math.max(1, Math.ceil(gaps.length * 0.6))) continue;
    const amts = items.map((t) => t.amount);
    const avg = amts.reduce((a, b) => a + b, 0) / amts.length;
    const spread = Math.max(...amts.map((a) => Math.abs(a - avg) / avg));
    if (spread > (sub ? 0.35 : 0.2)) continue;
    const last = items[items.length - 1];
    const sameDay = Math.round(items.map((t) => Number(dayOf(t.date).slice(8, 10))).reduce((a, b) => a + b, 0) / items.length);
    let next = new Date(toMs(last.date)); next.setUTCMonth(next.getUTCMonth() + 1);
    next.setUTCDate(Math.min(sameDay, new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate()));
    const stale = (today - toMs(last.date)) / DAY > 50;   // sudah lama tidak muncul -> mungkin berhenti
    if (stale) continue;
    out.push({ key, name: last.merchant || last.description, category: last.category, icon: last.icon, amount: Math.round(last.amount),
      average: Math.round(avg), count: items.length, last: dayOf(last.date), next: iso(next.getTime()), account_id: last.account_id, subscription: sub });
  }
  out.sort((a, b) => a.next.localeCompare(b.next));
  return { items: out, monthlyTotal: out.reduce((s, r) => s + r.amount, 0) };
}

// ── pengingat ──
function nextDueDate(day, from = new Date()) {
  const y = from.getFullYear(), m = from.getMonth();
  const clamp = (yy, mm) => Math.min(day, new Date(yy, mm + 1, 0).getDate());
  let d = new Date(y, m, clamp(y, m));
  if (d < new Date(y, m, from.getDate())) d = new Date(y, m + 1, clamp(y, m + 1));
  return d;
}
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function reminders(uid, { now = new Date() } = {}) {
  const list = [];
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = (d) => Math.round((d - today) / DAY);
  // tagihan kartu kredit
  for (const a of store.accountsWithBalance(uid)) {
    if (a.archived || a.type !== 'credit_card' || !a.due_day || !(a.outstanding > 0)) continue;
    const due = nextDueDate(a.due_day, now), n = days(due);
    if (n <= 7) list.push({ kind: 'cc', id: `cc:${a.id}:${ymd(due)}`, date: ymd(due), days: n, amount: a.outstanding,
      title: `Tagihan ${a.name} jatuh tempo ${n === 0 ? 'hari ini' : n === 1 ? 'besok' : `${n} hari lagi`}`, account_id: a.id });
  }
  // budget bulan ini
  const month = ymd(today).slice(0, 7);
  for (const b of store.budgetStatus(uid, month).items) {
    if (!b.budget || b.pct < 0.8) continue;
    list.push({ kind: 'budget', id: `budget:${b.category_id}:${month}:${b.pct >= 1 ? 100 : 80}`, days: 0, amount: b.spent, budget: b.budget,
      title: b.pct >= 1 ? `Budget ${b.icon || ''} ${b.name} terlampaui (${Math.round(b.pct * 100)}%)` : `Budget ${b.icon || ''} ${b.name} hampir habis (${Math.round(b.pct * 100)}%)` });
  }
  // tagihan rutin / langganan yang akan datang
  for (const r of recurring(uid).items) {
    const due = new Date(r.next + 'T00:00:00'), n = days(due);
    if (n >= -2 && n <= 3) list.push({ kind: 'recurring', id: `rec:${r.key}:${r.next}`, date: r.next, days: n, amount: r.amount,
      title: `${r.icon || '🔁'} ${r.name} ${n < 0 ? 'biasanya sudah dibayar' : n === 0 ? 'biasanya dibayar hari ini' : n === 1 ? 'biasanya dibayar besok' : `biasanya dibayar ${n} hari lagi`}` });
  }
  list.sort((a, b) => (a.days ?? 0) - (b.days ?? 0));
  return list;
}
/** Jadwal notifikasi ke depan (untuk notifikasi HP): tagihan kartu & langganan, jam 09.00. */
function schedule(uid, { now = new Date(), horizon = 40 } = {}) {
  const out = [];
  const at9 = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0, 0);
  for (const a of store.accountsWithBalance(uid)) {
    if (a.archived || a.type !== 'credit_card' || !a.due_day) continue;
    const due = nextDueDate(a.due_day, now);
    for (const before of [3, 0]) {
      const when = at9(new Date(due.getFullYear(), due.getMonth(), due.getDate() - before));
      if (when > now) out.push({ key: `cc:${a.id}:${ymd(due)}:${before}`, at: when.getTime(), title: `💳 Tagihan ${a.name}`,
        body: before ? `Jatuh tempo ${before} hari lagi (tanggal ${due.getDate()}). Cek tagihannya di Integrax.` : `Jatuh tempo hari ini. Jangan lupa bayar ya.` });
    }
  }
  for (const r of recurring(uid).items) {
    const due = new Date(r.next + 'T00:00:00');
    const when = at9(new Date(due.getFullYear(), due.getMonth(), due.getDate() - 1));
    if (when > now && when - now < horizon * DAY) out.push({ key: `rec:${r.key}:${r.next}`, at: when.getTime(), title: `🔁 ${r.name} besok`,
      body: `Biasanya ${new Intl.NumberFormat('id-ID').format(r.amount)} rupiah dibayar sekitar tanggal ${due.getDate()}.` });
  }
  return out.sort((a, b) => a.at - b.at);
}

// ── laporan ──
function report(uid, month) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw Object.assign(new Error('Bulan tidak valid'), { status: 400 });
  const [y, m] = month.split('-').map(Number);
  const prev = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, '0')}`;
  const sum = (mon) => store.one(`SELECT COALESCE(SUM(CASE WHEN type='income' THEN amount END),0) income,
    COALESCE(SUM(CASE WHEN type='expense' THEN amount END),0) expense, COUNT(*) n
    FROM transactions WHERE user_id=? AND status='confirmed' AND substr(date,1,7)=?`, uid, mon);
  const cur = sum(month), before = sum(prev);
  const cats = (mon, type) => store.all(`SELECT COALESCE(c.id,0) id, COALESCE(c.name,'Tanpa kategori') name, COALESCE(c.icon,'❔') icon, SUM(t.amount) total, COUNT(*) n
    FROM transactions t LEFT JOIN categories c ON c.id=t.category_id
    WHERE t.user_id=? AND t.status='confirmed' AND t.type=? AND substr(t.date,1,7)=? GROUP BY c.id ORDER BY total DESC`, uid, type, mon);
  const prevExp = new Map(cats(prev, 'expense').map((c) => [c.id, c.total]));
  const expense = cats(month, 'expense').map((c) => ({ ...c, prev: prevExp.get(c.id) || 0 }));
  const income = cats(month, 'income');
  const merchants = store.all(`SELECT COALESCE(NULLIF(merchant,''), description) name, SUM(amount) total, COUNT(*) n FROM transactions
    WHERE user_id=? AND status='confirmed' AND type='expense' AND substr(date,1,7)=? GROUP BY lower(COALESCE(NULLIF(merchant,''), description))
    ORDER BY total DESC LIMIT 10`, uid, month);
  const daily = store.all(`SELECT substr(date,1,10) day, SUM(amount) total FROM transactions WHERE user_id=? AND status='confirmed' AND type='expense'
    AND substr(date,1,7)=? GROUP BY day ORDER BY day`, uid, month);
  const budget = store.budgetStatus(uid, month);
  return {
    month, prevMonth: prev, income: cur.income, expense: cur.expense, net: cur.income - cur.expense, count: cur.n,
    savingsRate: cur.income > 0 ? (cur.income - cur.expense) / cur.income : null,
    prev: { income: before.income, expense: before.expense, net: before.income - before.expense },
    expenseByCategory: expense, incomeByCategory: income, topMerchants: merchants, daily,
    budget: { total: budget.totalBudget, spent: budget.totalSpent, over: budget.items.filter((b) => b.budget && b.spent > b.budget).map((b) => ({ name: b.name, icon: b.icon, budget: b.budget, spent: b.spent })) },
  };
}
function yearReport(uid, year) {
  year = Number(year);
  const rows = store.all(`SELECT substr(date,1,7) month, COALESCE(SUM(CASE WHEN type='income' THEN amount END),0) income,
    COALESCE(SUM(CASE WHEN type='expense' THEN amount END),0) expense FROM transactions
    WHERE user_id=? AND status='confirmed' AND substr(date,1,4)=? GROUP BY month ORDER BY month`, uid, String(year));
  const byMonth = new Map(rows.map((r) => [r.month, r]));
  const months = Array.from({ length: 12 }, (_, i) => { const k = `${year}-${String(i + 1).padStart(2, '0')}`; const r = byMonth.get(k) || { income: 0, expense: 0 }; return { month: k, income: r.income, expense: r.expense, net: r.income - r.expense }; });
  const cats = store.all(`SELECT COALESCE(c.name,'Tanpa kategori') name, COALESCE(c.icon,'❔') icon, SUM(t.amount) total FROM transactions t
    LEFT JOIN categories c ON c.id=t.category_id WHERE t.user_id=? AND t.status='confirmed' AND t.type='expense' AND substr(t.date,1,4)=?
    GROUP BY c.id ORDER BY total DESC`, uid, String(year));
  const income = months.reduce((s, r) => s + r.income, 0), expense = months.reduce((s, r) => s + r.expense, 0);
  return { year, months, income, expense, net: income - expense, expenseByCategory: cats };
}

// ── saldo per tanggal (rekonsiliasi) ──
function balanceAt(uid, accountId, date) {
  const accs = store.all('SELECT id, type, linked_account_id, initial_balance FROM accounts WHERE user_id=?', uid);
  const a = accs.find((x) => x.id === Number(accountId));
  if (!a) return null;
  const rootId = a.type === 'debit_card' && a.linked_account_id ? a.linked_account_id : a.id;
  const root = accs.find((x) => x.id === rootId) || a;
  const members = new Set([root.id, ...accs.filter((x) => x.type === 'debit_card' && x.linked_account_id === root.id).map((x) => x.id)]);
  let bal = root.initial_balance || 0;
  for (const t of store.all("SELECT type, amount, account_id, to_account_id FROM transactions WHERE user_id=? AND status='confirmed' AND substr(date,1,10) <= ?", uid, dayOf(date))) {
    const src = members.has(t.account_id), dst = members.has(t.to_account_id);
    if (t.type === 'income' && src) bal += t.amount;
    else if (t.type === 'expense' && src) bal -= t.amount;
    else if (t.type === 'transfer') { if (src && !dst) bal -= t.amount; if (dst && !src) bal += t.amount; }
  }
  return Math.round(bal * 100) / 100;
}
function reconcile(uid, accountId, actual, date = null) {
  const a = store.one('SELECT * FROM accounts WHERE id=? AND user_id=?', Number(accountId), uid);
  if (!a) throw Object.assign(new Error('Akun tidak ditemukan'), { status: 404 });
  const day = date ? dayOf(date) : ymd(new Date());
  const cur = balanceAt(uid, a.id, day);
  const diff = Math.round((Number(actual) - cur) * 100) / 100;
  if (!Number.isFinite(diff)) throw Object.assign(new Error('Saldo tidak valid'), { status: 400 });
  if (Math.abs(diff) < 0.01) return { ok: true, diff: 0 };
  store.run(`INSERT INTO transactions(user_id,date,type,amount,account_id,description,merchant,source,status)
    VALUES(?,?,?,?,?,?,?,'manual','confirmed')`, uid, day, diff > 0 ? 'income' : 'expense', Math.abs(diff), a.id, 'Penyesuaian saldo', 'Penyesuaian saldo');
  return { ok: true, diff };
}

module.exports = { listRules, ruleCategory, addRule, transferCandidates, mergeTransfer, dismissTransfer, recurring, reminders, schedule,
  report, yearReport, balanceAt, reconcile, nextDueDate };
