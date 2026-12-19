-- Integrax Sync: pengguna (email), kode masuk, sesi per perangkat, dan satu simpanan data (snapshot) per pengguna.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created INTEGER NOT NULL
);
CREATE TABLE codes (
  email TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  expires INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE code_log (key TEXT NOT NULL, created INTEGER NOT NULL);
CREATE INDEX code_log_key ON code_log (key, created);
CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL,
  used INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE TABLE snapshots (
  user_id TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  epoch TEXT NOT NULL,
  data BLOB NOT NULL,
  size INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  device TEXT NOT NULL DEFAULT ''
);
