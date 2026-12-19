// Baca file mutasi / e-statement di perangkat (tidak dikirim ke mana pun):
//   CSV/TXT -> teks, Excel .xlsx -> tabel, .xls berformat HTML -> tabel, PDF (juga yang berpassword) -> teks per baris,
//   foto / screenshot -> teks lewat OCR (tesseract, data bahasa diunduh sekali lalu disimpan).
// Hasilnya dikirim ke /api/import/preview (server.js lokal) untuk dibaca jadi transaksi.
const { unzipSync, strFromU8 } = require('fflate');

const vendor = (p) => new URL('vendor/' + p, location.href).href;
const ext = (name) => (/\.([a-z0-9]+)$/i.exec(name || '') || [])[1]?.toLowerCase() || '';

function decodeText(buf) {
  const u8 = new Uint8Array(buf);
  if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8);
  const utf8 = new TextDecoder('utf-8').decode(u8);
  return utf8.includes('\ufffd') ? new TextDecoder('windows-1252').decode(u8) : utf8;
}

// ── Excel .xlsx (zip berisi XML) ──
function readXlsx(buf) {
  const files = unzipSync(new Uint8Array(buf), {
    filter: (f) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(f.name),
  });
  const xml = (n) => (files[n] ? new DOMParser().parseFromString(strFromU8(files[n]), 'application/xml') : null);
  const all = (doc, tag) => (doc ? [...doc.getElementsByTagName(tag)] : []);
  const textOf = (el) => all(el, 't').map((t) => t.textContent).join('');
  const shared = all(xml('xl/sharedStrings.xml'), 'si').map(textOf);
  // lembar pertama sesuai urutan di workbook
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const first = all(xml('xl/workbook.xml'), 'sheet')[0];
  const rid = first?.getAttribute('r:id');
  const rel = all(xml('xl/_rels/workbook.xml.rels'), 'Relationship').find((r) => r.getAttribute('Id') === rid);
  if (rel) { const tgt = rel.getAttribute('Target').replace(/^\/?(xl\/)?/, ''); if (files['xl/' + tgt]) sheetPath = 'xl/' + tgt; }
  if (!files[sheetPath]) sheetPath = Object.keys(files).find((n) => n.startsWith('xl/worksheets/')) || sheetPath;
  const sheet = xml(sheetPath);
  if (!sheet) throw new Error('Lembar Excel tidak ditemukan');
  const colIndex = (ref) => { let n = 0; for (const ch of /^[A-Z]+/.exec(ref || 'A')[0]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  return all(sheet, 'row').map((row) => {
    const out = [];
    for (const c of all(row, 'c')) {
      const t = c.getAttribute('t');
      const v = c.getElementsByTagName('v')[0]?.textContent ?? '';
      out[colIndex(c.getAttribute('r'))] = t === 's' ? shared[Number(v)] ?? '' : t === 'inlineStr' ? textOf(c) : v;
    }
    return Array.from(out, (x) => x ?? '');
  });
}

// ── tabel HTML (banyak bank mengekspor ".xls" yang sebenarnya HTML) ──
function readHtmlTable(text) {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  return [...doc.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('th,td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim()));
}

// ── PDF ──
let pdfjs = null;
async function readPdf(buf, askPassword) {
  if (!pdfjs) {
    pdfjs = await import(/* @vite-ignore */ vendor('pdf.min.js'));
    pdfjs.GlobalWorkerOptions.workerSrc = vendor('pdf.worker.min.js');
  }
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), cMapUrl: vendor('cmaps/'), cMapPacked: true, isEvalSupported: false });
  task.onPassword = (update, reason) => {
    Promise.resolve(askPassword(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD)).then((pw) => {
      if (pw == null) task.destroy(); else update(pw);
    });
  };
  let doc;
  try { doc = await task.promise; }
  catch (e) { if (/destroy|password/i.test(e?.name + e?.message)) throw new Error('PDF dikunci password — dibatalkan'); throw e; }
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const { items } = await page.getTextContent();
    const rows = [];
    for (const it of items) {
      if (!it.str || !it.str.trim()) continue;
      const x = it.transform[4], y = it.transform[5], h = Math.abs(it.transform[3]) || it.height || 8;
      let row = rows.find((r) => Math.abs(r.y - y) <= Math.max(2, h * 0.45));
      if (!row) rows.push(row = { y, h, items: [] });
      row.items.push({ x, w: it.width, s: it.str });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.items.sort((a, b) => a.x - b.x);
      let s = '', end = null;
      for (const it of r.items) {
        if (end != null) { const gap = it.x - end; s += gap > r.h * 1.2 ? '  ' : gap > r.h * 0.15 ? ' ' : ''; }
        s += it.s; end = it.x + it.w;
      }
      lines.push(s.trim());
    }
    lines.push('');
  }
  await (task.destroy?.() ?? doc.cleanup?.());
  return lines.join('\n');
}

// ── foto / screenshot (OCR) ──
const simd = () => { try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch { return false; } };
const loadScript = (src) => new Promise((ok, fail) => {
  if (window.Tesseract) return ok();
  const s = Object.assign(document.createElement('script'), { src, onload: ok, onerror: () => fail(new Error('Gagal memuat OCR')) });
  document.head.append(s);
});
async function readImage(file, onProgress) {
  if (!simd()) throw new Error('Perangkat ini belum mendukung baca foto. Pakai file PDF / CSV, atau tempel teksnya.');
  await loadScript(vendor('tesseract/tesseract.min.js'));
  const worker = await window.Tesseract.createWorker('ind', 1, {
    workerPath: vendor('tesseract/worker.min.js'), corePath: vendor('tesseract/tesseract-core-simd-lstm.wasm.js'),
    logger: (m) => onProgress?.(m),
  });
  try {
    const { data } = await worker.recognize(file);
    return data.text || '';
  } finally { await worker.terminate().catch(() => {}); }
}

/** File apa pun -> { rows } atau { text } untuk /api/import/preview. */
async function readFile(file, { askPassword = async () => prompt('PDF ini dikunci. Masukkan password:'), onProgress } = {}) {
  const e = ext(file.name), type = file.type || '';
  if (type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'].includes(e)) return { text: await readImage(file, onProgress), kind: 'foto' };
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 8));
  if (e === 'pdf' || (head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46)) return { text: await readPdf(buf, askPassword), kind: 'PDF' };
  if (head[0] === 0x50 && head[1] === 0x4b) {   // zip
    if (e === 'ods' || e === 'numbers') throw new Error('Simpan dulu sebagai .xlsx atau .csv');
    return { rows: readXlsx(buf), kind: 'Excel' };
  }
  if (head[0] === 0xd0 && head[1] === 0xcf) throw new Error('Format Excel lama (.xls). Buka di Excel / Google Sheets lalu simpan sebagai .xlsx atau .csv');
  const text = decodeText(buf);
  if (/<table[\s>]/i.test(text.slice(0, 200000))) return { rows: readHtmlTable(text), kind: 'tabel' };
  return { text, kind: e === 'csv' ? 'CSV' : 'teks' };
}

module.exports = { readFile, readXlsx, readHtmlTable };
