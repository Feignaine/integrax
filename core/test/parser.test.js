// Tes parser email bank. Jalankan: npm test
const assert = require('node:assert/strict');
const { parseEmail, parseIdr, htmlToText } = require('../src/bankparse');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✖', name, '\n    ', e.message); }
}

console.log('parseIdr');
t('format Indonesia', () => assert.equal(parseIdr('1.250.000,00'), 1250000));
t('format internasional', () => assert.equal(parseIdr('1,250,000.00'), 1250000));
t('tanpa pemisah', () => assert.equal(parseIdr('50000'), 50000));
t('desimal koma', () => assert.equal(parseIdr('50000,50'), 50000.5));
t('ribuan titik', () => assert.equal(parseIdr('25.000'), 25000));

console.log('parseEmail');
t('BCA kartu kredit (HTML tabel)', () => {
  const html = `<table><tr><td>Nomor Kartu</td><td>: 4556-XXXX-XXXX-1234</td></tr>
    <tr><td>Merchant</td><td>: INDOMARET JKT</td></tr><tr><td>Jumlah</td><td>: IDR 125,500.00</td></tr></table>`;
  const r = parseEmail({ sender: 'BCA <bca@bca.co.id>', subject: 'Transaksi Kartu Kredit BCA', text: htmlToText(html) });
  assert.equal(r.isTransaction, true); assert.equal(r.type, 'expense'); assert.equal(r.amount, 125500);
  assert.equal(r.last4, '1234'); assert.equal(r.merchant, 'INDOMARET JKT'); assert.equal(r.category, 'Belanja Harian');
  assert.equal(r.creditCard, true);
});
t('Mandiri transfer keluar', () => {
  const r = parseEmail({ sender: 'noreply.livin@bankmandiri.co.id', subject: 'Transfer Berhasil',
    text: 'Transfer ke rekening lain berhasil\nPenerima: BUDI SANTOSO\nRekening Tujuan: ****5678\nNominal Transfer Rp 2.000.000,00\nBiaya Rp 0' });
  assert.equal(r.type, 'expense'); assert.equal(r.amount, 2000000); assert.equal(r.bank, 'Mandiri'); assert.equal(r.merchant, 'BUDI SANTOSO');
  assert.equal(r.last4, '', 'no. rekening tujuan bukan milik kita');
});
t('Dana masuk (income)', () => {
  const r = parseEmail({ sender: 'notifikasi@jago.com', subject: 'Kamu menerima uang',
    text: 'Kamu menerima Rp 7.500.000 dari PT MAJU JAYA. Saldo kamu sekarang Rp 10.000.000' });
  assert.equal(r.type, 'income'); assert.equal(r.amount, 7500000); assert.equal(r.bank, 'Bank Jago');
});
t('Abaikan nominal saldo, ambil nominal transaksi', () => {
  const r = parseEmail({ sender: 'info@bni.co.id', subject: 'Notifikasi Transaksi',
    text: 'Saldo akhir: Rp 5.000.000\nAnda telah melakukan transaksi pembayaran sebesar Rp 150.000 di PLN PREPAID' });
  assert.equal(r.amount, 150000); assert.equal(r.type, 'expense'); assert.equal(r.category, 'Tagihan & Utilitas');
});
t('Top up e-wallet = income ke e-wallet', () => {
  const r = parseEmail({ sender: 'no-reply@gopay.co.id', subject: 'Top Up berhasil', text: 'Top up berhasil Rp 100.000 ke GoPay kamu' });
  assert.equal(r.type, 'income'); assert.equal(r.bank, 'GoPay');
});
t('Lewati OTP', () => {
  const r = parseEmail({ sender: 'bca@bca.co.id', subject: 'Kode OTP', text: 'Kode OTP anda 123456 untuk transaksi Rp 50.000' });
  assert.equal(r.isTransaction, false);
});
t('Lewati promo tanpa kata kunci transaksi', () => {
  const r = parseEmail({ sender: 'promo@bri.co.id', subject: 'Diskon spesial akhir tahun', text: 'Nikmati diskon hingga Rp 500.000!' });
  assert.equal(r.isTransaction, false);
});
t('Pengirim tak dikenal ditolak', () => {
  const r = parseEmail({ sender: 'x@phishing.com', subject: 'Pembayaran', text: 'Pembayaran Rp 10.000' });
  assert.equal(r.isTransaction, false);
});
t('"kartu kredit" tidak dianggap pemasukan', () => {
  const r = parseEmail({ sender: 'cc@cimbniaga.co.id', subject: 'Notifikasi Kartu Kredit',
    text: 'Transaksi kartu kredit **9876 di TOKOPEDIA sebesar IDR 349.000 berhasil' });
  assert.equal(r.type, 'expense'); assert.equal(r.last4, '9876'); assert.equal(r.category, 'Belanja Online');
});

