// Integrax offline: "server" berjalan di dalam aplikasi. Semua panggilan fetch('/api/...') dari app.js
// dilayani oleh server.js yang sama (dibundel), dengan SQLite (sql.js) yang disimpan di HP.
import initSqlJs from 'sql.js';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Clipboard } from '@capacitor/clipboard';
import { App } from '@capacitor/app';

globalThis.process = globalThis.process || { env: {}, versions: {} };
const NATIVE = Capacitor.isNativePlatform();
const ShareIn = NATIVE ? registerPlugin('ShareIn') : null;
const NotifReader = NATIVE ? registerPlugin('NotifReader') : null;
const Biometric = NATIVE ? registerPlugin('Biometric') : null;

// ------------------------------------------------------------ penyimpanan (IndexedDB)
const idb = () => new Promise((ok, fail) => {
  const r = indexedDB.open('integrax', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error);
});
async function idbGet(key) {
  const d = await idb();
  return new Promise((ok, fail) => { const q = d.transaction('kv').objectStore('kv').get(key); q.onsuccess = () => ok(q.result); q.onerror = () => fail(q.error); });
}
async function idbSet(key, val) {
  const d = await idb();
  return new Promise((ok, fail) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(val, key); t.oncomplete = ok; t.onerror = () => fail(t.error); });
}

const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const today = () => new Date().toISOString().slice(0, 10).replace(/-/g, '');

let SQL, app, store;
const ready = (async () => {
  try { await navigator.storage?.persist?.(); } catch {}
  SQL = await initSqlJs({ locateFile: () => 'sql-wasm-browser.wasm' });
  globalThis.__INTEGRAX_SQL = SQL;
  let bytes = await idbGet('db');
  if (!bytes && NATIVE) bytes = await latestAutoBackup();   // IndexedDB hilang? pulihkan dari backup otomatis
  globalThis.__INTEGRAX_BYTES = bytes || undefined;
  require('@core/server.js');
  app = globalThis.__INTEGRAX_APP;
  store = require('@core/src/db');
  if (!store.one('SELECT 1 FROM users WHERE id=1')) {
    store.run("INSERT INTO users(id,email,name,pw_hash,pw_salt,is_admin) VALUES(1,'','Saya','-','-',0)");
  }
  store.initUserData(1, true);
  await require('./cloud').init({ store, save, idbGet, idbSet });   // sinkron cloud (bila sudah masuk)
  await save(true);
  if (NotifReader) {
    pullNotifs();
    App.addListener('resume', () => pullNotifs());
    setInterval(() => { if (!document.hidden) pullNotifs(); }, 30000);
  }
})();

// ------------------------------------------------------------ notifikasi bank di HP (Android, bila diizinkan pengguna)
// Antrean dari BankNotifListener (Java) diubah jadi transaksi dengan parser yang sama seperti email.
let notifRecent = [], notifBusy = false;
async function pullNotifs() {
  if (!NotifReader || notifBusy) return;
  notifBusy = true;
  try {
    const st = await NotifReader.status();
    if (!st.enabled && !st.pending) return;
    const { items = [] } = await NotifReader.getPending();
    if (!items.length) return;
    const { ingestEmail, localIso } = require('@core/src/mailsync');
    const { detectBankInText } = require('@core/src/bankparse');
    const done = [];
    let created = 0;
    for (const it of items) {
      done.push(it.id);
      const subject = `${it.app ? it.app + ': ' : ''}${it.title || ''}`.slice(0, 200);
      // SMS: hanya dari bank / e-wallet yang dikenali (bukan promo / pinjol)
      if (it.sms && !detectBankInText(`${it.title}\n${it.text}`).bank) continue;
      try {
        const r = ingestEmail({ uid: 1, emailId: 'notif:' + it.id, sender: '', subject, text: it.text || '', date: localIso(new Date(it.time || Date.now())),
          allowUnknownSender: true, forceConfirm: localStorage.getItem('mt.autoConfirm') !== '0', nearDupMinutes: 20 });
        if (r.status === 'created') created++;
        notifRecent = [{ subject: subject || it.text.slice(0, 60), at: Date.now(),
          result: r.status === 'created' ? 'Jadi transaksi' : r.status === 'duplicate' ? 'Sudah tercatat' : (r.parsed?.reason || 'Dilewati') }, ...notifRecent].slice(0, 5);
      } catch (e) { console.warn('notifikasi gagal diproses', e); }
    }
    if (created) {
      await save(true);
      window.dispatchEvent(new CustomEvent('integrax:synced', { detail: { changed: created, notif: created } }));
      window.IntegraxCloud?.changed();
    }
    await NotifReader.ack({ ids: done });
  } catch (e) { console.warn('notifikasi', e); }
  finally { notifBusy = false; }
}

