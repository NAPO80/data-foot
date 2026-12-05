'use strict';
// Logos d'équipes et de compétitions (images ESPN, gratuites). Table persistée dans data/logos.json :
// { updatedAt, teams: { <teamKey>: url }, comps: { <code>: url } }. Clé d'équipe = teamKey() (alias + normalisation).
// Alimentée par : l'API ESPN /teams et /scoreboard (npm run update), les caches sc_day / sc_leaders (rebuild),
// et les réponses ESPN récupérées en direct (live.js).
const fs = require('fs');
const path = require('path');
const { CACHE, readJson, writeJson, fetchText, sleep } = require('./util');
const { COMPS } = require('./comps');
const { teamKey } = require('./aliases');

let state = null, dirty = false;
const https = u => String(u || '').replace(/^http:\/\//, 'https://');
const idUrl = id => `https://a.espncdn.com/i/teamlogos/soccer/500/${encodeURIComponent(id)}.png`;
const validUrl = u => /^https:\/\/a\.espncdn\.com\/[\w\-./]+\.(png|svg|jpg)$/i.test(u);

function load(force) {
  if (!state || force) {
    const j = readJson('logos.json', null) || {};
    state = { updatedAt: j.updatedAt || null, teams: j.teams || {}, comps: j.comps || {} };
  }
  return state;
}
function save() {
  if (!dirty) return false;
  state.updatedAt = new Date().toISOString();
  try { writeJson('logos.json', state); dirty = false; } catch { /* lecture seule : on garde en mémoire */ }
  return true;
}
function addTeam(name, url) {
  url = https(url);
  if (!name || !validUrl(url)) return false;
  const s = load(), k = teamKey(name);
  if (s.teams[k] === url) return false;
  s.teams[k] = url; dirty = true; return true;
}
function addComp(code, url) {
  url = https(url);
  if (!COMPS[code] || !validUrl(url)) return false;
  const s = load();
  if (s.comps[code] === url) return false;
  s.comps[code] = url; dirty = true; return true;
}
const teamLogo = t => (t && ((t.logos && t.logos[0] && t.logos[0].href) || t.logo)) || (t && t.id ? idUrl(t.id) : null);

// Absorbe une réponse ESPN (scoreboard ou /teams). comp = code interne (E0, CL...) si connu. Retourne true si la table change.
function ingest(json, comp) {
  if (!json || typeof json !== 'object') return false;
  let ch = false;
  for (const e of json.events || []) {
    for (const c of (e.competitions && e.competitions[0] && e.competitions[0].competitors) || []) {
      if (c.team && c.team.displayName) ch = addTeam(c.team.displayName, teamLogo(c.team)) || ch;
    }
  }
  const lg = (json.leagues && json.leagues[0]) || null;
  if (lg && comp && lg.logos && lg.logos.length) {
    const pick = lg.logos.find(l => (l.rel || []).includes('dark')) || lg.logos[0]; // thème sombre : variante « dark » si elle existe
    ch = addComp(comp, pick.href) || ch;
  }
  const tl = json.sports && json.sports[0] && json.sports[0].leagues && json.sports[0].leagues[0] && json.sports[0].leagues[0].teams;
  for (const x of tl || []) if (x.team && x.team.displayName) ch = addTeam(x.team.displayName, teamLogo(x.team)) || ch;
  if (ch) save();
  return ch;
}

// Reconstruit à partir des caches existants (id + nom ESPN) : sc_day_* et sc_leaders_*.
function fromCache() {
  const files = fs.existsSync(CACHE) ? fs.readdirSync(CACHE) : [];
  let n = 0;
  for (const f of files) {
    if (!/^sc_(day|leaders)_/.test(f)) continue;
    let j; try { j = JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8')); } catch { continue; }
    if (Array.isArray(j)) { for (const p of j) if (p.teamId && p.teamName && addTeam(p.teamName, idUrl(p.teamId))) n++; }
    else for (const e of j.events || []) for (const t of [e.home, e.away]) if (t && t.id && t.name && addTeam(t.name, t.logo || idUrl(t.id))) n++;
  }
  save();
  return n;
}

// Téléchargement (appelé par « Mettre à jour ») : équipes + logo de chaque compétition (2 requêtes par compétition).
async function download(log = () => {}) {
  let ok = 0, fail = 0;
  for (const [comp, v] of Object.entries(COMPS)) {
    const slug = v.espnLeague || v.espn; if (!slug) continue;
    for (const p of ['teams?limit=200', 'scoreboard']) {
      try { ingest(JSON.parse(await fetchText(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/${p}`, { timeout: 15000 })), comp); ok++; }
      catch { fail++; }
      await sleep(100);
    }
  }
  log(`[ESPN logos] ${Object.keys(load().teams).length} équipes, ${Object.keys(load().comps).length} compétitions (${ok} requêtes ok, ${fail} échec(s))`);
}

// Logos pour une liste de noms d'équipes (tels qu'utilisés dans l'appli) : { nom: url }.
// Repli prudent : tous les mots du nom local figurent dans un seul nom ESPN (+1 mot au plus) : « Bolton » -> « Bolton Wanderers ».
function lookup(s, name) {
  const k = teamKey(name);
  if (s.teams[k]) return s.teams[k];
  const A = k.split(' ');
  if (A.length < 1 || k.length < 4) return null;
  const hits = Object.keys(s.teams).filter(x => { const B = x.split(' '); return B.length <= A.length + 1 && A.every(t => B.includes(t)); });
  return hits.length === 1 ? s.teams[hits[0]] : null;
}
function forNames(names) {
  const s = load(), out = {};
  for (const n of names) { const u = lookup(s, n); if (u) out[n] = u; }
  return out;
}
function api(names) {
  const s = load(), list = [...new Set(names)], teams = forNames(list);
  return { teams, comps: s.comps, coverage: { teams: Object.keys(teams).length, total: list.length, comps: Object.keys(s.comps).length }, updatedAt: s.updatedAt };
}

module.exports = { ingest, fromCache, download, forNames, api, load, addTeam, addComp, idUrl };
