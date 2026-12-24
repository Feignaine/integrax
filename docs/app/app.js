// Integrax - frontend (vanilla JS)
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rp = (n, sign = false) => {
  const v = Math.round(Number(n) || 0);
  const locale = window.IntegraxI18n?.enLocale?.() || 'id-ID';
  const s = 'Rp ' + Math.abs(v).toLocaleString(locale);
  return v < 0 ? '−' + s : (sign && v > 0 ? '+' + s : s);
};
const pad = (n) => String(n).padStart(2, '0');
const nowLocal = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const thisMonth = () => nowLocal().slice(0, 7);
const monthName = (ym) => new Date(ym + '-01T00:00').toLocaleDateString(window.IntegraxI18n?.enLocale?.() || 'id-ID', { month: 'long', year: 'numeric' });
const dayName = (d) => new Date(d.slice(0, 10) + 'T00:00').toLocaleDateString(window.IntegraxI18n?.enLocale?.() || 'id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

const T = (text) => window.IntegraxI18n?.t(text) || text;
const TYPE_LABEL = { bank: T('Rekening Bank'), debit_card: T('Kartu Debit'), ewallet: 'E-Wallet', cash: T('Tunai'), credit_card: T('Kartu Kredit') };
const TYPE_ICON = { bank: '🏦', debit_card: '💳', ewallet: '📱', cash: '💵', credit_card: '💳' };
const TX_LABEL = { income: T('Pemasukan'), expense: T('Pengeluaran'), transfer: T('Transfer') };

/** Versi aplikasi Android offline: data di HP, tanpa login/server (lihat mobile/). */
const OFFLINE = !!window.INTEGRAX_OFFLINE;
const NATIVE = () => window.IntegraxNative || null;
/** Versi web offline (PWA, mis. iPhone): sama seperti Android tapi tanpa "Bagikan → Integrax" & backup otomatis. */
const WEBAPP = OFFLINE && !window.IntegraxNative?.native;
/** Aplikasi PC (Windows/macOS/Linux, lihat desktop/). */
const DESKTOP = OFFLINE && !!window.IntegraxDesktop;

const state = { view: 'dashboard', user: null, month: thisMonth(), accounts: [], netWorth: {}, categories: [], banks: [], providers: {},
  txFilter: { status: 'confirmed', account: '', type: '', q: '', category: '' } };

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    method: opts.method || 'GET',
    headers: { 'X-MT': '1', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.auth) { showAuth(); throw new Error('Sesi berakhir, silakan login lagi'); }
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2800);
}
async function guard(fn) { try { return await fn(); } catch (e) { toast('⚠️ ' + e.message); } }

async function loadRefs() {
  if (authSt.site === 'admin') { state.accounts = []; state.categories = []; return; }   // situs admin: tanpa data keuangan
  const [a, c] = await Promise.all([api('/accounts'), api('/categories')]);
  state.accounts = a.accounts; state.netWorth = a.netWorth; state.categories = c;
}
const accById = (id) => state.accounts.find((a) => a.id === Number(id));
const liveAccounts = () => state.accounts.filter((a) => !a.archived);

