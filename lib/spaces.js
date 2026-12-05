'use strict';
// Espaces séparés : identité (propriétaire local / invité distant), codes d'accès hachés, sessions, limitation des essais.
// Propriétaire = requête DIRECTE sur localhost, sans aucun en-tête de relais. Tout en-tête de relais (Tailscale, X-Forwarded-*) rend la requête « distante ».
// Choix assumé : quiconque a accès au Mac lui-même en localhost est propriétaire.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA, readJson, writeJson } = require('./util');

const SESSION_DAYS = 90, SESSION_MS = SESSION_DAYS * 86400000, COOKIE = 'df_session';
const MAX_TRIES = 5, WINDOW_MS = 15 * 60 * 1000, GLOBAL_MAX = 40, MAX_SPACES = 20, MAX_SESSIONS = 500;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // sans I, O, 0, 1 (ambigus)
const ID_RE = /^[a-f0-9]{16}$/;
const BAD_LOGIN = 'Nom ou code incorrect';

// ---------- Identité ----------
const RELAY = /^(x-forwarded-|x-real-ip$|forwarded$|via$|tailscale-)/i;
// Vrai si la requête porte la moindre trace d'un relais (ou ne vient pas du bouclage) : seule l'absence de ces marques fait le propriétaire.
function isRemote(headers = {}, remoteAddress = '127.0.0.1') {
  if (!/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(remoteAddress || '')) return true;
  return Object.keys(headers).some(k => RELAY.test(k));
}
function parseCookies(h) {
  const out = {};
  for (const part of String(h || '').split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim(); }
  return out;
}
const tokenHash = t => crypto.createHash('sha256').update(String(t)).digest('hex');

