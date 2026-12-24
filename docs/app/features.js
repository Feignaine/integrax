// Integrax — fitur tambahan: kunci aplikasi, wawasan di Beranda (pengingat, transfer antar rekening, langganan),
// laporan bulanan/tahunan, aturan kategori, cocokkan saldo, riwayat backup cloud, notifikasi pengingat.
// Dimuat setelah app.js dan memakai fungsi bersamanya (api, show, views, esc, rp, …).

// ================================================================= kunci aplikasi (PIN + sidik jari / Face ID)
// PIN disimpan sebagai hash PBKDF2 di perangkat ini saja (tidak ikut sinkron). Hanya untuk aplikasi offline
// (Android, iPhone/web, PC); versi server sudah memakai login.
const AppLock = (() => {
  const KEY = 'mt.lock';
  const cfg = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
  const enabled = () => OFFLINE && !!cfg()?.hash;
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  async function derive(pin, salt, iter) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Uint8Array.from(atob(salt), (c) => c.charCodeAt(0)), iterations: iter }, key, 256));
  }
  async function setPin(pin, extra = {}) {
    const salt = b64(crypto.getRandomValues(new Uint8Array(16))), iter = 150000;
    localStorage.setItem(KEY, JSON.stringify({ ...(cfg() || { after: 1 }), ...extra, salt, iter, hash: await derive(pin, salt, iter) }));
  }
  async function check(pin) { const c = cfg(); return !!c && (await derive(pin, c.salt, c.iter)) === c.hash; }
  const update = (patch) => localStorage.setItem(KEY, JSON.stringify({ ...cfg(), ...patch }));
  const disable = () => localStorage.removeItem(KEY);
  const bio = () => NATIVE()?.biometric || null;

  let locked = false, hiddenAt = 0, failures = 0, waitUntil = 0;
  function lock() {
    if (!enabled() || locked) return;
    locked = true;
    $('#modal')?.open && $('#modal').close();
    document.body.classList.add('applocked');
    let el = $('#applock');
    if (!el) { el = document.createElement('div'); el.id = 'applock'; document.body.appendChild(el); }
    let pin = '';
    const draw = (msg = '') => {
      el.innerHTML = `<div class="lockbox">
        <img src="logo.svg" width="54" height="54" alt="">
        <h2>Integrax terkunci</h2>
        <div class="muted small">${msg || 'Masukkan PIN'}</div>
        <div class="dots">${Array.from({ length: cfg()?.len || 4 }, (_, i) => i).map((i) => `<i class="${i < pin.length ? 'on' : ''}"></i>`).join('')}</div>
        <div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-k="${n}">${n}</button>`).join('')}
          <button data-k="bio" ${cfg()?.bio && bio() ? '' : 'style="visibility:hidden"'} title="Sidik jari / wajah">👆</button>
          <button data-k="0">0</button><button data-k="del" title="Hapus">⌫</button></div>
        <button class="linkbtn" id="lk-forgot">Lupa PIN?</button></div>`;
      $('.pad', el).onclick = (e) => { const b = e.target.closest('button'); if (b) press(b.dataset.k); };
      $('#lk-forgot', el).onclick = forgot;
    };
    const unlock = () => { locked = false; failures = 0; el.remove(); document.body.classList.remove('applocked'); };
    async function press(k) {
      if (k === 'bio') return tryBio();
      if (Date.now() < waitUntil) return draw(`Terlalu banyak salah. Coba lagi ${Math.ceil((waitUntil - Date.now()) / 1000)} detik lagi`);
      if (k === 'del') { pin = pin.slice(0, -1); return draw(); }
      if (pin.length >= 6) return;
      pin += k; draw();
      if (pin.length >= (cfg()?.len || 4)) {
        if (await check(pin)) return unlock();
        failures++; pin = '';
        if (failures >= 5) waitUntil = Date.now() + 30000 * (failures - 4);
        draw(failures >= 5 ? 'PIN salah. Tunggu 30 detik' : 'PIN salah, coba lagi');
        el.querySelector('.dots')?.classList.add('shake');
      }
    }
    async function tryBio() {
      if (!cfg()?.bio || !bio()) return;
      try { if (await bio().verify('Buka Integrax')) unlock(); } catch { /* dibatalkan → tetap pakai PIN */ }
    }
    async function forgot() {
      const c = window.IntegraxCloud, st = c?.state();
      if (!st?.signedIn) {
        return alert('PIN hanya tersimpan di perangkat ini. Tanpa akun sinkron, satu-satunya cara adalah menghapus data aplikasi '
          + '(Pengaturan HP → Aplikasi → Integrax → Hapus data) lalu memulihkan dari file backup.');
      }
      if (!confirm(`Kirim kode ke ${st.email} untuk membuka kunci?`)) return;
      try {
        await c.start(st.email);
        const code = await askText({ title: '✉️ Kode dari email', text: `Masukkan kode 6 digit yang dikirim ke ${st.email}.`, placeholder: '123456', ok: 'Buka' });
        if (!code) return;
        const r = await c.verify(st.email, code.trim());
        if (r?.error && !r.signedIn) throw new Error(r.error);
        disable(); unlock(); toast('Kunci dimatikan. Atur PIN baru di Pengaturan.');
      } catch (e) { alert('Gagal: ' + (e.message || e)); }
    }
    draw();
    setTimeout(tryBio, 300);
  }
  function init() {
    if (!OFFLINE) return;
    if (enabled()) lock();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (enabled() && hiddenAt && Date.now() - hiddenAt >= (cfg().after ?? 1) * 60000) lock();
    });
  }

  async function askPin(title) {
    const a = await askText({ title, type: 'password', placeholder: '4–6 angka', ok: 'Lanjut', text: 'PIN berupa 4 sampai 6 angka.' });
    if (a == null) return null;
    if (!/^\d{4,6}$/.test(a)) { toast('PIN harus 4–6 angka'); return null; }
    const b = await askText({ title: 'Ulangi PIN', type: 'password', ok: 'Simpan' });
    if (b == null) return null;
    if (a !== b) { toast('PIN tidak sama'); return null; }
    return a;
  }
  function renderSettings(el) {
    if (!el) return;
    const c = cfg(), on = enabled();
    el.innerHTML = `<h2>🔒 Kunci aplikasi</h2>
      <p class="muted small">Minta PIN${bio() ? ' atau sidik jari / wajah' : ''} setiap membuka Integrax, supaya orang lain yang memegang
        ${DESKTOP ? 'komputer' : 'HP'} kamu tidak bisa melihat keuanganmu.</p>
      ${on ? `<div class="row" style="gap:8px;flex-wrap:wrap">
          <button class="btn" id="lk-change">Ganti PIN</button><button class="btn danger" id="lk-off">Matikan</button></div>
        ${bio() ? `<label class="row" style="gap:8px;font-weight:400"><input type="checkbox" id="lk-bio" ${c.bio ? 'checked' : ''} style="width:auto"> Buka dengan sidik jari / wajah</label>` : ''}
        <label>Kunci lagi setelah ditinggal</label>
        <select id="lk-after">${[[0, 'Langsung'], [1, '1 menit'], [5, '5 menit'], [15, '15 menit'], [60, '1 jam']].map(([v, t]) =>
          `<option value="${v}" ${(c.after ?? 1) === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`
        : '<button class="btn primary" id="lk-on">Aktifkan kunci PIN</button>'}`;
    $('#lk-on', el)?.addEventListener('click', () => guard(async () => {
      const pin = await askPin('Buat PIN baru'); if (!pin) return;
      let useBio = false;
      if (bio() && await bio().available().catch(() => false)) useBio = confirm('Buka juga dengan sidik jari / wajah?');
      await setPin(pin, { len: pin.length, bio: useBio }); toast('Kunci aplikasi aktif 🔒'); renderSettings(el);
    }));
    $('#lk-change', el)?.addEventListener('click', () => guard(async () => {
      const old = await askText({ title: 'PIN lama', type: 'password', ok: 'Lanjut' }); if (old == null) return;
      if (!(await check(old))) return toast('PIN lama salah');
      const pin = await askPin('PIN baru'); if (!pin) return;
      await setPin(pin, { len: pin.length }); toast('PIN diganti ✔');
    }));
    $('#lk-off', el)?.addEventListener('click', () => guard(async () => {
      const old = await askText({ title: 'Masukkan PIN untuk mematikan', type: 'password', ok: 'Matikan' }); if (old == null) return;
      if (!(await check(old))) return toast('PIN salah');
      disable(); toast('Kunci dimatikan'); renderSettings(el);
    }));
    $('#lk-bio', el)?.addEventListener('change', (e) => guard(async () => {
      if (e.target.checked && !(await bio().available().catch(() => false))) { e.target.checked = false; return toast('Sidik jari / wajah belum diatur di HP ini'); }
      update({ bio: e.target.checked });
    }));
    $('#lk-after', el)?.addEventListener('change', (e) => update({ after: Number(e.target.value) }));
  }
  return { init, lock, enabled, renderSettings };
})();