// ------------------------------------------------------------ simpan otomatis + backup harian di memori internal HP
let saveTimer = null;
async function save(force = false) {
  const db = globalThis.__INTEGRAX_DB;
  if (!db || (!db.dirty && !force)) return;
  db.dirty = false;
  const bytes = db.bytes();
  await idbSet('db', bytes);
  if (NATIVE) await autoBackup(bytes).catch(() => {});
}
const scheduleSave = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => save().catch(console.error), 250); };
document.addEventListener('visibilitychange', () => { if (document.hidden) save().catch(() => {}); });
if (NATIVE) App.addListener('pause', () => save().catch(() => {}));

async function autoBackup(bytes) {
  const name = `backups/integrax-${today()}.db`;
  await Filesystem.writeFile({ path: name, directory: Directory.Data, data: b64(bytes), recursive: true });
  const { files } = await Filesystem.readdir({ path: 'backups', directory: Directory.Data });
  const old = files.map((f) => f.name).filter((n) => /^integrax-\d{8}\.db$/.test(n)).sort().reverse().slice(7);
  for (const n of old) await Filesystem.deleteFile({ path: 'backups/' + n, directory: Directory.Data });
}
async function latestAutoBackup() {
  try {
    const { files } = await Filesystem.readdir({ path: 'backups', directory: Directory.Data });
    const last = files.map((f) => f.name).filter((n) => /^integrax-\d{8}\.db$/.test(n)).sort().pop();
    if (!last) return null;
    const { data } = await Filesystem.readFile({ path: 'backups/' + last, directory: Directory.Data });
    return unb64(data);
  } catch { return null; }
}

// ------------------------------------------------------------ cegat fetch('/api/...')
const origFetch = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const u = new URL(url, location.href);
  if (u.origin !== location.origin || !u.pathname.startsWith('/api/')) return origFetch(input, init);
  await ready;
  const method = String(init.method || 'GET').toUpperCase();
  let body = {};
  if (init.body) { try { body = JSON.parse(init.body); } catch {} }
  const out = await app.handle({ method, url: u.pathname + u.search, headers: init.headers || {}, body });
  if (method !== 'GET') { scheduleSave(); window.IntegraxCloud?.changed(); }
  return new Response(out.body ?? '', { status: out.status, headers: out.headers });
};

// ------------------------------------------------------------ fitur HP untuk app.js
async function shareFile(name, data, mime, isBase64 = false) {
  if (NATIVE) {
    const r = await Filesystem.writeFile({ path: name, directory: Directory.Cache, data: isBase64 ? data : b64(new TextEncoder().encode(data)) });
    await Share.share({ title: name, files: [r.uri], dialogTitle: 'Simpan / kirim ' + name });
    return;
  }
  const blob = new Blob([isBase64 ? unb64(data) : data], { type: mime });
  // iPhone / browser HP: lembar "Bagikan" (Simpan ke File, iCloud, WhatsApp); kalau tidak ada, unduh biasa
  const file = new File([blob], name, { type: mime });
  if (!window.IntegraxDesktop && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) { if (e?.name === 'AbortError') return; }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
}

/** Periksa file backup: harus database Integrax yang sah. */
function checkBackup(bytes) {
  const head = new TextDecoder().decode(bytes.subarray(0, 15));
  if (head !== 'SQLite format 3') throw new Error('File ini bukan backup Integrax');
  const d = new SQL.Database(bytes);
  try {
    const t = d.exec("SELECT name FROM sqlite_master WHERE type='table'")[0]?.values.flat() || [];
    for (const need of ['transactions', 'accounts', 'categories']) if (!t.includes(need)) throw new Error('File ini bukan backup Integrax');
    const n = d.exec('SELECT COUNT(*) FROM transactions')[0].values[0][0];
    const a = d.exec('SELECT COUNT(*) FROM accounts')[0].values[0][0];
    return { transactions: n, accounts: a };
  } finally { d.close(); }
}

