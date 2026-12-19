// Baca mutasi / rekening koran / e-statement bank jadi daftar transaksi.
// Dua bentuk masukan:
//   rows: tabel (CSV / Excel / tabel HTML) -> kolom dikenali dari judulnya (Tanggal, Keterangan, Debit, Kredit, Saldo, ...)
//   text: teks bebas (tempel dari m-banking, isi PDF, hasil OCR) -> tiap transaksi diawali tanggal
// Arah (masuk/keluar) diambil dari kolom Debit/Kredit, penanda DB/CR, tanda minus, selisih saldo, lalu kata kunci.
const { parseIdr, guessCategory } = require('./bankparse');

const MONTHS = {
  jan: 1, januari: 1, january: 1, feb: 2, februari: 2, february: 2, peb: 2, mar: 3, maret: 3, march: 3,
  apr: 4, april: 4, mei: 5, may: 5, jun: 6, juni: 6, june: 6, jul: 7, juli: 7, july: 7,
  agu: 8, agt: 8, ags: 8, agus: 8, agustus: 8, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  okt: 10, oktober: 10, oct: 10, october: 10, nov: 11, nop: 11, november: 11, nopember: 11,
  des: 12, desember: 12, dec: 12, december: 12,
};
const MON = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');

// tanggal di awal teks
const DATE_RES = [
  [new RegExp(`^(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})`), (m) => [+m[3], +m[2], +m[1]]],                 // 2026-12-01
  [new RegExp(`^(\\d{1,2})[-/.](\\d{1,2})[-/.](\\d{2,4})`), (m) => [+m[1], +m[2], yr(m[3])]],             // 01/12/2026, 01-12-26
  // 01 Des 2026, 01-DEC-26, 01DES; "01-DES 02-DES" (statement kartu kredit): angka kedua adalah tanggal, bukan tahun
  [new RegExp(`^(\\d{1,2})[-\\s/.]?(${MON})\\.?(?:[-\\s/.]?(\\d{4}|\\d{2})(?!\\d|[-/.\\s]?(?:${MON})(?![a-z])))?(?![a-z])`, 'i'), (m) => [+m[1], MONTHS[m[2].toLowerCase()], m[3] ? yr(m[3]) : null]],
  [new RegExp(`^(${MON})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})`, 'i'), (m) => [+m[2], MONTHS[m[1].toLowerCase()], +m[3]]],   // Dec 01, 2026
  [new RegExp(`^(\\d{1,2})/(\\d{1,2})(?![/\\d])`), (m) => [+m[1], +m[2], null]],                          // 01/12 (tanpa tahun)
];
const yr = (s) => { const n = +s; return n < 100 ? 2000 + n : n; };

