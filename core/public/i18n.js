// Integrax language switch. English is the default; Indonesian remains available.
(function () {
  const storageKey = 'integrax.language.v2';
  let saved = 'en';
  try { saved = localStorage.getItem(storageKey) || 'en'; } catch (_) {}
  if (!['en', 'id'].includes(saved)) saved = 'en';

  const idToEn = {
    'Currency converter': 'Currency converter', 'Realtime rate': 'Realtime rate',
    'Amount': 'Amount', 'From': 'From', 'To': 'To', 'Swap currencies': 'Swap currencies',
    'Loading live rate…': 'Loading live rate…', 'Enter an amount': 'Enter an amount',
    'Updating…': 'Updating…', 'Updated': 'Updated', 'Offline': 'Offline',
    'Live rate unavailable. Check your internet connection.': 'Live rate unavailable. Check your internet connection.',
    'Konverter mata uang': 'Currency converter', 'Kurs realtime': 'Realtime rate',
    'Jumlah': 'Amount', 'Dari': 'From', 'Ke': 'To', 'Tukar mata uang': 'Swap currencies',
    'Memuat kurs live…': 'Loading live rate…', 'Masukkan jumlah': 'Enter an amount',
    'Memperbarui…': 'Updating…', 'Diperbarui': 'Updated', 'Luring': 'Offline',
    'Kurs live tidak tersedia. Periksa koneksi internet Anda.': 'Live rate unavailable. Check your internet connection.',
    'Rekening Bank': 'Bank Account', 'Kartu Debit': 'Debit Card', 'Tunai': 'Cash',
    'Kartu Kredit': 'Credit Card', 'Transfer': 'Transfer',
    'Beranda': 'Home', 'Transaksi': 'Transactions', 'Budget': 'Budget',
    'Akun & Kartu': 'Accounts & Cards', 'Email Bank': 'Bank Email',
    'Pengaturan': 'Settings', 'Keluar': 'Logout', 'Tambah transaksi': 'Add transaction',
    'Laporan': 'Reports', 'Notif Bank': 'Bank Notifications', 'Masuk': 'Sign in',
    'Daftar': 'Create account', 'Lupa password': 'Forgot password',
    'Nama': 'Name', 'Simpan': 'Save', 'Batal': 'Cancel', 'Hapus': 'Delete',
    'Edit transaksi': 'Edit transaction', 'Tambah transaksi': 'Add transaction',
    'Kekayaan bersih': 'Net worth', 'Aset (bank, e-wallet, tunai)': 'Assets (bank, e-wallet, cash)',
    'Utang kartu kredit': 'Credit card debt', 'Pemasukan': 'Income',
    'Pengeluaran': 'Expenses', 'Cashflow': 'Cash flow', 'Selisih': 'Difference',
    'Rasio tabungan': 'Savings ratio', 'Cashflow 6 bulan': '6-month cash flow',
    'Pengeluaran per kategori': 'Expenses by category', 'Pemasukan per kategori': 'Income by category',
    'Transaksi terbaru': 'Recent transactions', 'Lihat semua': 'View all',
    'Belum ada transaksi': 'No transactions yet', 'Belum ada data': 'No data',
    'Belum ada transaksi bulan ini. Tekan ＋ untuk menambah.': 'No transactions this month. Press ＋ to add.',
    'Mulai dengan menambahkan rekening bank, e-wallet, atau kartu kamu — klik di sini': 'Start by adding a bank account, e-wallet, or card — click here',
    'Budget bulan ini': 'This month’s budget', 'Kelola': 'Manage',
    'Atur budget bulanan per kategori untuk mengontrol pengeluaran —': 'Set monthly budgets by category to control spending —',
    'klik di sini': 'click here', 'Tagihan kartu kredit': 'Credit card bills',
    'jatuh tempo tgl': 'due on', 'Semua transaksi': 'All transactions',
    'Perlu review': 'Needs review', 'Semua akun': 'All accounts',
    'Semua jenis': 'All types', 'Semua kategori': 'All categories',
    'Cari merchant / catatan…': 'Search merchant / notes…', 'Tidak ada transaksi': 'No transactions',
    'Tidak ada yang perlu direview 🎉': 'Nothing needs review 🎉',
    'Transaksi dari email bank. Yang belum dikonfirmasi tidak dihitung ke saldo & laporan. Klik satu transaksi untuk mengedit, atau selesaikan sekaligus di bawah.':
      'Transactions from bank email. Unconfirmed items are not included in balances or reports. Click a transaction to edit it, or complete several together below.',
    'Review transaksi dari email': 'Review bank email transaction', 'Nominal (Rp)': 'Amount (Rp)',
    'Tanggal & jam': 'Date & time', 'Akun': 'Account', 'Ke akun': 'To account',
    'Dari akun': 'From account', 'Masuk ke akun': 'Deposit to account',
    'Bayar pakai': 'Paid from', 'Kategori': 'Category', 'Merchant / pihak': 'Merchant / counterparty',
    'Catatan': 'Notes', 'Pilih akun': 'Choose account', 'Tanpa kategori': 'No category',
    'Batal': 'Cancel', 'Simpan': 'Save', '✔ Simpan & Konfirmasi': '✔ Save & confirm',
    'Semua data tersimpan di perangkat ini': 'All data is stored on this device',
    'Kategori pengeluaran': 'Expense categories', 'Kategori pemasukan': 'Income categories',
    'Tambah kategori': 'Add category', 'Ikon': 'Icon', 'Jenis': 'Type',
    'Saldo awal': 'Opening balance', 'Saldo saat ini': 'Current balance',
    'Tagihan berjalan saat ini (utang)': 'Current statement balance (debt)',
    'Cocokkan saldo': 'Reconcile balance', 'Transaksi': 'Transactions',
    'Backup & pulihkan': 'Backup & restore', 'Backup sekarang': 'Back up now',
    'Pulihkan dari file': 'Restore from file', 'Export CSV (Excel)': 'Export CSV (Excel)',
    'Pindah perangkat': 'Move to another device', 'Nama profil': 'Profile name',
    'Data tersimpan di komputer ini saja': 'Data is stored on this computer only',
    'Data tersimpan di HP ini saja': 'Data is stored on this phone only',
    'Kunci aplikasi': 'App lock', 'Aturan kategori': 'Category rules',
    'Keamanan': 'Security', 'Ubah password': 'Change password',
    'Password lama': 'Current password', 'Password baru': 'New password',
    'Ulangi password baru': 'Repeat new password', 'Profil & pengaturan': 'Profile & settings',
    'masuk': 'income', 'keluar': 'expense', 'perlu review': 'needs review',
    'akun belum dipilih': 'account not selected', 'sisa': 'remaining', 'lebih': 'over',
    'dari': 'of', 'Belum ada rekening bank.': 'No bank accounts yet.',
    'Sudah punya akun?': 'Already have an account?', 'Verifikasi email': 'Verify email',
    'Masukkan 6 digit kode yang dikirim ke': 'Enter the 6-digit code sent to',
    'Cek juga folder spam.': 'Check your spam folder.',
    'Masuk dengan email supaya data otomatis tersimpan di cloud dan sama di semua perangkat':
      'Sign in with email to save data in the cloud and keep it identical across devices',
    'Masukkan kode ini di Gmail': 'Enter this code in Gmail',
    'Konsol Admin': 'Admin Console'
  };

  const reverse = Object.fromEntries(Object.entries(idToEn).map(([id, en]) => [en, id]));
  const dict = { en: { ...Object.fromEntries(Object.entries(idToEn).map(([id, en]) => [id, en])), ...reverse }, id: {} };

  let locale = saved;
  const enLocale = () => locale === 'en' ? 'en-US' : 'id-ID';
  function t(text) {
    if (!text || typeof text !== 'string') return text;
    const key = text.trim();
    if (locale === 'en') return idToEn[key] || text;
    return reverse[key] || text;
  }

  function apply(root) {
    const scope = root || document;
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.parentElement?.closest('script,style,textarea')) continue;
      const original = node.nodeValue;
      const value = t(original);
      if (value !== original) node.nodeValue = value;
    }
    scope.querySelectorAll?.('[placeholder],[title],[aria-label]').forEach((el) => {
      for (const attr of ['placeholder', 'title', 'aria-label']) {
        if (el.hasAttribute(attr)) el.setAttribute(attr, t(el.getAttribute(attr)));
      }
    });
  }

  function setLocale(next) {
    if (!['en', 'id'].includes(next)) return;
    locale = next;
    try { localStorage.setItem(storageKey, locale); } catch (_) {}
    document.documentElement.lang = locale;
    document.querySelectorAll('#language-switch select').forEach((sel) => { sel.value = locale; });
    apply(document.body);
    window.dispatchEvent(new CustomEvent('integrax:language', { detail: { locale } }));
  }

  function ensureSwitch() {
    if (!document.getElementById('language-switch')) {
      const box = document.createElement('div');
      box.id = 'language-switch';
      box.className = 'language-switch';
      box.innerHTML = '<label for="language-select">Language</label><select id="language-select" aria-label="Language"><option value="en">EN</option><option value="id">ID</option></select>';
      document.body.appendChild(box);
      box.querySelector('select').value = locale;
      box.querySelector('select').addEventListener('change', (e) => setLocale(e.target.value));
    }
  }

  window.IntegraxI18n = { locale, get locale() { return locale; }, enLocale, t, apply, setLocale };
  document.documentElement.lang = locale;

  const start = () => {
    ensureSwitch();
    apply(document.body);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeType === 1) apply(node);
      }
      if (mutation.type === 'characterData') {
        const value = t(mutation.target.nodeValue);
        if (value !== mutation.target.nodeValue) mutation.target.nodeValue = value;
      }
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
})();
