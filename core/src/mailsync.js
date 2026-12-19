// Integrasi email: banyak akun (Gmail/Outlook/Yahoo/iCloud/IMAP lain), impor riwayat email lama,
// sinkron email baru (inkremental per UID), realtime via IMAP IDLE, dan konversi email -> transaksi.
const crypto = require('node:crypto');
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const { ALL_DOMAINS, parseEmail, htmlToText } = require('./bankparse');
const store = require('./db');
const { ruleCategory } = require('./insights');

const PROVIDERS = {
  gmail: { label: 'Gmail', host: 'imap.gmail.com', domains: ['gmail.com', 'googlemail.com'] },
  outlook: { label: 'Outlook / Hotmail', host: 'outlook.office365.com', domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'outlook.co.id'] },
  yahoo: { label: 'Yahoo', host: 'imap.mail.yahoo.com', domains: ['yahoo.com', 'yahoo.co.id', 'ymail.com'] },
  icloud: { label: 'iCloud', host: 'imap.mail.me.com', domains: ['icloud.com', 'me.com', 'mac.com'] },
  zoho: { label: 'Zoho', host: 'imap.zoho.com', domains: ['zoho.com', 'zohomail.com'] },
};

function presetFor(email) {
  const d = String(email || '').split('@')[1]?.toLowerCase() || '';
  for (const [key, p] of Object.entries(PROVIDERS)) if (p.domains.includes(d)) return { key, ...p };
  return null;
}

const userCfg = (uid) => ({
  extraSenders: store.getUserSetting(uid, 'extra_senders', '').split(/[\s,;]+/).filter(Boolean),
  extraSendersRaw: store.getUserSetting(uid, 'extra_senders', ''),
  autoConfirm: store.getUserSetting(uid, 'auto_confirm', '0') === '1',
  autoSyncMinutes: Number(store.getUserSetting(uid, 'auto_sync_minutes', '15')) || 0,
  realtime: store.getUserSetting(uid, 'realtime', '1') === '1',
});
const notFound = () => Object.assign(new Error('Akun email tidak ditemukan'), { status: 404 });

