'use strict';
// Algorithmes : règles de pari personnelles (conditions combinées en ET), correspondances à venir, backtest walk-forward, suivi réel.
//
// ANTI-FUITE (walk-forward) : toute valeur utilisée pour un match du passé (modèle de Poisson, parts MT, séries, fréquences
// « Évènements », profilage de cotes, classement, fiabilité) est calculée UNIQUEMENT avec les matchs terminés dont la date
// est STRICTEMENT antérieure à celle du match (History). Ni son propre résultat ni ceux du même jour ne sont utilisés.
// Le modèle est reconstruit une fois par (championnat, date), avec la pondération de récence calculée à cette date.
const crypto = require('crypto');
const { readJson, writeJson } = require('./util');
const M = require('./model');
const An = require('./analysis');
const OP = require('./oddsprofile');
const { isLeague } = require('./comps');
const Ser = require('./series');
const Store = require('./store');
const Ctx = require('./context');

const MARKETS = {
  '1': 'Victoire domicile (1)', N: 'Match nul (N)', '2': 'Victoire extérieur (2)', 'O1.5': 'Plus de 1,5 but', 'O2.5': 'Plus de 2,5 buts',
  'U2.5': 'Moins de 2,5 buts', BTTS: 'Les deux marquent (oui)', HT05: '+0,5 but à la mi-temps',
};
const FIELDS = {
  prob: 'Proba du modèle', odd: 'Cote (moyenne marché)', edge: 'Marge modèle vs cote', evprob: 'Proba empirique (Évènements)',
  histroi: 'ROI historique (cotes similaires, même championnat ±7 %)', histn: 'Matchs du profilage de cotes (n min.)',
  ppgGap: 'Écart de points par match (dom. - ext.)', rankGap: 'Écart de classement (ext. - dom., positif = dom. mieux classé)', series: 'Série',
  restHome: 'Jours de repos du domicile (depuis son dernier match)', restAway: 'Jours de repos de l\'extérieur (depuis son dernier match)',
  enjeuHome: 'Enjeu du domicile (0 = plus rien à jouer, 1 = ventre mou, 2 = course au titre / Europe / montée / maintien)', enjeuAway: 'Enjeu de l\'extérieur (0 = plus rien à jouer, 1 = ventre mou, 2 = titre / Europe / montée / maintien)',
};
const SERIES = Object.fromEntries(Ser.DEFS.map(d => [d.id, `${Ser.GROUPS.find(g => g[0] === d.group)[1]} : ${d.label}${d.current ? ' (saison en cours)' : ''}`]));
const LEGACY = Object.fromEntries(Object.entries(Ser.LEGACY).map(([k, v]) => [k, v[0]])); // anciennes clés d'algorithmes enregistrés -> série actuelle
const VENUES = ['all', 'home', 'away'];
const OPS = ['>=', '<=', 'between'];
const BT_MIN_PRIOR = 60;   // backtest : au moins 60 matchs du championnat avant le match (sinon pas de modèle fiable)
const MIN_EVENT_N = 5;
const FAR = '9999-12-31';

