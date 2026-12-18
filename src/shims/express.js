// Express mini: cukup untuk menjalankan server.js di dalam aplikasi (tanpa jaringan).
// Permintaan datang dari fetch('/api/...') yang dicegat entry.js -> app.handle(req) -> Response.
function compile(path) {
  const keys = [];
  const re = new RegExp('^' + path.replace(/\/:([A-Za-z_]+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; }) + '/?$');
  return { re, keys };
}

function express() {
  const stack = [];   // { method|null, matcher|null, fns }
  const app = {
    disable() {}, set() {},
    use(...fns) {
      const path = typeof fns[0] === 'string' ? fns.shift() : null;
      stack.push({ method: null, prefix: path, fns });
      return app;
    },
    listen() { return { close() {} }; },
    async handle({ method, url, headers = {}, body }) {
      const u = new URL(url, 'http://local');
      const req = {
        method, url: u.pathname + u.search, path: u.pathname, originalUrl: u.pathname + u.search,
        query: Object.fromEntries(u.searchParams), body: body || {}, params: {},
        headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
        socket: { localPort: 0, remoteAddress: '127.0.0.1' },
        get(n) { return this.headers[String(n).toLowerCase()]; },
      };
      const out = { status: 200, headers: {}, body: null, done: false };
      const res = {
        req,
        statusCode: 200,
        status(c) { out.status = c; this.statusCode = c; return this; },
        setHeader(k, v) { out.headers[k.toLowerCase()] = String(v); return this; },
        set(k, v) { return this.setHeader(k, v); },
        getHeader(k) { return out.headers[k.toLowerCase()]; },
        type(t) { return this.setHeader('content-type', t === 'text' ? 'text/plain; charset=utf-8' : t); },
        json(o) { out.headers['content-type'] = 'application/json'; out.body = JSON.stringify(o); out.done = true; return this; },
        send(s) { out.body = typeof s === 'string' ? s : JSON.stringify(s); out.done = true; return this; },
        end(s) { if (s != null) out.body = String(s); out.done = true; return this; },
      };
      req.res = res;

      // susun antrian middleware + route yang cocok
      const queue = [];
      for (const layer of stack) {
        if (layer.method && layer.method !== method) continue;
        if (layer.matcher) {
          const m = layer.matcher.re.exec(req.path);
          if (!m) continue;
          const params = {};
          layer.matcher.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
          for (const fn of layer.fns) queue.push({ fn, params });
        } else if (!layer.prefix || req.path.startsWith(layer.prefix)) {
          for (const fn of layer.fns) queue.push({ fn, params: null });
        }
      }
      let i = 0;
      const next = async (err) => {
        while (i < queue.length && !out.done) {
          const { fn, params } = queue[i++];
          const isErr = fn.length === 4;
          if (!!err !== isErr) continue;
          if (params) req.params = params;
          try {
            let called = false;
            const p = isErr ? fn(err, req, res, (e) => { called = true; return next(e); })
              : fn(req, res, (e) => { called = true; return next(e); });
            if (p && typeof p.then === 'function') await p;
            return;
          } catch (e) { err = e; }
        }
        if (err && !out.done) { out.status = 500; out.body = JSON.stringify({ error: err.message }); out.done = true; }
      };
      await next();
      if (!out.done) { out.status = 404; out.body = JSON.stringify({ error: 'Tidak ditemukan' }); out.headers['content-type'] = 'application/json'; }
      return out;
    },
  };
  globalThis.__INTEGRAX_APP = app;
  for (const m of ['get', 'post', 'put', 'delete', 'patch']) {
    app[m] = (path, ...fns) => { stack.push({ method: m.toUpperCase(), matcher: compile(path), fns }); return app; };
  }
  return app;
}
express.json = () => (req, res, next) => next();
express.static = () => (req, res, next) => next();
module.exports = express;
