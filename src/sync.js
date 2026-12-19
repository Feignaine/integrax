// Integrax Sync (sisi perangkat): data di HP / iPhone / PC digabung dengan simpanan cloud milik pengguna.
//
// Cara kerja singkat:
// - Tiap baris (akun, kategori, transaksi, budget) diberi `sid` (ID global) dan `mtime` (waktu ubah terakhir) lewat
//   trigger SQLite, jadi kode aplikasi (server.js) tidak perlu diubah. Baris yang dihapus dicatat di `sync_deleted`.
// - Sinkron = ambil snapshot cloud → gabungkan per baris (yang paling baru diubah menang; hapus menang atas
//   versi yang lebih lama) → kirim hasilnya dengan nomor versi. Kalau perangkat lain lebih dulu menyimpan
//   (409), ulangi. Hasil gabungan sama di semua perangkat, urutan sinkron tidak berpengaruh.
// - Kategori bawaan & notifikasi bank yang sama mendapat sid yang sama di semua perangkat, jadi tidak dobel.
// - "Epoch": saat pengguna memulihkan file backup, cloud diganti total (epoch baru) dan perangkat lain ikut
//   mengganti datanya alih-alih menggabung.

const NOW = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)";
const RAND = 'lower(hex(randomblob(16)))';
const GATE = '(SELECT applying FROM sync_ctl) IS NOT 1';
const SKIP_COLS = new Set(['id', 'user_id', 'sid', 'mtime', 'email_account_id']);
const FK = {
  accounts: { linked_account_id: 'accounts' },
  transactions: { account_id: 'accounts', to_account_id: 'accounts', category_id: 'categories' },
  category_rules: { category_id: 'categories' },
};
const TABLES = ['categories', 'category_rules', 'accounts', 'transactions'];
const TOMB_KEEP = 400 * 24 * 3600 * 1000;

let store, db;
const cols = {};
const q = (sql, ...p) => store.all(sql, ...p);
const one = (sql, ...p) => store.one(sql, ...p);
const run = (sql, ...p) => store.run(sql, ...p);

