// Integrax Sync — Cloudflare Worker + D1.
// Masuk dengan kode 6 digit yang dikirim ke email (tanpa password). Tiap pengguna punya satu "snapshot":
// data keuangannya dalam JSON (dikompres gzip). Perangkat mengambil snapshot, menggabungkannya dengan data
// lokal (per baris, perubahan terbaru menang), lalu menyimpan hasilnya dengan nomor versi supaya dua
// perangkat yang menyimpan bersamaan tidak saling menimpa (yang kalah mengambil ulang lalu menggabung lagi).

const CODE_LIFETIME = 10 * 60 * 1000;
const CODE_ATTEMPTS = 5;
const RESEND_WAIT = 60 * 1000;
const CODES_PER_HOUR = 5;           // per email
const CODES_PER_HOUR_IP = 20;       // per alamat IP
const SESSION_LIFETIME = 365 * 24 * 60 * 60 * 1000;
const MAX_JSON = 12 * 1024 * 1024;  // data mentah yang dikirim perangkat
const MAX_STORED = 1900 * 1024;     // batas satu nilai D1 (2 MB) setelah dikompres
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const FROM = "Integrax <noreply@integrax.web.id>";
const INBOX_DOMAIN = "integrax.web.id";
const INBOX_MAX_RAW = 2 * 1024 * 1024;  // email lebih besar dari ini ditolak
const INBOX_MAX_TEXT = 200 * 1024;      // isi teks / html yang disimpan
const INBOX_KEEP = 500;                 // email belum diambil per pengguna
const INBOX_DAYS = 30;                  // email belum diambil dihapus setelah ini

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400",
};

class Problem extends Error {
  constructor(status, code, extra) { super(code); this.status = status; this.code = code; this.extra = extra; }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS },
  });
}

const clean = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);

async function sha256(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function randomCode() {
  const limit = Math.floor(0x100000000 / 1000000) * 1000000;
  const w = new Uint32Array(1);
  do crypto.getRandomValues(w); while (w[0] >= limit);
  return String(w[0] % 1000000).padStart(6, "0");
}
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function gzip(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).text();
}

async function readJson(request, limit) {
  const len = Number(request.headers.get("Content-Length") || 0);
  if (len > limit) throw new Problem(413, "too-large");
  const text = await request.text();
  if (text.length > limit) throw new Problem(413, "too-large");
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : {};
  } catch { throw new Problem(400, "bad-request"); }
}

import PostalMime from "postal-mime";

export default {
  async email(message, env) {
    try { await receiveMail(message, env); }
    catch (e) { console.log("email gagal", e && e.stack); message.setReject("Temporary error"); }
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
    try {
      if (url.pathname === "/" || url.pathname === "/health") return json({ service: "integrax-sync", ok: true });
      if (!env.DB) throw new Problem(503, "unavailable");
      const p = url.pathname, m = request.method;
      if (p === "/auth/start" && m === "POST") return json(await startSignIn(env, await readJson(request, 4096), request));
      if (p === "/auth/verify" && m === "POST") return json(await verifyCode(env, await readJson(request, 4096)));

      const me = await signedIn(env, request);
      if (p === "/auth/logout" && m === "POST") {
        await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(me.session).run();
        return json({ ok: true });
      }
      if (p === "/me" && m === "GET") return json(await profile(env, me));
      if (p === "/me" && m === "DELETE") {
        await env.DB.batch([
          env.DB.prepare("DELETE FROM snapshots WHERE user_id = ?").bind(me.id),
          env.DB.prepare("DELETE FROM snapshot_history WHERE user_id = ?").bind(me.id),
          env.DB.prepare("DELETE FROM inbox WHERE user_id = ?").bind(me.id),
          env.DB.prepare("DELETE FROM inbox_addr WHERE user_id = ?").bind(me.id),
          env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(me.id),
          env.DB.prepare("DELETE FROM users WHERE id = ?").bind(me.id),
        ]);
        return json({ ok: true });
      }
      const dev = p.match(/^\/me\/devices\/([0-9a-f]{64})$/);
      if (dev && m === "DELETE") {
        await env.DB.prepare("DELETE FROM sessions WHERE token = ? AND user_id = ?").bind(dev[1], me.id).run();
        return json({ ok: true });
      }
      if (p === "/me/inbox-address" && m === "GET") return json(await inboxAddress(env, me, false));
      if (p === "/me/inbox-address" && m === "POST") return json(await inboxAddress(env, me, true));
      if (p === "/inbox" && m === "GET") return json(await listInbox(env, me));
      if (p === "/inbox/ack" && m === "POST") return json(await ackInbox(env, me, await readJson(request, 65536)));
      if (p === "/sync" && m === "GET") return json(await pull(env, me, url.searchParams.get("have")));
      if (p === "/sync" && m === "PUT") return json(await push(env, me, await readJson(request, MAX_JSON)));
      if (p === "/sync/history" && m === "GET") return json(await listHistory(env, me));
      const hist = p.match(/^\/sync\/history\/(\d{4}-\d{2}-\d{2})$/);
      if (hist && m === "GET") return json(await getHistory(env, me, hist[1]));
      throw new Problem(404, "not-found");
    } catch (e) {
      if (e instanceof Problem) return json({ error: e.code, ...(e.extra || {}) }, e.status);
      console.log("error", e && e.stack);
      return json({ error: "server" }, 500);
    }
  },
};

