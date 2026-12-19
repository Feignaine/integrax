// Parser notifikasi email bank & e-wallet Indonesia.
// Heuristik, tidak terikat satu template: deteksi pengirim -> nominal -> arah (masuk/keluar)
// -> 4 digit kartu/rekening -> merchant/penerima -> tebak kategori.

const CATALOG = require('./banks').BANKS;
const BANKS = CATALOG.map((b) => [b.name, b.email, b.kind === 'ewallet', b.id]);
const ALL_DOMAINS = BANKS.flatMap(([, ds]) => ds);

const SKIP_RE = /\b(otp|kode verifikasi|one[- ]time password|kode rahasia|e-?statement|lembar tagihan|billing statement|ubah password|reset password|login baru|new login|perangkat baru|aktivasi)\b/i;

const INCOME_RE = /transfer masuk|dana masuk|uang masuk|saldo masuk|kamu menerima|anda menerima|telah menerima|menerima (dana|transfer|uang|pembayaran)|diterima dari|incoming (transfer|fund)|you('ve| have)? received|money received|refund|pengembalian dana|cashback|\bbunga\b|\binterest\b|\bcredited\b|\bkredit\b|\bcr\b/gi;

const EXPENSE_RE = /pembayaran|pembelian|transfer keluar|transfer ke|transfer dana|kirim uang|dana keluar|uang keluar|tarik tunai|penarikan|\bdebit(ed)?\b|\bdb\b|payment|purchase|transaksi (kartu|debit|qris|belanja)|qris|telah melakukan transaksi|berhasil (dibayar|membayar)|biaya admin|autodebe?t|auto ?debit|outgoing|withdraw|you('ve| have)? (paid|spent)|top ?up|m-?transfer|transfer\b[^\n]{0,40}?\bke\b|kirim\b[^\n]{0,30}?\bke\b/gi;

const AMOUNT_RE = /(?:Rp\.?|IDR)\s*([0-9][0-9.,]*)/gi;
const AMOUNT_LABEL_RE = /(jumlah|nominal|total(?: transaksi| pembayaran| bayar)?|amount|sebesar|senilai|nilai(?: transaksi)?|transaction amount)\W{0,25}(?:Rp\.?|IDR)\s*([0-9][0-9.,]*)/i;
const BALANCE_CTX_RE = /(saldo|balance|limit|tersedia|available|sisa)\W{0,30}$/i;

const LAST4_RES = [
  /(?:\*{2,}|x{2,}|•{2,})[\s-]?(\d{3,4})\b/i,
  /(?:no\.?|nomor|number)\s*(?:kartu|rekening|rek\.?|card|account)\s*[:\-]?\s*[\dxX*•\s-]*?(\d{4})\b/i,
  /(?:kartu|card|rekening|account)\s+(?:ending(?: in)?|berakhiran|akhiran)\s*(\d{4})\b/i,
];

const MERCHANT_LABELS = 'nama merchant|merchant name|merchant|nama toko|toko|nama penerima|penerima|rekening tujuan|tujuan|kepada|nama pengirim|pengirim|payee|recipient|keterangan|berita|description|lokasi';
const MERCHANT_INLINE_RE = new RegExp(`^\\s*(?:${MERCHANT_LABELS})\\s*[:\\-]\\s*(.{2,70})$`, 'i');
const MERCHANT_ONLY_RE = new RegExp(`^\\s*(?:${MERCHANT_LABELS})\\s*:?\\s*$`, 'i');
const MERCHANT_AT_RE = /\b(?:di|at|ke|kepada|dari)\s+([A-Z0-9][A-Za-z0-9 .&'*/-]{2,40}?)(?=\s+(?:sebesar|senilai|pada|on|dengan|berhasil|sukses|telah|sudah|pakai|menggunakan|via|Rp|IDR)\b|[.,\n]|$)/;

const CATEGORY_KEYWORDS = {
  'Transportasi': ['grab', 'gojek', 'goride', 'gocar', 'maxim', 'bluebird', 'krl', 'mrt', 'transjakarta', 'kai ',
    'pertamina', 'shell', 'spbu', 'parkir', ' tol', 'e-toll', 'traveloka', 'tiket.com'],
  'Makan & Minum': ['gofood', 'grabfood', 'shopeefood', 'starbucks', 'kopi', 'coffee', 'kfc', 'mcdonald',
    'resto', 'restaurant', 'cafe', 'bakso', 'warung', 'janji jiwa', 'chatime', 'hokben', 'pizza'],
  'Belanja Harian': ['indomaret', 'alfamart', 'alfamidi', 'superindo', 'hypermart', 'transmart', 'lotte',
    'giant', 'ranch market', 'foodhall', 'lawson', 'familymart', 'circle k'],
  'Belanja Online': ['tokopedia', 'shopee', 'lazada', 'blibli', 'bukalapak', 'zalora', 'tiktok shop', 'amazon'],
  'Tagihan & Utilitas': ['pln', 'token listrik', 'pdam', 'bpjs', 'pgn', 'indihome', 'first media', 'biznet',
    'myrepublic', 'pajak', 'pbb'],
  'Pulsa & Internet': ['telkomsel', 'indosat', 'xl axiata', 'smartfren', 'pulsa', 'paket data', 'by.u'],
  'Hiburan & Langganan': ['netflix', 'spotify', 'youtube', 'disney', 'vidio', 'apple.com', 'google', 'steam',
    'playstation', 'xxi', 'cgv', 'cinepolis', 'chatgpt', 'openai', 'anthropic', 'claude'],
  'Kesehatan': ['apotek', 'kimia farma', 'guardian', 'halodoc', 'klinik', 'rumah sakit', 'hospital'],
  'Pendidikan': ['sekolah', 'universitas', 'kursus', 'udemy', 'coursera', 'ruangguru', 'gramedia'],
  'Biaya Bank & Admin': ['biaya admin', 'admin fee', 'biaya administrasi', 'materai', 'biaya transfer'],
  'Cicilan': ['cicilan', 'angsuran', 'kredivo', 'akulaku', 'spaylater', 'gopaylater', 'home credit', 'kpr'],
  'Gaji': ['gaji', 'salary', 'payroll'],
  'Refund/Cashback': ['refund', 'cashback', 'pengembalian dana'],
  'Investasi': ['bunga', 'interest', 'dividen', 'bibit', 'ajaib', 'stockbit', 'pluang', 'reksa dana'],
};
const INCOME_CATS = new Set(['Gaji', 'Refund/Cashback', 'Investasi']);

function parseIdr(s) {
  s = String(s || '').trim().replace(/[.,]+$/, '');
  if (!s) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); // 1.250.000,00
  else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) s = s.replace(/,/g, '');            // 1,250,000.00
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');                               // 50000,00
  else if (/^\d+\.\d{1,2}$/.test(s)) { /* 50000.00 */ }
  else s = s.replace(/[^\d]/g, '');
  const v = Number(s);
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
}

function htmlToText(h) {
  return String(h || '')
    .replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d|table)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' \n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\u00a0/g, ' ')
    .split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n');
}

function detectBank(sender) {
  const s = String(sender || '').toLowerCase();
  for (const [name, domains, isEwallet, id] of BANKS) {
    if (domains.some((d) => new RegExp(`[@.]${d.replace(/\./g, '\\.')}(>|$|\\s)`).test(s))) return { bank: name, bankId: id, isEwallet };
  }
  return { bank: null, bankId: null, isEwallet: false };
}

// Kenali bank dari ISI teks (untuk notifikasi/SMS yang ditempel tanpa alamat pengirim).
// Pola sengaja ketat untuk nama yang juga kata umum (DANA = "dana", Jago, Raya, Mega, Jatim...).
const TEXT_PATTERNS = [
  ['blu', /\bblu\b/], ['tmrw', /\bTMRW\b/i], ['jenius', /\bjenius\b/i],
  ['bca', /\b(?:BCA|KlikBCA|myBCA)\b/], ['mandiri', /\b(?:bank mandiri|mandiri|livin)\b/i], ['bni', /\b(?:BNI|wondr)\b/i],
  ['bri', /\b(?:BRI|BRImo)\b/], ['btn', /\bBTN\b/], ['bsi', /\b(?:BSI|BYOND)\b/], ['cimb', /\b(?:CIMB|OCTO)\b/i],
  ['permata', /\bpermata(?:bank)?\b/i], ['danamon', /\bdanamon\b/i], ['ocbc', /\bOCBC\b/i], ['maybank', /\bmaybank\b/i],
  ['panin', /\bpanin\b/i], ['uob', /\bUOB\b/], ['hsbc', /\bHSBC\b/i], ['citi', /\bciti(?:bank)?\b/i], ['dbs', /\b(?:DBS|digibank)\b/i],
  ['mega', /\bbank mega\b/i], ['sinarmas', /\bsinarmas\b/i], ['kbbank', /\bKB ?(?:bank|bukopin)\b/i], ['muamalat', /\bmuamalat\b/i],
  ['btpn', /\b(?:SMBC|BTPN)\b/], ['bankdki', /\b(?:bank DKI|JakOne)\b/i], ['bjb', /\bbjb\b/i], ['jatim', /\bbank jatim\b/i],
  ['jateng', /\bbank jateng\b/i], ['jago', /\b(?:bank jago|Jago)\b/], ['seabank', /\bsea ?bank\b/i], ['allo', /\ballo ?bank\b/i],
  ['neo', /\b(?:neo commerce|neobank)\b/i], ['superbank', /\bsuperbank\b/i], ['krom', /\bkrom\b/i], ['hibank', /\bhibank\b/i],
  ['raya', /\bbank raya\b/i], ['linebank', /\bline ?bank\b/i], ['motion', /\bmotion ?bank\b/i], ['aladin', /\baladin\b/i],
  ['amar', /\b(?:amar bank|tunaiku)\b/i], ['gopay', /\bgo-?pay\b/i], ['ovo', /\bOVO\b/], ['dana', /\bDANA\b/],
  ['shopeepay', /\bshopee ?pay\b/i], ['linkaja', /\blink ?aja\b/i], ['isaku', /\bi\.saku\b/i], ['astrapay', /\bastra ?pay\b/i],
];
function detectBankInText(text) {
  for (const line of String(text || '').split(/\n/)) {
    if (COUNTERPARTY_RE.test(line) && !/\b(anda|kamu|your|milik)\b/i.test(line)) continue;   // bank lawan transaksi
    let best = null;
    for (const [id, re] of TEXT_PATTERNS) {
      const m = re.exec(line);
      if (m && (!best || m.index < best.index)) best = { id, index: m.index };
    }
    if (best) {
      const b = BANKS.find((x) => x[3] === best.id);
      if (b) return { bank: b[0], bankId: b[3], isEwallet: b[2] };
    }
  }
  return { bank: null, bankId: null, isEwallet: false };
}

function findAmount(text) {
  const m = AMOUNT_LABEL_RE.exec(text);
  if (m) { const v = parseIdr(m[2]); if (v) return v; }
  for (const mm of text.matchAll(AMOUNT_RE)) {
    const before = text.slice(Math.max(0, mm.index - 40), mm.index);
    if (BALANCE_CTX_RE.test(before)) continue;
    const v = parseIdr(mm[1]);
    if (v) return v;
  }
  return null;
}

// Baris yang menyebut rekening lawan transaksi (tujuan/pengirim) — nomornya bukan milik kita.
const COUNTERPARTY_RE = /tujuan|penerima|beneficiary|recipient|to account|ke rekening|kepada|pengirim|sender|from account|dari rekening/i;

function findLast4(text) {
  const lines = String(text || '').split('\n');
  for (const rx of LAST4_RES) {
    for (let i = 0; i < lines.length; i++) {
      const m = rx.exec(lines[i]);
      if (!m) continue;
      // label bisa di baris yang sama atau baris sebelumnya (format tabel)
      const label = lines[i].slice(0, m.index).trim() || lines[i - 1] || '';
      if (COUNTERPARTY_RE.test(label) && !/\b(anda|kamu|your|milik)\b/i.test(label)) continue;
      return m[1].slice(-4);
    }
  }
  return '';
}

function cleanMerchant(v) {
  v = String(v).split(/\s{2,}|\s+(?:Rp\.?|IDR)\s*\d|\s+pada\s+tanggal/i)[0].replace(/^[\s:\-.,*]+|[\s:\-.,*]+$/g, '');
  if (/^[\d\s*xX•.\-]+$/.test(v) || v.length < 2) return '';
  return v.slice(0, 60);
}

function findMerchant(text) {
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (MERCHANT_ONLY_RE.test(lines[i]) && i + 1 < lines.length) {
      const v = cleanMerchant(lines[i + 1]); if (v) return v;
    }
    const m = MERCHANT_INLINE_RE.exec(lines[i]);
    if (m) { const v = cleanMerchant(m[1]); if (v) return v; }
  }
  const m = MERCHANT_AT_RE.exec(text || '');
  return m ? cleanMerchant(m[1]) : '';
}