// ================================================================= wawasan di Beranda
async function renderInsights(el) {
  if (!el || authSt.site === 'admin') return;
  const [rem, pairs, rec] = await Promise.all([api('/reminders'), api('/transfers/candidates'), api('/recurring')]).catch(() => [[], [], { items: [] }]);
  if (!el.isConnected) return;
  const dismissed = new Set(JSON.parse(localStorage.getItem('mt.remDismissed') || '[]'));
  const reminders = rem.filter((r) => !dismissed.has(r.id));
  let html = '';
  if (reminders.length) {
    html += `<div class="card remind" style="margin-bottom:14px"><h2 style="margin:0 0 6px">🔔 Pengingat</h2>${reminders.map((r) => `
      <div class="row spread" style="padding:6px 0;gap:8px;border-top:1px solid var(--line)">
        <span data-rgo="${esc(r.kind)}" style="flex:1;cursor:pointer">${esc(r.title)}${r.amount ? ` <b class="${r.kind === 'budget' ? '' : 'expense'}">${rp(r.amount)}</b>` : ''}
          ${r.budget ? `<span class="muted small">dari ${rp(r.budget)}</span>` : ''}</span>
        <button class="btn small" data-rdis="${esc(r.id)}" title="Sembunyikan">✕</button></div>`).join('')}</div>`;
  }
  if (pairs.length) {
    html += `<div class="banner" id="tf-banner">🔁 <b>${pairs.length} pasang transaksi</b> terlihat seperti transfer antar rekeningmu sendiri
      (mis. top-up e-wallet, bayar kartu kredit). Gabungkan supaya tidak terhitung sebagai pemasukan & pengeluaran — <b>cek</b></div>`;
  }
  if (rec.items.length) {
    html += `<details class="card" style="margin-bottom:14px" id="rec-card"><summary class="row spread" style="cursor:pointer;list-style:none">
        <h2 style="margin:0">🔁 Langganan & tagihan rutin</h2><span><b class="expense">${rp(rec.monthlyTotal)}</b><span class="muted small"> /bulan · ${rec.items.length} item ▾</span></span></summary>
      ${rec.items.map((r) => `<div class="row spread" style="padding:6px 0;border-top:1px solid var(--line);gap:8px">
        <span>${esc(r.icon || (r.subscription ? '📺' : '🧾'))} ${esc(r.name)}<br><span class="muted small">${r.count}x · terakhir ${esc(r.last)} · berikutnya ±${esc(r.next)}</span></span>
        <b>${rp(r.amount)}</b></div>`).join('')}
      <p class="muted small">Dideteksi dari pengeluaran yang muncul tiap bulan dengan nominal mirip. Cek apakah masih dipakai semua 😉</p></details>`;
  }
  el.innerHTML = html;
  $$('[data-rdis]', el).forEach((b) => b.onclick = () => {
    dismissed.add(b.dataset.rdis);
    localStorage.setItem('mt.remDismissed', JSON.stringify([...dismissed].slice(-200)));
    b.closest('.row').remove();
    if (!$('[data-rdis]', el)) $('.remind', el)?.remove();
  });
  $$('[data-rgo]', el).forEach((s) => s.onclick = () => show(s.dataset.rgo === 'budget' ? 'budget' : 'accounts'));
  $('#tf-banner', el)?.addEventListener('click', () => transferModal(pairs));
}