// ── Masuk ──

async function startSignIn(env, body, request) {
  const email = clean(body.email, 254).toLowerCase();
  if (!EMAIL.test(email)) throw new Problem(400, "bad-email");
  const now = Date.now();
  const ipKey = "ip:" + (await sha256(request.headers.get("CF-Connecting-IP") || "unknown"));
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n, MAX(created) AS last FROM code_log WHERE key = ? AND created > ?")
    .bind(email, now - 3600000).first();
  if (recent.last && now - recent.last < RESEND_WAIT) throw new Problem(429, "wait", { wait: Math.ceil((RESEND_WAIT - (now - recent.last)) / 1000) });
  if (recent.n >= CODES_PER_HOUR) throw new Problem(429, "too-many");
  const fromIp = await env.DB.prepare("SELECT COUNT(*) AS n FROM code_log WHERE key = ? AND created > ?").bind(ipKey, now - 3600000).first();
  if (fromIp.n >= CODES_PER_HOUR_IP) throw new Problem(429, "too-many");

  const code = randomCode();
  await env.DB.batch([
    env.DB.prepare("INSERT OR REPLACE INTO codes (email, hash, expires, attempts) VALUES (?, ?, ?, 0)")
      .bind(email, await sha256(email + "|" + code), now + CODE_LIFETIME),
    env.DB.prepare("INSERT INTO code_log (key, created) VALUES (?, ?), (?, ?)").bind(email, now, ipKey, now),
    env.DB.prepare("DELETE FROM code_log WHERE created < ?").bind(now - 86400000),
  ]);
  await sendCode(env, email, code);
  return { ok: true, expires: CODE_LIFETIME / 1000 };
}

async function sendCode(env, email, code) {
  if (!env.RESEND_API_KEY) {
    // Hanya untuk `wrangler dev` dengan DEV_LOG_CODES=1 di .dev.vars; server sungguhan tidak punya setelan ini.
    if (env.DEV_LOG_CODES === "1") { console.log("DEV kode masuk untuk " + email + ": " + code); return; }
    throw new Problem(503, "email-unavailable");
  }
  const text = `Kode masuk Integrax kamu: ${code}\n\nBerlaku 10 menit. Kalau kamu tidak sedang masuk ke Integrax, abaikan email ini.`;
  const html = '<div style="font-family:Segoe UI,Arial,sans-serif;max-width:420px;margin:auto;padding:24px;color:#14142b">' +
    '<div style="font-size:20px;font-weight:800;color:#5B3DF5">integra<span style="color:#00A6E0">x</span></div>' +
    '<p style="font-size:15px">Kode masuk Integrax kamu:</p>' +
    '<p style="font-size:34px;letter-spacing:8px;font-weight:700;margin:18px 0">' + code + '</p>' +
    '<p style="font-size:13px;color:#5d5f7a">Berlaku 10 menit. Kalau kamu tidak sedang masuk ke Integrax, abaikan email ini.</p></div>';
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + String(env.RESEND_API_KEY).trim(), "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.EMAIL_FROM || FROM, to: [email], subject: "Kode masuk Integrax: " + code, text, html }),
  });
  if (!r.ok) {
    console.log("resend gagal " + r.status + " " + (await r.text()).slice(0, 300));
    throw new Problem(502, "email-failed");
  }
}