/** Siapkan kolom, indeks & trigger sinkron (aman dipanggil berulang, juga setelah memulihkan backup lama). */
function setup(s) {
  store = s; db = s.db;
  const has = (t, c) => q(`PRAGMA table_info(${t})`).some((r) => r.name === c);
  for (const t of TABLES) {
    if (!has(t, 'sid')) db.exec(`ALTER TABLE ${t} ADD COLUMN sid TEXT`);
    if (!has(t, 'mtime')) db.exec(`ALTER TABLE ${t} ADD COLUMN mtime INTEGER DEFAULT 0`);
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ux_${t}_sid ON ${t}(sid)`);
  }
  if (!has('budgets', 'mtime')) db.exec('ALTER TABLE budgets ADD COLUMN mtime INTEGER DEFAULT 0');
  db.exec(`CREATE TABLE IF NOT EXISTS sync_deleted(tbl TEXT NOT NULL, sid TEXT NOT NULL, mtime INTEGER NOT NULL, PRIMARY KEY(tbl, sid));
    CREATE TABLE IF NOT EXISTS sync_ctl(applying INTEGER);`);
  if (!one('SELECT 1 AS x FROM sync_ctl')) run('INSERT INTO sync_ctl(applying) VALUES(0)');
  run('UPDATE sync_ctl SET applying=0');

  const sidExpr = {
    accounts: RAND,
    category_rules: RAND,
    categories: `CASE WHEN EXISTS(SELECT 1 FROM categories WHERE sid='c:'||NEW.kind||':'||NEW.name) THEN ${RAND} ELSE 'c:'||NEW.kind||':'||NEW.name END`,
    transactions: `CASE WHEN NEW.email_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM transactions WHERE sid='e:'||NEW.email_id) THEN 'e:'||NEW.email_id ELSE ${RAND} END`,
  };
  let sql = '';
  for (const t of TABLES) {
    sql += `DROP TRIGGER IF EXISTS sx_${t}_ins; DROP TRIGGER IF EXISTS sx_${t}_upd; DROP TRIGGER IF EXISTS sx_${t}_del;
      CREATE TRIGGER sx_${t}_ins AFTER INSERT ON ${t} WHEN NEW.sid IS NULL AND ${GATE}
        BEGIN UPDATE ${t} SET sid=${sidExpr[t]}, mtime=${NOW} WHERE id=NEW.id; END;
      CREATE TRIGGER sx_${t}_upd AFTER UPDATE ON ${t} WHEN NEW.mtime IS OLD.mtime AND ${GATE}
        BEGIN UPDATE ${t} SET mtime=${NOW} WHERE id=NEW.id; END;
      CREATE TRIGGER sx_${t}_del AFTER DELETE ON ${t} WHEN OLD.sid IS NOT NULL AND ${GATE}
        BEGIN INSERT OR REPLACE INTO sync_deleted(tbl,sid,mtime) VALUES('${t}', OLD.sid, ${NOW}); END;`;
  }
  sql += `DROP TRIGGER IF EXISTS sx_budgets_ins; DROP TRIGGER IF EXISTS sx_budgets_upd; DROP TRIGGER IF EXISTS sx_budgets_del;
    CREATE TRIGGER sx_budgets_ins AFTER INSERT ON budgets WHEN ${GATE}
      BEGIN UPDATE budgets SET mtime=${NOW} WHERE category_id=NEW.category_id; END;
    CREATE TRIGGER sx_budgets_upd AFTER UPDATE ON budgets WHEN NEW.mtime IS OLD.mtime AND ${GATE}
      BEGIN UPDATE budgets SET mtime=${NOW} WHERE category_id=NEW.category_id; END;
    CREATE TRIGGER sx_budgets_del AFTER DELETE ON budgets WHEN ${GATE}
      BEGIN INSERT OR REPLACE INTO sync_deleted(tbl,sid,mtime) SELECT 'budgets', sid, ${NOW} FROM categories WHERE id=OLD.category_id AND sid IS NOT NULL; END;`;
  db.exec(sql);

  // baris lama (sebelum ada sinkron) diberi sid
  const now = Date.now();
  for (const c of q('SELECT id, name, kind FROM categories WHERE sid IS NULL')) {
    const want = `c:${c.kind}:${c.name}`;
    run('UPDATE categories SET sid=?, mtime=? WHERE id=?', one('SELECT 1 AS x FROM categories WHERE sid=?', want) ? randomSid() : want, now, c.id);
  }
  for (const t of q('SELECT id, email_id FROM transactions WHERE sid IS NULL')) {
    const want = t.email_id ? 'e:' + t.email_id : null;
    run('UPDATE transactions SET sid=?, mtime=? WHERE id=?', want && !one('SELECT 1 AS x FROM transactions WHERE sid=?', want) ? want : randomSid(), now, t.id);
  }
  for (const a of q('SELECT id FROM accounts WHERE sid IS NULL')) run('UPDATE accounts SET sid=?, mtime=? WHERE id=?', randomSid(), now, a.id);
  for (const r of q('SELECT id FROM category_rules WHERE sid IS NULL')) run('UPDATE category_rules SET sid=?, mtime=? WHERE id=?', randomSid(), now, r.id);
  run('UPDATE budgets SET mtime=? WHERE mtime IS NULL OR mtime=0', now);
  run('DELETE FROM sync_deleted WHERE mtime < ?', now - TOMB_KEEP);

  for (const t of [...TABLES, 'budgets']) cols[t] = q(`PRAGMA table_info(${t})`).map((r) => r.name).filter((c) => !SKIP_COLS.has(c));
}

function randomSid() {
  const b = new Uint8Array(16); crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

// ------------------------------------------------------------ snapshot (data → JSON yang bisa dibandingkan)
function exportData() {
  const sidOf = {};
  for (const t of TABLES) sidOf[t] = new Map(q(`SELECT id, sid FROM ${t}`).map((r) => [r.id, r.sid]));
  const out = { v: 1 };
  for (const t of TABLES) {
    out[t] = q(`SELECT * FROM ${t} WHERE user_id=1 ORDER BY sid`).map((r) => {
      const o = { sid: r.sid, mtime: r.mtime || 0 };
      for (const c of cols[t]) {
        const ref = FK[t]?.[c];
        o[c] = ref ? (r[c] == null ? null : sidOf[ref].get(r[c]) ?? null) : r[c];
      }
      return o;
    });
  }
  out.budgets = q('SELECT b.amount, b.mtime, c.sid FROM budgets b JOIN categories c ON c.id=b.category_id WHERE c.user_id=1 ORDER BY c.sid')
    .map((r) => ({ sid: r.sid, mtime: r.mtime || 0, amount: r.amount }));
  out.deleted = q('SELECT tbl, sid, mtime FROM sync_deleted ORDER BY tbl, sid');
  return out;
}

// ------------------------------------------------------------ gabungkan snapshot cloud ke data lokal
function merge(remote, { replace = false } = {}) {
  let changed = 0;
  run('UPDATE sync_ctl SET applying=1');
  db.exec('BEGIN');
  try {
    if (replace) {
      db.exec('DELETE FROM budgets; DELETE FROM transactions WHERE user_id=1; DELETE FROM accounts WHERE user_id=1; DELETE FROM category_rules WHERE user_id=1; DELETE FROM categories WHERE user_id=1; DELETE FROM sync_deleted;');
      changed++;
    }
    const tomb = (t, sid) => one('SELECT mtime FROM sync_deleted WHERE tbl=? AND sid=?', t, sid)?.mtime ?? -1;

    // 1. penghapusan dari perangkat lain
    for (const d of remote.deleted || []) {
      if (!d || !d.sid || ![...TABLES, 'budgets'].includes(d.tbl)) continue;
      if (tomb(d.tbl, d.sid) < d.mtime) run('INSERT OR REPLACE INTO sync_deleted(tbl,sid,mtime) VALUES(?,?,?)', d.tbl, d.sid, d.mtime);
      if (d.tbl === 'budgets') {
        const b = one('SELECT b.category_id, b.mtime FROM budgets b JOIN categories c ON c.id=b.category_id WHERE c.sid=?', d.sid);
        if (b && (b.mtime || 0) <= d.mtime) { run('DELETE FROM budgets WHERE category_id=?', b.category_id); changed++; }
      } else {
        const r = one(`SELECT id, mtime FROM ${d.tbl} WHERE sid=?`, d.sid);
        if (r && (r.mtime || 0) <= d.mtime) { run(`DELETE FROM ${d.tbl} WHERE id=?`, r.id); changed++; }
      }
    }

    // 2. baris baru / yang diubah
    const idOf = (t, sid) => (sid == null ? null : one(`SELECT id FROM ${t} WHERE sid=?`, sid)?.id ?? undefined);
    const natural = {
      categories: (r) => one('SELECT id, sid, mtime FROM categories WHERE user_id=1 AND name=? AND kind=?', r.name, r.kind),
      transactions: (r) => (r.email_id ? one('SELECT id, sid, mtime FROM transactions WHERE email_id=?', r.email_id) : null),
      accounts: () => null,
      // aturan sama (pola + kategori) dibuat di dua perangkat -> satu saja
      category_rules: (r) => one('SELECT r.id, r.sid, r.mtime FROM category_rules r JOIN categories c ON c.id=r.category_id WHERE r.user_id=1 AND lower(r.pattern)=lower(?) AND c.sid=?',
        String(r.pattern || ''), r.category_id),
    };
    const pendingLinks = [];
    for (const t of TABLES) {
      for (const r of remote[t] || []) {
        if (!r || typeof r.sid !== 'string' || !r.sid) continue;
        const rt = Number(r.mtime) || 0;
        if (tomb(t, r.sid) >= rt) continue;   // sudah dihapus setelah perubahan ini
        const vals = {};
        let orphan = false;
        for (const c of cols[t]) {
          if (!(c in r)) continue;
          const ref = FK[t]?.[c];
          if (!ref) { vals[c] = r[c]; continue; }
          if (t === 'accounts') { pendingLinks.push([r.sid, r[c]]); continue; }
          const id = idOf(ref, r[c]);
          if (id === undefined || (id === null && t === 'category_rules')) { if (c === 'account_id' || (c === 'to_account_id' && r[c]) || t === 'category_rules') orphan = true; vals[c] = null; } else vals[c] = id;
        }
        if (orphan) continue;   // akunnya sudah dihapus di perangkat ini
        let loc = one(`SELECT id, sid, mtime FROM ${t} WHERE sid=?`, r.sid);
        if (!loc) {
          const nat = natural[t](r);
          if (nat) {   // baris yang sama dibuat di dua perangkat → satukan ke sid terkecil
            loc = nat;
            const keep = nat.sid < r.sid ? nat.sid : r.sid;
            if (keep !== nat.sid) { run(`UPDATE ${t} SET sid=? WHERE id=?`, keep, nat.id); loc.sid = keep; changed++; }
            if (keep !== r.sid) { if (tomb(t, r.sid) < rt) run('INSERT OR REPLACE INTO sync_deleted(tbl,sid,mtime) VALUES(?,?,?)', t, r.sid, rt); }
          }
        }
        const names = Object.keys(vals);
        if (!loc) {
          try {
            run(`INSERT INTO ${t}(user_id, sid, mtime${names.map((n) => ', ' + n).join('')}) VALUES(1, ?, ?${names.map(() => ', ?').join('')})`,
              r.sid, rt, ...names.map((n) => vals[n]));
            run('DELETE FROM sync_deleted WHERE tbl=? AND sid=?', t, r.sid);
            if (t === 'transactions' && r.email_id) run("INSERT OR IGNORE INTO email_log(email_id,user_id,result) VALUES(?,1,'sync')", r.email_id);
            changed++;
          } catch (e) { console.warn('sync: lewati baris', t, r.sid, e.message); }
        } else if (rt > (loc.mtime || 0)) {
          try {
            run(`UPDATE ${t} SET mtime=?${names.map((n) => `, ${n}=?`).join('')} WHERE id=?`, rt, ...names.map((n) => vals[n]), loc.id);
            changed++;
          } catch (e) { console.warn('sync: lewati ubahan', t, r.sid, e.message); }
        }
      }
    }
    // tautan kartu debit → rekening induk (setelah semua akun ada)
    for (const [sid, linkSid] of pendingLinks) {
      const r = (remote.accounts || []).find((a) => a.sid === sid);
      const loc = one('SELECT id, mtime, linked_account_id FROM accounts WHERE sid=?', sid);
      if (!loc || !r || (loc.mtime || 0) !== (Number(r.mtime) || 0)) continue;   // versi lokal yang menang
      const want = linkSid == null ? null : idOf('accounts', linkSid) ?? null;
      if (loc.linked_account_id !== want) run('UPDATE accounts SET linked_account_id=? WHERE id=?', want, loc.id);
    }

    // 3. budget (kuncinya kategori)
    for (const r of remote.budgets || []) {
      if (!r || !r.sid || !(Number(r.amount) > 0)) continue;
      const rt = Number(r.mtime) || 0;
      if (tomb('budgets', r.sid) >= rt) continue;
      const cat = idOf('categories', r.sid);
      if (cat == null) continue;
      const loc = one('SELECT amount, mtime FROM budgets WHERE category_id=?', cat);
      if (!loc) { run('INSERT INTO budgets(category_id, amount, mtime) VALUES(?,?,?)', cat, Number(r.amount), rt); changed++; }
      else if (rt > (loc.mtime || 0)) { run('UPDATE budgets SET amount=?, mtime=? WHERE category_id=?', Number(r.amount), rt, cat); changed++; }
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    run('UPDATE sync_ctl SET applying=0');
  }
  return changed;
}

module.exports = { setup, exportData, merge, randomSid };
