// Integrax Cloud: masuk dengan email + kode, lalu sinkron otomatis (saat dibuka, setelah ada perubahan, saat
// aplikasi kembali dibuka, dan berkala). Dipakai app.js lewat window.IntegraxCloud.
const sync = require('./sync');

const URL_BASE = (globalThis.INTEGRAX_SYNC_URL || 'https://integrax-sync.siegcles.workers.dev').replace(/\/$/, '');
const KEY = 'cloud';
const EVERY = 60 * 1000;

let env;            // { store, save, idbGet, idbSet }
let st = {};        // { token, email, epoch, version, hash, last, error, forceReplace }
let running = null, again = false, timer = null;
const listeners = new Set();

const ERR = {
  'bad-email': 'Alamat email tidak valid', 'wait': 'Tunggu sebentar sebelum minta kode lagi',
  'too-many': 'Terlalu banyak percobaan. Coba lagi nanti', 'expired': 'Kode sudah kedaluwarsa, minta kode baru',
  'wrong-code': 'Kode salah', 'bad-code': 'Kode harus 6 digit', 'email-unavailable': 'Pengiriman email belum diaktifkan di server',
  'email-failed': 'Email gagal dikirim, coba lagi', 'signed-out': 'Sesi berakhir, silakan masuk lagi',
  'too-large': 'Data terlalu besar untuk disimpan di cloud', 'server': 'Server sedang bermasalah',
};

function deviceName() {
  const ua = navigator.userAgent;
  const os = window.IntegraxDesktop ? ({ win32: 'Windows', darwin: 'Mac', linux: 'Linux' }[window.IntegraxDesktop.platform] || 'PC')
    : /iPhone/.test(ua) ? 'iPhone' : /iPad|Macintosh.*Mobile/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Perangkat';
  const kind = window.IntegraxNative?.native ? 'aplikasi' : window.IntegraxDesktop ? 'aplikasi PC' : 'web';
  return `${os} (${kind})`;
}

async function call(path, { method = 'GET', body, auth = true } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth) headers.Authorization = 'Bearer ' + st.token;
  let res;
  try { res = await fetch(URL_BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' }); }
  catch { const e = new Error('Tidak ada koneksi internet'); e.offline = true; throw e; }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(ERR[data.error] || data.error || 'HTTP ' + res.status);
    e.status = res.status; e.code = data.error; e.data = data;
    if (data.error === 'wait' && data.wait) e.message = `Tunggu ${data.wait} detik sebelum minta kode lagi`;
    throw e;
  }
  return data;
}

async function persist() { await env.idbSet(KEY, { ...st }); emit(); }
function publicState() {
  return { signedIn: !!st.token, email: st.email || '', last: st.last || null, error: st.error || '',
    syncing: !!running, version: st.version || 0 };
}
function emit() { const s = publicState(); for (const f of [...listeners]) { try { f(s); } catch {} } }

async function hash(obj) {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(obj))));
  return Array.from(b.subarray(0, 12), (x) => x.toString(16).padStart(2, '0')).join('');
}

/** Satu putaran sinkron. Aman dipanggil kapan saja; panggilan bersamaan digabung. */
function syncNow() {
  if (!st.token) return Promise.resolve(publicState());
  if (running) { again = true; return running; }
  running = (async () => {
    emit();
    try {
      for (let round = 0; round < 5; round++) {
        let changed = 0;
        const pulled = await call('/sync' + (st.epoch && !st.forceReplace ? '?have=' + (st.version || 0) : ''));
        if (st.forceReplace) {
          st.epoch = sync.randomSid();       // pulihkan backup: data di HP ini menggantikan isi cloud
        } else if (pulled.data) {
          const replace = !!(st.epoch && pulled.epoch && pulled.epoch !== st.epoch);
          changed = sync.merge(pulled.data, { replace });
          st.epoch = pulled.epoch;
        } else if (!pulled.unchanged) {
          st.epoch = st.epoch || pulled.epoch || sync.randomSid();
        }
        st.version = pulled.version;
        if (changed) { await env.save(true); window.dispatchEvent(new CustomEvent('integrax:synced', { detail: { changed } })); }

        const data = sync.exportData();
        const h = await hash(data);
        const cloudSame = pulled.unchanged ? h === st.hash : pulled.data ? h === (await hash(pulled.data)) : false;
        if (cloudSame && !st.forceReplace) { st.hash = h; break; }
        try {
          const r = await call('/sync', { method: 'PUT', body: { base: st.version || 0, epoch: st.epoch, data, device: deviceName() } });
          st.version = r.version; st.hash = h; st.forceReplace = false;
          break;
        } catch (e) {
          if (e.status !== 409) throw e;   // perangkat lain baru saja menyimpan → ambil & gabung lagi
          if (st.forceReplace) st.version = e.data?.version || 0;
          else st.version = -1;            // paksa ambil data lengkap
        }
      }
      st.last = Date.now(); st.error = '';
      try { if (await checkInbox()) again = true; }   // ada transaksi baru dari email → kirim ke cloud
      catch (e) { if (e.status === 401) throw e; console.warn('inbox', e.message); }
    } catch (e) {
      if (e.status === 401) { st.token = ''; st.error = 'Sesi berakhir, silakan masuk lagi'; }
      else st.error = e.message;
    } finally {
      running = null;
      await persist();
    }
    if (again) { again = false; return syncNow(); }
    return publicState();
  })();
  return running;
}

