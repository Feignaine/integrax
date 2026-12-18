// Versi offline: satu pemilik HP (user id 1), tanpa login/password server.
// Kunci aplikasi memakai kunci layar HP; sesi & admin tidak berlaku.
const store = require('@core/src/db');
const ME = 1;
const me = () => store.one('SELECT id user_id, email, name, 0 is_admin FROM users WHERE id=?', ME) ||
  { user_id: ME, email: '', name: 'Saya', is_admin: 0 };
const no = () => { const e = new Error('Tidak tersedia di versi offline'); e.status = 404; throw e; };

module.exports = {
  MIN_PASSWORD: 8,
  csrf: (req, res, next) => next(),
  guard(req, res, next) {
    const s = me();
    req.session = { id: 0, ...s };
    req.user = { id: ME, email: s.email, name: s.name, is_admin: false };
    next();
  },
  adminOnly: (req, res) => res.status(404).json({ error: 'Tidak tersedia di versi offline' }),
  getSession: () => me(),
  isLocal: () => false, isHttps: () => false, clientIp: () => 'hp',
  userCount: () => 1, findUser: () => null, normEmail: (e) => String(e || '').trim().toLowerCase(), validEmail: () => true,
  checkRate() {}, recordFail() {}, clearFails() {},
  hashPassword: no, checkPassword: no, passwordMatches: () => false, createUser: no, setUserPassword: no,
  createSession: no, destroySession() {}, lanUrls: () => [], publicUser: (u) => u,
};
