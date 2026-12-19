-- Riwayat backup harian: salinan data sebelum ditimpa untuk pertama kali tiap hari (WIB), disimpan 14 hari.
CREATE TABLE snapshot_history (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,
  data BLOB NOT NULL,
  size INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  device TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, day)
);
