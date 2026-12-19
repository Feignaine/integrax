<p align="center">
  <img src="core/public/logo.svg" width="110" alt="Logo Integrax">
</p>

<h1 align="center">Integrax</h1>
<p align="center"><b>Pencatat pemasukan, pengeluaran & cashflow untuk Android, iPhone, Windows, Mac & Linux, dengan pembaca notifikasi bank.</b><br>
Jalan tanpa internet, tanpa iklan. Sinkron antar perangkat opsional: cukup masuk dengan email.</p>

<p align="center">
  <a href="https://integrax.web.id/"><b>🌐 Website & download</b></a> ·
  <a href="https://integrax.web.id/app/"><b>📱 Versi web / iPhone</b></a> ·
  <a href="../../releases/latest"><b>⬇️ Semua file rilis</b></a>
</p>

---

## Fitur

- **Catat dari notifikasi bank.** Salin teks SMS / email / notifikasi m-banking lalu tekan **Tempel**, atau dari
  aplikasi lain pilih **Bagikan → Integrax**. Hasilnya otomatis terbaca dan ditampilkan dulu sebelum disimpan:
  - nominal, pemasukan atau pengeluaran
  - bank / e-wallet dan 4 digit kartu / rekening
  - merchant dan kategori (belajar dari pilihanmu)
  - Bank tujuan transfer, saldo, OTP, dan promo diabaikan.
- **47 bank & e-wallet berlogo**:
  - Konvensional: BCA, Mandiri, BNI, BRI, BSI, CIMB, …
  - Digital: Jago, Jenius, blu, SeaBank, Superbank, …
  - E-wallet: GoPay, OVO, DANA, ShopeePay, …
- **Akun & kartu**: rekening, kartu debit (saldo ikut rekening tautannya), e-wallet, tunai, dan **kartu kredit**
  (limit, tagihan berjalan, tanggal cetak & jatuh tempo).
- **Transaksi**: pemasukan, pengeluaran, transfer antar-akun (termasuk bayar tagihan CC), filter & pencarian.
- **Budget bulanan per kategori** dengan progress bar dan peringatan saat mendekati / melebihi budget.
- **Dashboard**: kekayaan bersih, ringkasan bulanan, grafik cashflow 6 bulan, pengeluaran per kategori.
- **Sinkronisasi & backup cloud** (opsional): masuk dengan email + kode 6 digit, lalu data otomatis sama di semua
  perangkat. Tetap bisa dipakai offline; perubahan digabung per baris saat online lagi.
- **Impor mutasi & e-statement**: file mutasi CSV / Excel (.xlsx), e-statement PDF (juga yang dikunci password),
  screenshot mutasi (OCR), atau tempel banyak transaksi sekaligus. Ada pratinjau, dan transaksi yang sudah tercatat
  (dari email / impor sebelumnya) tidak dicatat dua kali. Semua dibaca di perangkat.
- **Catat dari notifikasi HP** (Android, opsional): notifikasi transaksi aplikasi bank / e-wallet & SMS bank otomatis
  jadi transaksi setelah kamu mengaktifkan akses notifikasi.
- **Teruskan email bank ke Integrax** (butuh sinkronisasi): tiap akun punya alamat pribadi `tx-…@integrax.web.id`.
  Pasang filter penerusan di Gmail sekali saja, lalu email notifikasi bank otomatis jadi transaksi di semua perangkat.
- **Transfer antar rekening sendiri** terdeteksi otomatis (top-up e-wallet, bayar kartu kredit, pindah dana): gabungkan
  pasangan keluar–masuk jadi satu transfer, selisih kecil dicatat sebagai biaya admin.
- **Aturan kategori**: mis. merchant mengandung "GRAB" → Transportasi. Berlaku untuk email, notifikasi, dan impor.
- **Langganan & tagihan rutin** terdeteksi dari pola bulanan, lengkap dengan total per bulan.
- **Pengingat**: jatuh tempo kartu kredit, budget hampir habis, tagihan rutin. Muncul di Beranda, juga sebagai
  notifikasi di Android & PC.
- **Laporan bulanan & tahunan**: perbandingan dengan bulan lalu, per kategori, merchant terbesar, pengeluaran harian.
  Bisa disimpan sebagai PDF / dicetak (Android: dibagikan sebagai file).
- **Cocokkan saldo** dengan m-banking, dan cek saldo akhir mutasi saat impor.
- **Kunci aplikasi** dengan PIN (dan sidik jari / wajah di Android).
- **Backup**:
  - riwayat cloud harian 14 hari terakhir (bila sinkron aktif): kembalikan data ke hari sebelumnya
  - otomatis harian di HP (7 hari terakhir)
  - **Backup sekarang** ke Google Drive / WhatsApp dan **Pulihkan dari file** (juga untuk pindah HP)
  - export CSV untuk Excel
- Mode gelap mengikuti sistem.