// ================================================================= akun email
function listEmailAccounts(uid) {
  return store.all('SELECT * FROM email_accounts WHERE user_id=? ORDER BY id', uid).map((a) => {
    const { password, state, ...rest } = a;
    const p = presetFor(a.email);
    return { ...rest, provider: p?.label || 'IMAP', effective_host: a.host || p?.host || '',
      has_password: !!password, realtime: realtimeStatus(a.id), job: jobs.get(a.id) || null };
  });
}
/** uid diisi untuk permintaan dari pengguna (cek kepemilikan); null untuk proses latar belakang. */
function getEmailAccount(id, uid = null) {
  const a = store.one('SELECT * FROM email_accounts WHERE id=?', Number(id));
  if (!a || (uid != null && a.user_id !== uid)) throw notFound();
  a.host = a.host || presetFor(a.email)?.host || '';
  a.state = JSON.parse(a.state || '{}');
  return a;
}
function saveEmailAccount(uid, b, id = null) {
  const email = String(b.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw Object.assign(new Error('Alamat email tidak valid'), { status: 400 });
  const pass = String(b.password || '').replace(/\s+/g, '');
  const host = String(b.host || '').trim(), folder = String(b.folder || '').trim();
  const port = Number(b.port) || 993;
  const smtpHost = String(b.smtp_host || '').trim(), smtpPort = Number(b.smtp_port) || null;
  if (!host && !presetFor(email)) throw Object.assign(new Error('Isi server IMAP untuk domain email ini'), { status: 400 });
  if (id) {
    const cur = getEmailAccount(id, uid);
    store.run(`UPDATE email_accounts SET email=?, password=?, host=?, port=?, folder=?, smtp_host=?, smtp_port=?, enabled=?,
      last_error='' WHERE id=?`, email, pass || cur.password, host, port, folder, smtpHost, smtpPort, b.enabled === false ? 0 : 1, cur.id);
    restartRealtime(cur.id);
    return cur.id;
  }
  if (!pass) throw Object.assign(new Error('App password wajib diisi'), { status: 400 });
  if (store.one('SELECT 1 FROM email_accounts WHERE user_id=? AND email=?', uid, email)) {
    throw Object.assign(new Error('Email ini sudah terhubung'), { status: 409 });
  }
  const info = store.run('INSERT INTO email_accounts(user_id,email,password,host,port,folder,smtp_host,smtp_port) VALUES(?,?,?,?,?,?,?,?)',
    uid, email, pass, host, port, folder, smtpHost, smtpPort);
  const newId = Number(info.lastInsertRowid);
  restartRealtime(newId);
  return newId;
}
function deleteEmailAccount(uid, id) {
  getEmailAccount(id, uid);
  stopRealtime(Number(id));
  store.run('DELETE FROM email_accounts WHERE id=?', Number(id));
}

// ================================================================= email -> transaksi
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function matchAccount(uid, p) {
  const accs = store.all('SELECT * FROM accounts WHERE user_id=? AND archived=0', uid);
  const sameBank = (a) => (p.bankId && a.bank_id === p.bankId) || (a.institution && p.bank &&
    (norm(a.institution).includes(norm(p.bank)) || norm(p.bank).includes(norm(a.institution))));

  if (p.last4) {
    const hits = accs.filter((a) => a.last4 && String(a.last4).slice(-4) === p.last4);
    if (hits.length) return hits.find(sameBank) || hits[0];
  }
  const bankAccs = accs.filter(sameBank);
  if (bankAccs.length === 1) return bankAccs[0];
  if (bankAccs.length > 1) {
    if (p.creditCard) { const cc = bankAccs.filter((a) => a.type === 'credit_card'); if (cc.length === 1) return cc[0]; }
    const main = bankAccs.filter((a) => ['bank', 'ewallet'].includes(a.type));
    if (main.length === 1 && !p.creditCard) return main[0];
  }
  return null;
}

function categoryFor(uid, p) {
  const ruled = ruleCategory(uid, `${p.merchant || ''} ${p.description || ''} ${p.subject || ''}`, p.type);   // aturan buatan pengguna menang
  if (ruled) return ruled;
  if (p.merchant) {   // belajar dari pilihan kategori sebelumnya untuk merchant yang sama
    const prev = store.one(`SELECT category_id FROM transactions WHERE user_id=? AND status='confirmed' AND category_id IS NOT NULL
      AND lower(merchant)=lower(?) AND type=? ORDER BY date DESC LIMIT 1`, uid, p.merchant, p.type);
    if (prev) return prev.category_id;
  }
  if (p.category) {
    const c = store.one('SELECT id FROM categories WHERE user_id=? AND name=? AND kind=?', uid, p.category, p.type);
    if (c) return c.id;
  }
  return null;
}

function ingestEmail({ uid, emailId, sender, subject, date, text, allowUnknownSender = false, forceConfirm = null, emailAccountId = null,
  nearDupMinutes = 0 }) {
  emailId = `${uid}:${emailId}`;   // ID email unik per pengguna
  if (store.one('SELECT 1 FROM email_log WHERE email_id=?', emailId)) return { status: 'duplicate' };
  const parsed = parseEmail({ sender, subject, text, allowUnknownSender });
  const log = (result) => store.run(`INSERT OR IGNORE INTO email_log(email_id,user_id,sender,subject,received,result,email_account_id)
    VALUES(?,?,?,?,?,?,?)`, emailId, uid, sender, subject, date, result, emailAccountId);

  if (!parsed.isTransaction) { log(`skip: ${parsed.reason}`); return { status: 'skipped', parsed }; }
  // transaksi yang sama sudah masuk dari sumber lain (mis. notifikasi HP dan email bank untuk transaksi yang sama)
  if (nearDupMinutes > 0 && store.one(`SELECT 1 FROM transactions WHERE user_id=? AND type=? AND abs(amount-?)<0.01
      AND abs(julianday(?)-julianday(date))*1440 <= ?`, uid, parsed.type, parsed.amount, date, nearDupMinutes)) {
    log('skip: sudah tercatat dari sumber lain'); return { status: 'duplicate', parsed };
  }

  const acc = matchAccount(uid, parsed);
  const confirm = (forceConfirm ?? userCfg(uid).autoConfirm) && !!acc;
  const info = store.run(`INSERT INTO transactions(user_id,date,type,amount,account_id,category_id,description,merchant,source,status,
      email_id,bank,last4,is_cc,email_account_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    uid, date, parsed.type, parsed.amount, acc ? acc.id : null, categoryFor(uid, parsed), parsed.subject.slice(0, 120),
    parsed.merchant, 'email', confirm ? 'confirmed' : 'pending', emailId, parsed.bank, parsed.last4,
    parsed.creditCard ? 1 : 0, emailAccountId);
  log(`tx #${info.lastInsertRowid}: ${parsed.type} ${parsed.amount}${acc ? ' -> ' + acc.name : ' (akun belum cocok)'}`);
  return { status: 'created', id: Number(info.lastInsertRowid), parsed, account: acc ? acc.name : null };
}

function localIso(d) {
  const dt = d instanceof Date && !isNaN(d) ? d : new Date();
  return new Date(dt - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace('T', ' ');
}

// ================================================================= IMAP
function client(acc) {
  const port = Number(acc.port) || 993;
  return new ImapFlow({ host: acc.host, port, secure: port !== 143,   // 143 = IMAP biasa + STARTTLS
    auth: { user: acc.email, pass: acc.password }, logger: false, emitLogs: false });
}
const isGmail = (acc) => /gmail\.com$/i.test(acc.host);

async function pickFolder(c, acc) {
  if (acc.folder) return acc.folder;
  if (isGmail(acc)) {   // "All Mail" mencakup email yang diarsipkan / berlabel
    const all = (await c.list()).find((f) => f.specialUse === '\\All');
    if (all) return all.path;
  }
  return 'INBOX';
}

const fmtGmailDate = (d) => `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;

async function searchBankUids(c, acc, { since = null, uidFrom = null } = {}) {
  const senders = [...new Set([...ALL_DOMAINS, ...userCfg(acc.user_id).extraSenders])];
  const uids = new Set();
  const base = uidFrom ? { uid: `${uidFrom}:*` } : {};
  if (isGmail(acc)) {
    const q = `from:(${senders.join(' OR ')})${since ? ' after:' + fmtGmailDate(since) : ''}`;
    for (const u of (await c.search({ ...base, gmraw: q }, { uid: true })) || []) uids.add(u);
  } else {
    for (const s of senders) {
      const crit = { ...base, from: s, ...(since ? { since } : {}) };
      for (const u of (await c.search(crit, { uid: true })) || []) uids.add(u);
    }
  }
  // "uid N:*" selalu mengembalikan pesan terakhir walau UID-nya < N, jadi saring ulang
  return [...uids].filter((u) => !uidFrom || u >= uidFrom).sort((a, b) => a - b);
}

async function processUids(c, acc, uids, job) {
  const CHUNK = 25;
  for (let i = 0; i < uids.length; i += CHUNK) {
    if (job.cancel) { job.status = 'cancelled'; return; }
    const part = uids.slice(i, i + CHUNK);
    for await (const msg of c.fetch(part, { source: true }, { uid: true })) {
      try {
        const m = await simpleParser(msg.source);
        const sender = m.from?.value?.[0]?.address || m.from?.text || '';
        const emailId = m.messageId || crypto.createHash('sha1').update(`${sender}|${m.subject}|${m.date}`).digest('hex');
        const text = m.html ? htmlToText(m.html) : (m.text || '');
        const r = ingestEmail({ uid: acc.user_id, emailId, sender, subject: m.subject || '', date: localIso(m.date), text, emailAccountId: acc.id });
        job[r.status === 'created' ? 'created' : r.status === 'duplicate' ? 'duplicate' : 'skipped']++;
      } catch (e) {
        job.errors++;
        console.error(`[${acc.email}] gagal memproses email:`, e.message);
      }
      job.done++;
    }
  }
}

// ---------------------------------------------------------------- job (impor riwayat / sinkron)
const jobs = new Map();   // emailAccountId -> job terakhir

function runJob(id, kind, work) {
  const cur = jobs.get(id);
  if (cur && cur.status === 'running') return cur;
  const job = { kind, status: 'running', phase: 'menghubungkan', total: 0, done: 0, created: 0, skipped: 0,
    duplicate: 0, errors: 0, startedAt: new Date().toISOString(), finishedAt: null, message: '' };
  jobs.set(id, job);
  job.promise = (async () => {
    const acc = getEmailAccount(id);
    const c = client(acc);
    try {
      await c.connect();
      const folder = await pickFolder(c, acc);
      const lock = await c.getMailboxLock(folder, { readOnly: true });
      try {
        job.phase = 'mencari email bank';
        const uids = await work(c, acc, folder);
        job.total = uids.length;
        job.phase = 'memproses';
        await processUids(c, acc, uids, job);
        // tandai posisi terakhir mailbox agar sinkron berikutnya hanya mengambil email baru
        const st = acc.state[folder] || {};
        const uidValidity = String(c.mailbox.uidValidity);
        const lastUid = Math.max(st.uidValidity === uidValidity ? st.lastUid || 0 : 0, (c.mailbox.uidNext || 1) - 1);
        acc.state[folder] = { uidValidity, lastUid };
        store.run("UPDATE email_accounts SET state=?, last_sync_at=?, last_error='' WHERE id=?",
          JSON.stringify(acc.state), new Date().toISOString(), id);
      } finally { lock.release(); }
      if (job.status === 'running') job.status = 'done';
    } catch (e) {
      job.status = 'error';
      job.message = e.authenticationFailed ? 'Login gagal — cek alamat email & app password' : (e.responseText || e.message);
      store.run('UPDATE email_accounts SET last_error=? WHERE id=?', job.message, id);
    } finally {
      job.finishedAt = new Date().toISOString();
      job.phase = '';
      await c.logout().catch(() => {});
    }
    return job;
  })();
  return job;
}

/** Impor riwayat: semua email bank sejak tanggal tertentu (null = semua). */
function importHistory(id, sinceDate) {
  return runJob(Number(id), 'history', (c, acc) => searchBankUids(c, acc, { since: sinceDate }));
}

/** Sinkron email baru: berdasarkan UID terakhir; jika belum ada riwayat, ambil 30 hari terakhir. */
function syncNew(id) {
  return runJob(Number(id), 'sync', async (c, acc, folder) => {
    const st = acc.state[folder];
    if (st && st.uidValidity === String(c.mailbox.uidValidity) && st.lastUid) {
      return searchBankUids(c, acc, { uidFrom: st.lastUid + 1 });
    }
    return searchBankUids(c, acc, { since: new Date(Date.now() - 30 * 86400000) });
  });
}

async function syncAll(uid) {
  const ids = store.all('SELECT id FROM email_accounts WHERE user_id=? AND enabled=1', uid).map((r) => r.id);
  const results = [];
  for (const id of ids) { const j = syncNew(id); await j.promise; results.push({ id, ...publicJob(j) }); }
  return results;
}

const publicJob = (j) => j && (({ promise, cancel, ...rest }) => rest)(j);

async function testConnection(uid, b) {
  const email = String(b.email || '').trim();
  let acc;
  if (b.id) { acc = getEmailAccount(b.id, uid); if (b.password) acc.password = String(b.password).replace(/\s+/g, ''); }
  else acc = { user_id: uid, email, password: String(b.password || '').replace(/\s+/g, ''), host: b.host || presetFor(email)?.host, port: Number(b.port) || 993, folder: b.folder || '' };
  if (!acc.host) throw new Error('Server IMAP belum diisi');
  const c = client(acc);
  try {
    await c.connect();
    const folder = await pickFolder(c, acc);
    const lock = await c.getMailboxLock(folder, { readOnly: true });
    let found = 0;
    try { found = (await searchBankUids(c, acc, { since: new Date(Date.now() - 365 * 86400000) })).length; }
    finally { lock.release(); }
    return { folder, found };
  } catch (e) {
    throw new Error(e.authenticationFailed ? 'Login gagal — cek alamat email & app password' : (e.responseText || e.message));
  } finally { await c.logout().catch(() => {}); }
}

// ================================================================= realtime (IMAP IDLE)
const live = new Map();   // id -> { client, status, retry, timer }

function realtimeStatus(id) { return live.get(id)?.status || 'off'; }

function stopRealtime(id) {
  const l = live.get(id);
  if (!l) return;
  l.stopped = true;
  clearTimeout(l.timer); clearTimeout(l.debounce);
  l.client?.logout().catch(() => {});
  live.delete(id);
}

function restartRealtime(id) {
  stopRealtime(id);
  let acc;
  try { acc = getEmailAccount(id); } catch { return; }
  if (!acc.enabled || !userCfg(acc.user_id).realtime) return;
  const l = { status: 'connecting', retry: 0, stopped: false };
  live.set(id, l);

  const connect = async () => {
    if (l.stopped) return;
    const c = client(acc);
    l.client = c;
    c.on('exists', () => {   // email baru masuk -> sinkron (debounce agar beberapa email sekaligus cukup sekali)
      clearTimeout(l.debounce);
      l.debounce = setTimeout(() => syncNew(id), 4000);
    });
    c.on('close', () => {
      if (l.stopped) return;
      l.status = 'reconnecting';
      const delay = Math.min(300000, 5000 * 2 ** l.retry++);
      l.timer = setTimeout(connect, delay);
    });
    c.on('error', () => {});
    try {
      await c.connect();
      await c.mailboxOpen('INBOX', { readOnly: true });   // email baru selalu masuk INBOX; IMAP IDLE otomatis
      l.status = 'live'; l.retry = 0;
    } catch (e) {
      l.status = e.authenticationFailed ? 'auth-failed' : 'reconnecting';
      if (e.authenticationFailed) { l.stopped = true; return; }
    }
  };
  connect();
}

// Sinkron berkala (cadangan realtime): dicek tiap menit sesuai interval pilihan pemilik akun email.
let ticker = null;
function startBackground() {
  if (!ticker) {
    ticker = setInterval(() => {
      for (const a of store.all('SELECT id, user_id, last_sync_at FROM email_accounts WHERE enabled=1')) {
        const mins = userCfg(a.user_id).autoSyncMinutes;
        if (mins > 0 && Date.now() - new Date(a.last_sync_at || 0) >= mins * 60e3) syncNew(a.id);
      }
    }, 60e3);
  }
  for (const { id } of store.all('SELECT id FROM email_accounts')) restartRealtime(id);
}
/** Terapkan ulang setelan realtime milik satu pengguna. */
function refreshUser(uid) {
  for (const { id } of store.all('SELECT id FROM email_accounts WHERE user_id=?', uid)) restartRealtime(id);
}

module.exports = { PROVIDERS, presetFor, listEmailAccounts, getEmailAccount, saveEmailAccount, deleteEmailAccount, testConnection,
  importHistory, syncNew, syncAll, jobs, publicJob, ingestEmail, matchAccount, localIso, startBackground, refreshUser, userCfg, stopRealtime };