function transferModal(pairs) {
  const form = $('#modal-form');
  const row = (p, i) => `<div class="card" style="margin:8px 0;padding:10px" data-pi="${i}">
    <div class="small muted">${esc(p.out.date.slice(0, 10))}${p.in.date.slice(0, 10) !== p.out.date.slice(0, 10) ? ' → ' + esc(p.in.date.slice(0, 10)) : ''}</div>
    <div class="row spread" style="gap:8px"><span>${accountLogo(accById(p.out.account_id), 18)} ${esc(p.out.account)} <b class="expense">−${rp(p.out.amount)}</b></span>
      <span>→ ${accountLogo(accById(p.in.account_id), 18)} ${esc(p.in.account)} <b class="income">+${rp(p.in.amount)}</b></span></div>
    <div class="small muted" style="word-break:break-word">${esc(p.out.description || p.out.merchant)}${p.in.description ? ' · ' + esc(p.in.description) : ''}</div>
    ${p.fee ? `<div class="small">Selisih ${rp(p.fee)} dicatat sebagai biaya admin.</div>` : ''}
    <div class="row" style="gap:8px;margin-top:8px"><button type="button" class="btn small primary" data-merge="${i}">✔ Gabungkan jadi transfer</button>
      <button type="button" class="btn small" data-nope="${i}">Bukan transfer</button></div></div>`;
  form.innerHTML = `<h2>🔁 Transfer antar rekening</h2>
    <p class="muted small">Uang keluar dari satu rekeningmu dan masuk ke rekeningmu yang lain di hari yang berdekatan. Kalau digabung,
      saldo kedua rekening tetap benar tapi tidak lagi terhitung sebagai pengeluaran & pemasukan.</p>
    <div id="tf-list">${pairs.map(row).join('')}</div>
    <div class="actions">${pairs.length > 1 ? '<button type="button" class="btn primary left" id="tf-all">Gabungkan semua</button>' : ''}
      <button type="button" class="btn" id="tf-close">Tutup</button></div>`;
  const done = (i) => { $(`[data-pi="${i}"]`, form)?.remove(); if (!$('[data-pi]', form)) { $('#modal').close(); show(state.view); } };
  const merge = async (i) => { await api('/transfers/merge', { method: 'POST', body: { out_id: pairs[i].out.id, in_id: pairs[i].in.id } }); done(i); };
  $$('[data-merge]', form).forEach((b) => b.onclick = () => guard(async () => { await merge(Number(b.dataset.merge)); toast('Digabung jadi transfer ✔'); }));
  $$('[data-nope]', form).forEach((b) => b.onclick = () => guard(async () => {
    await api('/transfers/dismiss', { method: 'POST', body: { key: pairs[b.dataset.nope].key } }); done(Number(b.dataset.nope));
  }));
  $('#tf-all', form)?.addEventListener('click', () => guard(async () => {
    for (const el of $$('[data-pi]', form)) await merge(Number(el.dataset.pi));
    toast('Semua digabung ✔');
  }));
  $('#tf-close', form).onclick = () => { $('#modal').close(); show(state.view); };
  $('#modal').showModal();
}