window.IntegraxNative = {
  native: NATIVE,
  async exportBackup() {
    await ready; await save(true);
    const bytes = globalThis.__INTEGRAX_DB.bytes();
    await shareFile(`integrax-backup-${today()}.db`, b64(bytes), 'application/x-sqlite3', true);
  },
  /** Kembalikan ringkasan isi backup tanpa menerapkannya (untuk konfirmasi). */
  async inspectBackup(file) { await ready; return checkBackup(new Uint8Array(await file.arrayBuffer())); },
  async restoreBackup(file) {
    await ready;
    const bytes = new Uint8Array(await file.arrayBuffer());
    checkBackup(bytes);
    await save(true);
    if (NATIVE) {   // simpan data sekarang dulu, jaga-jaga
      await Filesystem.writeFile({ path: `backups/sebelum-pulihkan-${Date.now()}.db`, directory: Directory.Data,
        data: b64(globalThis.__INTEGRAX_DB.bytes()), recursive: true }).catch(() => {});
    }
    await idbSet('db', bytes);
    await idbSet('restored', true);   // bila sinkron aktif: data ini menggantikan isi cloud
    location.reload();
  },
  async shareText(name, text, mime = 'text/plain') { await shareFile(name, text, mime); },
  async readClipboard() {
    if (NATIVE) { const r = await Clipboard.read(); return r.type?.startsWith('text') || !r.type ? String(r.value || '') : ''; }
    return navigator.clipboard?.readText ? navigator.clipboard.readText() : '';
  },
  async writeClipboard(text) {
    if (NATIVE) return Clipboard.write({ string: String(text) });
    if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(String(text));
    const t = Object.assign(document.createElement('textarea'), { value: String(text) });
    document.body.append(t); t.select(); document.execCommand('copy'); t.remove();
  },
  /** Baca notifikasi bank (Android): status, buka setelan izin, riwayat terakhir. */
  notif: NotifReader ? {
    status: () => NotifReader.status(),
    openSettings: () => NotifReader.openSettings(),
    openAppInfo: () => NotifReader.openAppInfo(),
    recent: () => notifRecent.slice(),
    pull: () => pullNotifs(),
  } : null,
  /** Sidik jari / wajah untuk kunci aplikasi (Android). */
  biometric: Biometric ? {
    available: async () => (await Biometric.available()).available,
    verify: async (reason) => (await Biometric.verify({ reason })).ok === true,
  } : null,
  /** Notifikasi pengingat (Android): jadwal lama diganti seluruhnya dengan daftar baru. */
  reminders: NATIVE ? {
    async schedule(list) {
      const { LocalNotifications } = require('@capacitor/local-notifications');
      let perm = await LocalNotifications.checkPermissions();
      if (perm.display === 'prompt' || perm.display === 'prompt-with-rationale') perm = await LocalNotifications.requestPermissions();
      if (perm.display !== 'granted') return false;
      const pending = await LocalNotifications.getPending();
      if (pending.notifications.length) await LocalNotifications.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
      const idOf = (k) => { let h = 7; for (const c of k) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h) % 2000000000 + 1; };
      const now = Date.now();
      const items = list.filter((n) => n.at > now - 60000).slice(0, 60).map((n) => ({
        id: idOf(n.key), title: n.title, body: n.body, schedule: { at: new Date(Math.max(n.at, now + 1500)), allowWhileIdle: true },
      }));
      if (items.length) await LocalNotifications.schedule({ notifications: items });
      return true;
    },
  } : null,
  /** Teks yang dibagikan dari aplikasi lain (Gmail, m-banking, SMS) lewat menu "Bagikan". */
  async onShared(cb) {
    if (!ShareIn) return;
    ShareIn.addListener('shared', (d) => d?.text && cb(d.text, d.subject || ''));
    const p = await ShareIn.getPending().catch(() => null);
    if (p?.text) cb(p.text, p.subject || '');
  },
};
window.INTEGRAX_OFFLINE = true;
window.IntegraxImport = require('./importfile');   // baca file mutasi / e-statement (CSV, Excel, PDF, foto)
