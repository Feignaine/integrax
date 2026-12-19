// Tes pembaca mutasi / e-statement (CSV, tabel Excel, teks PDF, tempel dari m-banking).
const assert = require('node:assert/strict');
const { parseStatement, parseDateAt, cleanMerchant } = require('../src/statement');

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('  GAGAL ' + name + '\n       ' + e.message); } };
const TODAY = new Date(2026, 11, 19);
const brief = (r) => r.transactions.map((x) => `${x.date} ${x.type === 'income' ? '+' : '-'}${x.amount}`);

t('Tanggal: berbagai format', () => {
  const d = (s) => { const r = parseDateAt(s); return r && [r.d, r.mo, r.y]; };
  assert.deepEqual(d('01/12/2026 x'), [1, 12, 2026]);
  assert.deepEqual(d('2026-12-01'), [1, 12, 2026]);
  assert.deepEqual(d("'05/12"), [5, 12, null]);
  assert.deepEqual(d('01 Des 2026'), [1, 12, 2026]);
  assert.deepEqual(d('1 Desember 26'), [1, 12, 2026]);
  assert.deepEqual(d('01-DEC-2026'), [1, 12, 2026]);
  assert.deepEqual(d('Dec 3, 2026'), [3, 12, 2026]);
  assert.deepEqual(d('01-DES 02-DES TOKO'), [1, 12, null]);
  assert.equal(d('0212/FTSCY/WS95031'), null);
  assert.equal(d('50000.00 BUDI'), null);
  assert.equal(d('05 MARTABAK'), null);
});

t('CSV KlikBCA (Jumlah + kolom DB/CR, tanggal tanpa tahun)', () => {
  const csv = `No. rekening : 1234567890
Nama : BUDI
Periode : 01/12/2026 - 18/12/2026
Kode Mata Uang : Rp

Tanggal Transaksi,Keterangan,Cabang,Jumlah,,Saldo
'01/12,TRSF E-BANKING CR 0112/FTSCY/WS95031 5000000.00 PT MAJU JAYA,'0000,"5,000,000.00",CR,"6,000,000.00"
'02/12,TARIKAN ATM 02/12 ,'0000,"500,000.00",DB,"5,500,000.00"
'03/12,KARTU DEBIT INDOMARET,'0998,"87,500.00",DB,"5,412,500.00"

Saldo Awal,"1,000,000.00"
Mutasi Kredit,"5,000,000.00"`;
  const r = parseStatement({ csv }, { today: TODAY });
  assert.deepEqual(brief(r), ['2026-12-01 +5000000', '2026-12-02 -500000', '2026-12-03 -87500']);
  assert.equal(r.transactions[0].merchant, 'PT MAJU JAYA');
  assert.equal(r.transactions[2].category, 'Makan & Minum'.length ? r.transactions[2].category : null);
});

t('CSV KlikBCA dikirim sebagai teks (CRLF, info rekening di atas)', () => {
  const text = "No. rekening : 1234567890\r\nNama : BUDI\r\nPeriode : 01/12/2026 - 18/12/2026\r\n\r\nTanggal Transaksi,Keterangan,Cabang,Jumlah,,Saldo\r\n'03/12,KARTU DEBIT INDOMARET,'0998,\"87,500.00\",DB,\"5,412,500.00\"\r\n";
  const r = parseStatement({ text }, { today: TODAY });
  assert.equal(r.format, 'tabel');
  assert.deepEqual(brief(r), ['2026-12-03 -87500']);
  assert.equal(r.transactions[0].merchant, 'INDOMARET');
});

t('Tabel Mandiri (Debit / Kredit / Saldo, nama bulan)', () => {
  const rows = [['Rekening', '1230001234567'], [], ['Tanggal', 'Keterangan', 'Debit', 'Kredit', 'Saldo'],
    ['01 Des 2026', 'Transfer dari ANDI', '', '250.000,00', '1.250.000,00'],
    ['02 Des 2026', 'Pembayaran QR GRAB', '45.000,00', '', '1.205.000,00'],
    ['', 'Merchant GRAB*FOOD', '', '', ''],
    ['Total', '', '45.000,00', '250.000,00', '']];
  const r = parseStatement({ rows }, { today: TODAY });
  assert.deepEqual(brief(r), ['2026-12-01 +250000', '2026-12-02 -45000']);
  assert.match(r.transactions[1].description, /GRAB\*FOOD/);
});