// ================================================================= laporan
function dailyBars(daily, month) {
  const [y, m] = month.split('-').map(Number);
  const days = new Date(y, m, 0).getDate();
  const by = new Map(daily.map((d) => [Number(d.day.slice(8, 10)), d.total]));
  const max = Math.max(1, ...by.values());
  const W = 640, H = 160, bw = W / days;
  let bars = '';
  for (let d = 1; d <= days; d++) {
    const v = by.get(d) || 0, h = (H - 22) * v / max;
    bars += `<rect x="${(d - 1) * bw + 1}" y="${H - 18 - h}" width="${Math.max(1, bw - 2)}" height="${h}" rx="2" fill="var(--expense)"><title>${d}: ${rp(v)}</title></rect>`;
    if (d === 1 || d % 5 === 0) bars += `<text x="${(d - 0.5) * bw}" y="${H - 4}" text-anchor="middle" font-size="15" fill="var(--muted)">${d}</text>`;
  }
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}">${bars}</svg></div>`;
}
const pctChange = (cur, prev) => prev > 0 ? Math.round((cur - prev) / prev * 100) : null;
const changeTag = (cur, prev, goodWhenDown = true) => {
  const p = pctChange(cur, prev);
  if (p == null) return '';
  const good = goodWhenDown ? p <= 0 : p >= 0;
  return `<span class="small ${good ? 'income' : 'expense'}">${p > 0 ? '▲' : p < 0 ? '▼' : '='} ${Math.abs(p)}%</span>`;
};

