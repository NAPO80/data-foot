'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA = process.env.DATA_FOOT_DIR || path.join(ROOT, 'data'); // DATA_FOOT_DIR : répertoire alternatif (tests)
const CACHE = path.join(DATA, 'cache');

function ensureDirs() { fs.mkdirSync(CACHE, { recursive: true }); }

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, file), 'utf8')); } catch { return fallback; }
}
function writeJson(file, obj) {
  ensureDirs();
  const p = path.join(DATA, file);
  fs.writeFileSync(p + '.tmp', JSON.stringify(obj));
  fs.renameSync(p + '.tmp', p);
}

// Lecture minimale de .env (pas de dépendance). Fichier absent = pas de clé.
function loadEnv() {
  try {
    const txt = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
    for (const line of txt.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    }
  } catch { /* pas de .env : OK */ }
}

async function fetchText(url, { headers = {}, timeout = 30000 } = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'data-foot-local/1.0', ...headers },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.text();
}

const pad = n => String(n).padStart(2, '0');
function isoDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hhmm = d => pad(d.getHours()) + ':' + pad(d.getMinutes());

// Décalage (minutes) d'un fuseau horaire par rapport à UTC à un instant donné.
function tzOffsetMin(tz, ms) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms));
  const g = t => +p.find(x => x.type === t).value;
  return (Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute')) - ms) / 60000;
}
// Heure "murale" d'un fuseau (ex. heure anglaise de football-data.co.uk) -> date/heure locales + coup d'envoi (ms UTC).
function wallToLocal(date, time, tz) {
  if (!date || !/^\d{1,2}:\d{2}$/.test(time || '')) return { date, time: time || null, ko: null };
  const [y, m, d] = date.split('-').map(Number), [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let ko = guess - tzOffsetMin(tz, guess) * 60000;
  ko = guess - tzOffsetMin(tz, ko) * 60000; // correction autour des changements d'heure
  const local = new Date(ko);
  return { date: isoDate(local), time: hhmm(local), ko };
}

// Saison "2627" pour la date donnée (nouvelle saison à partir d'août).
function seasonCode(date = new Date(), offset = 0) {
  let y = date.getMonth() >= 7 ? date.getFullYear() : date.getFullYear() - 1;
  y += offset;
  return pad(y % 100) + pad((y + 1) % 100);
}
// Saison d'un match daté : nouvelle saison dès juillet (2. Bundesliga, Ligue 2 et tours préliminaires européens
// commencent fin juillet). Les CSV de résultats utilisent plutôt la saison de leur fichier.
function seasonOfDate(iso) {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7), start = m >= 7 ? y : y - 1;
  return pad(start % 100) + pad((start + 1) % 100);
}

module.exports = { ROOT, DATA, CACHE, ensureDirs, readJson, writeJson, loadEnv, fetchText, isoDate, sleep, seasonCode, seasonOfDate, pad, hhmm, wallToLocal };
