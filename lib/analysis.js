'use strict';
// Analyses dérivées des matchs chargés : mi-temps, stats de championnat, séries, évènements, fiabilité.
const { S } = require('./store');
const { scoreGrid, summarize } = require('./model');
const { isLeague } = require('./comps');
const Ser = require('./series');

const hasHT = m => m.status === 'FINISHED' && m.hthg != null && m.htag != null && m.hg != null;
const pct = (n, d) => (d ? n / d : null);
const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

// ---- Mi-temps ----
// Méthode : λ mi-temps = λ du match x part des buts marqués en 1re mi-temps (domicile / extérieur séparément),
// mesurée sur les matchs de la compétition (ou de toutes les compétitions si < 50 matchs avec données MT).
let memo = { ref: null, map: new Map() };
function htShares(comp) {
  if (memo.ref !== S.matches) memo = { ref: S.matches, map: new Map() };
  if (memo.map.has(comp)) return memo.map.get(comp);
  let ms = S.matches.filter(m => m.comp === comp && hasHT(m)), scope = 'comp';
  if (ms.length < 50) { ms = S.matches.filter(hasHT); scope = 'all'; }
  const sum = (f) => ms.reduce((s, m) => s + f(m), 0);
  const gH = sum(m => m.hg), gA = sum(m => m.ag);
  const r = { n: ms.length, scope, shareH: gH ? sum(m => m.hthg) / gH : 0.44, shareA: gA ? sum(m => m.htag) / gA : 0.44 };
  memo.map.set(comp, r);
  return r;
}

// Version pure : parts de buts MT calculées sur la liste fournie (utilisée par le backtest, sans fuite de données).
function htSharesFrom(list) {
  const ms = list.filter(hasHT);
  if (ms.length < 50) return { n: ms.length, scope: 'comp', shareH: 0.44, shareA: 0.44 };
  const sum = f => ms.reduce((s, m) => s + f(m), 0), gH = sum(m => m.hg), gA = sum(m => m.ag);
  return { n: ms.length, scope: 'comp', shareH: gH ? sum(m => m.hthg) / gH : 0.44, shareA: gA ? sum(m => m.htag) / gA : 0.44 };
}

function htPredict(pred, comp, shares) {
  if (!pred) return null;
  const sh = shares || htShares(comp);
  if (!sh.n) return null;
  const lh = pred.lambdaH * sh.shareH, la = pred.lambdaA * sh.shareA;
  const g = scoreGrid(lh, la), s = summarize(g);
  const f = p => (p > 0 ? 1 / p : null);
  return {
    lambdaH: lh, lambdaA: la, shareH: sh.shareH, shareA: sh.shareA, n: sh.n, scope: sh.scope,
    p1: s.p1, pX: s.pX, p2: s.p2, over05: s.over05, under05: 1 - s.over05, over15: s.over15, likely: s.likely,
    fair: { '1': f(s.p1), 'N': f(s.pX), '2': f(s.p2), 'O0.5': f(s.over05), 'U0.5': f(1 - s.over05) },
  };
}

// ---- Stats de la compétition (saison donnée) ----
function leagueStats(comp, season) {
  const ms = S.matches.filter(m => m.comp === comp && m.season === season && m.status === 'FINISHED' && m.hg != null);
  const ht = ms.filter(hasHT);
  const dist = (list, h, a) => ({ p1: pct(list.filter(m => h(m) > a(m)).length, list.length), pX: pct(list.filter(m => h(m) === a(m)).length, list.length), p2: pct(list.filter(m => h(m) < a(m)).length, list.length) });
  return {
    comp, season, n: ms.length, nHT: ht.length,
    ht: ht.length ? { over05: pct(ht.filter(m => m.hthg + m.htag >= 1).length, ht.length), avgGoals: avg(ht.map(m => m.hthg + m.htag)), ...dist(ht, m => m.hthg, m => m.htag) } : null,
    ft: ms.length ? {
      over05: pct(ms.filter(m => m.hg + m.ag >= 1).length, ms.length), over15: pct(ms.filter(m => m.hg + m.ag >= 2).length, ms.length),
      over25: pct(ms.filter(m => m.hg + m.ag >= 3).length, ms.length), btts: pct(ms.filter(m => m.hg > 0 && m.ag > 0).length, ms.length),
      avgGoals: avg(ms.map(m => m.hg + m.ag)), ...dist(ms, m => m.hg, m => m.ag),
    } : null,
  };
}