t('Email bank yang di-forward dikenali', () => {
  const r = parseEmail({ sender: 'saya@kantor.com', subject: 'Fwd: Transaksi Berhasil',
    text: '---------- Forwarded message ---------\nFrom: BRI <notifikasi@bri.co.id>\nPembayaran QRIS sebesar Rp 45.000 di KOPI KENANGAN' });
  assert.equal(r.isTransaction, true); assert.equal(r.bank, 'BRI'); assert.equal(r.bankId, 'bri'); assert.equal(r.amount, 45000);
});

t('Rekening sumber diambil, rekening tujuan diabaikan', () => {
  const r = parseEmail({ sender: 'bca@bca.co.id', subject: 'Transfer',
    text: 'Rekening Tujuan\n****9999\nDari Rekening Anda: xxxx4321\nTransfer dana Rp 100.000' });
  assert.equal(r.last4, '4321');
});
t('Merchant tanpa kata "berhasil"', () => {
  const r = parseEmail({ sender: 'no-reply@gopay.co.id', subject: 'Pembayaran berhasil', text: 'Pembayaran Rp 32.000 di GOFOOD KOPI berhasil' });
  assert.equal(r.merchant, 'GOFOOD KOPI');
});

// ---- teks ditempel tanpa pengirim (versi Android offline)
const paste = (text) => parseEmail({ sender: '', subject: '', text, allowUnknownSender: true });
t('Tempel: bank dikenali dari isi teks', () => {
  const r = paste('Transaksi Debit Rp 87.500,00 di GRAB*FOOD pada 18/12/2026 dengan kartu BCA **1234');
  assert.equal(r.bank, 'BCA'); assert.equal(r.bankId, 'bca'); assert.equal(r.last4, '1234'); assert.equal(r.amount, 87500);
});
t('Tempel: "dana" huruf kecil bukan e-wallet DANA', () => {
  const r = paste('Dana masuk Rp 500.000 ke rekening Mandiri Anda ****7788');
  assert.equal(r.bank, 'Mandiri'); assert.equal(r.type, 'income');
});
t('Tempel: DANA (huruf besar) dikenali', () => {
  assert.equal(paste('DANA: Pembayaran Rp 25.000 ke INDOMARET berhasil').bankId, 'dana');
});
t('Tempel: bank tujuan transfer diabaikan', () => {
  const r = paste('Transfer ke rekening BNI 1234567890 berhasil\nSumber: BRI ****5566\nNominal Rp 1.000.000');
  assert.equal(r.bank, 'BRI');
});
t('Tempel: blu by BCA tidak terbaca sebagai BCA', () => {
  assert.equal(paste('blu: Kamu bayar Rp 15.000 di SHOPEE').bankId, 'blu');
});
t('Email dengan pengirim tak dikenal & tanpa izin tetap ditolak', () => {
  assert.equal(parseEmail({ sender: 'x@phishing.com', subject: '', text: 'BCA: Pembayaran Rp 10.000' }).isTransaction, false);
});

// ---- notifikasi aplikasi bank / e-wallet di HP (judul diawali nama bank dari nama paket aplikasi)
const notif = (subject, text) => parseEmail({ sender: '', subject, text, allowUnknownSender: true });
t('Notif GoPay: merchant tanpa "pakai GoPay"', () => {
  const r = notif('GoPay: Pembayaran berhasil', 'Kamu bayar Rp25.000 ke Kopi Kenangan pakai GoPay.');
  assert.equal(r.type, 'expense'); assert.equal(r.amount, 25000); assert.equal(r.bank, 'GoPay'); assert.equal(r.merchant, 'Kopi Kenangan');
});
t('Notif BRImo: "Transfer Rp ... ke ..."', () => {
  const r = notif('BRI: Transaksi Berhasil', 'Transfer Rp 150.000 ke SITI AMINAH berhasil');
  assert.equal(r.type, 'expense'); assert.equal(r.amount, 150000); assert.equal(r.merchant, 'SITI AMINAH');
});
t('Notif BCA m-Transfer & DANA terima uang', () => {
  assert.equal(notif('BCA: m-Transfer', 'm-Transfer BERHASIL ke 1234567890 BUDI Rp 50.000,00').type, 'expense');
  const d = notif('DANA: Kamu menerima uang', 'Kamu menerima Rp100.000 dari BUDI SANTOSO');
  assert.equal(d.type, 'income'); assert.equal(d.bank, 'DANA');
});
t('Notif promo e-wallet dilewati', () => {
  assert.equal(notif('ShopeePay: Promo', 'Diskon s.d. Rp50.000 untuk belanja hari ini! Cek sekarang').isTransaction, false);
});

console.log(`\n${pass} lulus, ${fail} gagal`);
process.exit(fail ? 1 : 0);
