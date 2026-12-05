'use strict';
// Minutes des buts : feuilles de match ESPN (cache sc_day_*) rattachées aux matchs de S.matches.
//
// Données ESPN (vérifié sur le cache) : pour un but contre son camp (og = true), `teamId` est l'équipe CRÉDITÉE du but
// (le bénéficiaire, c.-à-d. l'adversaire du joueur) et non l'équipe du joueur. Le but compte donc pour `teamId`, sans
// inversion. Le contrôle de cohérence (buts par équipe = score du match) échouerait pour ces matchs dans l'autre cas.
//
// Format d'un but stocké : [côté 'h'|'a', minute effective, minutes additionnelles, période 1|2, penalty 0|1, csc 0|1].
// Minute effective : minute affichée, ramenée à 45 (1re MT) ou 90 (2e MT) en cas de temps additionnel.
// Exemples : "21'" -> ['h',21,0,1] ; "45'+2'" -> [.,45,2,1] ; "90'+3'" -> [.,90,3,2] ; "57'" -> [.,57,0,2].
const fs = require('fs');
const path = require('path');
const { CACHE, writeJson, readJson, seasonOfDate } = require('./util');
const { teamKey, key } = require('./aliases');
const { isLeague } = require('./comps');

const FILE = 'goalminutes.json';
const LABELS15 = ['0-15', '16-30', '31-45+', '46-60', '61-75', '76-90+'];
const LABELS10 = ['1-10', '11-20', '21-30', '31-40', '41-50', '51-60', '61-70', '71-80', '81-90+'];
const MIN_VENUE = 5; // en dessous, repli sur « tous les matchs »

const prevSeason = s => { const y = +String(s).slice(0, 2); return String((y + 99) % 100).padStart(2, '0') + String(y).padStart(2, '0'); };

// "45'+2'" -> { eff: 45, add: 2, p: 1 } ; null si illisible.
function parseMinute(min) {
  const x = String(min || '').match(/^\s*(\d+)\s*'?\s*(?:\+\s*(\d+)\s*'?)?\s*$/);
  if (!x) return null;
  const base = +x[1], add = x[2] ? +x[2] : 0;
  if (base > 130) return null;
  if (add > 0) return base <= 45 ? { eff: 45, add, p: 1 } : { eff: 90, add, p: 2 };
  if (base <= 45) return { eff: base, add: 0, p: 1 };
  return { eff: Math.min(base, 90), add: 0, p: 2 };
}
const sortKey = g => g[1] + g[2] / 100;
const bin15 = g => (g[3] === 1 ? (g[1] <= 15 ? 0 : g[1] <= 30 ? 1 : 2) : g[1] <= 60 ? 3 : g[1] <= 75 ? 4 : 5);
const bin10 = g => Math.min(9, Math.max(1, Math.ceil(g[1] / 10))) - 1;
const isLate = g => g[3] === 2 && g[1] > 75;
const isEarly = g => g[3] === 1 && g[1] <= 15;

// Similarité de noms (repli quand teamKey diffère) : part de mots communs.
function sim(a, b) {
  const A = new Set(key(a).split(' ').filter(Boolean)), B = new Set(key(b).split(' ').filter(Boolean));
  let n = 0; for (const t of A) if (B.has(t)) n++;
  return n / Math.max(1, Math.min(A.size, B.size));
}

const addDays = (iso, d) => new Date(Date.parse(iso + 'T12:00:00Z') + d * 86400000).toISOString().slice(0, 10);