function guessCategory(text, type) {
  const t = ` ${String(text || '').toLowerCase()} `;
  for (const [cat, kws] of Object.entries(CATEGORY_KEYWORDS)) {
    if (type === 'income' && !INCOME_CATS.has(cat)) continue;
    if (type === 'expense' && INCOME_CATS.has(cat)) continue;
    if (kws.some((k) => t.includes(k))) return cat;
  }
  return null;
}

const count = (re, s) => (String(s).match(re) || []).length;
const stripCardWords = (s) => String(s || '').replace(/kartu kredit|credit card|kartu debit|debit card/gi, 'kartu');

function parseEmail({ sender, subject, text, allowUnknownSender = false }) {
  let { bank, bankId, isEwallet } = detectBank(sender);
  if (!bank) {
    // email yang di-forward: cari pengirim asli di header kutipan ("From: BCA <bca@bca.co.id>" / "Dari: ...")
    for (const m of String(text || '').matchAll(/(?:^|\n)\s*(?:from|dari)\s*:[^\n]*?([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/gi)) {
      const d = detectBank(m[1]);
      if (d.bank) { ({ bank, bankId, isEwallet } = d); break; }
    }
  }
  // teks ditempel manual (SMS/notifikasi m-banking) tanpa pengirim: kenali dari isi
  if (!bank && allowUnknownSender) ({ bank, bankId, isEwallet } = detectBankInText(`${subject || ''}\n${text || ''}`));
  const res = { isTransaction: false, bank: bank || '', bankId, isEwallet, type: null, amount: null,
    last4: '', merchant: '', category: null, subject: subject || '', reason: '' };
  if (!bank && !allowUnknownSender) { res.reason = 'Pengirim bukan bank/e-wallet yang dikenal'; return res; }

  const full = `${subject || ''}\n${text || ''}`;
  if (SKIP_RE.test(full)) { res.reason = 'Email OTP / e-statement / keamanan (bukan transaksi)'; return res; }

  const amount = findAmount(full);
  if (!amount) { res.reason = 'Nominal tidak ditemukan'; return res; }

  const norm = stripCardWords(full), subj = stripCardWords(subject);
  let inc = count(INCOME_RE, norm) + 2 * count(INCOME_RE, subj);
  let exp = count(EXPENSE_RE, norm) + 2 * count(EXPENSE_RE, subj);
  if (isEwallet && /top ?up (berhasil|sukses)|berhasil top ?up|isi saldo/i.test(full)) { inc += 5; exp = 0; }
  if (!inc && !exp) { res.reason = 'Tidak ada kata kunci transaksi (kemungkinan promo/info)'; return res; }

  res.type = inc > exp ? 'income' : 'expense';
  res.amount = amount;
  res.last4 = findLast4(full);
  res.merchant = findMerchant(text);
  res.category = guessCategory(`${res.merchant} ${full}`, res.type);
  res.creditCard = /kartu kredit|credit card|\bcc\b/i.test(full);
  res.isTransaction = true;
  return res;
}

module.exports = { BANKS, ALL_DOMAINS, parseEmail, parseIdr, htmlToText, detectBank, detectBankInText, guessCategory };
