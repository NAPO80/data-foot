'use strict';
// Tests des espaces séparés (répertoire de données temporaire, jamais data/) : node scripts/test-spaces.js
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-spaces-'));
process.env.DATA_FOOT_DIR = dir;
const { handle } = require('../lib/api');
const Sp = require('../lib/spaces');
const Bets = require('../lib/bets');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok -', name); };

// Le propriétaire a un pari ; les invités ne doivent jamais le voir.
fs.writeFileSync(path.join(dir, 'bets.json'), JSON.stringify({ bankrolls: [{ id: 'main', name: 'Principale', bankroll0: 500, limits: { day: null, week: null, maxStake: null } }], active: 'main', bets: [{ id: 'own1', bankrollId: 'main', label: 'SECRET - PARI', market: '1', odd: 2, stake: 10, status: 'pending', date: '2026-12-05' }] }));
const ownerRaw = fs.readFileSync(path.join(dir, 'bets.json'), 'utf8');

const REMOTE = { 'x-forwarded-for': '100.64.0.2', 'x-forwarded-proto': 'https', host: 'mac.tail1234.ts.net' };
const ctxOf = (h = {}) => Sp.contextOf(h, '127.0.0.1');
const asGuest = token => ctxOf({ ...REMOTE, cookie: 'df_session=' + token });
const loginCtx = (name, code) => handle('POST', '/api/login', {}, { name, code }, ctxOf(REMOTE));
const tokenOf = r => /df_session=([a-f0-9]+)/.exec(r.cookie)[1];