// events : [{ comp, id, date, completed, home:{id,name}, away:{id,name}, goals:[{min,teamId,pen,og}] }] (dédoublonnés par id)
// matches : S.matches. Retourne { goals: {matchId: [...]}, report: {comp: {saison: {played, linked, inconsistent, unmatched, badMinute}}} }.
function link(events, matches) {
  const byComp = new Map();
  const report = {};
  const rep = (comp, season) => ((report[comp] = report[comp] || {})[season] = report[comp][season] || { played: 0, linked: 0, inconsistent: 0, unmatched: 0, badMinute: 0 });
  for (const m of matches) {
    if (m.status !== 'FINISHED' || m.hg == null || !isLeague(m.comp)) continue;
    const c = byComp.get(m.comp) || new Map(); byComp.set(m.comp, c);
    (c.get(m.date) || c.set(m.date, []).get(m.date)).push(m);
    rep(m.comp, m.season).played++;
  }
  const goals = {}, used = new Set();
  for (const e of events) {
    if (!e.completed || !byComp.has(e.comp)) continue;
    const day = String(e.date || '').slice(0, 10), idx = byComp.get(e.comp);
    const cands = [-1, 0, 1].flatMap(d => idx.get(addDays(day, d)) || []).filter(m => !used.has(m.id));
    let best = null, bs = 0, swap = false;
    for (const m of cands) {
      const kh = teamKey(m.home), ka = teamKey(m.away), eh = teamKey(e.home.name), ea = teamKey(e.away.name);
      let s, sw = false;
      if (kh === eh && ka === ea) s = 3;
      else if (kh === ea && ka === eh) { s = 3; sw = true; }
      else { s = sim(m.home, e.home.name) + sim(m.away, e.away.name); if (s < 1.5) continue; }
      if (s > bs) { bs = s; best = m; swap = sw; }
    }
    if (!best) { rep(e.comp, seasonOfDate(day)).unmatched++; continue; }
    const season = best.season;
    const R = rep(best.comp, season);
    const eh = swap ? 'a' : 'h', ea = swap ? 'h' : 'a'; // côté local correspondant à l'équipe ESPN domicile / extérieur
    const out = []; let bad = false;
    for (const g of e.goals) {
      const pm = parseMinute(g.min);
      const s = g.teamId === e.home.id ? eh : g.teamId === e.away.id ? ea : null;
      if (!pm || !s) { bad = true; break; }
      out.push([s, pm.eff, pm.add, pm.p, g.pen ? 1 : 0, g.og ? 1 : 0]);
    }
    const nh = out.filter(g => g[0] === 'h').length, na = out.length - nh;
    if (bad) { R.badMinute++; continue; }
    if (nh !== best.hg || na !== best.ag) { R.inconsistent++; continue; }
    out.sort((a, b) => sortKey(a) - sortKey(b)); // tri stable : ordre ESPN conservé à minute égale
    goals[best.id] = out; used.add(best.id); R.linked++;
  }
  return { goals, report };
}

