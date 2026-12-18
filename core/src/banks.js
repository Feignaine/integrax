// Katalog bank & e-wallet Indonesia.
// id      : kunci unik (dipakai untuk file logo public/logos/<id>.png)
// kind    : konvensional | digital | ewallet
// domain  : domain situs resmi (sumber logo)
// email   : domain pengirim email notifikasi transaksi
// color   : warna brand (fallback jika logo tidak ada)
const BANKS = [
  // ---------------------------------------------------------------- konvensional
  { id: 'bca', name: 'BCA', kind: 'konvensional', domain: 'bca.co.id', email: ['bca.co.id', 'klikbca.com'], color: '#005baa' },
  { id: 'mandiri', name: 'Mandiri', kind: 'konvensional', domain: 'bankmandiri.co.id', email: ['bankmandiri.co.id'], color: '#003d79' },
  { id: 'bni', name: 'BNI', kind: 'konvensional', domain: 'bni.co.id', email: ['bni.co.id'], color: '#f15a23' },
  { id: 'bri', name: 'BRI', kind: 'konvensional', domain: 'bri.co.id', email: ['bri.co.id'], color: '#00529c' },
  { id: 'btn', name: 'BTN', kind: 'konvensional', domain: 'btn.co.id', email: ['btn.co.id'], color: '#1b4f9c' },
  { id: 'bsi', name: 'BSI', kind: 'konvensional', domain: 'bankbsi.co.id', email: ['bankbsi.co.id'], color: '#00a39d' },
  { id: 'cimb', name: 'CIMB Niaga', kind: 'konvensional', domain: 'cimbniaga.co.id', logoAlt: ['cimb.com', 'octo.cimbniaga.co.id'], email: ['cimbniaga.co.id', 'cimbniaga.com'], color: '#c8102e' },
  { id: 'permata', name: 'Permata', kind: 'konvensional', domain: 'permatabank.com', email: ['permatabank.co.id', 'permatabank.com'], color: '#00843d' },
  { id: 'danamon', name: 'Danamon', kind: 'konvensional', domain: 'danamon.co.id', email: ['danamon.co.id'], color: '#f39200' },
  { id: 'ocbc', name: 'OCBC', kind: 'konvensional', domain: 'ocbc.id', email: ['ocbc.id', 'ocbcnisp.com'], color: '#e3001b' },
  { id: 'maybank', name: 'Maybank', kind: 'konvensional', domain: 'maybank.co.id', email: ['maybank.co.id'], color: '#d4a017' },
  { id: 'panin', name: 'Panin', kind: 'konvensional', domain: 'panin.co.id', email: ['panin.co.id'], color: '#003a70' },
  { id: 'uob', name: 'UOB', kind: 'konvensional', domain: 'uob.co.id', logoAlt: ['uob.com.sg', 'uobgroup.com'], email: ['uob.co.id'], color: '#005eb8' },
  { id: 'hsbc', name: 'HSBC', kind: 'konvensional', domain: 'hsbc.co.id', email: ['hsbc.co.id'], color: '#db0011' },
  { id: 'citi', name: 'Citibank', kind: 'konvensional', domain: 'citibank.co.id', logoAlt: ['citi.com', 'citigroup.com'], email: ['citibank.co.id'], color: '#003b70' },
  { id: 'dbs', name: 'DBS', kind: 'konvensional', domain: 'dbs.id', email: ['dbs.com', 'dbs.id'], color: '#e60012' },
  { id: 'mega', name: 'Bank Mega', kind: 'konvensional', domain: 'bankmega.com', email: ['bankmega.com'], color: '#f8a01b' },
  { id: 'sinarmas', name: 'Bank Sinarmas', kind: 'konvensional', domain: 'banksinarmas.com', email: ['banksinarmas.com'], color: '#e31e24' },
  { id: 'kbbank', name: 'KB Bank', kind: 'konvensional', domain: 'kbbank.co.id', email: ['kbbank.co.id', 'kbbukopin.com'], color: '#ffb900' },
  { id: 'muamalat', name: 'Muamalat', kind: 'konvensional', domain: 'bankmuamalat.co.id', logoAlt: ['muamalatbank.com'], email: ['bankmuamalat.co.id'], color: '#5c2d91' },
  { id: 'btpn', name: 'SMBC Indonesia', kind: 'konvensional', domain: 'smbci.com', logoAlt: ['smbc.co.jp', 'btpn.com'], email: ['smbci.com', 'btpn.com'], color: '#00a650' },
  { id: 'bankdki', name: 'Bank DKI', kind: 'konvensional', domain: 'bankdki.co.id', email: ['bankdki.co.id'], color: '#ee3124' },
  { id: 'bjb', name: 'bank bjb', kind: 'konvensional', domain: 'bankbjb.co.id', email: ['bankbjb.co.id'], color: '#00599c' },
  { id: 'jatim', name: 'Bank Jatim', kind: 'konvensional', domain: 'bankjatim.co.id', logoAlt: ['www.bankjatim.co.id'], email: ['bankjatim.co.id'], color: '#e31e24' },
  { id: 'jateng', name: 'Bank Jateng', kind: 'konvensional', domain: 'bankjateng.co.id', logoAlt: ['bankjateng.id'], email: ['bankjateng.co.id'], color: '#00a0e3' },
  // ---------------------------------------------------------------- digital
  { id: 'jago', name: 'Bank Jago', kind: 'digital', domain: 'jago.com', email: ['jago.com'], color: '#ffb81c' },
  { id: 'jenius', name: 'Jenius', kind: 'digital', domain: 'jenius.com', email: ['jenius.com'], color: '#00b1e7' },
  { id: 'blu', name: 'blu by BCA Digital', kind: 'digital', domain: 'blubybcadigital.id', logoAlt: ['bcadigital.co.id', 'blubca.id'], email: ['bcadigital.co.id', 'blubybcadigital.id'], color: '#00a5df' },
  { id: 'seabank', name: 'SeaBank', kind: 'digital', domain: 'seabank.co.id', email: ['seabank.co.id'], color: '#ee4d2d' },
  { id: 'allo', name: 'Allo Bank', kind: 'digital', domain: 'allobank.com', logoAlt: ['allobank.co.id'], email: ['allobank.com'], color: '#e6007e' },
  { id: 'neo', name: 'Bank Neo Commerce', kind: 'digital', domain: 'bankneocommerce.co.id', logoAlt: ['neobank.co.id', 'bnc.id'], email: ['bankneocommerce.co.id'], color: '#f9c80e' },
  { id: 'superbank', name: 'Superbank', kind: 'digital', domain: 'superbank.id', email: ['superbank.id'], color: '#5b2be0' },
  { id: 'krom', name: 'Krom Bank', kind: 'digital', domain: 'krom.id', email: ['krom.id'], color: '#00c389' },
  { id: 'hibank', name: 'Hibank', kind: 'digital', domain: 'hibank.co.id', email: ['hibank.co.id'], color: '#e4007f' },
  { id: 'raya', name: 'Bank Raya', kind: 'digital', domain: 'bankraya.co.id', email: ['bankraya.co.id'], color: '#00a1e4' },
  { id: 'linebank', name: 'LINE Bank', kind: 'digital', domain: 'linebank.co.id', email: ['linebank.co.id'], color: '#06c755' },
  { id: 'motion', name: 'MotionBank', kind: 'digital', domain: 'motionbank.id', logoAlt: ['mncbank.co.id'], email: ['motionbank.id'], color: '#0b3b8c' },
  { id: 'tmrw', name: 'TMRW by UOB', kind: 'digital', domain: 'tmrwbyuob.com', email: ['tmrwbyuob.com'], color: '#3b3b98' },
  { id: 'aladin', name: 'Bank Aladin Syariah', kind: 'digital', domain: 'aladinbank.id', logoAlt: ['aladinbank.co.id'], email: ['aladinbank.id'], color: '#1db497' },
  { id: 'amar', name: 'Amar Bank', kind: 'digital', domain: 'amarbank.co.id', logoAlt: ['amarbank.com', 'tunaiku.com'], email: ['amarbank.co.id'], color: '#e8a400' },
  // ---------------------------------------------------------------- e-wallet
  { id: 'gopay', name: 'GoPay', kind: 'ewallet', domain: 'gopay.co.id', email: ['gojek.com', 'gopay.co.id'], color: '#00aed6' },
  { id: 'ovo', name: 'OVO', kind: 'ewallet', domain: 'ovo.id', logoAlt: ['ovo.co.id'], email: ['ovo.id'], color: '#4c3494' },
  { id: 'dana', name: 'DANA', kind: 'ewallet', domain: 'dana.id', email: ['dana.id'], color: '#118eea' },
  { id: 'shopeepay', name: 'ShopeePay', kind: 'ewallet', domain: 'shopeepay.co.id', email: ['shopeepay.co.id'], color: '#ee4d2d' },
  { id: 'linkaja', name: 'LinkAja', kind: 'ewallet', domain: 'linkaja.id', logoAlt: ['linkaja.co.id'], email: ['linkaja.id'], color: '#e82127' },
  { id: 'isaku', name: 'i.saku', kind: 'ewallet', domain: 'isaku.co.id', email: ['isaku.co.id'], color: '#d71920' },
  { id: 'astrapay', name: 'AstraPay', kind: 'ewallet', domain: 'astrapay.com', email: ['astrapay.com'], color: '#0054a6' },
];

const byId = new Map(BANKS.map((b) => [b.id, b]));
module.exports = { BANKS, byId };