t('identité : local direct = propriétaire ; X-Forwarded-For ou Tailscale-* = distant', () => {
  assert.strictEqual(ctxOf({ host: 'localhost:5393' }).role, 'owner');
  assert.strictEqual(ctxOf({ 'x-forwarded-for': '1.2.3.4' }).role, 'anon');
  assert.strictEqual(ctxOf({ 'tailscale-user-login': 'a@b.c' }).remote, true);
  assert.strictEqual(Sp.contextOf({}, '192.168.1.5').remote, true);   // jamais propriétaire hors bouclage
});
t('port invités : jamais propriétaire, même sans aucun en-tête de relais', () => {
  const c = Sp.contextOf({}, '127.0.0.1', true);
  assert.strictEqual(c.remote, true); assert.notStrictEqual(c.role, 'owner');
});
t('en-tête Tailscale-User-Login forgé seul : pas propriétaire, pas d\'accès aux paris', () => {
  const c = ctxOf({ 'tailscale-user-login': 'owner@example.com', 'tailscale-user-name': 'Owner' });
  assert.notStrictEqual(c.role, 'owner');
  const r = handle('GET', '/api/bets', {}, {}, c);
  assert.strictEqual(r.status, 401); assert.ok(!JSON.stringify(r.json).includes('SECRET'));
  assert.strictEqual(handle('POST', '/api/spaces', {}, { name: 'x' }, c).status, 403);
});
t('hachage : sel par espace, vérification en temps constant, code jamais stocké en clair', () => {
  const a = Sp.makeCred('ABCD-EFGH-JKLM-NPQR'), b = Sp.makeCred('ABCD-EFGH-JKLM-NPQR');
  assert.notStrictEqual(a.salt, b.salt); assert.notStrictEqual(a.hash, b.hash);
  assert.ok(Sp.checkCode('abcd efgh-jklm-npqr', a.salt, a.hash)); assert.ok(!Sp.checkCode('ABCD-EFGH-JKLM-NPQS', a.salt, a.hash));
  const c = Sp.genCode().replace(/-/g, ''); assert.ok(c.length >= 12 && !/[IO01]/.test(c));
});
let guest, code;
t('création d\'un espace : code affiché une fois, fichier de paris à 100 €, liste sans secret', () => {
  const r = handle('POST', '/api/spaces', {}, { name: 'Ami' }).json;
  assert.ok(r.code && r.id); guest = r; code = r.code;
  const f = JSON.parse(fs.readFileSync(path.join(dir, 'bets_' + r.id + '.json'), 'utf8')); assert.strictEqual(f.bankrolls[0].bankroll0, 100);
  assert.ok(!fs.readFileSync(path.join(dir, 'spaces.json'), 'utf8').includes(code.replace(/-/g, '')));
  const l = handle('GET', '/api/spaces').json.spaces; assert.deepStrictEqual([l.length, l[0].name, l[0].bets], [1, 'Ami', 0]);
  assert.ok(!JSON.stringify(l).includes('hash') && !JSON.stringify(l).includes('salt'));
  assert.strictEqual(handle('POST', '/api/spaces', {}, { name: ' ami ' }).status, 400);   // doublon (casse ignorée)
});
let tok;
t('connexion : cookie HttpOnly, SameSite=Strict, Secure en HTTPS relayé, 90 jours ; jeton haché dans sessions.json', () => {
  const r = loginCtx('ami', code); assert.strictEqual(r.status, 200);
  assert.ok(/HttpOnly/.test(r.cookie) && /SameSite=Strict/.test(r.cookie) && /Secure/.test(r.cookie) && /Max-Age=7776000/.test(r.cookie));
  tok = tokenOf(r);
  const s = fs.readFileSync(path.join(dir, 'sessions.json'), 'utf8'); assert.ok(!s.includes(tok) && !s.includes(code));
  assert.strictEqual(handle('GET', '/api/me', {}, {}, asGuest(tok)).json.name, 'Ami');
  assert.strictEqual(handle('POST', '/api/login', {}, { name: 'Ami', code }, ctxOf({ 'x-forwarded-for': '1.1.1.1' })).cookie.includes('Secure'), false);
});
t('un invité ne voit jamais les paris du propriétaire, et chaque espace est isolé', () => {
  const g = asGuest(tok), v = handle('GET', '/api/bets', {}, {}, g).json;
  assert.strictEqual(v.bets.length, 0); assert.strictEqual(v.stats.bankroll0, 100); assert.ok(!JSON.stringify(v).includes('SECRET'));
  handle('POST', '/api/bets', {}, { label: 'Mon pari', market: '1', odd: 2, stake: 5 }, g);
  assert.strictEqual(handle('GET', '/api/bets', {}, {}, g).json.bets.length, 1);
  assert.strictEqual(handle('GET', '/api/bets').json.bets.length, 1);   // propriétaire : seulement le sien
  assert.strictEqual(handle('GET', '/api/bets').json.bets[0].label, 'SECRET - PARI');
  assert.strictEqual(handle('POST', '/api/bets/delete', {}, { id: 'own1' }, g).json.bets.length, 1);   // id du propriétaire sans effet chez l'invité
  assert.strictEqual(handle('GET', '/api/bets').json.bets.length, 1);
  for (const [m, p, b] of [['POST', '/api/bankrolls', { name: 'X' }], ['POST', '/api/bankroll', { bankroll: 9 }], ['POST', '/api/bets/limits', { day: 5 }], ['POST', '/api/bets/check', { stake: 1 }]])
    assert.ok(!JSON.stringify(handle(m, p, {}, b, g).json).includes('SECRET'));
  assert.strictEqual(handle('GET', '/api/bets').json.bankrolls.length, 1);   // créée chez l'invité seulement
  assert.strictEqual(handle('GET', '/api/bets', {}, {}, g).json.bankrolls.length, 2);
  assert.notStrictEqual(handle('POST', '/api/combo', {}, { sels: [] }, g).json.bankroll.amount, 500);
});
t('invité sans session : 401 sur les paris ; 403 sur update, algos (écriture) et gestion des espaces', () => {
  const anon = ctxOf(REMOTE), g = asGuest(tok);
  assert.strictEqual(handle('GET', '/api/bets', {}, {}, anon).status, 401);
  assert.strictEqual(handle('POST', '/api/bets', {}, { label: 'a', market: '1', odd: 2, stake: 1 }, anon).status, 401);
  for (const c of [anon, g]) {
    assert.strictEqual(handle('POST', '/api/update', {}, {}, c).status, 403);
    assert.strictEqual(handle('POST', '/api/algos', {}, {}, c).status, 403);
    assert.strictEqual(handle('POST', '/api/algos/x/delete', {}, {}, c).status, 403);
    assert.strictEqual(handle('GET', '/api/spaces', {}, {}, c).status, 403);
    assert.strictEqual(handle('POST', '/api/spaces/delete', {}, { id: guest.id }, c).status, 403);
    assert.strictEqual(handle('POST', '/api/spaces/reset', {}, { id: guest.id }, c).status, 403);
  }
  assert.ok(/propriétaire/.test(handle('POST', '/api/update', {}, {}, g).json.error));
  assert.notStrictEqual(handle('GET', '/api/status', {}, {}, g).status, 403);   // la lecture reste permise
});
t('limitation : 5 essais ratés par 15 min et par nom, message identique pour un nom inconnu', () => {
  Sp.resetLimits();
  const msgs = new Set();
  for (let i = 0; i < 5; i++) { const r = loginCtx('Ami', 'FAUX-FAUX-FAUX-FAUX'); assert.strictEqual(r.status, 401); msgs.add(r.json.error); }
  const u = loginCtx('Inconnu', 'FAUX-FAUX-FAUX-FAUX'); assert.strictEqual(u.status, 401); msgs.add(u.json.error);
  assert.strictEqual(msgs.size, 1);
  assert.strictEqual(loginCtx('Ami', code).status, 429);   // bon code mais bloqué
  assert.ok(Sp.locked('ami', Date.now()) && !Sp.locked('ami', Date.now() + Sp.WINDOW_MS + 1));
  for (let i = 0; i < 4; i++) loginCtx('Inconnu', 'x');
  assert.strictEqual(loginCtx('Inconnu', 'x').status, 429);   // un nom inexistant est limité de la même façon
  Sp.resetLimits();
  for (let i = 0; i < Sp.GLOBAL_MAX; i++) Sp.noteFail('n' + i);   // plafond global
  assert.strictEqual(loginCtx('Ami', code).status, 429);
  Sp.resetLimits(); assert.strictEqual(loginCtx('Ami', code).status, 200);
});
t('déconnexion, réinitialisation du code (anciennes sessions coupées)', () => {
  const s1 = tokenOf(loginCtx('Ami', code));
  assert.strictEqual(handle('POST', '/api/logout', {}, {}, asGuest(s1)).status, 200);
  assert.strictEqual(asGuest(s1).role, 'anon');
  const s2 = tokenOf(loginCtx('Ami', code)); assert.strictEqual(asGuest(s2).role, 'guest');
  const r = handle('POST', '/api/spaces/reset', {}, { id: guest.id }).json;
  assert.ok(r.code && r.code !== code); assert.strictEqual(asGuest(s2).role, 'anon');
  assert.strictEqual(loginCtx('Ami', code).status, 401); code = r.code;
  assert.strictEqual(loginCtx('Ami', code).status, 200);
});
t('le propriétaire ne peut pas se connecter / bets.json du propriétaire intact', () => {
  assert.strictEqual(handle('POST', '/api/login', {}, { name: 'Ami', code }).status, 400);
  assert.strictEqual(handle('GET', '/api/bets').json.bets[0].id, 'own1');
});
t('suppression d\'un espace : fichier déplacé dans data/trash/, sessions coupées, nom libéré', () => {
  const s = tokenOf(loginCtx('Ami', code)), file = path.join(dir, 'bets_' + guest.id + '.json');
  assert.ok(fs.existsSync(file));
  const r = handle('POST', '/api/spaces/delete', {}, { id: guest.id }).json;
  assert.ok(r.deleted && !fs.existsSync(file));
  const trash = fs.readdirSync(path.join(dir, 'trash')); assert.strictEqual(trash.length, 1); assert.ok(trash[0].startsWith('bets_' + guest.id));
  assert.strictEqual(asGuest(s).role, 'anon'); assert.strictEqual(handle('GET', '/api/spaces').json.spaces.length, 0);
  assert.strictEqual(handle('POST', '/api/spaces/delete', {}, { id: '../../bets' }).status, 400);   // identifiant validé
  assert.strictEqual(handle('POST', '/api/spaces', {}, { name: 'Ami' }).status, 200);
});
t('bets.json du propriétaire non modifié par les opérations invitées', () => {
  assert.strictEqual(fs.readFileSync(path.join(dir, 'bets.json'), 'utf8'), ownerRaw);
});
fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${n} tests espaces OK`);