// ---------- Historique (walk-forward) ----------
class History {
  constructor(matches) {
    this.byComp = new Map(); this.byTeam = new Map(); this.cache = new Map();
    const fin = matches.filter(m => m.status === 'FINISHED' && m.hg != null && m.ag != null)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.ko || 0) - (b.ko || 0)));
    const add = (map, k, m) => { if (!map.has(k)) map.set(k, []); map.get(k).push(m); };
    for (const m of fin) { add(this.byComp, m.comp, m); add(this.byTeam, m.home, m); add(this.byTeam, m.away, m); }
  }
  static cut(list, date) { let lo = 0, hi = list.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].date < date) lo = mid + 1; else hi = mid; } return lo; }
  memo(key, fn) { if (!this.cache.has(key)) this.cache.set(key, fn()); return this.cache.get(key); }
  comp(comp, date) { return this.memo(`c|${comp}|${date}`, () => { const l = this.byComp.get(comp) || []; return l.slice(0, History.cut(l, date)); }); }
  team(team, date) { const l = this.byTeam.get(team) || []; return l.slice(0, History.cut(l, date)); }
  model(comp, at) { return this.memo(`m|${comp}|${at.date}`, () => M.leagueModel(this.comp(comp, at.date), comp, at.asOf)); }
  shares(comp, at) { return this.memo(`h|${comp}|${at.date}`, () => An.htSharesFrom(this.comp(comp, at.date))); }
  table(comp, season, at) { // classement avec les matchs antérieurs de la saison
    return this.memo(`t|${comp}|${season}|${at.date}`, () => {
      const T = new Map(), row = n => T.get(n) || T.set(n, { team: n, p: 0, pts: 0, gd: 0, gf: 0 }).get(n);
      for (const m of this.comp(comp, at.date)) if (m.season === season) {
        const h = row(m.home), a = row(m.away);
        h.p++; a.p++; h.gf += m.hg; a.gf += m.ag; h.gd += m.hg - m.ag; a.gd += m.ag - m.hg;
        if (m.hg > m.ag) h.pts += 3; else if (m.hg < m.ag) a.pts += 3; else { h.pts++; a.pts++; }
      }
      const rows = [...T.values()].sort((a, b) => b.pts - a.pts || b.gd - a.gd || b.gf - a.gf);
      rows.forEach((r, i) => { r.rank = i + 1; });
      return new Map(rows.map(r => [r.team, r]));
    });
  }
}

// ---------- Marchés ----------
const total = m => m.hg + m.ag;
function won(m, market) {
  switch (market) {
    case '1': return m.hg > m.ag; case 'N': return m.hg === m.ag; case '2': return m.hg < m.ag;
    case 'O1.5': return total(m) >= 2; case 'O2.5': return total(m) >= 3; case 'U2.5': return total(m) <= 2;
    case 'BTTS': return m.hg > 0 && m.ag > 0;
    case 'HT05': return An.hasHT(m) ? m.hthg + m.htag >= 1 : null;
    default: return null;
  }
}
function oddFor(m, market) { const o = m.odds || {}; return ({ '1': o.h, N: o.d, '2': o.a, 'O2.5': o.o, 'U2.5': o.u })[market] || null; }
const EVENT_OF = { 'O1.5': 'o15', 'O2.5': 'o25', 'U2.5': 'o25', BTTS: 'btts', HT05: 'ht05' };

function probOf(pred, market, htPred) {
  if (!pred) return null;
  switch (market) {
    case '1': return pred.p1; case 'N': return pred.pX; case '2': return pred.p2;
    case 'O1.5': return pred.over15; case 'O2.5': return pred.over25; case 'U2.5': return pred.under25; case 'BTTS': return pred.btts;
    case 'HT05': return htPred ? htPred.over05 : null;
    default: return null;
  }
}

// ---------- Évaluation d'un match ----------
function testCond(c, v) {
  if (v == null || !Number.isFinite(v)) return false;
  return c.op === '>=' ? v >= c.a : c.op === '<=' ? v <= c.a : v >= c.a && v <= c.b;
}
const teamLeague = list => list.filter(m => isLeague(m.comp));
function seriesValue(h, team, at, key, venue) {
  const l = teamLeague(h.team(team, at.date)), def = Ser.resolve(key);
  if (!l.length || !def) return null;
  return Ser.runFor(l, def, team, venue || 'all', { gm: Store.S.goalMin ? Store.S.goalMin.matches : {} });
}
function eventFreq(h, m, ev, at) {
  const e = An.EVENTS[ev];
  const one = (team, venue) => h.team(team, at.date).filter(x => x.season === m.season && (venue === 'home' ? x.home === team : x.away === team) && (!e.ht || An.hasHT(x)));
  const a = one(m.home, 'home'), b = one(m.away, 'away');
  if (a.length < MIN_EVENT_N || b.length < MIN_EVENT_N) return null;
  return (a.filter(e.f).length / a.length + b.filter(e.f).length / b.length) / 2;
}