## Pasang

1. Buka halaman **[Releases](../../releases/latest)** dari HP, lalu unduh `Integrax-x.y.apk`.
2. Buka file tersebut. Izinkan **"Instal aplikasi tidak dikenal"** untuk browser / pengelola file, lalu pilih **Instal**.
3. Kalau muncul peringatan Play Protect, pilih **Detail lainnya → Tetap instal**. Ini wajar untuk aplikasi di luar
   Play Store.

Kebutuhan: Android 8.0 atau lebih baru.

**iPhone / iPad:** buka **[integrax.web.id/app](https://integrax.web.id/app/)**
di Safari, lalu **Bagikan → Tambahkan ke Layar Utama**. Setelah dibuka sekali, aplikasinya jalan tanpa internet.
Bedanya dengan Android: notifikasi bank dimasukkan lewat salin–tempel (tidak ada menu "Bagikan → Integrax"),
dan tidak ada backup otomatis harian, jadi rutin **Backup** manual dari Pengaturan.

**Windows / Mac / Linux:** unduh dari [Releases](../../releases/latest): `Integrax-Setup.exe`, `Integrax-Mac.dmg`
(Apple Silicon & Intel), `Integrax-Linux.AppImage` atau `Integrax-Linux.deb`. Aplikasi belum bertanda tangan resmi:
di Windows pilih **Info selengkapnya → Tetap jalankan**; di Mac buka **Pengaturan Sistem → Privasi & Keamanan → Tetap Buka**.

## Privasi

- Tanpa analitik dan iklan. Tanpa sinkronisasi, data keuangan **tidak pernah dikirim ke mana pun**. Semua
  pengolahan (termasuk pembacaan notifikasi) terjadi di perangkat.
- Kalau kamu menyalakan sinkronisasi, salinan data dikirim lewat HTTPS ke server Integrax (Cloudflare) supaya bisa
  dibuka di perangkat lain. Data cloud bisa dihapus kapan saja dari **Pengaturan**.
- Email yang kamu teruskan ke alamat `tx-…` disimpan sementara di server (maks. 30 hari) hanya sampai perangkatmu
  mengambilnya, lalu langsung dihapus. Pembacaan isinya tetap terjadi di perangkat.
- Izin yang diminta: tidak ada izin khusus saat dipasang. Membaca notifikasi bank hanya aktif kalau kamu sendiri
  menyalakan "akses notifikasi" untuk Integrax; yang dibaca hanya notifikasi aplikasi bank / e-wallet & SMS bank berisi
  nominal, diproses di HP saja.
- PIN kunci aplikasi disimpan sebagai hash di perangkat saja dan tidak ikut sinkron. Kunci ini mencegah orang lain
  membuka aplikasi, tapi data di perangkat tidak dienkripsi.
- Data ikut terhapus jika aplikasi di-uninstall, jadi **simpan backup** secara berkala.

## Untuk pengembang

Aplikasi web (vanilla JS) dibungkus [Capacitor](https://capacitorjs.com). "Server" aplikasi (`core/server.js`, Express)
berjalan **di dalam aplikasi**:
- Pemanggilan `fetch('/api/...')` dicegat dan dilayani lokal.
- SQLite-nya [sql.js](https://sql.js.org) (WebAssembly), disimpan di IndexedDB.

```
core/            tampilan (public/), logika & parser notifikasi bank (src/), tes parser
src/entry.js     server lokal di dalam aplikasi, penyimpanan, backup, bagikan → Integrax
src/sync.js      mesin sinkron (sid/mtime lewat trigger SQLite, gabung per baris)
src/cloud.js     masuk email + sinkron otomatis ke sync-server
sync-server/     Cloudflare Worker + D1 untuk akun & simpanan cloud
desktop/         aplikasi PC (Electron); dibuild otomatis oleh GitHub Actions
src/shims/       pengganti modul Node (express, node:sqlite, fs, crypto) untuk Android
build-web.js     versi web offline (PWA): manifest + service worker
docs/            halaman download + docs/app (hasil npm run web) untuk GitHub Pages
android/         proyek Android (ikon adaptif, plugin ShareIn untuk menu Bagikan)
```

Build:

```bash
npm ci
npm test            # tes parser notifikasi bank
npm run apk         # -> dist/Integrax-<versi>.apk
npm run web         # -> docs/app (versi web/iPhone, ditayangkan GitHub Pages)
cd desktop && npm ci && npm run dist   # aplikasi PC untuk OS yang sedang dipakai
```

Kebutuhan build:
- Node 22+
- JDK 21
- Android SDK (platform android-37 + build-tools), di `%LOCALAPPDATA%\Android\Sdk` atau `ANDROID_HOME`

APK rilis ditandatangani memakai `keystore/keystore.properties`, yang **tidak** ikut di repo.
Buat milikmu sendiri dengan `keytool`, atau build tanpa tanda tangan.
