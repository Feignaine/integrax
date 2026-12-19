// Integrax untuk PC (Windows, macOS, Linux): tampilan + "server" offline yang sama dengan versi Android/iPhone.
// Data disimpan di IndexedDB di folder data aplikasi (tetap ada walau aplikasi di-update / di-uninstall).
const { app, BrowserWindow, protocol, net, shell, Menu, session } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const WWW = path.join(__dirname, 'www');
const ORIGIN = 'app://integrax';

// skema "app://" diperlakukan seperti https: IndexedDB, fetch, service worker, clipboard
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
function createWindow() {
  win = new BrowserWindow({
    width: 1200, height: 820, minWidth: 380, minHeight: 560,
    title: 'Integrax', backgroundColor: '#f5f6fb', show: false, autoHideMenuBar: true,
    icon: path.join(__dirname, 'www', 'icon-512.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.loadURL(ORIGIN + '/index.html');

  // link keluar (mis. GitHub) dibuka di browser biasa, bukan di dalam aplikasi
  const external = (url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); };
  win.webContents.setWindowOpenHandler(({ url }) => { external(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(ORIGIN)) { e.preventDefault(); external(url); } });
}

if (process.platform === 'win32') app.setAppUserModelId('id.integrax.desktop');   // agar notifikasi Windows tampil atas nama Integrax
app.whenReady().then(() => {
  // layani file aplikasi dari folder www, tidak bisa keluar dari folder itu
  protocol.handle('app', (req) => {
    const u = new URL(req.url);
    if (u.host !== 'integrax') return new Response('Not found', { status: 404 });
    let rel = decodeURIComponent(u.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.normalize(path.join(WWW, rel));
    if (!file.startsWith(WWW + path.sep)) return new Response('Forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });

  // izin: hanya baca/tulis clipboard (tombol "Tempel dari clipboard"); sisanya ditolak
  const allowed = new Set(['clipboard-read', 'clipboard-sanitized-write', 'notifications']);   // notifikasi = pengingat tagihan/budget
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(allowed.has(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => allowed.has(perm));

  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]));
  } else {
    Menu.setApplicationMenu(null);
  }
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