function parseDateAt(s) {
  s = String(s || '').trim().replace(/^'+/, '');
  for (const [re, f] of DATE_RES) {
    const m = re.exec(s);
    if (!m) continue;
    let [d, mo, y] = f(m);
    if (mo > 12 && d <= 12) [d, mo] = [mo, d];   // format bulan/tanggal
    if (!(d >= 1 && d <= 31 && mo >= 1 && mo <= 12)) continue;
    if (y != null && (y < 1990 || y > 2100)) continue;
    return { d, mo, y, len: m[0].length };
  }
  return null;
}
function excelSerial(s) {
  if (!/^\d{5}(\.\d+)?$/.test(String(s).trim())) return null;
  const v = Number(s);
  if (v < 30000 || v > 70000) return null;
  const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
  return { d: dt.getUTCDate(), mo: dt.getUTCMonth() + 1, y: dt.getUTCFullYear(), len: String(s).length };
}

// periode rekening (untuk tanggal tanpa tahun)
function findPeriod(text) {
  const t = String(text || '').slice(0, 4000);
  const m = new RegExp(`(?:periode|period|tanggal|statement date|tgl)[^\\n]{0,20}?[:\\s]\\s*(${MON})\\w*\\s+(\\d{4})`, 'i').exec(t);
  if (m) return { y: +m[2], mo: MONTHS[m[1].toLowerCase()] };
  const r = /(?:periode|period)[^\n]{0,15}?(\d{1,2})[-/. ](\d{1,2}|[a-z]{3,9})[-/. ](\d{2,4})/i.exec(t);
  if (r) { const mo = /\d/.test(r[2]) ? +r[2] : MONTHS[r[2].toLowerCase()]; if (mo) return { y: yr(r[3]), mo }; }
  const any = /\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/.exec(t);
  if (any) return { y: +any[3], mo: +any[2] };
  return null;
}

function resolveYear(dt, period, today) {
  if (dt.y) return dt.y;
  if (period) return dt.mo > period.mo + 1 ? period.y - 1 : period.y;   // periode Jan, transaksi Des -> tahun lalu
  const y = today.getFullYear();
  const cand = new Date(y, dt.mo - 1, dt.d);
  return cand - today > 3 * 86400000 ? y - 1 : y;
}
const iso = (y, mo, d) => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// ── nominal ──
const AMT_SRC = String.raw`(?<![\w/.,:-])(-|\+|\()?\s?(?:Rp\.?\s?|IDR\s?)?(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+[.,]\d{2}|(?<=Rp\.?\s?|IDR\s?)\d+)\)?(?:\s?(DB|CR|DR|D|K|KR|C)\b)?(?![\w/]|[.,]\d)`;
const amountTokens = (s) => [...String(s).matchAll(new RegExp(AMT_SRC, 'gi'))].map((m) => ({
  value: parseIdr(m[2]), neg: m[1] === '-' || m[1] === '(', pos: m[1] === '+', mark: (m[3] || '').toUpperCase(), index: m.index, raw: m[0],
})).filter((a) => a.value);

function cellAmount(s) {
  s = String(s == null ? '' : s).trim();
  if (!s || s === '-') return null;
  const neg = /^\(.*\)$|^-|-$/.test(s);
  const mark = (/\b(DB|CR|DR|D|K|KR|C)\s*$/i.exec(s) || [])[1]?.toUpperCase() || '';
  const v = parseIdr(s.replace(/^[-+(]|[)]$|-$/g, '').replace(/\s*(DB|CR|DR|D|K|KR|C)\s*$/i, '').replace(/^(Rp\.?|IDR)\s*/i, '').trim());
  return v ? { value: v, neg, mark } : null;
}
const markType = (mark) => (/^(DB|DR|D)$/.test(mark) ? 'expense' : /^(CR|K|KR|C)$/.test(mark) ? 'income' : null);

const INCOME_WORDS = /\b(cr|kr|kredit|credit|setoran|setor tunai|transfer masuk|trf masuk|dana masuk|terima|diterima|bunga|interest|refund|cashback|gaji|salary|payroll|incoming|top ?up saldo masuk)\b/i;
const EXPENSE_WORDS = /\b(db|dr|debit|debet|tarik tunai|penarikan|pembayaran|bayar|pembelian|beli|transfer ke|trf ke|biaya|byr|adm|admin|pajak|tax|qris|payment|purchase|withdraw)\b/i;
const BALANCE_ROW = /\b(saldo awal|saldo akhir|opening balance|closing balance|beginning balance|ending balance|saldo sebelumnya|previous balance|total mutasi|mutasi debet|mutasi kredit|total debit|total kredit|total credit)\b/i;

function cleanMerchant(desc) {
  const s = String(desc || '')
    .replace(/\b(TRSF|TRF|TRANSFER|E-BANKING|EBANKING|M-BANKING|MBANKING|KARTU DEBIT|KARTU KREDIT|TRANSAKSI|DEBIT|DEBET|KREDIT|CREDIT|DB|CR|BI-FAST|BIFAST|SWITCHING|ONLINE|QRIS|QR)\b/gi, ' ')
    .replace(/\S*\d\S*[/:]\S*|\b\d+(?:[.,]\d+)+\b|\b\d{4,}\b|\b[A-Z0-9]{12,}\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return s.slice(0, 60);
}

// arah transaksi dari selisih saldo (urutan lama->baru atau baru->lama dicoba dua-duanya)
function signsFromBalance(list, opening) {
  const withBal = list.filter((t) => t.balance != null);
  if (withBal.length < 1) return;
  const close = (a, b) => Math.abs(a - b) < 0.011;
  const test = (asc) => {
    let hits = 0, tries = 0;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const prev = asc ? (i ? list[i - 1].balance : opening) : (i < list.length - 1 ? list[i + 1].balance : null);
      if (t.balance == null || prev == null) continue;
      tries++;
      if (close(Math.abs(t.balance - prev), t.amount)) hits++;
    }
    return tries ? hits / tries : 0;
  };
  const asc = test(true), desc = test(false);
  if (Math.max(asc, desc) < 0.6) return;
  const up = asc >= desc;
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    const prev = up ? (i ? list[i - 1].balance : opening) : (i < list.length - 1 ? list[i + 1].balance : null);
    if (t.balance == null || prev == null || !close(Math.abs(t.balance - prev), t.amount)) continue;
    const type = t.balance > prev ? 'income' : 'expense';
    if (!t.type || t.typeFrom === 'kata kunci' || t.typeFrom === 'tebakan') { t.type = type; t.typeFrom = 'saldo'; }
  }
}