async function verifyCode(env, body) {
  const email = clean(body.email, 254).toLowerCase();
  const code = clean(body.code, 12).replace(/\D/g, "");
  if (!EMAIL.test(email) || code.length !== 6) throw new Problem(400, "bad-code");
  const now = Date.now();
  const row = await env.DB.prepare("SELECT hash, expires, attempts FROM codes WHERE email = ?").bind(email).first();
  if (!row || row.expires < now) throw new Problem(400, "expired");
  if (row.attempts >= CODE_ATTEMPTS) throw new Problem(429, "too-many");
  if (!sameText(row.hash, await sha256(email + "|" + code))) {
    await env.DB.prepare("UPDATE codes SET attempts = attempts + 1 WHERE email = ?").bind(email).run();
    throw new Problem(400, row.attempts + 1 >= CODE_ATTEMPTS ? "too-many" : "wrong-code");
  }
  await env.DB.prepare("DELETE FROM codes WHERE email = ?").bind(email).run();

  let user = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
  if (!user) {
    user = { id: crypto.randomUUID() };
    await env.DB.prepare("INSERT INTO users (id, email, created) VALUES (?, ?, ?)").bind(user.id, email, now).run();
  }
  const token = randomToken();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO sessions (token, user_id, device, created, used) VALUES (?, ?, ?, ?, ?)")
      .bind(await sha256(token), user.id, clean(body.device, 60), now, now),
    env.DB.prepare("DELETE FROM sessions WHERE used < ?").bind(now - SESSION_LIFETIME),
  ]);
  return { token, email };
}