// ── Email bank yang diteruskan ke alamat tx-…@integrax.web.id ──
// Server menampung email; di sini diubah jadi transaksi (parser yang sama dengan sinkron Gmail), lalu dihapus
// dari server setelah transaksinya ikut tersimpan ke cloud (ack di putaran sinkron berikutnya). ID email dibuat
// dari Message-ID, jadi email yang sama tidak menjadi dua transaksi walau diambil dua perangkat bersamaan.
let inboxInfo = { confirm: null, recent: [] };
async function checkInbox() {
  if (st.ackIds?.length) {
    await call('/inbox/ack', { method: 'POST', body: { ids: st.ackIds } });
    st.ackIds = [];
  }
  const { items = [] } = await call('/inbox');
  if (!items.length) { inboxInfo.confirm = null; return false; }
  const { ingestEmail } = require('@core/src/mailsync');
  const { htmlToText } = require('@core/src/bankparse');
  const done = [];
  let created = 0;
  inboxInfo.confirm = null;
  for (const it of items) {
    if (it.kind === 'gmail-confirm') { inboxInfo.confirm = it; continue; }
    try {
      const text = it.html ? htmlToText(it.html) : (it.text || '');
      const d = new Date(it.date || it.received);
      const date = new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace('T', ' ');
      const r = ingestEmail({ uid: 1, emailId: 'fwd:' + (await hash(it.msgId || it.id)), sender: it.sender || '',
        subject: it.subject || '', date, text, allowUnknownSender: false,
        forceConfirm: localStorage.getItem('mt.autoConfirm') !== '0', nearDupMinutes: 20 });
      if (r.status === 'created') created++;
      inboxInfo.recent = [{ subject: it.subject || '(tanpa judul)', sender: it.sender, at: Date.now(),
        result: r.status === 'created' ? 'Jadi transaksi' : r.status === 'duplicate' ? 'Sudah tercatat' : (r.parsed?.reason || 'Dilewati') },
        ...inboxInfo.recent].slice(0, 5);
      done.push(it.id);
    } catch (e) { console.warn('email teruskan gagal diproses', e); done.push(it.id); }
  }
  st.ackIds = done;
  if (created) { await env.save(true); window.dispatchEvent(new CustomEvent('integrax:synced', { detail: { changed: created, inbox: created } })); }
  return done.length > 0;
}

function schedule(ms = 4000) {
  if (!st.token) return;
  clearTimeout(timer);
  timer = setTimeout(() => syncNow(), ms);
}

async function init(e) {
  env = e;
  sync.setup(env.store);
  st = (await env.idbGet(KEY)) || {};
  // data yang baru dipulihkan dari backup menggantikan isi cloud
  if (await env.idbGet('restored')) { await env.idbSet('restored', null); if (st.token) st.forceReplace = true; }
  await env.save(true);
  if (st.token) schedule(500);
  setInterval(() => { if (st.token && !document.hidden) syncNow(); }, EVERY);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(300); });
  window.addEventListener('online', () => schedule(300));
}

window.IntegraxCloud = {
  url: URL_BASE,
  state: publicState,
  onChange(f) { listeners.add(f); return () => listeners.delete(f); },
  async start(email) { return call('/auth/start', { method: 'POST', body: { email }, auth: false }); },
  async verify(email, code) {
    const r = await call('/auth/verify', { method: 'POST', body: { email, code, device: deviceName() }, auth: false });
    st = { token: r.token, email: r.email, epoch: null, version: 0, hash: null, last: null, error: '' };
    await persist();
    return syncNow();
  },
  syncNow,
  changed: () => schedule(),
  async account() { return call('/me'); },
  async removeDevice(id) { return call('/me/devices/' + id, { method: 'DELETE' }); },
  async logout() {
    try { await call('/auth/logout', { method: 'POST' }); } catch {}
    st = {}; await persist();
  },
  async inboxAddress(renew = false) { return (await call('/me/inbox-address', { method: renew ? 'POST' : 'GET' })).address; },
  inbox: () => ({ ...inboxInfo }),
  /** Kueri filter Gmail: semua domain pengirim bank & e-wallet yang dikenali Integrax. */
  gmailFilter() { return 'from:(' + [...new Set(require('@core/src/bankparse').ALL_DOMAINS)].join(' OR ') + ')'; },
  async dismissGmailConfirm() {
    const c = inboxInfo.confirm;
    inboxInfo.confirm = null; emit();
    if (c) await call('/inbox/ack', { method: 'POST', body: { ids: [c.id] } }).catch(() => {});
  },
  /** Riwayat backup harian di cloud (14 hari). */
  async history() { return (await call('/sync/history')).days || []; },
  /** Kembalikan data ke kondisi hari tertentu: data di perangkat ini diganti, lalu cloud & perangkat lain ikut. */
  async restoreHistory(day) {
    const r = await call('/sync/history/' + encodeURIComponent(day));
    if (!r.data) throw new Error('Riwayat tidak ditemukan');
    if (running) await running;
    sync.merge(r.data, { replace: true });
    st.forceReplace = true;
    await env.save(true);
    await persist();
    window.dispatchEvent(new CustomEvent('integrax:synced', { detail: { changed: 1 } }));
    return syncNow();
  },
  async deleteCloud() {
    await call('/me', { method: 'DELETE' });
    st = {}; await persist();
  },
};

module.exports = { init };
