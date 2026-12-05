'use strict';
// Serveur local : API JSON + fichiers statiques. Écoute uniquement sur 127.0.0.1.
// Deux ports : PORT (5393) pour le propriétaire sur ce Mac ; GUEST_PORT (5394), à relayer par `tailscale serve`,
// où toute requête est invitée quels que soient ses en-têtes (l'identité ne dépend plus d'un en-tête).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { loadEnv } = require('./lib/util');
loadEnv();
const Store = require('./lib/store');
const { handle, startAutoUpdate } = require('./lib/api');
const Spaces = require('./lib/spaces');

const PORT = Number(process.env.PORT) || 5393;
const GUEST_PORT = Number(process.env.GUEST_PORT) || PORT + 1;
const OWNER_ORIGIN = new RegExp(`^(localhost|127\\.0\\.0\\.1):${PORT}$`);
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json; charset=utf-8', '.png': 'image/png' };
const LOCAL = /^(localhost|127\.0\.0\.1)(:\d+)?$/;
const TAILNET = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net(:\d+)?$/i;   // hôte public via `tailscale serve` (requêtes relayées uniquement)

Store.load();
if (process.env.DATA_FOOT_NO_AUTO !== '1') startAutoUpdate();

function send(res, status, body, type = 'application/json; charset=utf-8', cache = 'no-store', cookie = null) {
  const h = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': cache };
  if (cookie) h['Set-Cookie'] = cookie;
  res.writeHead(status, h);
  res.end(body);
}

const app = guestOnly => (req, res) => {
  // Identité : propriétaire = port propriétaire, connexion locale directe sans en-tête de relais ; sinon requête distante (session d'espace invité).
  const ctx = Spaces.contextOf(req.headers, req.socket.remoteAddress, guestOnly);
  // Protection contre le DNS rebinding / requêtes cross-site : localhost en direct, nom Tailscale (*.ts.net) seulement si relayé.
  const host = req.headers.host || '';
  if (!(ctx.remote ? TAILNET.test(host) || LOCAL.test(host) : LOCAL.test(host))) return send(res, 403, '{"error":"Hôte refusé"}');
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname.startsWith('/api/')) {
    const q = Object.fromEntries(url.searchParams);
    if (req.method === 'GET') {
      // handle() peut renvoyer une promesse (ex. /api/live).
      return Promise.resolve(handle('GET', url.pathname, q, {}, ctx))
        .then(r => send(res, r.status, JSON.stringify(r.json), undefined, url.pathname === '/api/logos' ? 'private, max-age=600' : 'no-store'), e => send(res, 500, JSON.stringify({ error: e.message })));
    }
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      const oh = origin ? origin.replace(/^https?:\/\//, '') : '';
      // Propriétaire : seule l'origine exacte de ce serveur (pas un autre service localhost:xxxx). Invité : même hôte que la page.
      if (origin && !(ctx.remote ? oh === host : OWNER_ORIGIN.test(oh))) return send(res, 403, '{"error":"Origine refusée"}');
      // JSON obligatoire : impose un préflight CORS à toute page tierce (pas de formulaire ni de text/plain).
      if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return send(res, 415, '{"error":"Content-Type application/json requis"}');
      let raw = '';
      req.on('data', c => { raw += c; if (raw.length > 20000) req.destroy(); });
      req.on('end', () => {
        let body = {};
        try { body = raw ? JSON.parse(raw) : {}; } catch { return send(res, 400, '{"error":"JSON invalide"}'); }
        const r = handle('POST', url.pathname, q, body, ctx);
        send(res, r.status, JSON.stringify(r.json), undefined, undefined, r.cookie);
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
};

for (const [port, guestOnly] of [[PORT, false], [GUEST_PORT, true]]) {
  const server = http.createServer(app(guestOnly));
  server.on('error', e => {
    console.error(e.code === 'EADDRINUSE' ? `Le port ${port} est déjà utilisé (changez PORT / GUEST_PORT dans .env).` : 'Erreur serveur : ' + e.message);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => console.log(guestOnly ? `data-foot (invités, à relayer par tailscale serve) : http://localhost:${port}` : `data-foot : http://localhost:${port}`));
}