async function signedIn(env, request) {
  const h = request.headers.get("Authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!token || token.length > 100) throw new Problem(401, "signed-out");
  const hash = await sha256(token);
  const now = Date.now();
  const row = await env.DB.prepare("SELECT u.id, u.email, s.used FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?")
    .bind(hash).first();
  if (!row || row.used < now - SESSION_LIFETIME) throw new Problem(401, "signed-out");
  if (now - row.used > 600000) await env.DB.prepare("UPDATE sessions SET used = ? WHERE token = ?").bind(now, hash).run();
  return { id: row.id, email: row.email, session: hash };
}

async function profile(env, me) {
  const snap = await env.DB.prepare("SELECT version, size, updated, device FROM snapshots WHERE user_id = ?").bind(me.id).first();
  const { results } = await env.DB.prepare("SELECT token, device, created, used FROM sessions WHERE user_id = ? ORDER BY used DESC")
    .bind(me.id).all();
  return {
    email: me.email,
    cloud: snap ? { version: snap.version, size: snap.size, updated: snap.updated, device: snap.device } : null,
    devices: results.map((s) => ({ id: s.token, device: s.device, created: s.created, used: s.used, current: s.token === me.session })),
  };
}

// ── Sinkron ──

async function pull(env, me, have) {
  const row = await env.DB.prepare("SELECT version, epoch, data, updated FROM snapshots WHERE user_id = ?").bind(me.id).first();
  if (!row) return { version: 0, epoch: null, data: null };
  if (have != null && Number(have) === row.version) return { version: row.version, epoch: row.epoch, unchanged: true };
  return { version: row.version, epoch: row.epoch, updated: row.updated, data: JSON.parse(await gunzip(new Uint8Array(row.data))) };
}

async function push(env, me, body) {
  const base = Number(body.base);
  const epoch = clean(body.epoch, 64);
  if (!Number.isInteger(base) || base < 0 || !epoch || !body.data || typeof body.data !== "object") throw new Problem(400, "bad-request");
  const text = JSON.stringify(body.data);
  const packed = await gzip(text);
  if (packed.length > MAX_STORED) throw new Problem(413, "too-large");
  const now = Date.now();
  const device = clean(body.device, 60);
  let res;
  if (base === 0) {
    res = await env.DB.prepare("INSERT OR IGNORE INTO snapshots (user_id, version, epoch, data, size, updated, device) VALUES (?, 1, ?, ?, ?, ?, ?)")
      .bind(me.id, epoch, packed, text.length, now, device).run();
  } else {
    // riwayat: simpan isi lama sebelum ditimpa pertama kali hari ini, hapus yang lebih dari HISTORY_DAYS hari
    const today = wibDay(now);
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO snapshot_history (user_id, day, data, size, updated, device) SELECT user_id, ?, data, size, updated, device FROM snapshots WHERE user_id = ? AND version = ?")
        .bind(today, me.id, base),
      env.DB.prepare("DELETE FROM snapshot_history WHERE user_id = ? AND day < ?").bind(me.id, wibDay(now - HISTORY_DAYS * 86400000)),
    ]);
    // simpan hanya jika versi di server masih sama dengan yang terakhir dilihat perangkat ini
    res = await env.DB.prepare("UPDATE snapshots SET version = version + 1, epoch = ?, data = ?, size = ?, updated = ?, device = ? WHERE user_id = ? AND version = ?")
      .bind(epoch, packed, text.length, now, device, me.id, base).run();
  }
  if (!res.meta.changes) {
    const cur = await env.DB.prepare("SELECT version FROM snapshots WHERE user_id = ?").bind(me.id).first();
    throw new Problem(409, "conflict", { version: cur ? cur.version : 0 });
  }
  return { version: base + 1, updated: now };
}

const HISTORY_DAYS = 14;
/** Tanggal WIB (UTC+7) dari waktu ms. */
const wibDay = (ms) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);

async function listHistory(env, me) {
  const { results } = await env.DB.prepare("SELECT day, size, updated, device FROM snapshot_history WHERE user_id = ? ORDER BY day DESC")
    .bind(me.id).all();
  return { days: results };
}

async function getHistory(env, me, day) {
  const row = await env.DB.prepare("SELECT data, updated FROM snapshot_history WHERE user_id = ? AND day = ?").bind(me.id, day).first();
  if (!row) throw new Problem(404, "not-found");
  return { day, updated: row.updated, data: JSON.parse(await gunzip(new Uint8Array(row.data))) };
}

// ── Teruskan email bank ke Integrax ──
// Email Routing Cloudflare (catch-all integrax.web.id → Worker ini) memanggil email(). Alamat tx-xxxx milik
// satu pengguna; isinya ditampung sampai perangkat pengguna mengambilnya, mengubahnya jadi transaksi, lalu
// menghapusnya dengan /inbox/ack. Server tidak membaca isi transaksi — penguraian dilakukan di aplikasi.

function randomAddr() {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return "tx-" + Array.from(b, (x) => abc[x % 32]).join("");
}

async function inboxAddress(env, me, renew) {
  let row = await env.DB.prepare("SELECT addr FROM inbox_addr WHERE user_id = ?").bind(me.id).first();
  if (!row || renew) {
    const addr = randomAddr();
    await env.DB.prepare("INSERT INTO inbox_addr (addr, user_id, created) VALUES (?, ?, ?) " +
      "ON CONFLICT (user_id) DO UPDATE SET addr = excluded.addr, created = excluded.created").bind(addr, me.id, Date.now()).run();
    row = { addr };
  }
  return { address: row.addr + "@" + INBOX_DOMAIN };
}