// Contexte d'une requête : { role: 'owner' | 'guest' | 'anon', remote, secure, space: {id, name} | null, token }
// forceRemote : requête reçue sur le port invité (celui que relaie `tailscale serve`) : jamais propriétaire, quels que soient les en-têtes.
function contextOf(headers = {}, remoteAddress = '127.0.0.1', forceRemote = false) {
  const remote = forceRemote || isRemote(headers, remoteAddress);
  const secure = String(headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
  if (!remote) return { role: 'owner', remote: false, secure: false, space: null, token: null };
  const token = parseCookies(headers.cookie)[COOKIE];
  const s = token ? sessionSpace(token) : null;
  return s ? { role: 'guest', remote: true, secure, space: { id: s.id, name: s.name }, token } : { role: 'anon', remote: true, secure, space: null, token: null };
}
const OWNER = Object.freeze({ role: 'owner', remote: false, secure: false, space: null, token: null });

// ---------- Stockage ----------
const loadSpaces = () => { const d = readJson('spaces.json', null); return d && Array.isArray(d.spaces) ? d : { spaces: [] }; };
const saveSpaces = d => writeJson('spaces.json', d);
const loadSessions = () => { const d = readJson('sessions.json', null); return d && d.sessions && typeof d.sessions === 'object' ? d : { sessions: {} }; };
const saveSessions = d => writeJson('sessions.json', d);
const keyOf = name => String(name || '').trim().toLowerCase().normalize('NFC');

// ---------- Codes ----------
function genCode() {
  let c = '';
  for (let i = 0; i < 16; i++) c += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return c.replace(/(.{4})(?=.)/g, '$1-');
}
const normCode = c => String(c || '').toUpperCase().replace(/[\s-]/g, '').slice(0, 64);
const hashCode = (code, salt) => crypto.scryptSync(normCode(code), Buffer.from(salt, 'hex'), 32).toString('hex');
function makeCred(code) { const salt = crypto.randomBytes(16).toString('hex'); return { salt, hash: hashCode(code, salt) }; }
function checkCode(code, salt, hash) {   // comparaison en temps constant
  const a = Buffer.from(hashCode(code, salt), 'hex'), b = Buffer.from(String(hash), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const DUMMY = makeCred('XXXXXXXXXXXXXXXX');   // pour un temps de réponse comparable quand le nom n'existe pas

// ---------- Limitation des essais (en mémoire) ----------
const fails = new Map();   // clé d'espace -> [horodatages]
let globalFails = [];
const recent = (arr, now) => arr.filter(t => now - t < WINDOW_MS);
function locked(key, now = Date.now()) {
  globalFails = recent(globalFails, now);
  return globalFails.length >= GLOBAL_MAX || recent(fails.get(key) || [], now).length >= MAX_TRIES;
}
function noteFail(key, now = Date.now()) {
  if (fails.size > 1000) fails.clear();
  fails.set(key, [...recent(fails.get(key) || [], now), now]); globalFails.push(now);
}
const resetLimits = () => { fails.clear(); globalFails = []; };

// ---------- Sessions ----------
function purge(d, now = Date.now()) {
  for (const [h, s] of Object.entries(d.sessions)) if (!(s.expires > now)) delete d.sessions[h];
  const keys = Object.keys(d.sessions);
  if (keys.length > MAX_SESSIONS) keys.sort((a, b) => d.sessions[a].created - d.sessions[b].created).slice(0, keys.length - MAX_SESSIONS).forEach(k => delete d.sessions[k]);
}
function sessionSpace(token) {
  const d = loadSessions(), s = d.sessions[tokenHash(token)];
  if (!s || !(s.expires > Date.now())) return null;
  const sp = loadSpaces().spaces.find(x => x.id === s.spaceId);
  return sp ? { id: sp.id, name: sp.name } : null;
}
function openSession(spaceId) {
  const token = crypto.randomBytes(32).toString('hex'), d = loadSessions(), now = Date.now();
  purge(d, now); d.sessions[tokenHash(token)] = { spaceId, created: now, expires: now + SESSION_MS };
  saveSessions(d); return token;
}
function closeSession(token) {
  if (!token) return; const d = loadSessions(), h = tokenHash(token);
  if (d.sessions[h]) { delete d.sessions[h]; saveSessions(d); }
}
function closeSessionsOf(spaceId) {
  const d = loadSessions(); let n = 0;
  for (const [h, s] of Object.entries(d.sessions)) if (s.spaceId === spaceId) { delete d.sessions[h]; n++; }
  if (n) saveSessions(d); return n;
}
const cookieHeader = (token, secure) => `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure ? '; Secure' : ''}`;
const clearCookieHeader = secure => `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure ? '; Secure' : ''}`;

// ---------- Connexion ----------
// Retourne { token, space } ou lève { status, message } ; le message ne dit jamais si le nom existe.
function login(name, code, now = Date.now()) {
  const key = keyOf(name);
  if (!key || !code) throw Object.assign(new Error(BAD_LOGIN), { status: 401 });
  if (locked(key, now)) throw Object.assign(new Error('Trop d\'essais. Réessayez dans quelques minutes.'), { status: 429 });
  const d = loadSpaces(), sp = d.spaces.find(x => x.key === key);
  const good = checkCode(code, (sp || DUMMY).salt, (sp || DUMMY).hash);
  if (!sp || !good) { noteFail(key, now); throw Object.assign(new Error(BAD_LOGIN), { status: 401 }); }
  fails.delete(key);
  sp.lastLogin = new Date(now).toISOString(); saveSpaces(d);
  return { token: openSession(sp.id), space: { id: sp.id, name: sp.name } };
}

// ---------- Gestion (propriétaire) ----------
function createSpace(name, Bets) {
  name = String(name || '').trim().replace(/[\u0000-\u001f]/g, '').slice(0, 40);
  if (!name) throw new Error('Nom requis');
  const key = keyOf(name), d = loadSpaces();
  if (d.spaces.length >= MAX_SPACES) throw new Error(MAX_SPACES + ' espaces maximum');
  if (d.spaces.some(s => s.key === key)) throw new Error('Ce nom est déjà utilisé');
  const code = genCode(), id = crypto.randomBytes(8).toString('hex');
  d.spaces.push({ id, name, key, ...makeCred(code), createdAt: new Date().toISOString(), lastLogin: null });
  saveSpaces(d); Bets.initSpace(id);
  return { id, name, code };   // le code n'est renvoyé qu'ici
}
function listSpaces(Bets) {
  return loadSpaces().spaces.map(s => {
    let n = 0; try { n = Bets.make(Bets.spaceFile(s.id)).list().bankrolls.reduce((a, b) => a + b.count, 0); } catch { /* fichier illisible */ }
    return { id: s.id, name: s.name, createdAt: s.createdAt, lastLogin: s.lastLogin, bets: n };
  });
}
function findSpace(id) {
  const s = ID_RE.test(String(id)) ? loadSpaces().spaces.find(x => x.id === id) : null;
  if (!s) throw new Error('Espace introuvable');
  return s;
}
function resetCode(id) {
  const d = loadSpaces(), s = d.spaces.find(x => x.id === findSpace(id).id), code = genCode();
  Object.assign(s, makeCred(code)); saveSpaces(d); closeSessionsOf(s.id); fails.delete(s.key);
  return { id: s.id, name: s.name, code };
}
function deleteSpace(id) {   // le fichier de paris va dans data/trash/, jamais supprimé
  const s = findSpace(id), d = loadSpaces();
  d.spaces = d.spaces.filter(x => x.id !== s.id); saveSpaces(d); closeSessionsOf(s.id);
  const src = path.join(DATA, 'bets_' + s.id + '.json');
  let moved = null;
  if (fs.existsSync(src)) {
    const dir = path.join(DATA, 'trash'); fs.mkdirSync(dir, { recursive: true });
    moved = path.join(dir, `bets_${s.id}_${Date.now()}.json`); fs.renameSync(src, moved);
  }
  return { deleted: true, name: s.name, trash: moved ? path.relative(DATA, moved) : null };
}

module.exports = {
  isRemote, contextOf, parseCookies, OWNER, genCode, normCode, makeCred, checkCode, hashCode, login, locked, noteFail, resetLimits,
  openSession, closeSession, closeSessionsOf, cookieHeader, clearCookieHeader, createSpace, listSpaces, resetCode, deleteSpace, loadSpaces,
  MAX_TRIES, WINDOW_MS, GLOBAL_MAX, COOKIE, ALPHABET,
};