function finish(list, opening) {
  signsFromBalance(list, opening);
  for (const t of list) {
    if (!t.type) {
      const inc = INCOME_WORDS.test(t.description), exp = EXPENSE_WORDS.test(t.description);
      t.type = inc && !exp ? 'income' : 'expense';
      t.typeFrom = inc !== exp ? 'kata kunci' : 'tebakan';
    }
    t.description = t.description.replace(/\s+/g, ' ').trim().slice(0, 160) || '(tanpa keterangan)';
    t.merchant = cleanMerchant(t.description);
    t.category = guessCategory(`${t.merchant} ${t.description}`, t.type);
    t.uncertain = t.typeFrom === 'tebakan';
  }
  return list.filter((t) => t.amount > 0);
}

// ── teks bebas ──
function parseText(text, { today = new Date() } = {}) {
  const raw = String(text || '').replace(/\r/g, '').replace(/[\t\u00a0]+/g, ' ');
  const period = findPeriod(raw);
  const lines = raw.split('\n').map((l) => l.replace(/ {2,}/g, '  ').trim()).filter(Boolean);
  const blocks = [];
  for (const line of lines) {
    const dt = parseDateAt(line);
    if (dt) blocks.push({ dt, lines: [line.slice(dt.len)] });
    else if (BALANCE_ROW.test(line)) blocks.push({ dt: null, lines: [line] });   // "SALDO AKHIR ..." menutup transaksi sebelumnya
    else if (blocks.length) blocks[blocks.length - 1].lines.push(line);
  }
  const list = [];
  let opening = null;
  for (const b of blocks) {
    let body = b.lines.join('  ');
    // tanggal kedua (tanggal posting di statement kartu kredit) dibuang
    const d2 = parseDateAt(body.trim());
    if (d2 && /^\s*\S/.test(body)) body = body.trim().slice(d2.len);
    const amts = amountTokens(body);
    if (BALANCE_ROW.test(body)) {
      if (/saldo awal|opening|beginning|sebelumnya|previous/i.test(body) && amts.length && !list.length) opening = amts[amts.length - 1].value;
      continue;
    }
    if (!amts.length || !b.dt) continue;
    const amt = amts[0];
    const balance = amts.length >= 2 ? amts[amts.length - 1].value : null;
    let desc = body;
    for (const a of [...amts].reverse()) desc = desc.slice(0, a.index) + ' ' + desc.slice(a.index + a.raw.length);
    let type = markType(amt.mark) || (amt.neg ? 'expense' : amt.pos ? 'income' : null);
    let typeFrom = type ? 'penanda' : null;
    if (!type && amts.length >= 2) { const t2 = markType(amts[1].mark); if (t2) { type = t2; typeFrom = 'penanda'; } }
    if (!type) {
      const w = /\b(DB|CR)\b/.exec(desc);
      if (w) { type = w[1] === 'DB' ? 'expense' : 'income'; typeFrom = 'kata kunci'; }
    }
    const y = resolveYear(b.dt, period, today);
    list.push({ date: iso(y, b.dt.mo, b.dt.d), amount: amt.value, type, typeFrom, balance, description: desc });
  }
  return { transactions: finish(list, opening), format: 'teks', period };
}