views.report = async (root) => {
  const mode = state.reportMode || 'month';
  const year = state.month.slice(0, 4);
  const r = await api(mode === 'year' ? '/report?year=' + year : '/report?month=' + state.month);
  const who = state.user?.name ? ` · ${esc(state.user.name)}` : '';
  const head = `<div class="row spread noprint" style="margin-bottom:12px;gap:8px;flex-wrap:wrap">
      <div class="seg" style="width:auto"><button data-rm="month" class="${mode === 'month' ? 'on' : ''}">Bulanan</button><button data-rm="year" class="${mode === 'year' ? 'on' : ''}">Tahunan</button></div>
      ${mode === 'month' ? monthPicker('rep-month') : `<div class="row"><button class="btn" data-ystep="-1">‹</button><b style="padding:0 10px">${year}</b><button class="btn" data-ystep="1">›</button></div>`}
      <button class="btn primary" id="rep-pdf">${NATIVE()?.native ? '📤 Bagikan laporan' : '🖨️ Simpan PDF / cetak'}</button></div>`;
  let body;
  if (mode === 'month') {
    const tot = r.expense || 1;
    body = `<div class="printhead"><b>Laporan keuangan ${monthName(r.month)}</b>${who} — Integrax</div>
      <div class="grid g3" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px">
        <div class="card"><div class="muted small">Pemasukan</div><div class="mid income">${rp(r.income)}</div>${changeTag(r.income, r.prev.income, false)} <span class="muted small">vs bln lalu</span></div>
        <div class="card"><div class="muted small">Pengeluaran</div><div class="mid expense">${rp(r.expense)}</div>${changeTag(r.expense, r.prev.expense)} <span class="muted small">vs bln lalu</span></div>
        <div class="card"><div class="muted small">Cashflow</div><div class="mid ${r.net >= 0 ? 'income' : 'expense'}">${rp(r.net, true)}</div>
          <span class="muted small">${r.savingsRate != null ? `rasio tabungan ${Math.round(r.savingsRate * 100)}%` : ''}</span></div>
        <div class="card"><div class="muted small">Transaksi</div><div class="mid">${r.count}</div>
          ${r.budget.total ? `<span class="muted small">budget terpakai ${Math.round(r.budget.spent / r.budget.total * 100)}%</span>` : ''}</div>
      </div>
      <div class="card" style="margin-top:14px"><h2>Pengeluaran harian</h2>${dailyBars(r.daily, r.month)}</div>
      <div class="grid g2" style="margin-top:14px">
        <div class="card"><h2>Pengeluaran per kategori</h2>${r.expenseByCategory.length ? `<table class="rep"><tr><th></th><th>Bulan ini</th><th>Bln lalu</th><th></th></tr>
          ${r.expenseByCategory.map((c) => `<tr><td>${esc(c.icon)} ${esc(c.name)}<div class="bar"><i style="width:${(c.total / tot * 100).toFixed(1)}%;background:var(--expense)"></i></div></td>
            <td><b>${rp(c.total)}</b></td><td class="muted">${c.prev ? rp(c.prev) : '–'}</td><td>${changeTag(c.total, c.prev)}</td></tr>`).join('')}</table>` : '<div class="empty">Belum ada pengeluaran</div>'}</div>
        <div class="card"><h2>Merchant terbesar</h2>${r.topMerchants.length ? r.topMerchants.map((m, i) => `<div class="row spread" style="padding:5px 0;border-bottom:1px solid var(--line)">
            <span>${i + 1}. ${esc(m.name || '—')} <span class="muted small">(${m.n}x)</span></span><b>${rp(m.total)}</b></div>`).join('') : '<div class="empty">–</div>'}
          ${r.incomeByCategory.length ? `<h2 style="margin-top:18px">Pemasukan</h2>${r.incomeByCategory.map((c) => `<div class="row spread" style="padding:5px 0">
            <span>${esc(c.icon)} ${esc(c.name)}</span><b class="income">${rp(c.total)}</b></div>`).join('')}` : ''}
          ${r.budget.over.length ? `<h2 style="margin-top:18px">Melebihi budget</h2>${r.budget.over.map((b) => `<div class="row spread small" style="padding:4px 0">
            <span>${esc(b.icon)} ${esc(b.name)}</span><span class="expense">${rp(b.spent)} / ${rp(b.budget)}</span></div>`).join('')}` : ''}</div>
      </div>`;
  } else {
    body = `<div class="printhead"><b>Laporan keuangan tahun ${r.year}</b>${who} — Integrax</div>
      <div class="grid g3" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px">
        <div class="card"><div class="muted small">Pemasukan</div><div class="mid income">${rp(r.income)}</div></div>
        <div class="card"><div class="muted small">Pengeluaran</div><div class="mid expense">${rp(r.expense)}</div></div>
        <div class="card"><div class="muted small">Cashflow</div><div class="mid ${r.net >= 0 ? 'income' : 'expense'}">${rp(r.net, true)}</div>
          <span class="muted small">${r.income > 0 ? `rasio tabungan ${Math.round(r.net / r.income * 100)}%` : ''}</span></div></div>
      <div class="card" style="margin-top:14px"><h2>Per bulan</h2>${cashflowChart(r.months)}
        <table class="rep" style="margin-top:10px"><tr><th>Bulan</th><th>Masuk</th><th>Keluar</th><th>Net</th></tr>
        ${r.months.map((x) => `<tr><td>${new Date(x.month + '-01T00:00').toLocaleDateString('id-ID', { month: 'long' })}</td><td class="income">${rp(x.income)}</td>
          <td class="expense">${rp(x.expense)}</td><td class="${x.net >= 0 ? 'income' : 'expense'}">${rp(x.net, true)}</td></tr>`).join('')}</table></div>
      <div class="card" style="margin-top:14px"><h2>Pengeluaran per kategori</h2>${r.expenseByCategory.map((c) => `<div class="row spread" style="padding:5px 0;border-bottom:1px solid var(--line)">
        <span>${esc(c.icon)} ${esc(c.name)}</span><span><b>${rp(c.total)}</b> <span class="muted small">≈ ${rp(c.total / 12)}/bln</span></span></div>`).join('') || '<div class="empty">–</div>'}</div>`;
  }
  root.innerHTML = head + `<div id="report">${body}</div>`;
  $$('[data-rm]', root).forEach((b) => b.onclick = () => { state.reportMode = b.dataset.rm; show('report'); });
  if (mode === 'month') bindMonthPicker(root, 'rep-month', () => show('report'));
  $$('[data-ystep]', root).forEach((b) => b.onclick = () => { state.month = `${Number(year) + Number(b.dataset.ystep)}-${state.month.slice(5)}`; show('report'); });
  $('#rep-pdf', root).onclick = () => guard(async () => {
    const name = mode === 'year' ? `laporan-integrax-${year}` : `laporan-integrax-${state.month}`;
    if (NATIVE()?.native) {   // Android: WebView tidak bisa mencetak → bagikan file HTML (bisa dibuka & dicetak/simpan PDF dari browser)
      const css = await fetch('style.css').then((x) => x.text()).catch(() => '');
      const html = `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>${name}</title><style>${css}\nbody{padding:16px}.printhead{display:block!important;margin-bottom:12px}</style></head><body>${$('#report', root).innerHTML}</body></html>`;
      await NATIVE().shareText(name + '.html', html, 'text/html');
    } else {
      const old = document.title; document.title = name;
      window.print();
      setTimeout(() => { document.title = old; }, 1000);
    }
  });
};