// Lit le cache sc_day_*, rattache et écrit data/goalminutes.json.
function build(matches, log = () => {}) {
  const files = fs.existsSync(CACHE) ? fs.readdirSync(CACHE).filter(f => /^sc_day_\w+_\d{8}\.json$/.test(f)).sort() : [];
  const seen = new Set(), events = [];
  for (const f of files) {
    const comp = f.match(/^sc_day_(\w+)_\d{8}\.json$/)[1];
    let d; try { d = JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8')); } catch { continue; }
    for (const e of d.events || []) { const k = comp + '|' + e.id; if (!seen.has(k)) { seen.add(k); events.push({ ...e, comp }); } }
  }
  const { goals, report } = link(events, matches);
  writeJson(FILE, { updatedAt: new Date().toISOString(), report, matches: goals });
  const lines = [];
  for (const comp of Object.keys(report).sort()) for (const s of Object.keys(report[comp]).sort()) {
    const r = report[comp][s]; if (r.linked || r.inconsistent || r.unmatched) lines.push(`${comp} ${s} : ${r.linked}/${r.played}${r.inconsistent ? ` (${r.inconsistent} incohérent(s))` : ''}`);
  }
  log(`Minutes de buts : ${Object.keys(goals).length} match(s) rattaché(s)${lines.length ? ' — ' + lines.join(' ; ') : ''}`);
  return { linked: Object.keys(goals).length, report };
}

const load = () => readJson(FILE, { updatedAt: null, report: {}, matches: {} });

// ---------- Statistiques ----------
const pctArr = (counts, total) => counts.map(c => (total ? c / total : null));

// list : matchs de l'équipe (avec données), team : nom. gm : { matchId: buts }.
function teamAgg(team, list, gm) {
  const a = { n: 0, goalsFor: 0, goalsAgainst: 0, for15: Array(6).fill(0), against15: Array(6).fill(0), for10: Array(9).fill(0), against10: Array(9).fill(0),
    late: 0, lateFor: 0, lateAgainst: 0, early15: 0, firstSum: 0, nWithGoal: 0, scoredFirst: 0, winFirst: 0 };
  for (const m of list) {
    const g = gm[m.id]; if (!g) continue;
    const me = m.home === team ? 'h' : 'a', won = (me === 'h' ? m.hg > m.ag : m.ag > m.hg);
    a.n++;
    let late = false, lateF = false, lateA = false, early = false;
    for (const x of g) {
      const mine = x[0] === me;
      if (mine) { a.goalsFor++; a.for15[bin15(x)]++; a.for10[bin10(x)]++; } else { a.goalsAgainst++; a.against15[bin15(x)]++; a.against10[bin10(x)]++; }
      if (isLate(x)) { late = true; if (mine) lateF = true; else lateA = true; }
      if (isEarly(x)) early = true;
    }
    if (late) a.late++; if (lateF) a.lateFor++; if (lateA) a.lateAgainst++; if (early) a.early15++;
    if (g.length) { a.nWithGoal++; a.firstSum += sortKey(g[0]); if (g[0][0] === me) { a.scoredFirst++; if (won) a.winFirst++; } }
  }
  const n = a.n;
  return {
    n, goalsFor: a.goalsFor, goalsAgainst: a.goalsAgainst,
    for15: pctArr(a.for15, a.goalsFor), against15: pctArr(a.against15, a.goalsAgainst),
    for10: pctArr(a.for10, a.goalsFor), against10: pctArr(a.against10, a.goalsAgainst),
    late: n ? a.late / n : null, lateFor: n ? a.lateFor / n : null, lateAgainst: n ? a.lateAgainst / n : null, early15: n ? a.early15 / n : null,
    avgFirst: a.nWithGoal ? a.firstSum / a.nWithGoal : null, nWithGoal: a.nWithGoal,
    firstScored: n ? a.scoredFirst / n : null, nFirst: a.scoredFirst, winFirst: a.scoredFirst ? a.winFirst / a.scoredFirst : null,
  };
}

// Moyenne du championnat : répartition des buts marqués à domicile / à l'extérieur + indicateurs par match.
function leagueAgg(list, gm) {
  const c = { n: 0, h15: Array(6).fill(0), a15: Array(6).fill(0), h10: Array(9).fill(0), a10: Array(9).fill(0), nh: 0, na: 0, late: 0, early15: 0, firstSum: 0, nWithGoal: 0, firstHome: 0 };
  for (const m of list) {
    const g = gm[m.id]; if (!g) continue;
    c.n++;
    let late = false, early = false;
    for (const x of g) {
      if (x[0] === 'h') { c.nh++; c.h15[bin15(x)]++; c.h10[bin10(x)]++; } else { c.na++; c.a15[bin15(x)]++; c.a10[bin10(x)]++; }
      if (isLate(x)) late = true; if (isEarly(x)) early = true;
    }
    if (late) c.late++; if (early) c.early15++;
    if (g.length) { c.nWithGoal++; c.firstSum += sortKey(g[0]); if (g[0][0] === 'h') c.firstHome++; }
  }
  const all15 = c.h15.map((v, i) => v + c.a15[i]), all10 = c.h10.map((v, i) => v + c.a10[i]);
  return {
    n: c.n, goals: c.nh + c.na,
    home15: pctArr(c.h15, c.nh), away15: pctArr(c.a15, c.na), all15: pctArr(all15, c.nh + c.na),
    home10: pctArr(c.h10, c.nh), away10: pctArr(c.a10, c.na), all10: pctArr(all10, c.nh + c.na),
    late: c.n ? c.late / c.n : null, early15: c.n ? c.early15 / c.n : null, avgFirst: c.nWithGoal ? c.firstSum / c.nWithGoal : null,
    firstHome: c.nWithGoal ? c.firstHome / c.nWithGoal : null,
  };
}

const leagueMatches = (matches, comp, seasons) => matches.filter(m => m.comp === comp && seasons.includes(m.season) && m.status === 'FINISHED' && m.hg != null);

// Équipe : stats sur le lieu demandé (home | away | all) pour des saisons données, dans son championnat.
function teamStats(team, comp, seasons, venue, teamFin, gm) {
  const ok = m => m.comp === comp && seasons.includes(m.season) && gm[m.id] && (venue === 'all' || (venue === 'home' ? m.home === team : m.away === team));
  return teamAgg(team, (teamFin.get(team) || []).filter(ok), gm);
}

// Page « Minutes de buts » : une ligne par équipe du championnat pour une saison.
function leagueTable(matches, comp, season, venue, teamFin, gm, seasonMatches) {
  const list = (seasonMatches || leagueMatches(matches, comp, [season])).filter(m => gm[m.id]);
  const teams = new Set(); for (const m of list) { teams.add(m.home); teams.add(m.away); }
  const rows = [...teams].map(team => ({ team, ...teamStats(team, comp, [season], venue, teamFin, gm) })).filter(r => r.n > 0).sort((a, b) => a.team.localeCompare(b.team));
  return { league: leagueAgg(list, gm), rows };
}

// Fiche match : pour une équipe, 3 périmètres de saison (cur, prev, both) × (lieu, tous) avec repli si < 5 matchs.
function matchTeam(team, role, comp, season, teamFin, gm) {
  const scopes = { cur: [season], prev: [prevSeason(season)], both: [season, prevSeason(season)] };
  const venue = role === 'home' ? 'home' : 'away', out = {};
  for (const [k, ss] of Object.entries(scopes)) {
    const v = teamStats(team, comp, ss, venue, teamFin, gm), all = teamStats(team, comp, ss, 'all', teamFin, gm);
    const useAll = v.n < MIN_VENUE;
    out[k] = { venue, fallback: useAll, used: useAll ? all : v, nVenue: v.n, nAll: all.n };
  }
  return out;
}

function matchMinutes(m, S, gm) {
  const teamComp = t => (isLeague(m.comp) ? m.comp : S.domestic.get(t)) || null;
  const refCache = {};
  const ref = (comp, ss) => { const k = comp + ss.join(); return refCache[k] = refCache[k] || leagueAgg(leagueMatches(S.matches, comp, ss).filter(x => gm[x.id]), gm); };
  const side = (team, role) => {
    const comp = teamComp(team);
    if (!comp) return null;
    const t = matchTeam(team, role, comp, m.season, S.teamFin, gm);
    return { comp, ...t, league: { cur: ref(comp, [m.season]), prev: ref(comp, [prevSeason(m.season)]), both: ref(comp, [m.season, prevSeason(m.season)]) } };
  };
  return { labels15: LABELS15, labels10: LABELS10, minVenue: MIN_VENUE, seasons: { cur: m.season, prev: prevSeason(m.season) }, home: side(m.home, 'home'), away: side(m.away, 'away') };
}

function minutesApi(S, comp, season, venue) {
  const gm = (S.goalMin && S.goalMin.matches) || {};
  const rep = (S.goalMin && S.goalMin.report && S.goalMin.report[comp]) || {};
  const t = leagueTable(S.matches, comp, season, venue, S.teamFin, gm);
  return { comp, season, venue, labels15: LABELS15, labels10: LABELS10, coverage: rep[season] || { played: 0, linked: 0, inconsistent: 0, unmatched: 0, badMinute: 0 },
    seasonsAvailable: Object.keys(rep).filter(s => rep[s].linked > 0).sort().reverse(), ...t };
}

module.exports = { build, link, load, parseMinute, bin15, bin10, teamAgg, leagueAgg, teamStats, leagueTable, matchMinutes, minutesApi, sortKey, isLate, isEarly, prevSeason, LABELS15, LABELS10, MIN_VENUE };