// ── tabel ──
const COLS = {
  date: /^(tgl\.?|tanggal|tanggal transaksi|tgl transaksi|transaction date|trans(action)?\.? ?date|date|posting date|tanggal posting|tgl\.? posting|value date|waktu|tanggal & waktu|date ?& ?time)$/i,
  desc: /^(keterangan|deskripsi|description|uraian|uraian transaksi|remark|remarks|detail|details|transaksi|transaction|transaction details|catatan|narasi|narrative|keterangan transaksi|berita|nama|merchant)$/i,
  debit: /^(debit|debet|db|mutasi debet|mutasi debit|pengeluaran|keluar|uang keluar|withdrawal|withdrawals|debit amount|nominal debit|dana keluar)$/i,
  credit: /^(kredit|credit|cr|mutasi kredit|pemasukan|masuk|uang masuk|deposit|deposits|credit amount|nominal kredit|dana masuk)$/i,
  amount: /^(jumlah|nominal|amount|mutasi|nilai|jumlah transaksi|transaction amount|amount \(idr\)|jumlah \(idr\)|nominal \(idr\)|idr)$/i,
  dbcr: /^(d\/k|db\/cr|dr\/cr|d\/c|c\/d|jenis|tipe|type|debit\/kredit|debit\/credit|cr\/db|k\/d)$/i,
  balance: /^(saldo|balance|saldo akhir|running balance|ending balance|saldo \(idr\))$/i,
};
const headerKey = (s) => String(s || '').replace(/^'+/, '').replace(/\s+/g, ' ').trim().toLowerCase();

function findHeader(rows) {
  let best = null;
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const map = {};
    rows[i].forEach((c, j) => {
      const k = headerKey(c);
      for (const [name, re] of Object.entries(COLS)) if (map[name] == null && re.test(k)) { map[name] = j; break; }
    });
    const score = (map.date != null ? 2 : 0) + (map.debit != null || map.credit != null || map.amount != null ? 2 : 0) + (map.desc != null ? 1 : 0) + (map.balance != null ? 1 : 0);
    if (map.date != null && score >= 4 && (!best || score > best.score)) best = { row: i, map, score };
  }
  return best;
}