// ================================================================= router
const views = {};
async function show(view) {
  const n = show.seq = (show.seq || 0) + 1;   // hanya tampilan terakhir yang digambar (mis. sinkron vs. pindah tab)
  state.view = view;
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  await guard(async () => { await loadRefs(); if (n === show.seq) await views[view]($('#view')); });
}
$('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) show(b.dataset.view); });
$('#fab').addEventListener('click', () => txModal());

// ================================================================= components
const bankBy = (key) => state.banks.find((b) => b.id === key) || state.banks.find((b) => b.name === key);
/** Logo bank (gambar) atau badge inisial berwarna sebagai cadangan. */
function logo(key, { size = 40, color, icon } = {}) {
  const b = key ? bankBy(key) : null;
  const bg = color || b?.color || '#64748b';
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px`;
  if (b?.logo) return `<span class="logo img" style="${style}"><img src="${b.logo}" alt="${esc(b.name)}" loading="lazy"></span>`;
  const initials = b ? b.name.replace(/^(bank|by)\s+/i, '').split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase() : '';
  return `<span class="logo" style="${style};background:${esc(bg)}">${initials ? esc(initials) : (icon || '🏦')}</span>`;
}
const accountLogo = (a, size = 40) => a ? logo(a.bank_id || a.institution, { size, color: a.color, icon: TYPE_ICON[a.type] }) : logo(null, { size, icon: '❔' });

function txRow(t) {
  const icon = t.type === 'transfer' ? '🔁' : (t.category_icon || (t.type === 'income' ? '⬇️' : '⬆️'));
  const title = t.merchant || t.description || t.category_name || TX_LABEL[t.type];
  const mini = (id) => { const a = accById(id); return a ? accountLogo(a, 16) + ' ' + esc(a.name) : '?'; };
  const acc = t.type === 'transfer' ? `${mini(t.account_id)} → ${mini(t.to_account_id)}`
    : t.account_id ? mini(t.account_id)
    : `${t.bank ? logo(t.bank, { size: 16 }) + ' ' + esc(t.bank) + (t.last4 ? ' ••' + esc(t.last4) : '') + ' · ' : ''}<i>akun belum dipilih</i>`;
  const sign = t.type === 'income' ? '+' : t.type === 'expense' ? '−' : '';
  return `<div class="tx" data-id="${t.id}">
    <div class="ic">${esc(icon)}</div>
    <div class="main">
      <div class="title">${esc(title)}</div>
      <div class="muted small sub">${acc}
        ${t.category_name ? ' · ' + esc(t.category_name) : ''}
        ${t.source === 'email' ? ' <span class="badge mail">✉️ email</span>' : ''}
        ${t.status === 'pending' ? ' <span class="badge warn">perlu review</span>' : ''}</div>
    </div>
    <div class="amt ${t.type}">${sign}${rp(t.amount)}<div class="muted small">${esc(t.date.slice(11, 16))}</div></div>
  </div>`;
}
function txList(list, emptyMsg = 'Belum ada transaksi') {
  if (!list.length) return `<div class="empty">${emptyMsg}</div>`;
  let html = '', day = '';
  for (const t of list) {
    if (t.date.slice(0, 10) !== day) { day = t.date.slice(0, 10); html += `<div class="day">${dayName(day)}</div>`; }
    html += txRow(t);
  }
  return html;
}
function bindTxClicks(root, list, after) {
  root.addEventListener('click', (e) => {
    const r = e.target.closest('.tx'); if (!r) return;
    const t = list.find((x) => x.id === Number(r.dataset.id)); if (t) txModal(t, after);
  });
}
function accountOptions(selected, { includeEmpty = true, exclude } = {}) {
  const groups = {};
  for (const a of liveAccounts()) if (a.id !== exclude) (groups[a.type] ||= []).push(a);
  let html = includeEmpty ? '<option value="">— pilih akun —</option>' : '';
  for (const [type, list] of Object.entries(groups)) {
    html += `<optgroup label="${TYPE_LABEL[type]}">` + list.map((a) =>
      `<option value="${a.id}" ${Number(selected) === a.id ? 'selected' : ''}>${esc(a.name)}${a.last4 ? ' ••' + esc(a.last4) : ''}</option>`).join('') + '</optgroup>';
  }
  return html;
}
/** Pemilih akun berlogo (sumber / tujuan uang). Nilai terpilih ada di element.dataset.value */
function accountPicker(id, selected) { return accountPickerOf(id, liveAccounts(), selected); }
function accountPickerOf(id, list, selected) {
  if (!list.length) return '<div class="muted small">Belum ada rekening bank.</div><div class="picker" id="' + id + '" data-value=""></div>';
  if (!list.some((a) => a.id === Number(selected))) selected = '';
  return `<div class="picker" id="${id}" data-value="${selected || ''}">${list.map((a) => `
    <button type="button" class="chip ${Number(selected) === a.id ? 'on' : ''}" data-id="${a.id}">${accountLogo(a, 30)}
      <span><b>${esc(a.name)}${a.last4 ? ' <small>••' + esc(a.last4) + '</small>' : ''}</b>
      <small>${a.type === 'credit_card' ? 'sisa limit ' + rp(a.available) : rp(a.balance)}</small></span></button>`).join('')}</div>`;
}
function bindPicker(el, onChange) {
  el.onclick = (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    el.dataset.value = b.dataset.id;
    $$('.chip', el).forEach((c) => c.classList.toggle('on', c === b));
    onChange?.(b.dataset.id);
  };
}
function categoryOptions(kind, selected) {
  return '<option value="">— tanpa kategori —</option>' + state.categories.filter((c) => c.kind === kind)
    .map((c) => `<option value="${c.id}" ${Number(selected) === c.id ? 'selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('');
}

function cashflowChart(data) {
  const W = 640, H = 230, P = { l: 8, r: 8, t: 14, b: 34 };
  const max = Math.max(1, ...data.flatMap((d) => [d.income, d.expense]));
  const gw = (W - P.l - P.r) / data.length, bw = Math.min(26, gw * 0.32);
  const y = (v) => P.t + (H - P.t - P.b) * (1 - v / max);
  let bars = '', pts = [];
  data.forEach((d, i) => {
    const cx = P.l + gw * i + gw / 2;
    bars += `<rect x="${cx - bw - 2}" y="${y(d.income)}" width="${bw}" height="${H - P.b - y(d.income)}" rx="4" fill="var(--income)"><title>Pemasukan ${rp(d.income)}</title></rect>`;
    bars += `<rect x="${cx + 2}" y="${y(d.expense)}" width="${bw}" height="${H - P.b - y(d.expense)}" rx="4" fill="var(--expense)"><title>Pengeluaran ${rp(d.expense)}</title></rect>`;
    const lbl = new Date(d.month + '-01T00:00').toLocaleDateString('id-ID', { month: 'short' });
    bars += `<text x="${cx}" y="${H - 18}" text-anchor="middle" font-size="12" fill="var(--muted)">${lbl}</text>`;
    bars += `<text x="${cx}" y="${H - 4}" text-anchor="middle" font-size="10" fill="${d.net >= 0 ? 'var(--income)' : 'var(--expense)'}">${d.net >= 0 ? '+' : '−'}${shortNum(Math.abs(d.net))}</text>`;
  });
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}">
    <line x1="${P.l}" x2="${W - P.r}" y1="${H - P.b}" y2="${H - P.b}" stroke="var(--line)"/>${bars}</svg></div>
    <div class="legend"><span><i style="background:var(--income)"></i>Pemasukan</span><span><i style="background:var(--expense)"></i>Pengeluaran</span><span>angka bawah = net cashflow</span></div>`;
}
function shortNum(v) {
  if (v >= 1e9) return (v / 1e9).toFixed(1).replace('.0', '') + 'M';
  if (v >= 1e6) return (v / 1e6).toFixed(1).replace('.0', '') + (window.IntegraxI18n?.locale === 'en' ? 'M' : 'jt');
  if (v >= 1e3) return Math.round(v / 1e3) + (window.IntegraxI18n?.locale === 'en' ? 'K' : 'rb');
  return String(Math.round(v));
}
function monthPicker(id) {
  return `<div class="row"><button class="btn" data-mstep="-1">‹</button>
    <input type="month" id="${id}" value="${state.month}" style="width:auto">
    <button class="btn" data-mstep="1">›</button></div>`;
}
function bindMonthPicker(root, id, rerender) {
  $('#' + id, root).addEventListener('change', (e) => { state.month = e.target.value || thisMonth(); rerender(); });
  $$('[data-mstep]', root).forEach((b) => b.addEventListener('click', () => {
    const [y, m] = state.month.split('-').map(Number);
    const d = new Date(y, m - 1 + Number(b.dataset.mstep), 1);
    state.month = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; rerender();
  }));
}

// ================================================================= dashboard
views.dashboard = async (root) => {
  const [sum, cf, recent, bud] = await Promise.all([
    api('/summary?month=' + state.month), api('/cashflow?months=6&end=' + state.month),
    api('/transactions?month=' + state.month), api('/budgets?month=' + state.month)]);
  const budSet = bud.items.filter((i) => i.budget != null).sort((a, b) => b.pct - a.pct);
  const budPct = bud.totalBudget ? bud.totalSpent / bud.totalBudget : 0;
  const budgetCard = budSet.length ? `<div class="card" style="margin-top:14px" id="dash-budget">
      <div class="row spread"><h2 style="margin:0">🎯 Budget bulan ini</h2><button class="btn" id="go-budget">Kelola</button></div>
      <div class="row spread" style="margin-top:10px"><span>${rp(bud.totalSpent)} <span class="muted small">dari ${rp(bud.totalBudget)}</span></span>
        <b class="${budgetLevel(budPct)}">${Math.round(budPct * 100)}%</b></div>${budgetBar(budPct)}
      ${budSet.slice(0, 4).map((i) => `<div class="cat"><div class="row spread small"><span>${esc(i.icon)} ${esc(i.name)}</span>
        <span class="${budgetLevel(i.pct)}">${i.remaining >= 0 ? 'sisa ' + rp(i.remaining) : 'lebih ' + rp(-i.remaining)}</span></div>${budgetBar(i.pct)}</div>`).join('')}
    </div>`
    : `<div class="card muted" style="margin-top:14px;cursor:pointer" id="dash-budget">🎯 Atur budget bulanan per kategori untuk mengontrol pengeluaran — <b>klik di sini</b></div>`;
  const nw = state.netWorth;
  const exp = sum.byCategory.filter((c) => c.type === 'expense'), inc = sum.byCategory.filter((c) => c.type === 'income');
  const catBlock = (list, total, cls) => list.length ? list.map((c) => `<div class="cat">
      <div class="row spread"><span>${esc(c.icon)} ${esc(c.name)} <span class="muted small">(${c.n}x)</span></span><b class="${cls}">${rp(c.total)}</b></div>
      <div class="bar"><i style="width:${(c.total / total * 100).toFixed(1)}%;background:var(--${cls})"></i></div></div>`).join('')
    : '<div class="empty">Belum ada data</div>';
  const ccDue = liveAccounts().filter((a) => a.type === 'credit_card' && a.outstanding > 0);

  root.innerHTML = `
    ${sum.pending ? `<div class="banner" id="pending-banner">✉️ <b>${sum.pending} transaksi</b> dari email bank menunggu review — klik untuk cek</div>` : ''}
    <div class="grid g2">
      <div class="card hero">
        <div class="muted">Kekayaan bersih</div>
        <div class="big">${rp(nw.net)}</div>
        <div class="row" style="margin-top:10px;gap:22px">
          <div><div class="muted small">Aset (bank, e-wallet, tunai)</div><b>${rp(nw.assets)}</b></div>
          <div><div class="muted small">Utang kartu kredit</div><b>${rp(nw.debt)}</b></div>
        </div>
      </div>
      <div class="card">
        <div class="row spread"><h2 style="margin:0">${monthName(state.month)}</h2>${monthPicker('dash-month')}</div>
        <div class="grid g3" style="margin-top:12px;grid-template-columns:repeat(3,1fr)">
          <div><div class="muted small">Pemasukan</div><div class="mid income">${rp(sum.income)}</div></div>
          <div><div class="muted small">Pengeluaran</div><div class="mid expense">${rp(sum.expense)}</div></div>
          <div><div class="muted small">Cashflow</div><div class="mid ${sum.net >= 0 ? 'income' : 'expense'}">${rp(sum.net, true)}</div></div>
        </div>
        ${sum.income > 0 ? `<div class="muted small" style="margin-top:8px">Rasio tabungan: <b>${Math.round(sum.net / sum.income * 100)}%</b> dari pemasukan</div>` : ''}
      </div>
    </div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h2>Cashflow 6 bulan</h2>${cashflowChart(cf)}</div>
      <div class="card"><h2>Pengeluaran per kategori</h2>${catBlock(exp, sum.expense || 1, 'expense')}
        ${inc.length ? `<h2 style="margin-top:18px">Pemasukan per kategori</h2>${catBlock(inc, sum.income || 1, 'income')}` : ''}</div>
    </div>
    ${budgetCard}
    ${ccDue.length ? `<div class="card" style="margin-top:14px"><h2>Tagihan kartu kredit</h2>${ccDue.map((a) =>
      `<div class="row spread" style="padding:6px 0"><span>💳 ${esc(a.name)} ${a.due_day ? `<span class="muted small">· jatuh tempo tgl ${a.due_day}</span>` : ''}</span><b class="expense">${rp(a.outstanding)}</b></div>`).join('')}</div>` : ''}
    <div class="card" style="margin-top:14px"><div class="row spread"><h2 style="margin:0">Transaksi terbaru</h2><button class="btn" id="see-all">Lihat semua</button></div>
      <div id="recent">${txList(recent.slice(0, 10), 'Belum ada transaksi bulan ini. Tekan ＋ untuk menambah.')}</div></div>`;

  bindMonthPicker(root, 'dash-month', () => show('dashboard'));
  bindTxClicks($('#recent', root), recent, () => show('dashboard'));
  $('#see-all', root).onclick = () => show('transactions');
  $('#dash-budget', root).onclick = () => show('budget');
  $('#pending-banner', root)?.addEventListener('click', () => { state.txFilter.status = 'pending'; show('transactions'); });
  if (!state.accounts.length) {
    root.insertAdjacentHTML('afterbegin', `<div class="banner" id="first-acc">👋 Mulai dengan menambahkan rekening bank, e-wallet, atau kartu kamu — klik di sini</div>`);
    $('#first-acc').onclick = () => accountModal();
  }
};

// ================================================================= transaksi
views.transactions = async (root) => {
  const f = state.txFilter;
  const qs = new URLSearchParams({ status: f.status, ...(f.status === 'pending' ? {} : { month: state.month }),
    ...(f.account && { account: f.account }), ...(f.type && { type: f.type }), ...(f.q && { q: f.q }), ...(f.category && { category: f.category }) });
  const [list, pend] = await Promise.all([api('/transactions?' + qs), api('/transactions?status=pending')]);
  const inc = list.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const exp = list.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);

  root.innerHTML = `
    <div class="row spread" style="margin-bottom:12px">
      <div class="seg" style="width:auto">
        <button data-st="confirmed" class="${f.status === 'confirmed' ? 'on' : ''}" style="${f.status === 'confirmed' ? 'background:var(--primary);color:#fff' : ''}">Semua transaksi</button>
        <button data-st="pending" style="${f.status === 'pending' ? 'background:var(--warn);color:#fff' : ''}">Perlu review (${pend.length})</button>
      </div>
      ${f.status === 'confirmed' ? monthPicker('tx-month') : ''}
    </div>
    ${f.status === 'confirmed' ? `<div class="filters">
      <select id="f-account"><option value="">Semua akun</option>${accountOptions(f.account, { includeEmpty: false })}</select>
      <select id="f-type"><option value="">Semua jenis</option>${Object.entries(TX_LABEL).map(([k, v]) => `<option value="${k}" ${f.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <select id="f-cat"><option value="">Semua kategori</option>${state.categories.map((c) => `<option value="${c.id}" ${Number(f.category) === c.id ? 'selected' : ''}>${esc(c.icon)} ${esc(c.name)} (${c.kind === 'income' ? 'masuk' : 'keluar'})</option>`).join('')}</select>
      <input id="f-q" placeholder="Cari merchant / catatan…" value="${esc(f.q)}">
    </div>
    <div class="card" style="margin-bottom:14px"><div class="row" style="gap:26px">
      <div><div class="muted small">Pemasukan</div><b class="income">${rp(inc)}</b></div>
      <div><div class="muted small">Pengeluaran</div><b class="expense">${rp(exp)}</b></div>
      <div><div class="muted small">Selisih</div><b class="${inc - exp >= 0 ? 'income' : 'expense'}">${rp(inc - exp, true)}</b></div>
      <div class="muted small">${list.length} transaksi</div></div></div>`
    : `<div class="card" style="margin-bottom:14px"><div class="muted small" style="margin-bottom:8px">Transaksi dari email bank. Yang belum dikonfirmasi tidak dihitung ke saldo & laporan. Klik satu transaksi untuk mengedit, atau selesaikan sekaligus di bawah.</div><div id="review"></div></div>`}
    <div class="card" id="tx-list">${txList(list, f.status === 'pending' ? 'Tidak ada yang perlu direview 🎉' : 'Tidak ada transaksi')}</div>`;

  $$('[data-st]', root).forEach((b) => b.onclick = () => { f.status = b.dataset.st; show('transactions'); });
  if (f.status === 'confirmed') {
    bindMonthPicker(root, 'tx-month', () => show('transactions'));
    $('#f-account', root).onchange = (e) => { f.account = e.target.value; show('transactions'); };
    $('#f-type', root).onchange = (e) => { f.type = e.target.value; show('transactions'); };
    $('#f-cat', root).onchange = (e) => { f.category = e.target.value; show('transactions'); };
    let t; $('#f-q', root).oninput = (e) => { clearTimeout(t); t = setTimeout(() => { f.q = e.target.value; show('transactions').then(() => { const i = $('#f-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 400); };
  }
  if (f.status === 'pending') renderReview($('#review', root));
  bindTxClicks($('#tx-list', root), list, () => show(state.view));
};

function txModal(t = null, after = () => show(state.view)) {
  if (!state.accounts.length) { toast('Tambahkan akun dulu'); return accountModal(); }
  const isPending = t?.status === 'pending';
  let type = t?.type || 'expense';
  const form = $('#modal-form');
  form.innerHTML = `
    <h2>${t ? (isPending ? '✉️ Review transaksi dari email' : 'Edit transaksi') : 'Tambah transaksi'}</h2>
    <div class="seg" id="tx-type">${Object.entries(TX_LABEL).map(([k, v]) => `<button type="button" data-v="${k}">${v}</button>`).join('')}</div>
    <label>Nominal (Rp)</label><input id="tx-amount" inputmode="numeric" required value="${t ? Math.round(t.amount).toLocaleString('id-ID') : ''}" placeholder="0" style="font-size:22px;font-weight:700">
    <label>Tanggal & jam</label><input id="tx-date" type="datetime-local" value="${t ? t.date.replace(' ', 'T').slice(0, 16) : nowLocal()}">
    <label id="lbl-acc">Akun</label>${accountPicker('tx-acc', t ? t.account_id : localStorage.lastAccount)}
    ${isPending && !t.account_id ? `<div class="muted small">Email dari <b>${esc(t.bank)}</b>${t.last4 ? ` kartu/rek ••${esc(t.last4)}` : ''} — belum cocok dengan akun. Pilih akunnya di atas — bank & 4 digit akan diingat agar email berikutnya otomatis cocok.</div>` : ''}
    <div id="to-wrap"><label>Ke akun</label>${accountPicker('tx-to', t?.to_account_id)}</div>
    <div id="cat-wrap"><label>Kategori</label><select id="tx-cat"></select></div>
    <label>Merchant / pihak</label><input id="tx-merchant" value="${esc(t?.merchant)}" placeholder="mis. Indomaret, Gaji PT X">
    <label>Catatan</label><input id="tx-desc" value="${esc(t?.description)}">
    <label class="row" id="rule-wrap" style="gap:8px;font-weight:400;display:none"><input type="checkbox" id="tx-rule" style="width:auto">
      <span class="small">Selalu masukkan <b id="rule-name"></b> ke kategori ini</span></label>
    <div class="actions">
      ${t ? '<button type="button" class="btn danger left" id="tx-del">Hapus</button>' : ''}
      <button type="button" class="btn" id="tx-cancel">Batal</button>
      <button type="submit" class="btn primary">${isPending ? '✔ Simpan & Konfirmasi' : 'Simpan'}</button>
    </div>`;
  const setType = (v) => {
    type = v;
    $$('#tx-type button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
    $('#to-wrap').style.display = v === 'transfer' ? '' : 'none';
    $('#cat-wrap').style.display = v === 'transfer' ? 'none' : '';
    $('#lbl-acc').textContent = v === 'transfer' ? 'Dari akun' : v === 'income' ? 'Masuk ke akun' : 'Bayar pakai';
    $('#tx-cat').innerHTML = categoryOptions(v, t?.type === v ? t.category_id : '');
    ruleToggle();
  };
  const ruleToggle = () => {
    const m = $('#tx-merchant')?.value.trim();
    $('#rule-wrap').style.display = m && type !== 'transfer' && $('#tx-cat').value ? '' : 'none';
    $('#rule-name').textContent = m || '';
  };
  $('#tx-type').onclick = (e) => { const b = e.target.closest('button'); if (b) setType(b.dataset.v); };
  setType(type);
  $('#tx-merchant').oninput = ruleToggle; $('#tx-cat').onchange = ruleToggle;
  bindPicker($('#tx-acc')); bindPicker($('#tx-to'));
  const amt = $('#tx-amount');
  amt.oninput = () => { const d = amt.value.replace(/\D/g, ''); amt.value = d ? Number(d).toLocaleString('id-ID') : ''; };
  $('#tx-cancel').onclick = () => $('#modal').close();
  $('#tx-del')?.addEventListener('click', () => guard(async () => {
    if (!confirm('Hapus transaksi ini?')) return;
    await api('/transactions/' + t.id, { method: 'DELETE' }); $('#modal').close(); toast('Dihapus'); after();
  }));
  form.onsubmit = (e) => {
    e.preventDefault();
    guard(async () => {
      const body = { type, amount: Number(amt.value.replace(/\D/g, '')), date: $('#tx-date').value,
        account_id: $('#tx-acc').dataset.value, to_account_id: $('#tx-to').dataset.value, category_id: $('#tx-cat').value,
        merchant: $('#tx-merchant').value, description: $('#tx-desc').value };
      if (t) await api('/transactions/' + t.id, { method: 'PUT', body: { ...body, status: 'confirmed' } });
      else await api('/transactions', { method: 'POST', body });
      if (t && isPending && !t.account_id && t.last4 && body.account_id) {
        // ingat 4 digit kartu/rekening di akun yang dipilih agar email berikutnya otomatis cocok
        const a = accById(body.account_id);
        if (a && !a.last4) await api('/accounts/' + a.id, { method: 'PUT', body: { ...a, last4: t.last4, initial_balance: Math.abs(a.initial_balance) } });
      }
      if (!t) localStorage.lastAccount = body.account_id;
      if ($('#tx-rule').checked && body.merchant.trim() && body.category_id) {
        const r = await api('/rules', { method: 'POST', body: { pattern: body.merchant.trim(), category_id: body.category_id, apply: true } });
        if (r.applied) toast(`Aturan disimpan · ${r.applied} transaksi lain ikut diperbarui`);
      }
      $('#modal').close(); toast('Tersimpan ✔'); after();
      if (type === 'expense') budgetWarning(body.category_id, body.date);
    });
  };
  $('#modal').showModal();
  if (!t) amt.focus();
}

// ================================================================= budget
const budgetLevel = (pct) => (pct >= 1 ? 'over' : pct >= 0.8 ? 'near' : 'ok');
const budgetColor = (pct) => ({ ok: 'var(--income)', near: 'var(--warn)', over: 'var(--expense)' }[budgetLevel(pct)]);
function budgetBar(pct) {
  return `<div class="bar tall"><i style="width:${Math.min(100, pct * 100).toFixed(1)}%;background:${budgetColor(pct)}"></i></div>`;
}
function daysLeftInMonth(ym) {
  if (ym !== thisMonth()) return null;
  const d = new Date(); const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return last - d.getDate() + 1; // termasuk hari ini
}

views.budget = async (root) => {
  const b = await api('/budgets?month=' + state.month);
  const set = b.items.filter((i) => i.budget != null), unset = b.items.filter((i) => i.budget == null);
  const pct = b.totalBudget ? b.totalSpent / b.totalBudget : 0;
  const left = b.totalBudget - b.totalSpent, days = daysLeftInMonth(state.month);
  const fmt = (v) => (v ? Math.round(v).toLocaleString('id-ID') : '');

  const row = (i) => `<div class="bud" data-cat="${i.category_id}">
    <div class="row">
      <span class="name">${esc(i.icon)} ${esc(i.name)}</span>
      <span class="muted small">${i.budget != null ? `${rp(i.spent)} dari` : (i.spent ? `terpakai ${rp(i.spent)} ·` : '')}</span>
      <input inputmode="numeric" placeholder="Atur budget" value="${fmt(i.budget)}" aria-label="Budget ${esc(i.name)}">
    </div>
    ${i.budget != null ? `${budgetBar(i.pct)}
      <div class="row spread small" style="margin-top:4px">
        <span class="${budgetLevel(i.pct)}">${i.remaining >= 0 ? `Sisa ${rp(i.remaining)}` : `⚠️ Lebih ${rp(-i.remaining)}`}</span>
        <span class="muted">${Math.round(i.pct * 100)}%${days && i.remaining > 0 ? ` · ±${rp(i.remaining / days)}/hari` : ''}</span>
      </div>` : ''}
  </div>`;

  root.innerHTML = `
    <div class="row spread" style="margin-bottom:12px"><h2 style="margin:0">🎯 Budget ${monthName(state.month)}</h2>${monthPicker('bud-month')}</div>
    ${set.length ? `<div class="card hero">
      <div class="row spread"><div><div class="muted">Total terpakai</div><div class="big">${rp(b.totalSpent)}</div>
        <div class="muted">dari budget ${rp(b.totalBudget)}</div></div>
        <div style="text-align:right"><div class="muted">${left >= 0 ? 'Sisa budget' : 'Melebihi budget'}</div><div class="mid">${rp(Math.abs(left))}</div>
        ${days && left > 0 ? `<div class="muted small">${days} hari lagi · aman ±${rp(left / days)}/hari</div>` : ''}</div></div>
      <div class="bar tall" style="background:rgba(255,255,255,.25)"><i style="width:${Math.min(100, pct * 100)}%;background:${pct >= 1 ? '#fecaca' : '#fff'}"></i></div>
      <div class="muted small" style="margin-top:6px">${Math.round(pct * 100)}% terpakai
        ${set.filter((i) => i.pct >= 1).length ? ` · ${set.filter((i) => i.pct >= 1).length} kategori melebihi budget` : ''}
        ${b.unbudgetedSpent ? ` · ${rp(b.unbudgetedSpent)} pengeluaran di kategori tanpa budget` : ''}</div>
    </div>` : `<div class="card muted">Belum ada budget. Isi nominal di kategori di bawah — budget berlaku otomatis setiap bulan.</div>`}
    ${set.length ? `<div class="card" style="margin-top:14px"><h2>Kategori dengan budget</h2>${set.map(row).join('')}</div>` : ''}
    <div class="card" style="margin-top:14px"><h2>${set.length ? 'Kategori lain' : 'Kategori pengeluaran'}</h2>
      <p class="muted small" style="margin-top:-6px">Ketik nominal lalu tekan Enter / klik di luar kolom untuk menyimpan. Kosongkan untuk menghapus budget.</p>
      ${unset.map(row).join('')}</div>`;

  bindMonthPicker(root, 'bud-month', () => show('budget'));
  $$('.bud input', root).forEach((inp) => {
    const orig = inp.value;
    inp.oninput = () => { const d = inp.value.replace(/\D/g, ''); inp.value = d ? Number(d).toLocaleString('id-ID') : ''; };
    inp.onkeydown = (e) => { if (e.key === 'Enter') inp.blur(); };
    inp.onchange = () => {
      if (inp.value === orig) return;
      guard(async () => {
        const amount = Number(inp.value.replace(/\D/g, '')) || 0;
        await api('/budgets/' + inp.closest('.bud').dataset.cat, { method: 'PUT', body: { amount } });
        toast(amount ? 'Budget disimpan ✔' : 'Budget dihapus'); show('budget');
      });
    };
  });
};

async function budgetWarning(categoryId, date) {
  if (!categoryId) return;
  const b = await api('/budgets?month=' + date.slice(0, 7)).catch(() => null);
  const i = b?.items.find((x) => x.category_id === Number(categoryId));
  if (!i || i.budget == null || i.pct < 0.8) return;
  setTimeout(() => toast(i.pct >= 1
    ? `⚠️ Budget ${i.name} terlampaui ${rp(-i.remaining)} (${Math.round(i.pct * 100)}%)`
    : `🔶 Budget ${i.name} sudah ${Math.round(i.pct * 100)}% — sisa ${rp(i.remaining)}`), 300);
}

// ================================================================= akun & kartu
views.accounts = async (root) => {
  const nw = state.netWorth;
  const groups = ['bank', 'debit_card', 'ewallet', 'cash', 'credit_card'];
  const accCard = (a) => {
    if (a.type === 'credit_card') {
      const used = a.credit_limit ? Math.min(100, a.outstanding / a.credit_limit * 100) : 0;
      return `<div class="cc" data-acc="${a.id}" style="--c:${esc(a.color)}">
        <div class="row spread"><div class="row" style="gap:10px">${accountLogo(a, 34)}<b>${esc(a.name)}</b></div><span class="muted">${esc(a.institution)}</span></div>
        <div style="letter-spacing:2px;margin:14px 0 6px" class="muted">•••• •••• •••• ${esc(a.last4 || '····')}</div>
        <div class="row spread"><div><div class="muted small">Tagihan berjalan</div><div class="mid">${rp(a.outstanding)}</div></div>
          <div style="text-align:right"><div class="muted small">Sisa limit</div><b>${rp(a.available)}</b></div></div>
        ${a.credit_limit ? `<div class="bar" style="margin-top:10px"><i style="width:${used}%"></i></div><div class="muted small" style="margin-top:4px">Terpakai ${used.toFixed(0)}% dari ${rp(a.credit_limit)}</div>` : ''}
        <div class="muted small" style="margin-top:6px">${a.statement_day ? `Cetak tagihan tgl ${a.statement_day}` : ''}${a.due_day ? ` · Jatuh tempo tgl ${a.due_day}` : ''}${a.archived ? ' · diarsipkan' : ''}</div>
      </div>`;
    }
    return `<div class="acc" data-acc="${a.id}" style="${a.archived ? 'opacity:.5' : ''}">
      ${accountLogo(a, 44)}
      <div class="main"><b>${esc(a.name)}</b><div class="muted small">${esc(a.institution)}${a.last4 ? ' ••' + esc(a.last4) : ''}
        ${a.type === 'debit_card' ? (a.linked_account_name ? ' · terhubung ke ' + esc(a.linked_account_name) : ' · <span class="expense">belum ditautkan ke rekening</span>') : ''}</div></div>
      <b class="${a.balance < 0 ? 'expense' : ''}">${a.type === 'debit_card' ? '<span class="muted small">saldo rek.</span> ' : ''}${rp(a.balance)}</b>
    </div>`;
  };
  root.innerHTML = `
    <div class="grid g3">
      <div class="card hero"><div class="muted">Kekayaan bersih</div><div class="big">${rp(nw.net)}</div></div>
      <div class="card"><div class="muted">Total aset</div><div class="mid income">${rp(nw.assets)}</div></div>
      <div class="card"><div class="muted">Total utang kartu kredit</div><div class="mid expense">${rp(nw.debt)}</div></div>
    </div>
    <div class="row spread" style="margin:20px 0 6px"><h2 style="margin:0">Akun & kartu kamu</h2><button class="btn primary" id="add-acc">＋ Tambah akun / kartu</button></div>
    ${state.accounts.length ? groups.map((g) => {
      const list = state.accounts.filter((a) => a.type === g);
      return list.length ? `<div class="day">${TYPE_LABEL[g]}</div><div class="grid ${g === 'credit_card' ? 'g2' : 'g2'}">${list.map(accCard).join('')}</div>` : '';
    }).join('') : '<div class="card empty">Belum ada akun. Tambahkan rekening bank, kartu debit, e-wallet, tunai, atau kartu kredit.</div>'}
    <p class="muted small" style="margin-top:18px">💡 Isi <b>Bank</b> dan <b>4 digit terakhir</b> nomor rekening/kartu agar transaksi dari email bank otomatis masuk ke akun yang tepat.
    Kartu debit memakai saldo rekening yang ditautkan; kartu kredit dihitung sebagai utang.</p>`;
  $('#add-acc', root).onclick = () => accountModal();
  $$('[data-acc]', root).forEach((el) => el.onclick = () => accountModal(accById(el.dataset.acc)));
};

function accountModal(a = null, preset = {}) {
  const form = $('#modal-form');
  const colors = ['#5b3df5', '#0ea5e9', '#0f9d58', '#f59e0b', '#e5484d', '#7c3aed', '#db2777', '#334155'];
  let type = a?.type || preset.type || 'bank';
  let bankId = a?.bank_id || (a?.institution && bankBy(a.institution)?.id) || preset.bank_id || '';
  let color = a?.color || bankBy(bankId)?.color || colors[0];
  let autoName = !a;
  const KIND_LABEL = { konvensional: 'Bank Konvensional', digital: 'Bank Digital', ewallet: 'E-Wallet' };
  let tab = bankBy(bankId)?.kind || (type === 'ewallet' ? 'ewallet' : 'konvensional');

  form.innerHTML = `
    <h2>${a ? 'Edit akun' : 'Tambah akun / kartu'}</h2>
    <label>Jenis</label>
    <div class="types" id="ac-type">${Object.entries(TYPE_LABEL).map(([k, v]) => `<button type="button" data-v="${k}"><span>${TYPE_ICON[k]}</span>${v}</button>`).join('')}</div>
    <div id="w-bank">
      <label>Pilih bank / penerbit</label>
      <div class="row" style="gap:8px;flex-wrap:nowrap"><div class="seg" id="bk-tabs" style="flex:1">${Object.entries(KIND_LABEL).map(([k, v]) => `<button type="button" data-k="${k}">${v}</button>`).join('')}</div></div>
      <input id="bk-q" placeholder="🔍 Cari bank…" style="margin-top:8px">
      <div class="bankgrid" id="bk-grid"></div>
      <label>Atau tulis nama lain</label><input id="ac-inst" value="${esc(bankBy(bankId) ? '' : a?.institution)}" placeholder="mis. BPR Sejahtera, Koperasi">
    </div>
    <label>Nama akun</label><input id="ac-name" required value="${esc(a?.name)}" placeholder="mis. BCA Tahapan, GoPay, Dompet">
    <div id="w-last4"><label>4 digit terakhir no. rekening / kartu <span class="muted small">(agar email bank otomatis cocok)</span></label>
      <input id="ac-last4" inputmode="numeric" maxlength="4" value="${esc(a?.last4 || preset.last4 || '')}" placeholder="1234"></div>
    <div id="w-link"><label>Tautkan ke rekening</label>${accountPickerOf('ac-link', state.accounts.filter((x) => x.type === 'bank' && !x.archived), a?.linked_account_id)}</div>
    <div id="w-init"><label id="lbl-init">Saldo awal</label><input id="ac-init" inputmode="numeric" value="${a ? Math.abs(Math.round(a.initial_balance)).toLocaleString('id-ID') : ''}" placeholder="0"></div>
    <div id="w-cc">
      <label>Limit kartu</label><input id="ac-limit" inputmode="numeric" value="${a?.credit_limit ? Math.round(a.credit_limit).toLocaleString('id-ID') : ''}" placeholder="0">
      <div class="grid" style="grid-template-columns:1fr 1fr"><div><label>Tgl cetak tagihan</label><input id="ac-stmt" type="number" min="1" max="31" value="${a?.statement_day ?? ''}"></div>
      <div><label>Tgl jatuh tempo</label><input id="ac-due" type="number" min="1" max="31" value="${a?.due_day ?? ''}"></div></div>
    </div>
    <div id="w-color"><label>Warna</label><div class="row" id="ac-colors"></div></div>
    ${a ? `<label class="check"><input type="checkbox" id="ac-arch" ${a.archived ? 'checked' : ''}> Arsipkan (sembunyikan dari pilihan & total)</label>` : ''}
    <div class="actions">
      ${a ? '<button type="button" class="btn danger left" id="ac-del">Hapus</button><button type="button" class="btn left" id="ac-tx">Transaksi</button>' + (a.type === 'debit_card' ? '' : '<button type="button" class="btn left" id="ac-rec" title="Samakan saldo dengan m-banking">⚖️ Cocokkan saldo</button>') : ''}
      <button type="button" class="btn" id="ac-cancel">Batal</button><button type="submit" class="btn primary">Simpan</button>
    </div>`;

  const renderColors = () => {
    const list = [...new Set([bankBy(bankId)?.color, ...colors].filter(Boolean))];
    $('#ac-colors').innerHTML = list.map((c) => `<button type="button" class="swatch ${c === color ? 'on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('');
  };
  $('#ac-colors').onclick = (e) => { const b = e.target.closest('button'); if (b) { color = b.dataset.c; renderColors(); } };

  const suggestName = () => {
    if (!autoName) return;
    const b = bankBy(bankId);
    const base = b ? b.name : $('#ac-inst').value.trim();
    const suffix = { debit_card: ' Debit', credit_card: ' Kartu Kredit', cash: '' }[type] ?? '';
    $('#ac-name').value = type === 'cash' ? (base || 'Dompet') : base ? base + suffix : '';
  };
  const renderBanks = () => {
    const q = $('#bk-q').value.trim().toLowerCase();
    const list = state.banks.filter((b) => (q ? b.name.toLowerCase().includes(q) : b.kind === tab));
    $$('#bk-tabs button').forEach((b) => b.classList.toggle('on', !q && b.dataset.k === tab));
    $('#bk-grid').innerHTML = list.map((b) => `<button type="button" class="bank ${b.id === bankId ? 'on' : ''}" data-id="${b.id}" title="${esc(b.name)}">
      ${logo(b.id, { size: 40 })}<span>${esc(b.name)}</span></button>`).join('') || '<div class="muted small">Tidak ditemukan — tulis manual di bawah</div>';
  };
  $('#bk-tabs').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; tab = b.dataset.k; $('#bk-q').value = ''; renderBanks(); };
  $('#bk-q').oninput = renderBanks;
  $('#bk-grid').onclick = (e) => {
    const b = e.target.closest('.bank'); if (!b) return;
    bankId = bankId === b.dataset.id ? '' : b.dataset.id;
    if (bankId) { $('#ac-inst').value = ''; color = bankBy(bankId).color; }
    renderBanks(); renderColors(); suggestName();
  };
  $('#ac-inst').oninput = () => { if ($('#ac-inst').value) { bankId = ''; renderBanks(); } suggestName(); };
  $('#ac-name').oninput = () => { autoName = false; };

  const setType = (t) => {
    type = t;
    $$('#ac-type button').forEach((b) => b.classList.toggle('on', b.dataset.v === t));
    $('#w-cc').style.display = t === 'credit_card' ? '' : 'none';
    $('#w-link').style.display = t === 'debit_card' ? '' : 'none';
    $('#w-init').style.display = t === 'debit_card' ? 'none' : '';
    $('#w-bank').style.display = t === 'cash' ? 'none' : '';
    $('#w-last4').style.display = t === 'cash' ? 'none' : '';
    $('#lbl-init').textContent = t === 'credit_card' ? 'Tagihan berjalan saat ini (utang)' : 'Saldo saat ini';
    if (!bankId && !$('#bk-q').value) { tab = t === 'ewallet' ? 'ewallet' : (tab === 'ewallet' ? 'konvensional' : tab); renderBanks(); }
    suggestName();
  };
  $('#ac-type').onclick = (e) => { const b = e.target.closest('button'); if (b) setType(b.dataset.v); };
  bindPicker($('#ac-link'));
  const money = (el) => el.oninput = () => { const d = el.value.replace(/\D/g, ''); el.value = d ? Number(d).toLocaleString('id-ID') : ''; };
  money($('#ac-init')); money($('#ac-limit'));
  renderBanks(); renderColors(); setType(type);

  $('#ac-cancel').onclick = () => $('#modal').close();
  $('#ac-tx')?.addEventListener('click', () => { $('#modal').close(); Object.assign(state.txFilter, { status: 'confirmed', account: String(a.id) }); show('transactions'); });
  $('#ac-rec')?.addEventListener('click', () => guard(async () => {
    const r = await reconcileAccount(a); if (r) { $('#modal').close(); show(state.view); }
  }));
  $('#ac-del')?.addEventListener('click', () => guard(async () => {
    if (!confirm(`Hapus "${a.name}" beserta SEMUA transaksinya? (Pilih Arsipkan jika hanya ingin menyembunyikan)`)) return;
    await api('/accounts/' + a.id, { method: 'DELETE' }); $('#modal').close(); toast('Akun dihapus'); show(state.view);
  }));
  form.onsubmit = (e) => {
    e.preventDefault();
    guard(async () => {
      const n = (id) => Number($(id).value.replace(/\D/g, '')) || 0;
      const body = { type, name: $('#ac-name').value, bank_id: type === 'cash' ? '' : bankId,
        institution: type === 'cash' ? '' : $('#ac-inst').value,
        last4: $('#ac-last4').value, initial_balance: n('#ac-init'), credit_limit: n('#ac-limit'),
        statement_day: $('#ac-stmt').value, due_day: $('#ac-due').value, linked_account_id: $('#ac-link').dataset.value,
        color, archived: $('#ac-arch')?.checked };
      const r = a ? await api('/accounts/' + a.id, { method: 'PUT', body }) : await api('/accounts', { method: 'POST', body });
      $('#modal').close(); toast('Akun tersimpan ✔');
      if (preset.onSaved) preset.onSaved(r.id || a.id); else show(state.view);
    });
  };
  $('#modal').showModal();
}

// ================================================================= email bank
const PROVIDER_HELP = {
  gmail: { icon: '📧', steps: `<ol><li>Aktifkan <b>Verifikasi 2 Langkah</b> di akun Google.</li>
    <li>Buka <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">myaccount.google.com/apppasswords</a>, buat sandi aplikasi (nama bebas, mis. "Integrax").</li>
    <li>Salin 16 karakternya ke kolom di bawah.</li></ol>` },
  outlook: { icon: '📨', steps: `<p>⚠️ Microsoft sudah menghentikan login IMAP dengan password untuk akun Outlook/Hotmail pribadi, jadi koneksi
    kemungkinan gagal. Cara paling mudah: buat <b>aturan forward otomatis</b> email dari bank ke Gmail kamu, lalu hubungkan Gmail di sini —
    email yang di-forward tetap dikenali.</p>` },
  yahoo: { icon: '💌', steps: `<ol><li>Buka <a href="https://login.yahoo.com/account/security" target="_blank" rel="noopener">Keamanan Akun Yahoo</a>.</li>
    <li>Pilih <b>Buat sandi aplikasi</b>, lalu salin ke kolom di bawah.</li></ol>` },
  icloud: { icon: '☁️', steps: `<ol><li>Buka <a href="https://account.apple.com" target="_blank" rel="noopener">account.apple.com</a> → Masuk & Keamanan → <b>Kata Sandi Khusus App</b>.</li>
    <li>Buat sandi baru, salin ke kolom di bawah.</li></ol>` },
  other: { icon: '🗂️', steps: `<p>Email kantor / domain sendiri / penyedia lain yang mendukung IMAP. Isi server IMAP (tanya admin email jika tidak tahu).
    Bisa juga forward email bank ke Gmail.</p>` },
};
const RT_LABEL = { live: '🟢 Realtime aktif', connecting: '🟡 Menyambung…', reconnecting: '🟡 Menyambung ulang…',
  'auth-failed': '🔴 Login gagal', off: '⚪ Realtime mati' };

views.email = async (root) => {
  if (OFFLINE) return offlineNotif(root);
  const [{ accounts, settings }, log] = await Promise.all([api('/email/accounts'), api('/email/log')]);
  root.innerHTML = `
    <div class="card">
      <div class="row spread"><h2 style="margin:0">✉️ Email terhubung</h2><button class="btn primary" id="em-add">＋ Hubungkan email</button></div>
      <p class="muted small">Email notifikasi transaksi dari ${state.banks.length} bank & e-wallet dibaca otomatis (read-only) dan diubah jadi transaksi.
        Bisa impor <b>email lama</b> sekaligus, dan email <b>baru</b> masuk realtime.</p>
      <div id="em-list"></div>
    </div>
    <div class="card" style="margin-top:14px" id="review-card"><h2>🧾 Perlu review</h2><div id="review"></div></div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h2>⚙️ Pengaturan sinkron</h2>
        <label class="check"><input type="checkbox" id="s-rt" ${settings.realtime ? 'checked' : ''}> Realtime: transaksi masuk beberapa detik setelah email bank diterima</label>
        <label>Sinkron berkala (cadangan)</label>
        <select id="s-int">${[[0, 'Mati'], [5, 'Tiap 5 menit'], [15, 'Tiap 15 menit'], [30, 'Tiap 30 menit'], [60, 'Tiap 1 jam']].map(([v, l]) => `<option value="${v}" ${settings.autoSyncMinutes === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <label class="check"><input type="checkbox" id="s-auto" ${settings.autoConfirm ? 'checked' : ''}> Langsung konfirmasi jika akunnya cocok (tanpa review)</label>
        <label>Pengirim tambahan <span class="muted small">(alamat/domain lain, pisahkan koma — mis. email kantor yang mem-forward)</span></label>
        <input id="s-extra" value="${esc(settings.extraSenders)}" placeholder="notif@bankku.co.id, saya@kantor.com">
        <div style="margin-top:12px"><button class="btn primary" id="s-save">Simpan pengaturan</button></div>
      </div>
      <div class="card"><h2>🧪 Tempel email / notifikasi manual</h2>
        <p class="muted small">Untuk email dari bank yang belum dikenali, atau notifikasi yang di-copy dari mana saja.</p>
        <label>Pengirim (opsional)</label><input id="p-from" placeholder="mis. bca@bca.co.id">
        <label>Subjek (opsional)</label><input id="p-subj">
        <label>Isi email</label><textarea id="p-text" placeholder="Tempel isi email di sini…"></textarea>
        <div class="row" style="margin-top:10px"><button class="btn" id="p-test">Cek hasil</button><button class="btn primary" id="p-save">Simpan sebagai transaksi</button></div>
        <pre class="result" id="p-out" hidden></pre>
      </div>
    </div>
    <div class="card" style="margin-top:14px"><details><summary><b>Log email (${log.length} terakhir)</b></summary>
      ${log.length ? `<div style="overflow:auto;margin-top:10px"><table><tr><th>Waktu</th><th>Pengirim</th><th>Subjek</th><th>Hasil</th></tr>
      ${log.map((l) => `<tr><td class="small">${esc(l.received)}</td><td class="small">${esc(l.sender)}</td><td>${esc(l.subject)}</td><td class="small ${l.result.startsWith('tx') ? 'income' : 'muted'}">${esc(l.result)}</td></tr>`).join('')}</table></div>`
      : '<div class="empty">Belum ada email yang diproses</div>'}</details></div>`;

  renderEmailAccounts($('#em-list', root), accounts);
  renderReview($('#review', root));
  $('#em-add', root).onclick = () => emailModal();
  $('#s-save', root).onclick = () => guard(async () => {
    await api('/email/settings', { method: 'PUT', body: { realtime: $('#s-rt').checked, autoSyncMinutes: $('#s-int').value,
      autoConfirm: $('#s-auto').checked, extraSenders: $('#s-extra').value } });
    toast('Pengaturan tersimpan'); show('email');
  });
  const pbody = () => ({ sender: $('#p-from').value, subject: $('#p-subj').value, text: $('#p-text').value });
  $('#p-test', root).onclick = () => guard(async () => {
    const r = await api('/email/parse', { method: 'POST', body: pbody() }); const p = r.parsed;
    $('#p-out').hidden = false;
    $('#p-out').textContent = p.isTransaction
      ? `✔ Terdeteksi transaksi\nJenis    : ${TX_LABEL[p.type]}\nNominal  : ${rp(p.amount)}\nBank     : ${p.bank || '-'}\nNo. kartu: ${p.last4 ? '••' + p.last4 : '-'}\nMerchant : ${p.merchant || '-'}\nKategori : ${p.category || '-'}\nAkun     : ${r.account || '(belum cocok — pilih saat review)'}`
      : `✖ Bukan transaksi: ${p.reason}`;
  });
  $('#p-save', root).onclick = () => guard(async () => {
    const r = await api('/email/parse', { method: 'POST', body: { ...pbody(), save: true } });
    if (r.status === 'created') { toast('Tersimpan — cek bagian "Perlu review"'); show('email'); }
    else toast(r.status === 'duplicate' ? 'Email ini sudah pernah diproses' : 'Bukan transaksi: ' + (r.parsed?.reason || ''));
  });
};

// ---------------------------------------------------------- offline (Android): catat dari notifikasi yang ditempel / dibagikan
async function offlineNotif(root) {
  const shared = state.sharedText || ''; state.sharedText = '';
  const autoOn = localStorage.getItem('mt.autoConfirm') !== '0';
  root.innerHTML = `
    <div class="card">
      <h2 style="margin-top:0">📥 Catat dari notifikasi bank</h2>
      <p class="muted small">Salin teks email / SMS / notifikasi m-banking dari ${state.banks.length} bank & e-wallet, lalu tekan <b>Tempel</b>.
        ${WEBAPP ? '' : 'Atau dari Gmail / aplikasi bank pilih <b>Bagikan → Integrax</b>.'} Nominal, bank, 4 digit kartu, merchant & kategori terbaca otomatis.</p>
      <button class="btn primary wide" id="n-paste" style="margin-top:4px">📋 Tempel dari clipboard</button>
      <label>Teks notifikasi</label>
      <textarea id="p-text" rows="6" placeholder="mis. BCA: Transaksi Debit Rp 250.000,00 di TOKOPEDIA kartu **1234">${esc(shared)}</textarea>
      <details style="margin-top:8px"><summary class="muted small">Pengirim & subjek (opsional, membantu mengenali bank)</summary>
        <label>Pengirim</label><input id="p-from" placeholder="mis. bca@bca.co.id">
        <label>Subjek</label><input id="p-subj"></details>
      <div id="n-preview" class="notif-preview muted small">Hasil baca akan muncul di sini.</div>
      <label class="check"><input type="checkbox" id="n-auto" ${autoOn ? 'checked' : ''}> Langsung masuk ke catatan jika akunnya cocok</label>
      <button class="btn primary wide" id="p-save" disabled>Simpan transaksi</button>
    </div>
    ${NATIVE()?.notif ? '<div class="card" style="margin-top:14px" id="ntf-card"></div>' : ''}
    ${window.IntegraxImport ? '<div class="card" style="margin-top:14px" id="imp-card"></div>' : ''}
    ${CLOUD() ? '<div class="card" style="margin-top:14px" id="fwd-card"></div>' : ''}
    <div class="card" style="margin-top:14px" id="review-card"><h2>🧾 Perlu review</h2><div id="review"></div></div>
    <div class="card" style="margin-top:14px"><h2>💡 Tips</h2>
      <ul class="muted small" style="padding-left:18px;margin:0">
        <li>${DESKTOP ? 'Di Gmail / email bank: blok teks notifikasinya → <b>Ctrl+C</b> (Mac: ⌘+C), lalu tekan <b>Tempel</b> di sini.' : WEBAPP ? 'Di Gmail / notifikasi: tekan lama teks → <b>Salin</b>, lalu buka Integrax → <b>Tempel</b>.' : 'Di Gmail: buka email bank → ⋮ → <b>Teruskan</b> tidak perlu; cukup tekan lama teks → Salin, atau ⋮ → <b>Bagikan</b>.'}</li>
        <li>Tambahkan 4 digit kartu/rekening di <b>Akun & Kartu</b> agar transaksi otomatis cocok ke akun yang benar.</li>
        <li>Mau otomatis tanpa tempel? Pakai <b>Teruskan email bank ke Integrax</b> di atas.</li></ul></div>`;
  const pbody = () => ({ sender: $('#p-from').value, subject: $('#p-subj').value, text: $('#p-text').value });
  let lastOk = false;
  const preview = async () => {
    const text = $('#p-text').value.trim();
    if (!text) { $('#n-preview').innerHTML = 'Hasil baca akan muncul di sini.'; $('#p-save').disabled = true; return; }
    const r = await api('/email/parse', { method: 'POST', body: pbody() }); const p = r.parsed;
    lastOk = p.isTransaction;
    $('#p-save').disabled = !lastOk;
    $('#n-preview').innerHTML = p.isTransaction
      ? `<div class="row" style="gap:10px">${logo(p.bankId || p.bank, { size: 36 })}<div style="flex:1">
          <div><b class="${p.type === 'income' ? 'income' : 'expense'}">${p.type === 'income' ? '+' : '−'}${rp(p.amount)}</b> · ${TX_LABEL[p.type]}</div>
          <div class="small">${esc(p.bank || 'Bank ?')}${p.last4 ? ' ••' + esc(p.last4) : ''} · ${esc(p.merchant || '-')} · ${esc(p.category || 'tanpa kategori')}</div>
          <div class="small">${r.account ? '✔ Akun: <b>' + esc(r.account) + '</b>' : '⚠️ Akun belum cocok, pilih nanti di "Perlu review"'}</div></div></div>`
      : `✖ Bukan transaksi: ${esc(p.reason)}`;
  };
  let t = null;
  const later = () => { clearTimeout(t); t = setTimeout(() => guard(preview), 300); };
  ['#p-text', '#p-from', '#p-subj'].forEach((s) => $(s, root).addEventListener('input', later));
  $('#n-auto', root).onchange = (e) => localStorage.setItem('mt.autoConfirm', e.target.checked ? '1' : '0');
  $('#n-paste', root).onclick = () => guard(async () => {
    const text = await NATIVE()?.readClipboard?.();
    if (!text) return toast('Clipboard kosong. Salin dulu teks notifikasinya.');
    $('#p-text').value = text; await preview();
  });
  $('#p-save', root).onclick = () => guard(async () => {
    const r = await api('/email/parse', { method: 'POST', body: { ...pbody(), save: true } });
    if (r.status === 'duplicate') return toast('Notifikasi ini sudah pernah dicatat');
    if (r.status !== 'created') return toast('Bukan transaksi: ' + (r.parsed?.reason || ''));
    if (r.account && $('#n-auto').checked) { await api(`/transactions/${r.id}/confirm`, { method: 'POST' }); toast(`✔ Tercatat di ${r.account}`); }
    else toast('Tersimpan — cek "Perlu review"');
    show('email');
  });
  renderReview($('#review', root));
  renderForward($('#fwd-card', root));
  renderImport($('#imp-card', root));
  renderNotifReader($('#ntf-card', root));
  if (shared) guard(preview);
}

// Android: catat otomatis dari notifikasi aplikasi bank / e-wallet & SMS bank.
async function renderNotifReader(el) {
  const n = NATIVE()?.notif;
  if (!el || !n) return;
  const st = await n.status().catch(() => ({ enabled: false }));
  const recent = n.recent();
  el.innerHTML = `<h2 style="margin-top:0">🔔 Catat dari notifikasi HP</h2>
    ${st.enabled ? `<p class="small">✅ <b>Aktif.</b> Notifikasi transaksi dari aplikasi bank / e-wallet (BCA, Livin', BRImo, wondr, GoPay, OVO, DANA, dll.)
        dan SMS bank otomatis dicatat. Notifikasi yang masuk saat Integrax tertutup diproses saat aplikasi dibuka.</p>
      <p class="muted small">Hanya notifikasi berisi nominal (Rp) dari aplikasi bank / e-wallet yang dibaca; chat & aplikasi lain diabaikan.
        Transaksi yang sama dari email & notifikasi tidak dicatat dua kali.</p>
      <button class="btn small" id="ntf-set">Matikan / atur izin</button>`
    : `<p class="muted small">Untuk bank / e-wallet yang tidak mengirim email (mis. notifikasi BCA mobile, DANA, OVO), Integrax bisa membaca
        <b>notifikasi transaksi</b> di HP ini secara otomatis. Hanya notifikasi dari aplikasi bank / e-wallet & SMS bank yang berisi nominal (Rp)
        yang dibaca — chat & aplikasi lain diabaikan, dan semuanya diproses di HP ini saja.</p>
      <button class="btn primary wide" id="ntf-set">Aktifkan akses notifikasi</button>
      <details style="margin-top:8px"><summary class="muted small">Tombol "Izinkan" tidak bisa diklik / abu-abu?</summary>
        <p class="small">Android 13+ membatasi izin ini untuk aplikasi yang dipasang di luar Play Store. Buka <b>Info aplikasi</b> → ⋮ (kanan atas)
          → <b>Izinkan setelan terbatas</b> / <i>Allow restricted settings</i>, lalu tekan tombol di atas lagi.</p>
        <button class="btn small" id="ntf-info">Buka info aplikasi</button></details>`}
    ${recent.length ? `<div class="small" style="margin-top:10px"><b>Notifikasi terakhir</b>${recent.map((r) =>
      `<div class="row spread" style="gap:8px;padding:3px 0"><span class="muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.subject)}</span>
        <span>${esc(r.result)}</span></div>`).join('')}</div>` : ''}`;
  $('#ntf-set', el).onclick = () => guard(() => n.openSettings());
  $('#ntf-info', el)?.addEventListener('click', () => guard(() => n.openAppInfo()));
  if (!renderNotifReader.bound) {   // kembali dari Setelan -> perbarui status
    renderNotifReader.bound = true;
    document.addEventListener('visibilitychange', () => {
      const card = document.querySelector('#ntf-card');
      if (!document.hidden && card) setTimeout(() => renderNotifReader(card), 400);
    });
  }
}

// Kotak isian kecil (pengganti prompt(), yang tidak tersedia di aplikasi PC)
function askText({ title, text = '', type = 'text', placeholder = '', ok = 'OK' }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'modal';
    d.innerHTML = `<form method="dialog" style="min-width:min(360px,80vw)"><h2 style="margin-top:0">${esc(title)}</h2>
      ${text ? `<p class="muted small">${esc(text)}</p>` : ''}
      <input name="v" type="${type}" placeholder="${esc(placeholder)}" autocomplete="off" style="width:100%">
      <div class="actions" style="margin-top:12px"><button type="button" class="btn" value="">Batal</button>
        <button type="submit" class="btn primary">${esc(ok)}</button></div></form>`;
    document.body.append(d);
    const input = d.querySelector('input');
    let val = null;
    d.querySelector('button[type=button]').onclick = () => d.close();
    d.querySelector('form').onsubmit = () => { val = input.value; };
    d.addEventListener('close', () => { d.remove(); resolve(val); });
    d.showModal(); input.focus();
  });
}

// Impor mutasi / rekening koran / e-statement: file (CSV, Excel, PDF, foto) atau teks yang ditempel sekaligus.
function renderImport(el) {
  if (!el) return;
  const accOpts = state.accounts.filter((a) => !a.archived).map((a) =>
    `<option value="${a.id}" ${String(a.id) === localStorage.getItem('mt.importAcc') ? 'selected' : ''}>${esc(a.name)}${a.last4 ? ' ••' + esc(a.last4) : ''}</option>`).join('');
  el.innerHTML = `<h2 style="margin-top:0">📄 Impor mutasi & e-statement</h2>
    <p class="muted small">Masukkan banyak transaksi sekaligus dari <b>file mutasi</b> internet/m-banking (CSV, Excel), <b>e-statement PDF</b>
      (juga yang dikunci password), <b>screenshot mutasi</b>, atau <b>tempel</b> teks mutasi. Semua dibaca di perangkat ini.</p>
    <label>Masuk ke akun</label>
    <select id="imp-acc"><option value="">— pilih nanti (masuk "Perlu review") —</option>${accOpts}</select>
    <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
      <button class="btn primary" id="imp-file">📁 Pilih file</button>
      <button class="btn" id="imp-paste">📋 Tempel banyak</button></div>
    <input type="file" id="imp-input" hidden accept=".csv,.txt,.tsv,.xls,.xlsx,.pdf,.htm,.html,image/*">
    <div id="imp-pastebox" hidden style="margin-top:10px">
      <textarea id="imp-text" rows="7" placeholder="Tempel teks mutasi / rekening koran di sini.&#10;mis.&#10;01/12 TRSF E-BANKING DB ... 25,000.00 DB&#10;02/12 KR OTOMATIS GAJI 5,000,000.00 CR"></textarea>
      <button class="btn primary wide" id="imp-read" style="margin-top:8px">Baca</button></div>
    <div id="imp-result" style="margin-top:10px"></div>`;
  let source = null, preview = null;
  const result = $('#imp-result', el);
  const accId = () => $('#imp-acc', el).value;
  const run = () => guard(async () => {
    if (!source) return;
    result.innerHTML = '<p class="muted small">Membaca transaksi…</p>';
    preview = await api('/import/preview', { method: 'POST', body: { ...source.data, account_id: accId() || null } });
    draw();
  });
  const draw = () => {
    const list = preview.transactions;
    if (!list.length) {
      result.innerHTML = `<p class="small">✖ Tidak ada transaksi yang terbaca dari ${esc(source.kind)} ini.</p>
        <p class="muted small">Pastikan isinya daftar mutasi (ada tanggal & nominal). Untuk Excel/CSV, baris judul kolom seperti
        <i>Tanggal, Keterangan, Debit, Kredit, Saldo</i> membantu. Kalau perlu, salin teksnya lalu pakai <b>Tempel banyak</b>.</p>`;
      return;
    }
    const sel = () => list.filter((t) => t.on);
    list.forEach((t) => { if (t.on == null) t.on = !t.dup; });
    const sum = (ty) => sel().filter((t) => t.type === ty).reduce((a, t) => a + t.amount, 0);
    const dups = list.filter((t) => t.dup).length, unsure = list.filter((t) => t.uncertain).length;
    // saldo akhir di mutasi vs saldo Integrax setelah transaksi terpilih disimpan
    const cl = preview.closing && accId() && preview.closing.appBalance != null ? preview.closing : null;
    const after = cl ? cl.appBalance + sel().filter((t) => t.date <= cl.date).reduce((a, t) => a + (t.type === 'income' ? t.amount : -t.amount), 0) : 0;
    const gap = cl ? Math.round((cl.balance - after) * 100) / 100 : 0;
    const recHtml = !cl ? '' : Math.abs(gap) < 1
      ? `<br>⚖️ Saldo akhir mutasi ${rp(cl.balance)} <b class="income">cocok</b> dengan saldo Integrax setelah impor 👍`
      : `<br>⚖️ Saldo akhir mutasi (${esc(cl.date)}) <b>${rp(cl.balance)}</b>, di Integrax setelah impor <b>${rp(after)}</b> — selisih <b class="expense">${rp(gap, true)}</b>.
         <label class="row" style="gap:6px;font-weight:400;margin:4px 0 0"><input type="checkbox" id="imp-rec" style="width:auto"> Sesuaikan saldo Integrax supaya sama (catat selisih sebagai "Penyesuaian saldo")</label>`;
    result.innerHTML = `<div class="notif-preview small">
        <b>${list.length} transaksi</b> terbaca dari ${esc(source.kind)}${preview.columns ? ' (kolom: ' + esc(Object.values(preview.columns).join(', ')) + ')' : ''}.
        ${dups ? `<br>⚠️ ${dups} kemungkinan sudah tercatat — tidak dicentang.` : ''}
        ${unsure ? `<br>❔ ${unsure} arah (masuk/keluar) hanya tebakan — ketuk nominalnya untuk membalik.` : ''}
        <br>Dipilih: <b class="income">+${rp(sum('income'))}</b> · <b class="expense">−${rp(sum('expense'))}</b>${recHtml}</div>
      <div class="row" style="gap:8px;margin:8px 0;flex-wrap:wrap">
        <button class="btn small" id="imp-all">Pilih semua</button><button class="btn small" id="imp-none">Kosongkan</button></div>
      <div style="max-height:420px;overflow:auto;border:1px solid var(--line);border-radius:12px">${list.map((t, i) => `
        <label class="row" style="gap:8px;padding:8px 10px;border-bottom:1px solid var(--line);align-items:flex-start;margin:0;font-weight:400">
          <input type="checkbox" data-i="${i}" ${t.on ? 'checked' : ''} style="margin-top:3px">
          <span style="flex:1;min-width:0"><span class="small muted">${esc(t.date)}${t.category ? ' · ' + esc(t.category) : ''}</span><br>
            <span style="word-break:break-word">${esc(t.merchant || t.description)}</span>
            ${t.dup ? `<br><span class="small" style="color:var(--warn)">⚠️ ${esc(t.dup)}</span>` : ''}</span>
          <button type="button" class="btn small" data-flip="${i}" title="Ketuk untuk membalik masuk/keluar" style="white-space:nowrap">
            <b class="${t.type === 'income' ? 'income' : 'expense'}">${t.type === 'income' ? '+' : '−'}${rp(t.amount)}</b>${t.uncertain ? ' ❔' : ''}</button>
        </label>`).join('')}</div>
      ${accId() ? '' : '<p class="muted small">Belum memilih akun: transaksi masuk ke "Perlu review" dulu.</p>'}
      <div class="row" style="gap:8px;margin-top:10px">
        <button class="btn" id="imp-cancel">Batal</button>
        <button class="btn primary" id="imp-save" style="flex:1" ${sel().length ? '' : 'disabled'}>Simpan ${sel().length} transaksi</button></div>`;
    $$('[data-i]', result).forEach((c) => c.onchange = () => { list[c.dataset.i].on = c.checked; draw(); });
    $$('[data-flip]', result).forEach((b) => b.onclick = (e) => {
      e.preventDefault();
      const t = list[b.dataset.flip]; t.type = t.type === 'income' ? 'expense' : 'income'; t.uncertain = false; t.category = null; draw();
    });
    $('#imp-all', result).onclick = () => { list.forEach((t) => t.on = true); draw(); };
    $('#imp-none', result).onclick = () => { list.forEach((t) => t.on = false); draw(); };
    $('#imp-cancel', result).onclick = () => { source = preview = null; result.innerHTML = ''; };
    $('#imp-save', result).onclick = () => guard(async () => {
      $('#imp-save', result).disabled = true;
      const items = sel().map(({ date, type, amount, description, merchant, category }) => ({ date, type, amount, description, merchant, category }));
      const doRec = $('#imp-rec', result)?.checked;
      const r = await api('/import/commit', { method: 'POST', body: { account_id: accId() || null, items } });
      toast(`✔ ${r.created} transaksi disimpan${r.skipped ? `, ${r.skipped} sudah ada` : ''}`);
      if (doRec && cl) await reconcileAccount(accById(accId()), { balance: cl.balance, date: cl.date });
      CLOUD()?.changed?.();
      show('email');
    });
  };
  $('#imp-acc', el).onchange = () => { localStorage.setItem('mt.importAcc', accId()); if (source) run(); };
  $('#imp-file', el).onclick = () => $('#imp-input', el).click();
  $('#imp-paste', el).onclick = () => { $('#imp-pastebox', el).hidden = false; $('#imp-text', el).focus(); };
  $('#imp-read', el).onclick = () => {
    const text = $('#imp-text', el).value.trim();
    if (!text) return toast('Tempel dulu teks mutasinya');
    source = { kind: 'teks yang ditempel', data: { text } }; run();
  };
  $('#imp-input', el).onchange = (e) => guard(async () => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) return toast('File terlalu besar (maks. 25 MB)');
    result.innerHTML = `<p class="muted small">Membuka ${esc(file.name)}…</p>`;
    let reading = true;   // pesan progres OCR yang datang terlambat tidak boleh menimpa pratinjau
    try {
      const r = await window.IntegraxImport.readFile(file, {
        askPassword: (wrong) => askText({ title: wrong ? '🔒 Password salah, coba lagi' : '🔒 PDF dikunci password', type: 'password', ok: 'Buka',
          text: 'E-statement bank biasanya dikunci dengan tanggal lahir (mis. 01011990 atau 010190) atau sebagian nomor kartu/rekening.' }),
        onProgress: (m) => { if (reading && m.status && result.isConnected) result.innerHTML = `<p class="muted small">${/recogniz/.test(m.status) ? 'Membaca foto' : 'Menyiapkan pembaca foto (sekali saja, butuh internet)'}… ${Math.round((m.progress || 0) * 100)}%</p>`; },
      });
      reading = false;
      const { kind, ...data } = r;
      source = { kind: `${kind} "${file.name}"`, data };
      await run();
    } catch (err) { reading = false; result.innerHTML = `<p class="small">⚠️ ${esc(err.message || String(err))}</p>`; }
  });
}

async function copyText(text, msg = 'Tersalin ✔') {
  try { await NATIVE()?.writeClipboard?.(text); toast(msg); } catch { toast('Gagal menyalin, salin manual ya'); }
}

// Teruskan email bank dari Gmail ke alamat pribadi tx-…@integrax.web.id → otomatis jadi transaksi saat sinkron.
async function renderForward(el) {
  if (!el) return;
  const c = CLOUD(), st = c.state();
  if (renderForward.off) renderForward.off();
  renderForward.off = c.onChange(() => { if (document.body.contains(el) && !el.contains(document.activeElement)) renderForward(el); });
  const head = `<h2 style="margin-top:0">✉️ Teruskan email bank ke Integrax</h2>`;
  if (!st.signedIn) {
    el.innerHTML = `${head}<p class="muted small">Catat otomatis tanpa tempel: Gmail meneruskan email notifikasi bank ke alamat
      Integrax pribadimu, lalu transaksinya muncul sendiri di semua perangkat. Butuh <b>Sinkronisasi cloud</b> aktif.</p>
      <button class="btn primary wide" id="fw-login">☁️ Aktifkan sinkronisasi dulu</button>`;
    $('#fw-login', el).onclick = () => show('settings');
    return;
  }
  if (renderForward.forEmail !== st.email) { renderForward.addr = null; renderForward.forEmail = st.email; }
  if (!renderForward.addr) {
    el.innerHTML = `${head}<p class="muted small">Memuat alamat…</p>`;
    try { renderForward.addr = await c.inboxAddress(); }
    catch (e) { el.innerHTML = `${head}<p class="small">⚠️ ${esc(e.message)}</p>`; return; }
  }
  const addr = renderForward.addr, ib = c.inbox(), cf = ib.confirm;
  el.innerHTML = `${head}
    <p class="muted small">Email bank yang diteruskan ke alamat ini otomatis jadi transaksi (biasanya ±1 menit) di semua perangkatmu.</p>
    <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap">
      <code style="flex:1;min-width:0;word-break:break-all;padding:8px 10px;border-radius:10px;background:var(--bg);border:1px solid var(--line);color:var(--text);font-size:15px">${esc(addr)}</code>
      <button class="btn" id="fw-copy">📋 Salin</button></div>
    ${cf ? `<div class="notif-preview" style="margin-top:12px">
      <b>📨 Kode konfirmasi Gmail${cf.who ? ' dari ' + esc(cf.who) : ''}: <span style="letter-spacing:2px">${esc(cf.code || '-')}</span></b>
      <div class="small muted" style="margin:4px 0 8px">Masukkan kode ini di Gmail (Setelan → Penerusan → Verifikasi)${cf.link ? ', atau buka tautan konfirmasi' : ''}.</div>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        ${cf.code ? '<button class="btn primary" id="fw-code">Salin kode</button>' : ''}
        ${cf.link && /^https:\/\/mail(-settings)?\.google\.com\//.test(cf.link) ? `<a class="btn" href="${esc(cf.link)}" target="_blank" rel="noopener">Buka tautan</a>` : ''}
        <button class="btn" id="fw-done">Selesai</button></div></div>` : ''}
    <details id="fw-how" style="margin-top:12px" ${cf || renderForward.open ? 'open' : ''}><summary><b>Cara pasang di Gmail (sekali saja, ±3 menit)</b></summary>
      <ol class="small" style="padding-left:18px;line-height:1.6">
        <li>Buka <b>Gmail di browser</b> (di HP pilih "Versi desktop"; aplikasi Gmail tidak punya menu ini) → ⚙️ <b>Lihat semua setelan</b>
          → tab <b>Penerusan dan POP/IMAP</b> → <b>Tambahkan alamat penerusan</b> → tempel alamat di atas → Berikutnya → Lanjutkan.</li>
        <li>Gmail mengirim kode konfirmasi ke Integrax — kodenya muncul <b>di kartu ini</b> dalam ±1 menit. Masukkan di Gmail → <b>Verifikasi</b>.
          Biarkan pilihan "Nonaktifkan penerusan" (jangan teruskan semua email).</li>
        <li>Buat filter: klik ikon ⚙️ <b>di kotak pencarian</b> Gmail → tempel teks di bawah ke kolom <b>Mengandung kata</b>
          → <b>Buat filter</b> → centang <b>Teruskan ke</b> dan pilih alamat Integrax → <b>Buat filter</b>.</li></ol>
      <div class="row" style="gap:8px;align-items:center">
        <input id="fw-filter" readonly value="${esc(c.gmailFilter())}" style="flex:1;min-width:0">
        <button class="btn" id="fw-fcopy">📋 Salin filter</button></div>
      <p class="muted small">Hanya email bank baru yang diteruskan. Email lama bisa dicatat lewat Tempel di atas.
        Promo/OTP dilewati otomatis; transaksi yang akunnya belum cocok masuk ke "Perlu review".</p>
      <button class="btn small" id="fw-renew">Ganti alamat</button>
      <span class="muted small">— alamat lama berhenti berfungsi (perlu pasang ulang di Gmail).</span></details>
    ${ib.recent.length ? `<div class="small" style="margin-top:10px"><b>Email terakhir diterima</b>${ib.recent.map((r) =>
      `<div class="row spread" style="gap:8px;padding:3px 0"><span class="muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.subject)}</span>
        <span>${esc(r.result)}</span></div>`).join('')}</div>` : ''}`;
  $('#fw-copy', el).onclick = () => copyText(addr, 'Alamat tersalin ✔');
  $('#fw-fcopy', el).onclick = () => copyText(c.gmailFilter(), 'Filter tersalin ✔');
  $('#fw-filter', el).onfocus = (e) => e.target.select();
  $('#fw-how', el).ontoggle = (e) => { renderForward.open = e.target.open; };
  if (cf) {
    $('#fw-code', el) && ($('#fw-code', el).onclick = () => copyText(cf.code, 'Kode tersalin ✔'));
    $('#fw-done', el).onclick = () => guard(() => c.dismissGmailConfirm());
  }
  $('#fw-renew', el).onclick = () => guard(async () => {
    if (!confirm('Buat alamat baru? Alamat lama langsung berhenti menerima email, dan kamu perlu memasang ulang penerusan di Gmail.')) return;
    renderForward.addr = await c.inboxAddress(true);
    renderForward(el); toast('Alamat baru dibuat');
  });
}

let pollTimer = null;
function renderEmailAccounts(el, accounts) {
  clearTimeout(pollTimer);
  if (!accounts.length) {
    el.innerHTML = `<div class="empty">Belum ada email terhubung.<br><br>
      <div class="row" style="justify-content:center">${['gmail', 'outlook', 'yahoo', 'icloud', 'other'].map((k) =>
        `<button class="btn" data-prov="${k}">${PROVIDER_HELP[k].icon} ${k === 'other' ? 'Lainnya' : state.providers[k].label}</button>`).join('')}</div></div>`;
    $$('[data-prov]', el).forEach((b) => b.onclick = () => emailModal(null, b.dataset.prov));
    return;
  }
  el.innerHTML = accounts.map((a) => {
    const j = a.job, running = j?.status === 'running';
    const pct = j?.total ? Math.round(j.done / j.total * 100) : 0;
    return `<div class="emacc" data-id="${a.id}">
      <div class="row spread">
        <div><b>${esc(a.email)}</b> <span class="badge">${esc(a.provider)}</span><br>
          <span class="small">${RT_LABEL[a.realtime] || ''}</span>
          <span class="muted small"> · ${a.last_sync_at ? 'sinkron ' + new Date(a.last_sync_at).toLocaleString('id-ID') : 'belum pernah sinkron'}</span>
          ${a.last_error ? `<div class="small expense">⚠️ ${esc(a.last_error)}</div>` : ''}</div>
        <div class="row" style="gap:6px">
          <button class="btn" data-act="sync" ${running ? 'disabled' : ''}>🔄 Email baru</button>
          <select data-range style="width:auto" ${running ? 'disabled' : ''}>
            <option value="3">3 bulan</option><option value="6">6 bulan</option><option value="12" selected>1 tahun</option>
            <option value="24">2 tahun</option><option value="0">Semua email</option></select>
          <button class="btn" data-act="import" ${running ? 'disabled' : ''}>📥 Impor email lama</button>
          <button class="btn" data-act="edit">✏️</button>
        </div>
      </div>
      ${j ? `<div class="job ${j.status}">
        ${running ? `<div class="row spread small"><span>⏳ ${j.kind === 'history' ? 'Mengimpor riwayat' : 'Sinkron'} — ${esc(j.phase)}…</span>
            <span>${j.total ? `${j.done}/${j.total} email (${pct}%)` : ''} <a href="#" data-act="cancel">batalkan</a></span></div>
          <div class="bar tall"><i style="width:${j.total ? pct : 5}%"></i></div>` : ''}
        <div class="small ${j.status === 'error' ? 'expense' : 'muted'}" style="margin-top:4px">
          ${j.status === 'error' ? '⚠️ ' + esc(j.message) : `${j.status === 'done' ? '✔ Selesai: ' : j.status === 'cancelled' ? '⏹ Dibatalkan: ' : ''}
          ${j.total} email bank dipindai · <b class="income">${j.created} transaksi baru</b> · ${j.skipped} bukan transaksi · ${j.duplicate} sudah ada${j.errors ? ` · ${j.errors} error` : ''}`}</div>
      </div>` : ''}
    </div>`;
  }).join('');

  el.onclick = (e) => {
    const btn = e.target.closest('[data-act]'); if (!btn) return;
    e.preventDefault();
    const box = btn.closest('.emacc'), id = box.dataset.id, acc = accounts.find((x) => x.id === Number(id));
    guard(async () => {
      if (btn.dataset.act === 'edit') return emailModal(acc);
      if (btn.dataset.act === 'cancel') await api(`/email/accounts/${id}/cancel`, { method: 'POST' });
      if (btn.dataset.act === 'sync') await api(`/email/accounts/${id}/sync`, { method: 'POST' });
      if (btn.dataset.act === 'import') await api(`/email/accounts/${id}/import`, { method: 'POST', body: { months: $('[data-range]', box).value } });
      refreshEmailAccounts(el);
    });
  };
  if (accounts.some((a) => a.job?.status === 'running')) {
    el.dataset.wasRunning = '1';
    pollTimer = setTimeout(() => refreshEmailAccounts(el), 1500);
  } else if (el.dataset.wasRunning) {
    delete el.dataset.wasRunning;
    loadRefs().then(() => { const r = $('#review'); if (r) renderReview(r); });
  }
}
async function refreshEmailAccounts(el) {
  if (!document.body.contains(el)) return;   // sudah pindah halaman
  const { accounts } = await api('/email/accounts');
  renderEmailAccounts(el, accounts);
}

function emailModal(acc = null, provider = null) {
  provider = provider || (acc ? Object.entries(state.providers).find(([, p]) => p.label === acc.provider)?.[0] || 'other' : 'gmail');
  const form = $('#modal-form');
  form.innerHTML = `
    <h2>${acc ? 'Edit email' : 'Hubungkan email'}</h2>
    <div class="types" id="em-prov">${['gmail', 'outlook', 'yahoo', 'icloud', 'other'].map((k) =>
      `<button type="button" data-v="${k}"><span>${PROVIDER_HELP[k].icon}</span>${k === 'other' ? 'Lainnya' : state.providers[k].label}</button>`).join('')}</div>
    <div class="muted small help" id="em-help"></div>
    <label>Alamat email</label><input id="em-email" type="email" required value="${esc(acc?.email)}" placeholder="kamu@gmail.com">
    <label>App password ${acc ? '<span class="muted small">(kosongkan jika tidak diubah)</span>' : ''}</label>
    <input id="em-pass" type="password" autocomplete="off" placeholder="${acc ? '••••••••••••••••' : 'xxxx xxxx xxxx xxxx'}">
    <div id="em-imap"><div class="grid" style="grid-template-columns:2fr 1fr;gap:8px">
      <div><label>Server IMAP</label><input id="em-host" value="${esc(acc?.host)}" placeholder="imap.domainmu.com"></div>
      <div><label>Port</label><input id="em-port" value="${esc(acc?.port || 993)}"></div></div>
      <div class="grid" style="grid-template-columns:2fr 1fr;gap:8px">
      <div><label>Server SMTP <span class="muted small">(untuk kirim OTP)</span></label><input id="em-smtp" value="${esc(acc?.smtp_host)}" placeholder="smtp.domainmu.com"></div>
      <div><label>Port SMTP</label><input id="em-smtp-port" value="${esc(acc?.smtp_port || '')}" placeholder="465"></div></div></div>
    <details class="small" style="margin-top:10px"><summary class="muted">Lanjutan</summary>
      <label>Folder <span class="muted">(kosong = otomatis; Gmail memakai "All Mail" agar email yang diarsipkan ikut)</span></label>
      <input id="em-folder" value="${esc(acc?.folder)}" placeholder="otomatis"></details>
    <div id="em-test-out" class="small" style="margin-top:10px"></div>
    <div class="actions">
      ${acc ? '<button type="button" class="btn danger left" id="em-del">Putuskan</button>' : ''}
      <button type="button" class="btn" id="em-cancel">Batal</button>
      <button type="submit" class="btn primary" id="em-submit">${acc ? 'Simpan' : 'Tes & hubungkan'}</button>
    </div>`;
  const setProv = (k) => {
    provider = k;
    $$('#em-prov button').forEach((b) => b.classList.toggle('on', b.dataset.v === k));
    $('#em-help').innerHTML = PROVIDER_HELP[k].steps;
    $('#em-imap').style.display = k === 'other' ? '' : 'none';
    $('#em-email').placeholder = { gmail: 'kamu@gmail.com', outlook: 'kamu@outlook.com', yahoo: 'kamu@yahoo.com', icloud: 'kamu@icloud.com', other: 'kamu@kantor.co.id' }[k];
  };
  $('#em-prov').onclick = (e) => { const b = e.target.closest('button'); if (b) setProv(b.dataset.v); };
  setProv(provider);
  $('#em-cancel').onclick = () => $('#modal').close();
  $('#em-del')?.addEventListener('click', () => guard(async () => {
    if (!confirm(`Putuskan ${acc.email}? Transaksi yang sudah diimpor tetap ada.`)) return;
    await api('/email/accounts/' + acc.id, { method: 'DELETE' }); $('#modal').close(); show('email');
  }));
  form.onsubmit = (e) => {
    e.preventDefault();
    const btn = $('#em-submit'), out = $('#em-test-out');
    const body = { id: acc?.id, email: $('#em-email').value.trim(), password: $('#em-pass').value,
      host: provider === 'other' ? $('#em-host').value.trim() : '', port: $('#em-port').value, folder: $('#em-folder').value.trim(),
      smtp_host: provider === 'other' ? $('#em-smtp').value.trim() : '', smtp_port: provider === 'other' ? $('#em-smtp-port').value : '' };
    btn.disabled = true; btn.textContent = 'Menghubungkan…'; out.innerHTML = '';
    (async () => {
      try {
        const t = await api('/email/test', { method: 'POST', body });
        const id = acc ? (await api('/email/accounts/' + acc.id, { method: 'PUT', body })).id
          : (await api('/email/accounts', { method: 'POST', body })).id;
        if (acc) { $('#modal').close(); toast('Tersimpan ✔'); return show('email'); }
        // berhasil terhubung -> tawarkan impor riwayat
        form.innerHTML = `<h2>✔ Terhubung ke ${esc(body.email)}</h2>
          <p>Ditemukan <b>${t.found}</b> email dari bank/e-wallet dalam 1 tahun terakhir (folder <code>${esc(t.folder)}</code>).</p>
          <label>Impor email lama sejak</label>
          <select id="im-range"><option value="1">1 bulan terakhir</option><option value="3">3 bulan</option><option value="6">6 bulan</option>
            <option value="12" selected>1 tahun</option><option value="24">2 tahun</option><option value="0">Semua email</option></select>
          <p class="muted small">Email baru setelah ini masuk otomatis (realtime). Transaksi hasil impor masuk ke "Perlu review" dulu — bisa dicocokkan ke akun sekaligus per kartu/rekening.</p>
          <div class="actions"><button type="button" class="btn" id="im-skip">Nanti saja</button><button type="submit" class="btn primary">📥 Mulai impor</button></div>`;
        $('#im-skip').onclick = () => { $('#modal').close(); show('email'); };
        form.onsubmit = (ev) => { ev.preventDefault(); guard(async () => {
          await api(`/email/accounts/${id}/import`, { method: 'POST', body: { months: $('#im-range').value } });
          $('#modal').close(); toast('Impor dimulai — bisa ditinggal, berjalan di background'); show('email');
        }); };
      } catch (err) {
        out.innerHTML = `<span class="expense">⚠️ ${esc(err.message)}</span>`;
        btn.disabled = false; btn.textContent = acc ? 'Simpan' : 'Tes & hubungkan';
      }
    })();
  };
  $('#modal').showModal();
}

/** Review massal: kelompok transaksi email yang belum cocok ke akun (per bank + 4 digit). */
async function renderReview(el) {
  const { groups, matched } = await api('/review/groups');
  if (!groups.length && !matched) { el.innerHTML = '<div class="empty">Tidak ada yang perlu direview 🎉</div>'; return; }
  const guessType = (g) => (g.is_cc ? 'credit_card' : g.kind === 'ewallet' ? 'ewallet' : 'bank');
  el.innerHTML = `
    ${matched ? `<div class="row spread banner" style="cursor:default"><span>✔ <b>${matched}</b> transaksi sudah cocok ke akun, tinggal dikonfirmasi.</span>
      <span class="row" style="gap:6px"><button class="btn" id="rv-see">Lihat</button><button class="btn primary" id="rv-confirm">Konfirmasi semua</button></span></div>` : ''}
    ${groups.length ? `<p class="muted small">Kartu/rekening di bawah belum terhubung ke akun. Hubungkan sekali — semua transaksinya langsung masuk, dan email berikutnya otomatis cocok.</p>` : ''}
    ${groups.map((g, i) => {
      const same = liveAccounts().filter((a) => g.bank_id && a.bank_id === g.bank_id);
      const others = liveAccounts().filter((a) => !same.includes(a));
      return `<div class="rgroup" data-i="${i}">
        <div class="row" style="gap:12px">${logo(g.bank_id || g.bank, { size: 42, icon: '✉️' })}
          <div style="flex:1;min-width:180px"><b>${esc(g.bank || 'Tidak dikenal')}${g.last4 ? ' ••' + esc(g.last4) : ''}</b>
            ${g.is_cc ? '<span class="badge">kartu kredit</span>' : ''}
            <div class="muted small">${g.n} transaksi · ${g.first_date.slice(0, 10)} s/d ${g.last_date.slice(0, 10)}
              ${g.expense ? ` · keluar <span class="expense">${rp(g.expense)}</span>` : ''}${g.income ? ` · masuk <span class="income">${rp(g.income)}</span>` : ''}</div>
            ${g.merchants.length ? `<div class="muted small">mis. ${g.merchants.map(esc).join(', ')}</div>` : ''}</div>
        </div>
        <div class="row" style="gap:6px;margin-top:10px">
          <select data-acc style="flex:1;min-width:180px"><option value="">— hubungkan ke akun yang ada —</option>
            ${same.length ? `<optgroup label="${esc(g.bank)}">${same.map((a) => `<option value="${a.id}">${esc(a.name)}${a.last4 ? ' ••' + esc(a.last4) : ''}</option>`).join('')}</optgroup>` : ''}
            ${others.length ? `<optgroup label="Akun lain">${others.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</optgroup>` : ''}
          </select>
          <button class="btn primary" data-do="link">Hubungkan</button>
          <span class="muted small">atau</span>
          <select data-type style="width:auto">${['bank', 'debit_card', 'credit_card', 'ewallet'].map((t) => `<option value="${t}" ${guessType(g) === t ? 'selected' : ''}>${TYPE_LABEL[t]}</option>`).join('')}</select>
          <button class="btn" data-do="create">＋ Buat akun baru</button>
        </div></div>`;
    }).join('')}`;

  $('#rv-confirm', el)?.addEventListener('click', () => guard(async () => {
    const r = await api('/review/confirm-matched', { method: 'POST' }); toast(`✔ ${r.updated} transaksi dikonfirmasi`); await loadRefs(); renderReview(el);
  }));
  $('#rv-see', el)?.addEventListener('click', () => { state.txFilter.status = 'pending'; show('transactions'); });
  el.onclick = (e) => {
    const btn = e.target.closest('[data-do]'); if (!btn) return;
    const box = btn.closest('.rgroup'), g = groups[Number(box.dataset.i)];
    const send = async (extra) => {
      const r = await api('/review/assign', { method: 'POST', body: { bank: g.bank, last4: g.last4, confirm: true, ...extra } });
      toast(`✔ ${r.updated} transaksi masuk ke akun`); await loadRefs(); renderReview(el);
    };
    if (btn.dataset.do === 'link') {
      const id = $('[data-acc]', box).value;
      if (!id) return toast('Pilih akunnya dulu');
      guard(() => send({ account_id: id }));
    } else {
      // buka form akun (terisi bank & 4 digit) agar saldo awal/limit bisa diisi, lalu hubungkan
      accountModal(null, { type: $('[data-type]', box).value, bank_id: g.bank_id, last4: g.last4,
        onSaved: (id) => guard(() => send({ account_id: id })) });
    }
  };
}

// ================================================================= sinkron cloud (versi offline: Android, iPhone, PC)
const CLOUD = () => window.IntegraxCloud;
function agoText(ms) {
  if (!ms) return 'belum pernah';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 45) return 'baru saja';
  if (s < 3600) return Math.round(s / 60) + ' menit lalu';
  if (s < 86400) return Math.round(s / 3600) + ' jam lalu';
  return new Date(ms).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
}
function renderCloud(el) {
  if (!el) return;
  const c = CLOUD(), st = c.state();
  if (renderCloud.off) renderCloud.off();
  renderCloud.off = c.onChange(() => { if (document.body.contains(el) && !el.querySelector('input:focus')) renderCloud(el); });
  if (!st.signedIn) {
    const pending = renderCloud.pendingEmail || '';
    el.innerHTML = `<h2>☁️ Sinkronisasi & backup cloud</h2>
      <p class="muted small">Masuk dengan email supaya data otomatis tersimpan di cloud dan sama di semua perangkat
        (Android, iPhone, PC). Tidak perlu password: cukup kode yang dikirim ke email.</p>
      ${st.error ? `<p class="small" style="color:var(--red,#e5484d)">${esc(st.error)}</p>` : ''}
      <div id="cl-step1" ${pending ? 'hidden' : ''}>
        <label>Email</label><input id="cl-email" type="email" inputmode="email" autocomplete="email" placeholder="nama@gmail.com" value="${esc(pending)}">
        <button class="btn primary wide" id="cl-send" style="margin-top:10px">Kirim kode</button></div>
      <div id="cl-step2" ${pending ? '' : 'hidden'}>
        <p class="small">Kode 6 digit sudah dikirim ke <b>${esc(pending)}</b>. Cek juga folder Spam.</p>
        <label>Kode</label><input id="cl-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456">
        <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
          <button class="btn primary" id="cl-verify">Masuk & sinkronkan</button>
          <button class="btn" id="cl-back">Ganti email / kirim ulang</button></div></div>
      <p class="muted small" style="margin-top:10px">Data yang sudah ada di perangkat ini akan digabung dengan data di cloud, tidak ada yang hilang.</p>`;
    $('#cl-send', el).onclick = () => guard(async () => {
      const email = $('#cl-email', el).value.trim();
      $('#cl-send', el).disabled = true;
      try { await c.start(email); renderCloud.pendingEmail = email; renderCloud(el); toast('Kode dikirim ✉️'); $('#cl-code', el)?.focus(); }
      finally { const b = $('#cl-send', el); if (b) b.disabled = false; }
    });
    $('#cl-back', el).onclick = () => { renderCloud.pendingEmail = ''; renderCloud(el); };
    $('#cl-verify', el).onclick = () => guard(async () => {
      $('#cl-verify', el).disabled = true;
      try {
        const r = await c.verify(renderCloud.pendingEmail, $('#cl-code', el).value);
        renderCloud.pendingEmail = '';
        toast(r.error ? '⚠️ ' + r.error : 'Tersinkron ☁️✔'); renderCloud(el);
      } finally { const b = $('#cl-verify', el); if (b) b.disabled = false; }
    });
    return;
  }
  el.innerHTML = `<h2>☁️ Sinkronisasi & backup cloud</h2>
    <div class="row spread" style="gap:10px;flex-wrap:wrap">
      <div><div>Masuk sebagai <b>${esc(st.email)}</b></div>
        <div class="small ${st.error ? '' : 'muted'}" style="${st.error ? 'color:var(--red,#e5484d)' : ''}">${st.syncing ? '🔄 Menyinkronkan…'
          : st.error ? '⚠️ ' + esc(st.error) + ' · terakhir tersinkron ' + agoText(st.last) : '✅ Tersinkron ' + agoText(st.last)}</div></div>
      <button class="btn" id="cl-now" ${st.syncing ? 'disabled' : ''}>🔄 Sinkron sekarang</button></div>
    <p class="muted small" style="margin-top:10px">Setiap perubahan otomatis tersimpan ke cloud. Masuk dengan email yang sama di perangkat lain
      untuk melihat data yang sama.</p>
    <details style="margin-top:6px" id="cl-hist"><summary class="muted small">🕘 Riwayat backup (14 hari) — kembalikan data ke hari sebelumnya</summary>
      <div id="cl-hist-box" style="margin:8px 0"></div></details>
    <details style="margin-top:6px" id="cl-dev"><summary class="muted small">Perangkat & akun</summary>
      <div id="cl-devices" class="small muted" style="margin:8px 0">Memuat…</div>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn" id="cl-logout">Keluar dari perangkat ini</button>
        <button class="btn danger" id="cl-delete">Hapus data cloud</button></div>
      <p class="muted small">Keluar tidak menghapus data di perangkat ini. "Hapus data cloud" menghapus akun & salinan cloud;
        data di tiap perangkat tetap ada.</p></details>`;
  $('#cl-now', el).onclick = () => guard(async () => { const r = await c.syncNow(); toast(r.error ? '⚠️ ' + r.error : 'Tersinkron ✔'); });
  $('#cl-logout', el).onclick = () => guard(async () => {
    if (!confirm('Keluar dari sinkronisasi di perangkat ini? Data di perangkat ini tetap ada.')) return;
    await c.logout(); renderCloud(el); toast('Sudah keluar');
  });
  $('#cl-delete', el).onclick = () => guard(async () => {
    if (!confirm('Hapus akun sinkron dan semua data di cloud?\nData di tiap perangkat tetap ada, tapi tidak lagi tersinkron.')) return;
    await c.deleteCloud(); renderCloud(el); toast('Data cloud dihapus');
  });
  $('#cl-hist', el).addEventListener('toggle', (e) => { if (e.target.open) guard(() => renderCloudHistory($('#cl-hist-box', el))); });
  $('#cl-dev', el).addEventListener('toggle', (e) => {
    if (!e.target.open) return;
    guard(async () => {
      const me = await c.account();
      const box = $('#cl-devices', el);
      box.innerHTML = (me.devices || []).map((d) => `<div class="row spread" style="padding:4px 0">
        <span>${d.current ? '📍' : '💻'} ${esc(d.device || 'Perangkat')} ${d.current ? '<b>(ini)</b>' : ''} · aktif ${agoText(d.used)}</span>
        ${d.current ? '' : `<button class="btn small" data-rmdev="${d.id}">Keluarkan</button>`}</div>`).join('')
        + (me.cloud ? `<div style="margin-top:6px">Data cloud: ${(me.cloud.size / 1024).toFixed(0)} KB, disimpan ${agoText(me.cloud.updated)}${me.cloud.device ? ' dari ' + esc(me.cloud.device) : ''}</div>` : '');
      $$('[data-rmdev]', box).forEach((b) => b.onclick = () => guard(async () => { await c.removeDevice(b.dataset.rmdev); b.closest('.row').remove(); toast('Perangkat dikeluarkan'); }));
    });
  });
}

// ================================================================= pengaturan
views.settings = async (root) => {
  const catList = (kind) => state.categories.filter((c) => c.kind === kind).map((c) =>
    `<div class="row spread" style="padding:6px 0;border-bottom:1px solid var(--line)"><span>${esc(c.icon)} ${esc(c.name)}</span><button class="btn danger small" data-delcat="${c.id}">Hapus</button></div>`).join('');
  const u = state.user;
  root.innerHTML = `
    <div class="card profile">
      <div class="row" style="gap:14px">${avatar(u, 52)}
        <div style="flex:1;min-width:200px"><label style="margin-top:0">Nama</label>
          <div class="row" style="flex-wrap:nowrap"><input id="pf-name" value="${esc(u.name)}"><button class="btn" id="pf-save">Simpan</button></div>
          <div class="muted small" style="margin-top:4px">${OFFLINE ? (window.IntegraxCloud?.state().signedIn ? '☁️ Tersimpan di perangkat ini & tersinkron ke cloud' : DESKTOP ? 'Data tersimpan di komputer ini saja' : 'Data tersimpan di HP ini saja') : esc(u.email)} ${u.is_admin ? '<span class="badge mail">admin</span>' : ''}</div></div>
      </div>
    </div>
    ${u.is_admin ? '<div class="card" style="margin-top:14px" id="admin"></div>' : ''}
    ${OFFLINE && window.IntegraxCloud ? '<div class="card" style="margin-top:14px" id="cloud"></div>' : ''}
    ${OFFLINE ? `<div class="card" style="margin-top:14px"><h2>💾 Backup & pulihkan</h2>
      <p class="muted small">${DESKTOP ? 'Semua data tersimpan di komputer ini dan tetap aman saat aplikasi di-update. Simpan backup ke Google Drive / flashdisk secara berkala, juga untuk pindah komputer atau ke HP.'
        : WEBAPP ? 'Semua data ada di browser HP ini dan <b>ikut terhapus bila Integrax dihapus dari layar utama</b> atau data Safari/browser dibersihkan. Simpan backup ke iCloud Drive / Google Drive / WhatsApp secara berkala.'
        : 'Semua data ada di HP ini. Integrax menyimpan backup otomatis harian di memori aplikasi (7 hari terakhir),\n        tapi <b>ikut terhapus bila aplikasi di-uninstall</b>. Simpan backup ke Google Drive / WhatsApp secara berkala.'}</p>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn primary" id="bk-export">⬆️ Backup sekarang</button>
        <label class="btn" style="margin:0">⬇️ Pulihkan dari file<input type="file" id="bk-import" hidden></label>
        <button class="btn" id="bk-csv">📊 Export CSV (Excel)</button></div>
      <p class="muted small" style="margin-top:10px">Pindah perangkat: backup di perangkat lama → pasang Integrax di perangkat baru (HP atau komputer) → Pulihkan dari file.</p></div>`
      : '<div class="card" style="margin-top:14px" id="security"></div>'}
    ${authSt.site === 'admin' ? '' : `
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h2>Kategori pengeluaran</h2>${catList('expense')}</div>
      <div class="card"><h2>Kategori pemasukan</h2>${catList('income')}
        <h2 style="margin-top:22px">Tambah kategori</h2>
        <div class="grid" style="grid-template-columns:70px 1fr 130px auto;align-items:end;gap:8px">
          <div><label>Ikon</label><input id="c-icon" value="🏷️"></div><div><label>Nama</label><input id="c-name"></div>
          <div><label>Jenis</label><select id="c-kind"><option value="expense">Pengeluaran</option><option value="income">Pemasukan</option></select></div>
          <button class="btn primary" id="c-add">Tambah</button></div>
      </div>
    </div>
    ${OFFLINE ? '' : `<div class="card" style="margin-top:14px"><h2>Data</h2>
      <p class="muted">Data kamu hanya bisa dilihat oleh akunmu sendiri.</p>
      <a class="btn" href="/api/export.csv">⬇️ Export transaksi ke CSV (Excel)</a></div>`}`}`;
  $('#pf-save', root).onclick = () => guard(async () => {
    await api('/me', { method: 'PUT', body: { name: $('#pf-name').value } });
    state.user.name = $('#pf-name').value.trim(); renderUserChip(); toast('Nama disimpan ✔');
  });
  if (OFFLINE) {
    if (window.IntegraxCloud) renderCloud($('#cloud', root));
    $('#bk-export', root).onclick = () => guard(async () => { await NATIVE().exportBackup(); });
    $('#bk-csv', root).onclick = () => guard(async () => {
      const csv = await fetch('/api/export.csv').then((r) => r.text());
      await NATIVE().shareText(`integrax-transaksi-${thisMonth()}.csv`, csv, 'text/csv');
    });
    $('#bk-import', root).onchange = (e) => guard(async () => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      const info = await NATIVE().inspectBackup(f);
      if (!confirm(`Pulihkan backup "${f.name}"?\nIsi: ${info.accounts} akun, ${info.transactions} transaksi.\n\nData di ${DESKTOP ? 'komputer' : 'HP'} sekarang akan DIGANTI${window.IntegraxCloud?.state().signedIn ? ', begitu juga di cloud dan semua perangkat yang tersinkron' : ''}.`)) return;
      await NATIVE().restoreBackup(f);
    });
  } else renderSecurity($('#security', root));
  if (u.is_admin) renderAdmin($('#admin', root));
  if (authSt.site === 'admin') return;
  $$('[data-delcat]', root).forEach((b) => b.onclick = () => guard(async () => {
    if (!confirm('Hapus kategori? Transaksi terkait jadi tanpa kategori.')) return;
    await api('/categories/' + b.dataset.delcat, { method: 'DELETE' }); show('settings');
  }));
  $('#c-add', root).onclick = () => guard(async () => {
    await api('/categories', { method: 'POST', body: { name: $('#c-name').value, kind: $('#c-kind').value, icon: $('#c-icon').value } });
    toast('Kategori ditambahkan'); show('settings');
  });
};

// ================================================================= admin
async function renderAdmin(el) {
  const [c, users] = await Promise.all([api('/admin/settings'), api('/admin/users')]);
  el.innerHTML = `
    <h2>🛡️ Admin</h2>
    <div class="grid g2">
      <div>
        <b>Email sistem (pengirim OTP)</b>
        <p class="muted small">Kode OTP pendaftaran & lupa password dikirim <b>dari</b> akun ini <b>ke email masing-masing pengguna</b>.
          Saran: buat Gmail khusus, mis. <code>integrax.noreply@gmail.com</code>, aktifkan Verifikasi 2 Langkah, lalu buat
          <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">app password</a>.</p>
        <label>Alamat email pengirim</label><input id="sm-user" type="email" value="${esc(c.user)}" placeholder="integrax.noreply@gmail.com">
        <label>App password ${c.hasPassword ? '<span class="muted small">(tersimpan — kosongkan jika tidak diubah)</span>' : ''}</label>
        <input id="sm-pass" type="password" autocomplete="off" placeholder="${c.hasPassword ? '••••••••••••••••' : 'xxxx xxxx xxxx xxxx'}">
        <label>Nama pengirim</label><input id="sm-from" value="${esc(c.fromName)}">
        <details class="small" style="margin-top:8px"><summary class="muted">Server SMTP (otomatis untuk Gmail/Yahoo/iCloud)</summary>
          <div class="grid" style="grid-template-columns:2fr 1fr;gap:8px">
            <div><label>Host</label><input id="sm-host" value="${esc(c.host)}" placeholder="smtp.gmail.com"></div>
            <div><label>Port</label><input id="sm-port" value="${esc(c.port)}"></div></div></details>
        <label class="check"><input type="checkbox" id="sm-reg" ${c.allowRegistration ? 'checked' : ''}> Buka pendaftaran pengguna baru</label>
        <div class="row" style="margin-top:12px"><button class="btn primary" id="sm-save">Simpan</button>
          <button class="btn" id="sm-test" ${c.ready ? '' : 'disabled'}>Kirim email tes ke ${esc(state.user.email)}</button></div>
        <div class="small ${c.ready ? 'income' : 'expense'}" style="margin-top:8px">${c.ready
          ? `✔ Aktif — pendaftaran ${c.allowRegistration ? 'dibuka' : 'ditutup'}, lupa password via OTP tersedia.`
          : '⚠️ Belum diatur — pengguna belum bisa daftar atau reset password lewat email.'}</div>
      </div>
      <div>
        <b>Pengguna (${users.length})</b>
        ${users.map((x) => `<div class="row spread" style="padding:8px 0;border-bottom:1px solid var(--line)">
          <div class="row" style="gap:10px">${avatar(x, 34)}<div><div>${esc(x.name)} ${x.is_admin ? '<span class="badge mail">admin</span>' : ''}</div>
            <div class="muted small">${esc(x.email)} · ${x.tx_count} transaksi · ${x.last_login_at ? 'login ' + new Date(x.last_login_at).toLocaleDateString('id-ID') : 'belum login'}</div></div></div>
          ${x.id === state.user.id ? '' : `<button class="btn danger small" data-deluser="${x.id}" data-email="${esc(x.email)}">Hapus</button>`}</div>`).join('')}
      </div>
    </div>`;
  $('#sm-save', el).onclick = () => guard(async () => {
    await api('/admin/settings', { method: 'PUT', body: { user: $('#sm-user').value, pass: $('#sm-pass').value, fromName: $('#sm-from').value,
      host: $('#sm-host').value, port: $('#sm-port').value, allowRegistration: $('#sm-reg').checked } });
    toast('Tersimpan ✔'); renderAdmin(el);
  });
  $('#sm-test', el).onclick = (e) => guard(async () => {
    e.target.disabled = true; e.target.textContent = 'Mengirim…';
    try { const r = await api('/admin/smtp-test', { method: 'POST' }); toast(`✔ Email tes terkirim ke ${r.sentTo}`); }
    finally { renderAdmin(el); }
  });
  $$('[data-deluser]', el).forEach((b) => b.onclick = () => guard(async () => {
    if (prompt(`Hapus pengguna ${b.dataset.email} beserta SELURUH datanya? Ketik HAPUS untuk konfirmasi.`) !== 'HAPUS') return;
    await api('/admin/users/' + b.dataset.deluser, { method: 'DELETE' }); toast('Pengguna dihapus'); renderAdmin(el);
  }));
}

// ================================================================= login / daftar / lupa password
const BRAND = `<div class="brand-lockup"><img src="logo.svg" alt="" width="64" height="64"><div class="wordmark">integra<b>x</b></div></div>`;
const brandHtml = () => BRAND + (authSt.site === 'admin' ? '<p class="center"><span class="badge mail">Konsol Admin</span></p>' : '');
function setAppVisible(on) {
  document.body.classList.toggle('locked', !on);
  $('#modal').open && $('#modal').close();
}
const authSt = {};   // status server + data form sementara (email, nama, dll.)
async function postAuth(path, body) {
  const r = await fetch('/api/auth/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MT': '1' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Gagal');
  return d;
}
const pwHint = () => `<span class="muted small">(min. ${authSt.minPassword} karakter, huruf & angka)</span>`;
const pwField = (id, label, ac) => `<label>${label}</label><div class="pw"><input id="${id}" type="password" autocomplete="${ac}" required>
  <button type="button" class="btn eye" data-eye="${id}" title="Tampilkan">👁</button></div>`;

/** mode: login | register | forgot | setup | otp-register | otp-reset */
async function showAuth(mode) {
  setAppVisible(false);
  Object.assign(authSt, await fetch('/api/auth/status').then((r) => r.json()));
  if (authSt.authenticated) return startApp();
  if (!mode) mode = authSt.hasUsers ? 'login' : 'setup';
  const root = $('#view');
  const link = (m, text) => `<a href="#" data-mode="${m}">${text}</a>`;
  const views = {
    setup: () => authSt.canSetup ? `
      <h2>Selamat datang 👋</h2><p class="muted small">Buat akun <b>admin</b> pertama. Admin bisa mengatur email sistem untuk OTP dan membuka pendaftaran pengguna lain.</p>
      <label>Nama</label><input id="a-name" required autocomplete="name">
      <label>Email</label><input id="a-email" type="email" required autocomplete="email">
      ${pwField('a-pw', 'Password ' + pwHint(), 'new-password')}${pwField('a-pw2', 'Ulangi password', 'new-password')}
      <button class="btn primary wide" id="a-go">Buat akun admin</button>`
      : `<h2>Belum ada akun</h2><p class="muted">Akun admin pertama hanya bisa dibuat dari <b>komputer yang menjalankan aplikasi</b>.
         Buka <code>http://localhost:3000</code> di komputer itu.</p><button type="button" class="btn wide" data-mode="setup">Coba lagi</button>`,
    login: () => `
      <h2>Masuk</h2>
      <label>Email</label><input id="a-email" type="email" required autocomplete="email" value="${esc(authSt.email || '')}">
      ${pwField('a-pw', 'Password', 'current-password')}
      <div class="row spread" style="margin-top:10px"><label class="check" style="margin:0"><input type="checkbox" id="a-rem" checked> Ingat perangkat ini</label>
        ${authSt.forgotAvailable ? link('forgot', 'Lupa password?') : ''}</div>
      <button class="btn primary wide" id="a-go">Masuk</button>
      ${authSt.site === 'admin' ? '' : `<p class="center small">${authSt.registrationOpen ? `Belum punya akun? ${link('register', '<b>Daftar</b>')}` : '<span class="muted">Pendaftaran sedang ditutup.</span>'}</p>`}
      ${authSt.forgotAvailable ? '' : '<p class="muted small center">Lupa password? Hubungi admin aplikasi.</p>'}`,
    register: () => `
      <h2>Daftar akun</h2><p class="muted small">Kode OTP akan dikirim ke email kamu untuk verifikasi.</p>
      <label>Nama</label><input id="a-name" required autocomplete="name" value="${esc(authSt.name || '')}">
      <label>Email</label><input id="a-email" type="email" required autocomplete="email" value="${esc(authSt.email || '')}">
      ${pwField('a-pw', 'Password ' + pwHint(), 'new-password')}${pwField('a-pw2', 'Ulangi password', 'new-password')}
      <button class="btn primary wide" id="a-go">Kirim kode OTP</button>
      <p class="center small">Sudah punya akun? ${link('login', '<b>Masuk</b>')}</p>`,
    'otp-register': () => `
      <h2>Verifikasi email</h2><p class="muted small">Masukkan 6 digit kode yang dikirim ke <b>${esc(authSt.sentTo)}</b>. Cek juga folder spam.</p>
      <input id="a-code" class="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••" required>
      <label class="check"><input type="checkbox" id="a-rem" checked> Ingat perangkat ini</label>
      <button class="btn primary wide" id="a-go">Verifikasi & masuk</button>
      <p class="center small"><a href="#" id="a-resend">Kirim ulang kode</a> · ${link('register', 'Ganti email')}</p>`,
    forgot: () => `
      <h2>Lupa password</h2><p class="muted small">Masukkan email akunmu. Kode OTP akan dikirim ke email tersebut.</p>
      <label>Email</label><input id="a-email" type="email" required autocomplete="email" value="${esc(authSt.email || '')}">
      <button class="btn primary wide" id="a-go">Kirim kode OTP</button>
      <p class="center small">${link('login', '← Kembali ke login')}</p>`,
    'otp-reset': () => `
      <h2>Atur ulang password</h2><p class="muted small">Jika <b>${esc(authSt.email)}</b> terdaftar, kode OTP sudah dikirim ke sana. Cek juga folder spam.</p>
      <label>Kode OTP</label><input id="a-code" class="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••" required>
      ${pwField('a-pw', 'Password baru ' + pwHint(), 'new-password')}${pwField('a-pw2', 'Ulangi password baru', 'new-password')}
      <label class="check"><input type="checkbox" id="a-rem" checked> Ingat perangkat ini</label>
      <button class="btn primary wide" id="a-go">Simpan password & masuk</button>
      <p class="center small"><a href="#" id="a-resend">Kirim ulang kode</a> · ${link('login', 'Batal')}</p>`,
  };
  root.innerHTML = `<form class="auth card" id="auth-form" novalidate>${brandHtml()}${views[mode]()}
    <div class="small expense center" id="a-msg" style="min-height:18px;margin-top:10px"></div></form>`;

  const msg = (t, ok) => { const m = $('#a-msg'); m.className = 'small center ' + (ok ? 'income' : 'expense'); m.textContent = t; };
  $$('[data-mode]', root).forEach((a) => a.onclick = (e) => { e.preventDefault(); showAuth(a.dataset.mode); });
  $$('[data-eye]', root).forEach((b) => b.onclick = () => { const i = $('#' + b.dataset.eye); i.type = i.type === 'password' ? 'text' : 'password'; });
  $('#a-code')?.addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); });
  (root.querySelector('input:not([value]):not([type=checkbox]), input[value=""]') || root.querySelector('input'))?.focus();

  // kirim ulang dengan jeda 60 detik
  const resend = $('#a-resend');
  if (resend) {
    let left = 60;
    const tick = () => { if (!document.body.contains(resend)) return clearInterval(t);
      left--; resend.textContent = left > 0 ? `Kirim ulang kode (${left})` : 'Kirim ulang kode';
      resend.style.pointerEvents = left > 0 ? 'none' : ''; resend.style.opacity = left > 0 ? .5 : 1; if (left <= 0) clearInterval(t); };
    const t = setInterval(tick, 1000); tick();
    resend.onclick = async (e) => {
      e.preventDefault();
      try {
        if (mode === 'otp-register') await postAuth('register', { name: authSt.name, email: authSt.email, password: authSt.password });
        else await postAuth('forgot', { email: authSt.email });
        showAuth(mode); setTimeout(() => msg('✔ Kode baru sudah dikirim', true), 50);
      } catch (ex) { msg(ex.message); }
    };
  }

  $('#auth-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#a-go'), val = (id) => $(id)?.value ?? '';
    const rem = $('#a-rem')?.checked ?? true;
    if ($('#a-pw2') && val('#a-pw') !== val('#a-pw2')) return msg('Password tidak sama');
    btn.disabled = true; msg('');
    try {
      if (mode === 'setup') { await postAuth('setup', { name: val('#a-name'), email: val('#a-email'), password: val('#a-pw') }); return startApp(); }
      if (mode === 'login') { authSt.email = val('#a-email'); await postAuth('login', { email: val('#a-email'), password: val('#a-pw'), remember: rem }); return startApp(); }
      if (mode === 'register') {
        Object.assign(authSt, { name: val('#a-name'), email: val('#a-email'), password: val('#a-pw') });
        const r = await postAuth('register', { name: authSt.name, email: authSt.email, password: authSt.password });
        authSt.sentTo = r.sentTo; return showAuth('otp-register');
      }
      if (mode === 'otp-register') {
        await postAuth('register/verify', { email: authSt.email, code: val('#a-code'), remember: rem });
        delete authSt.password; toast('🎉 Akun berhasil dibuat'); return startApp();
      }
      if (mode === 'forgot') { authSt.email = val('#a-email'); await postAuth('forgot', { email: authSt.email }); return showAuth('otp-reset'); }
      if (mode === 'otp-reset') {
        await postAuth('reset', { email: authSt.email, code: val('#a-code'), password: val('#a-pw'), remember: rem });
        toast('✔ Password berhasil diatur ulang'); return startApp();
      }
    } catch (ex) { msg(ex.message); btn.disabled = false; }
  };
}
async function logout() {
  await fetch('/api/auth/logout', { method: 'POST', headers: { 'X-MT': '1' } });
  state.user = null;
  showAuth('login');
}
$('#logout').addEventListener('click', () => { if (confirm('Keluar dari Integrax?')) logout(); });

// ================================================================= profil & keamanan
function avatar(u, size = 32) {
  const name = (u?.name || u?.email || '?').trim();
  const ini = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const hue = [...(u?.email || name)].reduce((s, c) => s + c.charCodeAt(0), 0) % 360;
  return `<span class="avatar" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px;background:linear-gradient(135deg,hsl(${hue} 75% 58%),hsl(${(hue + 40) % 360} 80% 50%))">${esc(ini)}</span>`;
}
function renderUserChip() {
  $('#userchip').innerHTML = state.user ? `${avatar(state.user, 30)}<span>${esc(state.user.name.split(' ')[0])}</span>` : '';
}
$('#userchip').addEventListener('click', () => show('settings'));

function deviceName(ua) {
  ua = ua || '';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Perangkat';
  const br = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome\//.test(ua) ? 'Chrome'
    : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${/Android|iPhone|iPad/.test(ua) ? '📱' : '💻'} ${br} · ${os}`;
}
async function renderSecurity(el) {
  const d = await api('/security/sessions');
  el.innerHTML = `
    <h2>🔒 Keamanan</h2>
    <div class="grid g2">
      <div>
        <b>Ubah password</b>
        ${pwField('pw-old', 'Password lama', 'current-password')}
        ${pwField('pw-new', `Password baru <span class="muted small">(min. ${authSt.minPassword || 8} karakter, huruf & angka)</span>`, 'new-password')}
        ${pwField('pw-new2', 'Ulangi password baru', 'new-password')}
        <button class="btn primary" id="pw-save" style="margin-top:10px">Ubah password</button>
        <p class="muted small">Setelah diubah, perangkat lain yang login dengan akunmu otomatis keluar.</p>
        ${d.lanUrls.length ? `<b style="display:block;margin-top:14px">Buka dari HP</b><p class="muted small">Sambungkan HP ke Wi-Fi yang sama, lalu buka:</p>
          ${d.lanUrls.map((u) => `<div class="lan"><code>${esc(u)}</code></div>`).join('')}
          <p class="muted small">Tip: di browser HP pilih "Tambahkan ke layar utama" agar tampil seperti aplikasi.</p>` : ''}
      </div>
      <div>
        <div class="row spread"><b>Perangkat yang sedang login (${d.sessions.length})</b>
          ${d.sessions.length > 1 ? '<button class="btn danger small" id="ses-others">Keluarkan semua lainnya</button>' : ''}</div>
        ${d.sessions.map((s) => `<div class="row spread" style="padding:8px 0;border-bottom:1px solid var(--line)">
          <div><div>${deviceName(s.user_agent)} ${s.current ? '<span class="badge mail">perangkat ini</span>' : ''}</div>
            <div class="muted small">IP ${esc(s.ip)} · aktif ${new Date(s.last_seen).toLocaleString('id-ID')} · ${s.remember ? 'diingat 30 hari' : 'sesi sementara'}</div></div>
          ${s.current ? '' : `<button class="btn danger small" data-ses="${s.id}">Keluarkan</button>`}</div>`).join('')}
      </div>
    </div>`;
  $$('[data-eye]', el).forEach((b) => b.onclick = () => { const i = $('#' + b.dataset.eye); i.type = i.type === 'password' ? 'text' : 'password'; });
  $('#pw-save', el).onclick = () => guard(async () => {
    if ($('#pw-new').value !== $('#pw-new2').value) throw new Error('Password baru tidak sama');
    await api('/security/password', { method: 'POST', body: { current: $('#pw-old').value, next: $('#pw-new').value } });
    toast('Password diubah ✔'); renderSecurity(el);
  });
  $('#ses-others', el)?.addEventListener('click', () => guard(async () => {
    const r = await api('/security/logout-others', { method: 'POST' }); toast(`${r.removed} perangkat dikeluarkan`); renderSecurity(el);
  }));
  $$('[data-ses]', el).forEach((b) => b.onclick = () => guard(async () => {
    await api('/security/sessions/' + b.dataset.ses, { method: 'DELETE' }); toast('Perangkat dikeluarkan'); renderSecurity(el);
  }));
}

// ================================================================= init
async function startApp() {
  const st = await fetch('/api/auth/status').then((r) => r.json());
  if (!st.authenticated) return showAuth();
  Object.assign(authSt, st);
  if (state.user && state.user.id !== st.user.id) state.view = 'dashboard';   // ganti akun
  state.user = st.user;
  document.body.classList.toggle('adminsite', st.site === 'admin');
  if (st.site === 'admin') state.view = 'settings';
  if (OFFLINE && !startApp.offlineInit) {
    startApp.offlineInit = true;
    document.body.classList.add('offline');
    const tab = $('#tabs [data-view="email"]');
    if (tab) tab.innerHTML = '📥 <span>Notif Bank</span>';
    // data baru dari perangkat lain (sinkron cloud) → tampilkan ulang, kecuali sedang mengisi form
    window.addEventListener('integrax:synced', () => {
      if ($('#modal')?.open || document.activeElement?.matches?.('input, textarea, select')) return;
      show(state.view);
    });
    // teks yang dibagikan dari Gmail / m-banking / SMS ("Bagikan → Integrax")
    NATIVE()?.onShared?.((text, subject) => {
      state.sharedText = subject ? `${subject}\n${text}` : text;
      show('email');
    });
  }
  setAppVisible(true);
  renderUserChip();
  await guard(async () => { const m = await api('/meta'); state.banks = m.banks; state.providers = m.providers; });
  show(state.view || 'dashboard');
}
window.addEventListener('integrax:language', () => {
  window.IntegraxI18n?.apply(document.body);
  if (typeof show === 'function' && state?.view) show(state.view);
});
startApp();