function gmailConfirm(mail, text) {
  const from = (mail.from && mail.from.address || "").toLowerCase();
  if (!/^forwarding-noreply@google\.com$/.test(from)) return null;
  // isi bisa berupa HTML: buang tag dulu supaya kode & tautan terbaca
  const plain = String(text || "").replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ");
  const all = (mail.subject || "") + "\n" + plain + "\n" + text;
  const code = (/\(#(\d{6,12})\)/.exec(mail.subject || "") || /(?:code|kode)[^\d]{0,80}?(\d{6,12})\b/i.exec(plain)
    || /(?:konfirmasi|confirmation|verifikasi|verification)[^\d]{0,120}?\b(\d{8,10})\b/i.exec(plain) || [])[1] || "";
  const link = (/https:\/\/mail(?:-settings)?\.google\.com\/mail\/[^\s<>"')]+/.exec(all) || [])[0] || "";
  const who = (/([^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,})/i.exec((mail.subject || "").replace(/forwarding-noreply@google\.com/i, "")) || [])[1] || "";
  return { code, link, who };
}

async function receiveMail(message, env) {
  const local = String(message.to || "").toLowerCase().split("@")[0].replace(/\+.*$/, "");
  const owner = /^tx-[a-z0-9]{6,20}$/.test(local)
    ? await env.DB.prepare("SELECT user_id FROM inbox_addr WHERE addr = ?").bind(local).first() : null;
  if (!owner) { message.setReject("Alamat tidak dikenal"); return; }
  if (message.rawSize > INBOX_MAX_RAW) { message.setReject("Email terlalu besar"); return; }

  const mail = await PostalMime.parse(message.raw);
  const text = (mail.text || "").slice(0, INBOX_MAX_TEXT);
  const html = mail.text ? "" : (mail.html || "").slice(0, INBOX_MAX_TEXT);
  const confirm = gmailConfirm(mail, text || html);
  const sender = clean(mail.from && mail.from.address || message.from, 254).toLowerCase();
  const msgId = clean(mail.messageId || message.headers.get("message-id") || "", 300) ||
    "h:" + (await sha256(sender + "|" + mail.subject + "|" + mail.date + "|" + text.slice(0, 2000)));
  const date = Date.parse(mail.date || "") || Date.now();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO inbox (user_id, kind, msg_id, sender, subject, text, html, date, received) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(owner.user_id, confirm ? "gmail-confirm" : "mail", msgId, sender, clean(mail.subject, 500),
        confirm ? JSON.stringify(confirm) : text, confirm ? "" : html, date, now),
    // batasi tampungan: buang yang terlalu lama / terlalu banyak
    env.DB.prepare("DELETE FROM inbox WHERE user_id = ? AND (received < ? OR id NOT IN (SELECT id FROM inbox WHERE user_id = ? ORDER BY id DESC LIMIT ?))")
      .bind(owner.user_id, now - INBOX_DAYS * 86400000, owner.user_id, INBOX_KEEP),
  ]);
}

async function listInbox(env, me) {
  const { results } = await env.DB.prepare("SELECT id, kind, msg_id, sender, subject, text, html, date, received FROM inbox WHERE user_id = ? ORDER BY id LIMIT 100")
    .bind(me.id).all();
  return {
    items: results.map((r) => r.kind === "gmail-confirm"
      ? { id: r.id, kind: r.kind, received: r.received, ...JSON.parse(r.text || "{}") }
      : { id: r.id, kind: r.kind, msgId: r.msg_id, sender: r.sender, subject: r.subject, text: r.text, html: r.html, date: r.date, received: r.received }),
  };
}

async function ackInbox(env, me, body) {
  const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter(Number.isInteger).slice(0, 200);
  if (!ids.length) return { ok: true, removed: 0 };
  const r = await env.DB.prepare(`DELETE FROM inbox WHERE user_id = ? AND id IN (${ids.map(() => "?").join(",")})`).bind(me.id, ...ids).run();
  return { ok: true, removed: r.meta.changes };
}
