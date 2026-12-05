'use strict';
// Serveur local : API JSON + fichiers statiques. Écoute uniquement sur 127.0.0.1.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { loadEnv } = require('./lib/util');
loadEnv();
const Store = require('./lib/store');
const { handle, startAutoUpdate } = require('./lib/api');

const PORT = Number(process.env.PORT) || 5393;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json; charset=utf-8', '.png': 'image/png' };
const LOCAL = /^(localhost|127\.0\.0\.1)(:\d+)?$/;

Store.load();
if (process.env.DATA_FOOT_NO_AUTO !== '1') startAutoUpdate();

function send(res, status, body, type = 'application/json; charset=utf-8', cache = 'no-store') {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': cache });
  res.end(body);
}

const server = http.createServer((req, res) => {
  // Protection contre le DNS rebinding / requêtes cross-site : on n'accepte que localhost.
  if (!LOCAL.test(req.headers.host || '')) return send(res, 403, '{"error":"Hôte refusé"}');
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname.startsWith('/api/')) {
    const q = Object.fromEntries(url.searchParams);
    if (req.method === 'GET') {
      // handle() peut renvoyer une promesse (ex. /api/live).
      return Promise.resolve(handle('GET', url.pathname, q))
        .then(r => send(res, r.status, JSON.stringify(r.json), undefined, url.pathname === '/api/logos' ? 'private, max-age=600' : 'no-store'), e => send(res, 500, JSON.stringify({ error: e.message })));
    }
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      if (origin && !LOCAL.test(origin.replace(/^https?:\/\//, ''))) return send(res, 403, '{"error":"Origine refusée"}');
      let raw = '';
      req.on('data', c => { raw += c; if (raw.length > 20000) req.destroy(); });
      req.on('end', () => {
        let body = {};
        try { body = raw ? JSON.parse(raw) : {}; } catch { return send(res, 400, '{"error":"JSON invalide"}'); }
        const r = handle('POST', url.pathname, q, body);
        send(res, r.status, JSON.stringify(r.json));
      });
      return;
    }
    return send(res, 405, '{"error":"Méthode non autorisée"}');
  }

  if (req.method !== 'GET') return send(res, 405, 'Méthode non autorisée', 'text/plain; charset=utf-8');
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Interdit', 'text/plain');
  fs.readFile(file, (e, data) => {
    if (e) return send(res, 404, 'Introuvable', 'text/plain; charset=utf-8');
    send(res, 200, data, TYPES[path.extname(file)] || 'application/octet-stream');
  });
});

server.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `Le port ${PORT} est déjà utilisé (changez PORT dans .env).` : 'Erreur serveur : ' + e.message);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => console.log(`data-foot : http://localhost:${PORT}`));