// ================================================================= aturan kategori
async function renderRules(el) {
  if (!el) return;
  const rules = await api('/rules');
  const catOpts = ['expense', 'income'].map((k) => `<optgroup label="${k === 'expense' ? 'Pengeluaran' : 'Pemasukan'}">${state.categories.filter((c) => c.kind === k)
    .map((c) => `<option value="${c.id}">${esc(c.icon)} ${esc(c.name)}</option>`).join('')}</optgroup>`).join('');
  el.innerHTML = `<h2>🏷️ Aturan kategori</h2>
    <p class="muted small">Transaksi yang merchant/keterangannya <b>mengandung</b> kata tertentu otomatis masuk kategori pilihanmu —
      dari email, notifikasi, maupun impor mutasi. Contoh: <i>GRAB → Transportasi</i>, <i>NETFLIX → Hiburan & Langganan</i>.</p>
    ${rules.length ? rules.map((r) => `<div class="row spread" style="padding:6px 0;border-bottom:1px solid var(--line)">
      <span>“${esc(r.pattern)}” → ${esc(r.icon)} ${esc(r.category)}</span><button class="btn danger small" data-delrule="${r.id}">Hapus</button></div>`).join('')
      : '<div class="muted small">Belum ada aturan.</div>'}
    <div class="grid" style="grid-template-columns:1fr 1fr auto;align-items:end;gap:8px;margin-top:10px">
      <div><label>Jika mengandung</label><input id="ru-pat" placeholder="mis. GRAB"></div>
      <div><label>Masuk kategori</label><select id="ru-cat">${catOpts}</select></div>
      <button class="btn primary" id="ru-add">Tambah</button></div>
    <label class="row" style="gap:8px;font-weight:400"><input type="checkbox" id="ru-apply" checked style="width:auto"> Terapkan juga ke transaksi yang sudah ada</label>`;
  $$('[data-delrule]', el).forEach((b) => b.onclick = () => guard(async () => { await api('/rules/' + b.dataset.delrule, { method: 'DELETE' }); renderRules(el); }));
  $('#ru-add', el).onclick = () => guard(async () => {
    const r = await api('/rules', { method: 'POST', body: { pattern: $('#ru-pat', el).value, category_id: $('#ru-cat', el).value, apply: $('#ru-apply', el).checked } });
    toast(`Aturan disimpan ✔${r.applied ? ` · ${r.applied} transaksi diperbarui` : ''}`); renderRules(el);
  });
}

// ================================================================= cocokkan saldo
async function reconcileAccount(a, { balance = null, date = null } = {}) {
  const now = await api(`/accounts/${a.id}/balance-at${date ? '?date=' + date : ''}`);
  const v = balance != null ? String(balance) : await askText({ title: `⚖️ Cocokkan saldo ${a.name}`, type: 'text', ok: 'Cocokkan', placeholder: 'mis. 1.250.000',
    text: `Saldo di Integrax${date ? ' per ' + date : ''}: ${rp(now.balance)}. Masukkan saldo sebenarnya (lihat di m-banking / e-wallet). `
      + 'Selisihnya dicatat sebagai transaksi "Penyesuaian saldo".' + (a.type === 'credit_card' ? ' Untuk kartu kredit, tagihan ditulis negatif, mis. -2.500.000.' : '') });
  if (v == null) return null;
  const num = Number(String(v).replace(/[^\d,-]/g, '').replace(',', '.'));
  if (!Number.isFinite(num) || !/\d/.test(v)) { toast('Nominal tidak valid'); return null; }
  const r = await api(`/accounts/${a.id}/reconcile`, { method: 'POST', body: { balance: num, date } });
  toast(r.diff ? `Saldo disesuaikan (${rp(r.diff, true)}) ✔` : 'Saldo sudah cocok 👍');
  CLOUD()?.changed?.();
  return r;
}

