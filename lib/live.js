'use strict';
// Scores en direct via l'API publique ESPN (non officielle, sans clé).
// Seuls les matchs dont le coup d'envoi est proche ou passé depuis < 3 h sont interrogés.
const { COMPS } = require('./comps');
const { key } = require('./aliases');
const { fetchText } = require('./util');
const Store = require('./store');
const Logos = require('./logos');

const ESPN_LEAGUE = Object.fromEntries(Object.entries(COMPS).filter(([, v]) => v.espnLeague).map(([k, v]) => [k, v.espnLeague]));
const TTL = 30 * 1000; // cache serveur : au plus un appel ESPN par compétition toutes les 30 s
const H = 3600 * 1000;

let cache = { at: 0, data: {} };
let pending = null;

const slugOf = c => ESPN_LEAGUE[c] || (COMPS[c] && COMPS[c].espn) || null;

// Similarité de noms (0..1) : part de mots communs après normalisation.
function sim(a, b) {
  const A = new Set(key(a).split(' ').filter(Boolean)), B = new Set(key(b).split(' ').filter(Boolean));
  let n = 0;
  for (const t of A) if (B.has(t)) n++;
  return n / Math.max(1, Math.min(A.size, B.size));
}

function candidates(now = Date.now()) {
  return Store.S.matches.filter(m => m.ko != null && m.status !== 'FINISHED' && slugOf(m.comp) && m.ko <= now + 10 * 60 * 1000 && m.ko >= now - 3 * H);
}

function clockLabel(st, t) {
  if (t.state === 'post') return 'Terminé';
  if (/HALFTIME/.test(t.name || '')) return 'Mi-temps';
  return t.shortDetail || st.displayClock || 'en cours';
}

// Buteurs et cartons : [{ min, kind: goal|pen|og|yellow|red, side: home|away, player }]
function details(e, h, a) {
  const list = (e.competitions && e.competitions[0] && e.competitions[0].details) || [];
  const side = id => (h.team.id && id === h.team.id ? 'home' : a.team.id && id === a.team.id ? 'away' : null);
  const out = [];
  for (const d of list) {
    const kind = d.scoringPlay ? (d.ownGoal ? 'og' : d.penaltyKick ? 'pen' : 'goal') : d.redCard ? 'red' : d.yellowCard ? 'yellow' : null;
    const s = side(d.team && d.team.id);
    if (!kind || !s) continue;
    const who = (d.athletesInvolved || [])[0] || {};
    out.push({ min: (d.clock && d.clock.displayValue) || '', kind, side: s, player: who.displayName || who.shortName || '?' });
  }
  const n = m => parseFloat(String(m).replace(/\+/, '.')) || 0; // "45'+2'" -> 45.2
  return out.sort((x, y) => n(x.min) - n(y.min));
}

// Associe les événements ESPN aux matchs de notre base (même compétition, coup d'envoi proche, noms proches).
function matchEvents(events, pool) {
  const out = {};
  for (const e of events || []) {
    const st = e.status || {}, t = st.type || {};
    if (t.state !== 'in' && t.state !== 'post') continue;
    const cs = (e.competitions && e.competitions[0] && e.competitions[0].competitors) || [];
    const h = cs.find(x => x.homeAway === 'home'), a = cs.find(x => x.homeAway === 'away');
    if (!h || !a || !h.team || !a.team) continue;
    const ko = Date.parse(e.date);
    let best = null, bs = 0;
    for (const m of pool) {
      if (Math.abs(m.ko - ko) > 3 * H) continue;
      const s = sim(m.home, h.team.displayName) + sim(m.away, a.team.displayName);
      if (s > bs) { bs = s; best = m; }
    }
    if (!best || bs < 1) continue; // au moins l'équivalent d'un nom d'équipe reconnu
    out[best.id] = { hg: Number(h.score) || 0, ag: Number(a.score) || 0, state: t.state, clock: clockLabel(st, t), events: details(e, h, a) };
  }
  return out;
}