/** at = {date, asOf} : seules les données strictement antérieures à at.date sont utilisées. */
function evaluate(h, m, algo, at) {
  const memo = {};
  const lazy = (k, fn) => (k in memo ? memo[k] : (memo[k] = fn()));
  const pred = () => lazy('pred', () => M.predict(m, { league: c => h.model(c, at), isLeague, domestic: () => null, elo: () => null, mu: null }));
  const prob = () => lazy('prob', () => { const p = pred(); return probOf(p, algo.market, algo.market === 'HT05' && p ? An.htPredict(p, m.comp, h.shares(m.comp, at)) : null); });
  const odd = () => oddFor(m, algo.market);
  const prof = () => lazy('prof', () => {
    if (!m.odds || !m.odds.h || !m.odds.a) return null;
    const sample = OP.similar(h.comp(m.comp, at.date).filter(x => x.odds), m.odds, 0.07, { comp: m.comp, excludeId: m.id });
    return { n: sample.length, o: OP.analyse(sample).outcomes[algo.market] || null };
  });
  const rel = () => lazy('rel', () => Math.min(h.team(m.home, at.date).length, h.team(m.away, at.date).length));
  const gap = () => lazy('gap', () => {
    const t = h.table(m.comp, m.season, at), a = t.get(m.home), b = t.get(m.away);
    return a && b && a.p >= 5 && b.p >= 5 ? { ppg: a.pts / a.p - b.pts / b.p, rank: b.rank - a.rank } : null;
  });
  // Repos et enjeu : uniquement les matchs et le classement STRICTEMENT antérieurs au match (aucune donnée du futur).
  const restOf = team => lazy('rest|' + team, () => Ctx.restInfo(h.team(team, at.date), m.date).days);
  const enjeuOf = team => lazy('enj|' + team, () => {
    const t = h.table(m.comp, m.season, at), me = t.get(team);
    if (!me || me.p < 5) return null;
    const e = Ctx.enjeu([...t.values()], team, m.comp, m.season);
    return e ? e.score : null;
  });
  const value = c => {
    switch (c.field) {
      case 'restHome': return restOf(m.home);
      case 'restAway': return restOf(m.away);
      case 'enjeuHome': return enjeuOf(m.home);
      case 'enjeuAway': return enjeuOf(m.away);
      case 'prob': return prob();
      case 'odd': return odd();
      case 'edge': return prob() != null && odd() ? prob() * odd() - 1 : null;
      case 'evprob': { const ev = EVENT_OF[algo.market]; if (!ev) return null; const f = eventFreq(h, m, ev, at); return f == null ? null : algo.market === 'U2.5' ? 1 - f : f; }
      case 'histroi': { const p = prof(); return p && p.o ? p.o.roi : null; }
      case 'histn': { const p = prof(); return p && p.o ? p.o.n : null; }
      case 'ppgGap': return gap() ? gap().ppg : null;
      case 'rankGap': return gap() ? gap().rank : null;
      case 'series': return seriesValue(h, c.side === 'away' ? m.away : m.home, at, c.serie, c.venue);
      default: return null;
    }
  };
  let ok = true;
  const values = (algo.conditions || []).map(c => { const v = value(c); const pass = testCond(c, v); if (!pass) ok = false; return { ...c, value: v, pass }; });
  const reliableN = rel(), reliable = reliableN >= An.RELIABLE_MIN;
  if (algo.reliable && !reliable) ok = false;
  const p = prob(), o = odd();
  return { ok, values, reliable, reliableN, prob: p, odd: o, fair: p ? 1 / p : null, edge: p != null && o ? p * o - 1 : null };
}

// ---------- Correspondances à venir ----------
let liveHist = { ref: null, h: null };
function liveHistory(matches) { if (liveHist.ref !== matches) liveHist = { ref: matches, h: new History(matches) }; return liveHist.h; }