// ================================================================= riwayat backup cloud
async function renderCloudHistory(box) {
  const c = window.IntegraxCloud;
  box.innerHTML = '<span class="muted small">Memuat…</span>';
  const days = await c.history();
  box.innerHTML = days.length ? days.map((d) => `<div class="row spread" style="padding:4px 0">
      <span>📅 ${esc(dayName(d.day))} <span class="muted small">· ${(d.size / 1024).toFixed(0)} KB${d.device ? ' · ' + esc(d.device) : ''}</span></span>
      <button class="btn small" data-hday="${esc(d.day)}">Pulihkan</button></div>`).join('')
    : '<div class="muted small">Belum ada riwayat. Integrax menyimpan salinan harian otomatis (14 hari terakhir) setiap ada perubahan.</div>';
  $$('[data-hday]', box).forEach((b) => b.onclick = () => guard(async () => {
    if (!confirm(`Kembalikan semua data ke kondisi awal ${dayName(b.dataset.hday)}?\n\nData sekarang di perangkat ini, di cloud, dan di semua perangkat yang tersinkron akan DIGANTI. `
      + 'Saran: buat backup file dulu kalau ragu.')) return;
    b.disabled = true;
    const r = await c.restoreHistory(b.dataset.hday);
    toast(r.error ? '⚠️ ' + r.error : 'Data dipulihkan ✔');
    show(state.view);
  }));
}