async function refresh() {
  const cands = candidates();
  const comps = [...new Set(cands.map(m => m.comp))];
  const data = {};
  const res = await Promise.allSettled(comps.map(c =>
    fetchText(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slugOf(c)}/scoreboard`, { timeout: 10000 }).then(JSON.parse)));
  res.forEach((r, i) => {
    if (r.status === 'fulfilled') { try { Logos.ingest(r.value, comps[i]); } catch { /* sans incidence */ } }
    if (r.status === 'fulfilled') Object.assign(data, matchEvents(r.value.events, cands.filter(m => m.comp === comps[i])));
  });
  cache = { at: Date.now(), data, failed: res.filter(r => r.status === 'rejected').length };
}

async function getLive() {
  if (Date.now() - cache.at > TTL) {
    pending = pending || refresh().catch(() => { cache.at = Date.now(); }).finally(() => { pending = null; });
    await pending;
  }
  return cache;
}

// ---------- Compositions d'équipes ----------
// Publiées par ESPN ~1 h avant le coup d'envoi. Caches : tableau du jour 60 s, compos 60 s (10 min si match terminé).
const sbCache = new Map(), luCache = new Map();
const espnUrl = (slug, path) => `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/${path}`;

async function scoreboardOf(comp, day) {
  const k = comp + '|' + day, c = sbCache.get(k);
  if (c && Date.now() - c.at < 60 * 1000) return c.events;
  const j = JSON.parse(await fetchText(espnUrl(slugOf(comp), `scoreboard?dates=${day}`), { timeout: 10000 }));
  try { Logos.ingest(j, comp); } catch { /* sans incidence */ }
  const events = j.events || [];
  sbCache.set(k, { at: Date.now(), events });
  return events;
}

function bestEvent(m, events) {
  let best = null, bs = 0;
  for (const e of events) {
    const cs = (e.competitions && e.competitions[0] && e.competitions[0].competitors) || [];
    const h = cs.find(x => x.homeAway === 'home'), a = cs.find(x => x.homeAway === 'away');
    if (!h || !a || !h.team || !a.team) continue;
    const s = sim(m.home, h.team.displayName) + sim(m.away, a.team.displayName);
    if (s > bs) { bs = s; best = e; }
  }
  return bs >= 1 ? best : null;
}

// Stats du match (boxscore ESPN) : [{ label, home, away, pct }] ; pct = valeur en pourcentage.
const STAT_LABELS = [
  ['possessionPct', 'Possession', 'pct100'], ['totalShots', 'Tirs'], ['shotsOnTarget', 'Tirs cadrés'], ['blockedShots', 'Tirs contrés'],
  ['wonCorners', 'Corners'], ['offsides', 'Hors-jeu'], ['foulsCommitted', 'Fautes'], ['yellowCards', 'Cartons jaunes'], ['redCards', 'Cartons rouges'],
  ['saves', 'Arrêts du gardien'], ['totalPasses', 'Passes'], ['passPct', 'Passes réussies', 'pct1'], ['totalTackles', 'Tacles'],
];
function matchStats(sum) {
  const ts = (sum.boxscore && sum.boxscore.teams) || [];
  const h = ts.find(t => t.homeAway === 'home'), a = ts.find(t => t.homeAway === 'away');
  if (!h || !a || !(h.statistics || []).length) return null;
  const val = (t, name) => { const s = (t.statistics || []).find(x => x.name === name); return s ? Number(s.displayValue) : null; };
  const out = [];
  for (const [name, label, kind] of STAT_LABELS) {
    let hv = val(h, name), av = val(a, name);
    if (hv == null || av == null || isNaN(hv) || isNaN(av)) continue;
    if (kind === 'pct1') { hv = Math.round(hv * 100); av = Math.round(av * 100); }
    out.push({ label, home: hv, away: av, pct: !!kind });
  }
  return out.length ? out : null;
}

const POS = { G: 'Gardien', GK: 'Gardien', SUB: '' };
// ESPN renvoie selon les matchs un booléen ou un objet { didSub: bool }.
const didSub = v => (v && typeof v === 'object' ? !!v.didSub : v === true);
async function lineups(id) {
  const m = Store.S.byId.get(id);
  if (!m) throw new Error('Match introuvable');
  if (!slugOf(m.comp)) return { available: false, reason: 'Compétition non couverte pour les compos.' };
  const c = luCache.get(id);
  if (c && Date.now() - c.at < (c.data.state === 'post' ? 600 : 60) * 1000) return c.data;
  const day = m.date.replace(/-/g, '');
  const ev = bestEvent(m, await scoreboardOf(m.comp, day));
  if (!ev) return { available: false, reason: 'Match introuvable dans le direct ESPN.' };
  const sum = JSON.parse(await fetchText(espnUrl(slugOf(m.comp), `summary?event=${encodeURIComponent(ev.id)}`), { timeout: 15000 }));
  const teams = (sum.rosters || []).map(r => ({
    side: r.homeAway, team: (r.team && r.team.displayName) || '', formation: r.formation || null,
    players: (r.roster || []).map(p => ({
      n: p.jersey || '', name: (p.athlete && p.athlete.displayName) || '?',
      pos: (ab => (ab in POS ? POS[ab] : ab))((p.position && p.position.abbreviation) || ''),
      starter: !!p.starter, in: didSub(p.subbedIn), out: didSub(p.subbedOut), place: Number(p.formationPlace) || 99,
    })).sort((x, y) => (y.starter - x.starter) || (x.place - y.place)),
  })).sort((x, y) => (x.side === 'home' ? -1 : 1));
  const data = {
    stats: matchStats(sum),
    available: teams.some(t => t.players.some(p => p.starter)),
    state: (ev.status && ev.status.type && ev.status.type.state) || 'pre',
    teams,
    reason: 'Compos pas encore publiées (en général ~1 h avant le coup d\'envoi).',
  };
  luCache.set(id, { at: Date.now(), data });
  return data;
}

// Lecture synchrone du dernier état connu (sans appel réseau).
const peek = id => cache.data[id] || null;

module.exports = { getLive, peek, matchEvents, sim, lineups, bestEvent, slugOf, scoreboardOf, matchStats };
