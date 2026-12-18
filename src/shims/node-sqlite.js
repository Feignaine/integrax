// Pengganti `node:sqlite` (DatabaseSync) di atas sql.js (SQLite WebAssembly) agar src/db.js bisa dipakai apa adanya.
// Database utama disiapkan dulu oleh entry.js (globalThis.__INTEGRAX_SQL & __INTEGRAX_BYTES).
const clean = (p) => p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));

class StatementSync {
  constructor(owner, sql) { this.owner = owner; this.sql = sql; }
  _with(fn) {
    const s = this.owner.raw.prepare(this.sql);
    try { return fn(s); } finally { s.free(); }
  }
  run(...p) {
    const raw = this.owner.raw;
    this._with((s) => { s.bind(clean(p)); s.step(); });
    const changes = raw.getRowsModified();
    const id = raw.exec('SELECT last_insert_rowid() AS id')[0]?.values?.[0]?.[0] ?? 0;
    this.owner.dirty = true;
    return { changes, lastInsertRowid: id };
  }
  get(...p) {
    return this._with((s) => { s.bind(clean(p)); return s.step() ? s.getAsObject() : undefined; });
  }
  all(...p) {
    return this._with((s) => { s.bind(clean(p)); const out = []; while (s.step()) out.push(s.getAsObject()); return out; });
  }
}

class DatabaseSync {
  constructor() {
    const SQL = globalThis.__INTEGRAX_SQL;
    if (!SQL) throw new Error('sql.js belum siap');
    this.raw = new SQL.Database(globalThis.__INTEGRAX_BYTES || undefined);
    this.dirty = false;
    globalThis.__INTEGRAX_DB = this;
  }
  exec(sql) { this.raw.exec(sql); if (!/^\s*(PRAGMA|SELECT)/i.test(sql)) this.dirty = true; }
  prepare(sql) { return new StatementSync(this, sql); }
  close() { this.raw.close(); }
  /** Salinan biner database (untuk disimpan / backup). export() sql.js me-reset PRAGMA, jadi dipasang lagi. */
  bytes() {
    const b = this.raw.export();
    this.raw.exec('PRAGMA foreign_keys=ON');
    return b;
  }
}

module.exports = { DatabaseSync, StatementSync };