// ================================================================= konverter mata uang realtime
function renderCurrencyConverter(el) {
  const currencies = [
    ['IDR', 'Indonesian Rupiah'], ['USD', 'US Dollar'], ['EUR', 'Euro'],
    ['SGD', 'Singapore Dollar'], ['MYR', 'Malaysian Ringgit'],
    ['JPY', 'Japanese Yen'], ['AUD', 'Australian Dollar'], ['GBP', 'British Pound']
  ];
  const saved = (() => { try { return JSON.parse(localStorage.getItem('mt.currency') || '{}'); } catch (_) { return {}; } })();
  el.innerHTML = `<div class="row spread" style="margin-bottom:10px">
      <h2 style="margin:0">💱 Currency converter</h2>
      <span class="muted small" id="fx-status">Realtime rate</span>
    </div>
    <div class="row" style="gap:8px;align-items:end">
      <div style="flex:1;min-width:150px"><label>Amount</label><input id="fx-amount" inputmode="decimal" value="${esc(saved.amount || '1000000')}" placeholder="0"></div>
      <div style="flex:1;min-width:120px"><label>From</label><select id="fx-from">${currencies.map(([c, n]) => `<option value="${c}" ${saved.from === c || (!saved.from && c === 'IDR') ? 'selected' : ''}>${c} — ${n}</option>`).join('')}</select></div>
      <button type="button" class="btn" id="fx-swap" title="Swap currencies" aria-label="Swap currencies">⇄</button>
      <div style="flex:1;min-width:120px"><label>To</label><select id="fx-to">${currencies.map(([c, n]) => `<option value="${c}" ${saved.to === c || (!saved.to && c === 'USD') ? 'selected' : ''}>${c} — ${n}</option>`).join('')}</select></div>
    </div>
    <div id="fx-result" style="margin-top:12px"><span class="muted small">Loading live rate…</span></div>`;

  let timer = 0;
  const amountEl = $('#fx-amount', el);
  const fromEl = $('#fx-from', el);
  const toEl = $('#fx-to', el);
  const statusEl = $('#fx-status', el);
  const resultEl = $('#fx-result', el);

  async function convert() {
    const amount = Number(amountEl.value.replace(/[,\s]/g, '').replace(',', '.'));
    const from = fromEl.value, to = toEl.value;
    try { localStorage.setItem('mt.currency', JSON.stringify({ amount: amountEl.value, from, to })); } catch (_) {}
    if (!Number.isFinite(amount) || amount < 0) {
      resultEl.innerHTML = '<span class="muted small">Enter an amount</span>';
      return;
    }
    if (from === to) {
      statusEl.textContent = '1:1';
      resultEl.innerHTML = `<b class="mid">${formatCurrency(amount, to)}</b>`;
      return;
    }
    statusEl.textContent = 'Updating…';
    try {
      const response = await fetch(`https://api.frankfurter.app/latest?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const rate = data.rates?.[to];
      if (!Number.isFinite(rate)) throw new Error('Rate unavailable');
      const converted = amount * rate;
      statusEl.textContent = `Updated ${new Date(data.date).toLocaleDateString(window.IntegraxI18n?.enLocale?.() || 'en-US')}`;
      resultEl.innerHTML = `<b class="mid">${formatCurrency(converted, to)}</b>
        <div class="muted small" style="margin-top:4px">1 ${from} = ${formatRate(rate)} ${to}</div>`;
    } catch (error) {
      statusEl.textContent = 'Offline';
      resultEl.innerHTML = '<span class="muted small">Live rate unavailable. Check your internet connection.</span>';
    }
  }

  function formatCurrency(value, code) {
    return new Intl.NumberFormat(window.IntegraxI18n?.enLocale?.() || 'en-US', {
      style: 'currency', currency: code, maximumFractionDigits: code === 'IDR' || code === 'JPY' ? 0 : 2
    }).format(value);
  }
  function formatRate(rate) {
    return new Intl.NumberFormat(window.IntegraxI18n?.enLocale?.() || 'en-US', {
      maximumFractionDigits: rate < 0.01 ? 6 : rate < 1 ? 4 : 2
    }).format(rate);
  }

  const schedule = () => { clearTimeout(timer); timer = setTimeout(convert, 350); };
  amountEl.addEventListener('input', schedule);
  fromEl.addEventListener('change', schedule);
  toEl.addEventListener('change', schedule);
  $('#fx-swap', el).addEventListener('click', () => {
    const from = fromEl.value; fromEl.value = toEl.value; toEl.value = from; schedule();
  });
  convert();
}

// ================================================================= notifikasi pengingat
async function scheduleReminders() {
  if (!OFFLINE || authSt.site === 'admin') return;
  try {
    const n = NATIVE();
    const [sched, now] = await Promise.all([api('/reminders/schedule'), api('/reminders')]);
    const told = new Set(JSON.parse(localStorage.getItem('mt.remNotified') || '[]'));
    const fresh = now.filter((r) => (r.kind === 'budget' || r.days === 0) && !told.has(r.id));
    const instant = fresh.map((r) => ({ key: r.id, at: Date.now() + 2000, title: r.kind === 'budget' ? '🎯 Budget' : '🔔 Integrax', body: r.title.replace(/\s+/g, ' ') }));
    if (n?.reminders) {
      await n.reminders.schedule([...sched, ...instant]);   // jadwal lama diganti seluruhnya
    } else if ('Notification' in window && DESKTOP) {
      if (Notification.permission === 'default') await Notification.requestPermission();
      if (Notification.permission === 'granted') for (const r of instant) new Notification(r.title, { body: r.body, icon: 'logo.svg' });
    } else return;
    for (const r of fresh) told.add(r.id);
    localStorage.setItem('mt.remNotified', JSON.stringify([...told].slice(-300)));
  } catch (e) { console.warn('pengingat', e); }
}

// ================================================================= sambungkan ke tampilan yang ada
(() => {
  // tab Laporan
  const tabs = $('#tabs');
  if (tabs && !$('[data-view="report"]', tabs)) {
    const b = document.createElement('button');
    b.dataset.view = 'report'; b.innerHTML = '📊 <span>Laporan</span>';
    tabs.insertBefore(b, $('[data-view="accounts"]', tabs));
  }
  // Beranda: kartu wawasan di atas
  const dash = views.dashboard;
  views.dashboard = async (root) => {
    await dash(root);
    const box = document.createElement('div'); box.id = 'dash-insights';
    const hero = root.querySelector('.grid.g2');   // di bawah kartu kekayaan & ringkasan bulan
    if (hero) hero.after(box); else root.prepend(box);
    renderInsights(box);
    const currency = document.createElement('div');
    currency.className = 'card';
    currency.style.marginTop = '14px';
    box.after(currency);
    renderCurrencyConverter(currency);
    if (!scheduleReminders.done) { scheduleReminders.done = true; scheduleReminders(); }
  };
  // Pengaturan: kunci aplikasi & aturan kategori
  const settings = views.settings;
  views.settings = async (root) => {
    await settings(root);
    if (authSt.site === 'admin') return;
    const first = root.querySelector('.grid.g2');
    const rules = document.createElement('div'); rules.className = 'card'; rules.style.marginTop = '14px';
    if (first) first.after(rules); else root.append(rules);
    renderRules(rules);
    if (OFFLINE) {
      const lk = document.createElement('div'); lk.className = 'card'; lk.style.marginTop = '14px';
      root.querySelector('.profile')?.after(lk);
      AppLock.renderSettings(lk);
    }
  };
  AppLock.init();
  // sinkron mengubah data → jadwalkan ulang pengingat
  window.addEventListener('integrax:synced', () => { clearTimeout(scheduleReminders.t); scheduleReminders.t = setTimeout(scheduleReminders, 3000); });
})();