function parseRows(rows, { today = new Date() } = {}) {
  rows = (rows || []).map((r) => (Array.isArray(r) ? r : []).map((c) => (c == null ? '' : String(c).trim())));
  const head = findHeader(rows);
  const flat = rows.slice(0, 30).map((r) => r.join(' ')).join('\n');
  if (!head) return { ...parseText(rows.map((r) => r.filter(Boolean).join('  ')).join('\n'), { today }), format: 'tabel tanpa judul' };
  const period = findPeriod(flat);
  const { map } = head;
  const descCols = map.desc != null ? [map.desc]
    : rows[head.row].map((_, j) => j).filter((j) => !Object.values(map).includes(j));
  const list = [];
  let opening = null;
  for (const r of rows.slice(head.row + 1)) {
    const dcell = r[map.date] || '';
    const dt = parseDateAt(dcell) || excelSerial(dcell);
    const desc = descCols.map((j) => r[j]).filter(Boolean).join(' ');
    if (!dt) {
      // keterangan yang berlanjut ke baris berikutnya
      const anyAmt = ['debit', 'credit', 'amount'].some((k) => map[k] != null && cellAmount(r[map[k]]));
      if (!anyAmt && desc && list.length && !BALANCE_ROW.test(desc)) list[list.length - 1].description += ' ' + desc;
      continue;
    }
    const balance = map.balance != null ? cellAmount(r[map.balance])?.value ?? null : null;
    if (BALANCE_ROW.test(desc)) { if (!list.length && balance != null && /awal|opening|beginning|sebelumnya|previous/i.test(desc)) opening = balance; continue; }
    let amount = null, type = null, typeFrom = null;
    const deb = map.debit != null ? cellAmount(r[map.debit]) : null;
    const cre = map.credit != null ? cellAmount(r[map.credit]) : null;
    if (deb && !cre) { amount = deb.value; type = 'expense'; typeFrom = 'kolom'; }
    else if (cre && !deb) { amount = cre.value; type = 'income'; typeFrom = 'kolom'; }
    else if (map.amount != null) {
      // penanda DB/CR kadang ada di kolom sebelah kolom jumlah tanpa judul
      let a = cellAmount(r[map.amount]);
      if (a && !a.mark) { const nb = String(r[map.amount + 1] || '').trim().toUpperCase(); if (/^(DB|CR|D|K|DR|C|KR)$/.test(nb)) a.mark = nb; }
      if (a) {
        amount = a.value;
        const dk = map.dbcr != null ? String(r[map.dbcr] || '').trim().toLowerCase() : '';
        type = /^(d|db|dr|debit|debet|keluar|pengeluaran|withdrawal)$/.test(dk) ? 'expense'
          : /^(k|c|cr|kr|kredit|credit|masuk|pemasukan|deposit)$/.test(dk) ? 'income'
          : markType(a.mark) || (a.neg ? 'expense' : null);
        typeFrom = type ? 'kolom' : null;
      }
    }
    if (!amount) continue;
    const y = dt.y || resolveYear(dt, period, today);
    list.push({ date: iso(y, dt.mo, dt.d), amount, type, typeFrom, balance, description: desc });
  }
  return { transactions: finish(list, opening), format: 'tabel', columns: Object.fromEntries(Object.entries(map).map(([k, j]) => [k, rows[head.row][j]])), period };
}

// ── CSV ──
function parseCsv(text) {
  text = String(text || '').replace(/^\ufeff/, '');
  const first = text.split('\n').slice(0, 15).join('\n');
  const counts = [',', ';', '\t', '|'].map((d) => [d, (first.match(new RegExp(d === '|' ? '\\|' : d, 'g')) || []).length]);
  const delim = counts.sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"' && cell.trim() === '') { q = true; cell = ''; }
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim()));
}
const looksDelimited = (text) => {
  const ls = String(text || '').split('\n').filter((l) => l.trim()).slice(0, 10);
  return ls.length >= 2 && [',', ';', '\t', '|'].some((d) => ls.every((l) => l.split(d).length >= 3));
};

function parseStatement({ rows, text, csv }, opts = {}) {
  if (rows) return parseRows(rows, opts);
  if (csv != null) return parseRows(parseCsv(csv), opts);
  if (text != null && /[,;\t|]/.test(text)) {
    // CSV dengan info rekening di atasnya: pakai tabel bila baris judul kolom ditemukan
    const rows = parseCsv(text);
    if (findHeader(rows)) return parseRows(rows, opts);
  }
  return parseText(text || '', opts);
}

module.exports = { parseStatement, parseText, parseRows, parseCsv, parseDateAt, amountTokens, cleanMerchant };