function matchesFor(algo, allMatches, upcoming) {
  const h = liveHistory(allMatches), at = { date: FAR, asOf: Date.now() };
  const out = [];
  for (const m of upcoming) {
    if (!isLeague(m.comp) || (algo.comps.length && !algo.comps.includes(m.comp))) continue;
    const ev = evaluate(h, m, algo, at);
    if (ev.ok) out.push({ id: m.id, comp: m.comp, date: m.date, time: m.time || null, home: m.home, away: m.away, ...ev });
  }
  return out.sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
}

// ---------- Backtest ----------
function maxDrawdown(profits) {
  let cum = 0, peak = 0, dd = 0;
  for (const p of profits) { cum += p; if (cum > peak) peak = cum; if (peak - cum > dd) dd = peak - cum; }
  return dd;
}
function aggregate(bets) {
  const n = bets.length, wins = bets.filter(b => b.win).length, withOdds = n > 0 && bets.every(b => b.odd);
  const r = { n, won: wins, hitRate: n ? wins / n : null, hasOdds: withOdds, avgProb: n ? bets.reduce((s, b) => s + (b.prob || 0), 0) / n : null };
  if (withOdds) {
    const pr = bets.map(b => (b.win ? b.odd - 1 : -1)), sum = pr.reduce((s, x) => s + x, 0), roi = sum / n;
    const sd = n > 1 ? Math.sqrt(pr.reduce((s, x) => s + (x - roi) ** 2, 0) / (n - 1)) : null, se = sd == null ? null : sd / Math.sqrt(n);
    Object.assign(r, { profit: sum, roi, roiSe: se, roiCi: se == null ? null : [roi - 1.96 * se, roi + 1.96 * se], maxDrawdown: maxDrawdown(pr) });
  }
  return r;
}
function summarizeBets(bets) {
  bets = bets.slice().sort((a, b) => a.date.localeCompare(b.date));
  const r = aggregate(bets);
  let cum = 0;
  r.curve = r.hasOdds ? bets.map((b, i) => ({ i, date: b.date, cum: (cum += b.win ? b.odd - 1 : -1) })) : [];
  const group = key => { const g = {}; for (const b of bets) (g[key(b)] = g[key(b)] || []).push(b); return Object.entries(g).sort().map(([k, l]) => ({ key: k, ...aggregate(l) })); };
  r.byComp = group(b => b.comp); r.byMonth = group(b => b.date.slice(0, 7));
  return r;
}

function backtest(algo, allMatches) {
  const h = new History(allMatches);
  const cand = allMatches.filter(m => m.status === 'FINISHED' && m.hg != null && isLeague(m.comp) && m.odds && m.odds.h && m.odds.d && m.odds.a
    && (!algo.comps.length || algo.comps.includes(m.comp))).sort((a, b) => a.date.localeCompare(b.date));
  const bets = [];
  for (const m of cand) {
    if (h.comp(m.comp, m.date).length < BT_MIN_PRIOR) continue;
    const ev = evaluate(h, m, algo, { date: m.date, asOf: Date.parse(m.date) });
    if (!ev.ok) continue;
    const w = won(m, algo.market);
    if (w == null) continue;
    bets.push({ id: m.id, date: m.date, comp: m.comp, home: m.home, away: m.away, hg: m.hg, ag: m.ag, odd: ev.odd, prob: ev.prob, win: w });
  }
  return { considered: cand.length, ...summarizeBets(bets), bets: bets.slice().reverse().slice(0, 300) };
}

