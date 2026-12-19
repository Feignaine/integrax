-- Teruskan email bank ke Integrax: tiap pengguna punya alamat acak tx-xxxx@integrax.web.id.
-- Email yang masuk ke alamat itu ditampung di inbox sampai perangkat pengguna mengambil & mengubahnya jadi transaksi.
CREATE TABLE IF NOT EXISTS inbox_addr (
  addr TEXT PRIMARY KEY,            -- bagian sebelum @, huruf kecil
  user_id TEXT NOT NULL UNIQUE,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,               -- 'mail' | 'gmail-confirm'
  msg_id TEXT NOT NULL,
  sender TEXT, subject TEXT, text TEXT, html TEXT,
  date INTEGER, received INTEGER NOT NULL,
  UNIQUE (user_id, msg_id)
);
CREATE INDEX IF NOT EXISTS inbox_user ON inbox (user_id, id);