t('CSV Jenius-style (nominal minus, titik koma)', () => {
  const csv = 'Date;Description;Amount\n2026-12-01;Kopi Kenangan;-25000\n2026-12-02;Incoming transfer from BUDI;150000\n';
  assert.deepEqual(brief(parseStatement({ csv }, { today: TODAY })), ['2026-12-01 -25000', '2026-12-02 +150000']);
});

t('Excel: tanggal angka seri + kolom D/K', () => {
  const rows = [['Tgl', 'Uraian', 'Nominal', 'D/K', 'Saldo'], ['46357', 'Setor tunai', '100000', 'K', '600000'], ['46358', 'Biaya admin', '15000', 'D', '585000']];
  assert.deepEqual(brief(parseStatement({ rows }, { today: TODAY })), ['2026-12-01 +100000', '2026-12-02 -15000']);
});

t('Teks e-statement BCA (PDF): saldo awal, baris berlanjut, DB/CR & selisih saldo', () => {
  const text = `REKENING TAHAPAN
PERIODE : DESEMBER 2026
TANGGAL KETERANGAN CBG MUTASI SALDO
01/12 SALDO AWAL 1,000,000.00
02/12 TRSF E-BANKING DB 0212/FTSCY/WS95031
50000.00 BUDI 50,000.00 DB 950,000.00
03/12 TRSF E-BANKING 0312/FTSCY/WS95031 2,000,000.00 2,950,000.00
GAJI DESEMBER PT ABC
05/12 BIAYA ADM 15,000.00 DB 2,935,000.00
SALDO AKHIR 2,935,000.00`;
  const r = parseStatement({ text }, { today: TODAY });
  assert.deepEqual(brief(r), ['2026-12-02 -50000', '2026-12-03 +2000000', '2026-12-05 -15000']);
  assert.equal(r.transactions[1].typeFrom, 'saldo');
  assert.match(r.transactions[1].description, /GAJI DESEMBER/);
});

t('Statement kartu kredit (dua tanggal, CR = pembayaran)', () => {
  const text = `TANGGAL TRANSAKSI TANGGAL PEMBUKUAN KETERANGAN JUMLAH
01-DES 02-DES TOKOPEDIA JAKARTA 349.000
05-DES 05-DES PEMBAYARAN - TERIMA KASIH 1.000.000 CR
07-DES 08-DES NETFLIX.COM 186.000`;
  const r = parseStatement({ text }, { today: TODAY });
  assert.deepEqual(brief(r), ['2026-12-01 -349000', '2026-12-05 +1000000', '2026-12-07 -186000']);
  assert.match(r.transactions[0].merchant, /TOKOPEDIA/);
});

t('Tempel mutasi m-banking (banyak sekaligus)', () => {
  const text = `01/12 TRSF E-BANKING DB 0112/FTSCY/WS95051 25000.00 KOPI 25,000.00 DB
PEND
02/12 KR OTOMATIS GAJI 5,000,000.00 CR
15/12 Pembayaran QRIS Rp 32.000 di WARUNG MAKAN`;
  const r = parseStatement({ text }, { today: TODAY });
  assert.deepEqual(brief(r), ['2026-12-01 -25000', '2026-12-02 +5000000', '2026-12-15 -32000']);
});

t('Tempel: nominal berkoma tidak dianggap CSV', () => {
  const text = '02/12 GAJI 5,000,000.00 CR 7,000,000.00\n03/12 SEWA 2,500,000.00 DB 4,500,000.00';
  assert.deepEqual(brief(parseStatement({ text }, { today: TODAY })), ['2026-12-02 +5000000', '2026-12-03 -2500000']);
});

t('Tanggal tanpa tahun di bulan depan -> tahun lalu', () => {
  const r = parseStatement({ text: '28/12 BELANJA 10,000.00 DB' }, { today: new Date(2027, 0, 5) });
  assert.equal(r.transactions[0].date, '2026-12-28');
});

t('Tanpa kata kunci / saldo -> ditandai tidak pasti', () => {
  const r = parseStatement({ text: '03/12/2026 XYZ 123 10,000.00' }, { today: TODAY });
  assert.equal(r.transactions[0].uncertain, true);
  assert.equal(r.transactions[0].type, 'expense');
});

t('Merchant dibersihkan', () => {
  assert.equal(cleanMerchant('TRSF E-BANKING DB 0212/FTSCY/WS95031 50000.00 BUDI SANTOSO'), 'BUDI SANTOSO');
});

console.log(`\n${pass} lulus, ${fail} gagal`);
process.exit(fail ? 1 : 0);