const btCache = new Map();
const dataVersion = ms => `${ms.length}:${ms.filter(m => m.status === 'FINISHED').length}:${ms.length ? ms[ms.length - 1].id : ''}`;
const ruleVersion = a => crypto.createHash('sha1').update(JSON.stringify([a.market, a.comps, a.conditions, !!a.reliable])).digest('hex').slice(0, 12);
function cachedBacktest(algo, allMatches) {
  const key = ruleVersion(algo) + '|' + dataVersion(allMatches);
  if (!btCache.has(key)) { if (btCache.size > 50) btCache.clear(); btCache.set(key, { at: new Date().toISOString(), ...backtest(algo, allMatches) }); }
  return btCache.get(key);
}

// ---------- Stockage, CRUD ----------
const FILE = 'algos.json';
const cond = (field, op, a, b, extra) => ({ field, op, a, ...(b !== undefined ? { b } : {}), ...(extra || {}) });
function examples() {
  const mk = (name, market, reliable, conditions) => ({ id: crypto.randomUUID(), name, active: false, market, comps: [], reliable, conditions, example: true, createdAt: new Date().toISOString() });
  return [
    mk('Favori domicile fiable', '1', true, [cond('prob', '>=', 0.55), cond('odd', 'between', 1.4, 2.5), cond('edge', '>=', 0.02)]),
    mk('+2,5 buts profil offensif', 'O2.5', true, [cond('evprob', '>=', 0.6), cond('prob', '>=', 0.55), cond('edge', '>=', 0)]),
    mk('BTTS', 'BTTS', true, [cond('prob', '>=', 0.58), cond('evprob', '>=', 0.6)]),
  ];
}
function readDb() {
  let d = readJson(FILE, null);
  if (!d || !Array.isArray(d.algos)) { d = { algos: examples(), tracking: [] }; writeJson(FILE, d); }
  if (!Array.isArray(d.tracking)) d.tracking = [];
  return d;
}
const num = v => { const n = Number(v); if (!Number.isFinite(n)) throw new Error('Valeur numérique invalide'); return n; };
function clean(body) {
  const name = String(body.name || '').trim().slice(0, 60);
  if (!name) throw new Error('Nom requis');
  if (!MARKETS[body.market]) throw new Error('Marché invalide');
  const comps = Array.isArray(body.comps) ? body.comps.map(String) : [];
  if (comps.some(c => !isLeague(c))) throw new Error('Championnat invalide');
  const raw = Array.isArray(body.conditions) ? body.conditions : [];
  if (raw.length > 12) throw new Error('12 conditions maximum');
  const conditions = raw.map(c => {
    if (!FIELDS[c.field]) throw new Error('Condition invalide');
    if (!OPS.includes(c.op)) throw new Error('Opérateur invalide');
    const o = { field: c.field, op: c.op, a: num(c.a) };
    if (c.op === 'between') { o.b = num(c.b); if (o.b < o.a) [o.a, o.b] = [o.b, o.a]; }
    if (c.field === 'series') {
      if (!Ser.resolve(c.serie)) throw new Error('Série invalide');
      o.serie = c.serie; o.side = c.side === 'away' ? 'away' : 'home'; o.venue = VENUES.includes(c.venue) ? c.venue : 'all';
    }
    return o;
  });
  return { name, market: body.market, comps: [...new Set(comps)], reliable: !!body.reliable, active: !!body.active, conditions };
}
function listAlgos() { return readDb().algos; }
function getAlgo(id) { const a = readDb().algos.find(x => x.id === id); if (!a) throw new Error('Algorithme introuvable'); return a; }
function saveAlgo(body) {
  const d = readDb(), data = clean(body);
  if (body.id) {
    const a = d.algos.find(x => x.id === body.id); if (!a) throw new Error('Algorithme introuvable');
    Object.assign(a, data, { updatedAt: new Date().toISOString() }); writeJson(FILE, d); return a;
  }
  if (d.algos.length >= 50) throw new Error('50 algorithmes maximum');
  const a = { id: crypto.randomUUID(), ...data, createdAt: new Date().toISOString() };
  d.algos.push(a); writeJson(FILE, d); return a;
}
function setActive(id, active) { const d = readDb(), a = d.algos.find(x => x.id === id); if (!a) throw new Error('Algorithme introuvable'); a.active = !!active; writeJson(FILE, d); return a; }
function deleteAlgo(id) {
  const d = readDb(); if (!d.algos.some(x => x.id === id)) throw new Error('Algorithme introuvable');
  d.algos = d.algos.filter(x => x.id !== id); d.tracking = d.tracking.filter(t => t.algoId !== id); writeJson(FILE, d);
}

