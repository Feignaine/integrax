// Tandai bahwa aplikasi berjalan sebagai aplikasi PC (teks backup & tips menyesuaikan).
const { contextBridge } = require('electron');
contextBridge.exposeInMainWorld('IntegraxDesktop', { platform: process.platform });