// ---- Fiabilité : nombre de matchs analysés (terminés, données chargées) pour chaque équipe ----
const RELIABLE_MIN = 10;
// Seuls la saison du match et la précédente comptent (les archives plus anciennes ne rendent pas une équipe « fiable »).
const prevSeason = s => { const y = +String(s).slice(0, 2); return String((y + 99) % 100).padStart(2, '0') + String(y).padStart(2, '0'); };
function reliability(m) {
  const ok = new Set([m.season, prevSeason(m.season)]);
  const cnt = t => (S.teamFin.get(t) || []).filter(x => ok.has(x.season)).length;
  const nHome = cnt(m.home), nAway = cnt(m.away);
  const n = Math.min(nHome, nAway);
  return { nHome, nAway, n, ok: n >= RELIABLE_MIN };
}

// ---- Séries ----
const EVENTS = {
  ht05: { label: '+0,5 but à la mi-temps', ht: true, f: m => m.hthg + m.htag >= 1 },
  o15: { label: '+1,5 but', f: m => m.hg + m.ag >= 2 },
  o25: { label: '+2,5 buts', f: m => m.hg + m.ag >= 3 },
  btts: { label: 'Les deux marquent', f: m => m.hg > 0 && m.ag > 0 },
};
const teamRes = (m, t) => { const gf = m.home === t ? m.hg : m.ag, ga = m.home === t ? m.ag : m.hg; return gf > ga ? 'V' : gf === ga ? 'N' : 'D'; };
// Nombre de matchs consécutifs (les plus récents) vérifiant f.
function run(list, f) { let n = 0; for (let i = list.length - 1; i >= 0 && f(list[i]); i--) n++; return n; }

// Série d'une définition (lib/series.js) pour chaque équipe du championnat : longueur en cours, triée par l'appelant.
// opts : { serie, venue ('all'|'home'|'away'), min }. Séries « minutes » : saison en cours, matchs avec minutes de buts.
function series(comp, nextOf, opts = {}) {
  const def = Ser.resolve(opts.serie) || Ser.BY_ID.get('win'), venue = Ser.VENUES.includes(opts.venue) ? opts.venue : 'all';
  const min = Math.max(1, +opts.min || 1), ctx = { gm: (S.goalMin && S.goalMin.matches) || {} };
  const rows = [];
  for (const [team, list] of S.teamFin) {
    const c = S.domestic.get(team);
    if (!c || (comp && c !== comp)) continue;
    const leagueList = list.filter(m => isLeague(m.comp));
    if (!leagueList.length) continue;
    const len = Ser.runFor(leagueList, def, team, venue, ctx);
    if (len >= min) rows.push({ team, comp: c, n: leagueList.length, len, next: nextOf(team) });
  }
  rows.sort((a, b) => b.len - a.len || b.n - a.n || a.team.localeCompare(b.team));
  return { def, venue, rows };
}
// Fréquence de base du critère dans un championnat (saison la plus récente jouée), pour situer une série.
function seriesBase(comp, def, venue) {
  const seasons = S.matches.filter(m => m.comp === comp && m.status === 'FINISHED' && m.hg != null).map(m => m.season);
  const season = seasons.sort().pop();
  if (!season) return null;
  return { season, ...Ser.baseFreq(S.matches, comp, season, def, venue, { gm: (S.goalMin && S.goalMin.matches) || {} }) };
}

// ---- Évènements : fréquence dans les matchs à domicile de l'équipe à domicile et à l'extérieur de l'autre (saison du match) ----
function venueFreq(team, venue, season, ev) {
  const e = EVENTS[ev];
  const ms = (S.teamFin.get(team) || []).filter(m => m.season === season && (venue === 'home' ? m.home === team : m.away === team) && (!e.ht || hasHT(m)));
  return { n: ms.length, k: ms.filter(e.f).length };
}
function eventProb(m, ev) {
  const h = venueFreq(m.home, 'home', m.season, ev), a = venueFreq(m.away, 'away', m.season, ev);
  if (!h.n || !a.n) return null;
  const pH = h.k / h.n, pA = a.k / a.n;
  return { prob: (pH + pA) / 2, pHome: pH, pAway: a.n ? pA : null, nHome: h.n, nAway: a.n };
}

module.exports = { hasHT, htShares, htSharesFrom, htPredict, leagueStats, reliability, series, seriesBase, eventProb, EVENTS, RELIABLE_MIN, run };