// ---------- Suivi réel ----------
// Enregistre (une seule fois par algorithme et par match) les correspondances détectées. Retourne le nombre de nouveaux snapshots.
function snapshot(algo, rows) {
  const d = readDb(); let added = 0;
  for (const r of rows) {
    if (d.tracking.some(t => t.algoId === algo.id && t.matchId === r.id)) continue;
    d.tracking.push({ id: crypto.randomUUID(), algoId: algo.id, matchId: r.id, comp: r.comp, date: r.date, home: r.home, away: r.away, market: algo.market,
      odd: r.odd, prob: r.prob, fair: r.fair, detectedAt: new Date().toISOString(), status: 'pending' });
    added++;
  }
  if (added) writeJson(FILE, d);
  return added;
}
// Règle les paris suivis : gagné/perdu quand le match est terminé ; remboursé si le match a disparu des données depuis plus de 7 jours.
function settleEntries(entries, byId, today) {
  let changed = 0;
  for (const t of entries) {
    if (t.status !== 'pending') continue;
    const m = byId.get(t.matchId);
    if (m && m.status === 'FINISHED' && m.hg != null) {
      const w = won(m, t.market);
      if (w != null) { t.status = w ? 'won' : 'lost'; t.score = `${m.hg}-${m.ag}`; t.settledAt = new Date().toISOString(); changed++; }
    } else if (!m || m.status === 'CANCELLED') {
      if (today >= new Date(Date.parse(t.date) + 7 * 86400000).toISOString().slice(0, 10)) { t.status = 'void'; t.settledAt = new Date().toISOString(); changed++; }
    }
  }
  return changed;
}
function settleAll(byId, today) {
  const d = readDb(), c = settleEntries(d.tracking, byId, today);
  if (c) writeJson(FILE, d);
  return c;
}
function trackingStats(entries) {
  const settled = entries.filter(t => t.status === 'won' || t.status === 'lost'), w = settled.filter(t => t.status === 'won').length;
  const withOdd = settled.filter(t => t.odd);
  const pr = withOdd.map(t => (t.status === 'won' ? t.odd - 1 : -1)), sum = pr.reduce((s, x) => s + x, 0), roi = pr.length ? sum / pr.length : null;
  const sd = pr.length > 1 ? Math.sqrt(pr.reduce((s, x) => s + (x - roi) ** 2, 0) / (pr.length - 1)) : null;
  return {
    total: entries.length, pending: entries.filter(t => t.status === 'pending').length, void: entries.filter(t => t.status === 'void').length,
    settled: settled.length, won: w, hitRate: settled.length ? w / settled.length : null,
    nOdds: pr.length, profit: pr.length ? sum : null, roi, roiCi: sd == null ? null : [roi - 1.96 * sd / Math.sqrt(pr.length), roi + 1.96 * sd / Math.sqrt(pr.length)],
  };
}
function tracking(algoId) {
  const entries = readDb().tracking.filter(t => t.algoId === algoId).sort((a, b) => b.detectedAt.localeCompare(a.detectedAt));
  return { stats: trackingStats(entries), entries: entries.slice(0, 300) };
}

module.exports = { History, evaluate, matchesFor, backtest, cachedBacktest, summarizeBets, maxDrawdown, aggregate, testCond, won, oddFor, clean,
  listAlgos, getAlgo, saveAlgo, setActive, deleteAlgo, snapshot, settleEntries, settleAll, trackingStats, tracking, examples,
  MARKETS, FIELDS, SERIES, LEGACY, OPS, BT_MIN_PRIOR };
