<p align="center">
  <img src="core/public/logo.svg" width="110" alt="Logo Integrax">
</p>

<h1 align="center">Integrax</h1>
<p align="center"><b>Pencatat pemasukan, pengeluaran & cashflow untuk Android & iPhone, dengan pembaca notifikasi bank.</b><br>
100% offline: semua data tersimpan di HP-mu, tanpa akun, tanpa server, tanpa iklan.</p>

<p align="center">
  <a href="https://feignaine.github.io/integrax-android/"><b>⬇️ Halaman download</b></a> ·
  <a href="https://feignaine.github.io/integrax-android/app/"><b>📱 Versi iPhone (web)</b></a>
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
- **Backup**:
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

**iPhone / iPad:** buka **[feignaine.github.io/integrax-android/app](https://feignaine.github.io/integrax-android/app/)**
di Safari, lalu **Bagikan → Tambahkan ke Layar Utama**. Setelah dibuka sekali, aplikasinya jalan tanpa internet.
Bedanya dengan Android: notifikasi bank dimasukkan lewat salin–tempel (tidak ada menu "Bagikan → Integrax"),
dan tidak ada backup otomatis harian, jadi rutin **Backup** manual dari Pengaturan.

## Privasi

- Tidak ada login, akun, analitik, atau iklan. Data keuangan **tidak pernah dikirim ke mana pun**. Semua
  pengolahan (termasuk pembacaan notifikasi) terjadi di HP.
- Izin yang diminta: tidak ada izin khusus. Integrax tidak membaca SMS / notifikasi secara otomatis; kamu
  sendiri yang menempel atau membagikan teksnya.
- Data ikut terhapus jika aplikasi di-uninstall, jadi **simpan backup** secara berkala.

## Untuk pengembang

Aplikasi web (vanilla JS) dibungkus [Capacitor](https://capacitorjs.com). "Server" aplikasi (`core/server.js`, Express)
berjalan **di dalam aplikasi**:
- Pemanggilan `fetch('/api/...')` dicegat dan dilayani lokal.
- SQLite-nya [sql.js](https://sql.js.org) (WebAssembly), disimpan di IndexedDB.

```
core/            tampilan (public/), logika & parser notifikasi bank (src/), tes parser
src/entry.js     server lokal di dalam aplikasi, penyimpanan, backup, bagikan → Integrax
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
```

Kebutuhan build:
- Node 22+
- JDK 21
- Android SDK (platform android-37 + build-tools), di `%LOCALAPPDATA%\Android\Sdk` atau `ANDROID_HOME`

APK rilis ditandatangani memakai `keystore/keystore.properties`, yang **tidak** ikut di repo.
Buat milikmu sendiri dengan `keytool`, atau build tanpa tanda tangan.
