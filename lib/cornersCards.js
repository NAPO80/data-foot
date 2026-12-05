'use strict';
// Corners, cartons jaunes et tirs cadrés attendus (moyennes pour/contre à domicile ou à l'extérieur), probas +/- via Poisson.
const MIN_N = 6;
const LINES = { corners: [8.5, 9.5, 10.5], yellow: [3.5, 4.5] };

function poissonCdf(k, l) { let p = Math.exp(-l), s = p; for (let i = 1; i <= k; i++) { p *= l / i; s += p; } return Math.min(s, 1); }
/** P(X > line) pour une ligne en .5 */
const overProb = (line, mean) => 1 - poissonCdf(Math.floor(line), mean);

const STATS = { corners: m => [m.hc, m.ac], yellow: m => [m.hy, m.ay], sot: m => [m.hst, m.ast] };

/** Matchs de `team` à domicile (ou à l'extérieur) avec la stat : saison du match, complétée par la précédente si < MIN_N. */
function venueSample(fin, team, home, season, date, stat) {
  const ok = fin.filter(m => (home ? m.home === team : m.away === team) && m.date < date && STATS[stat](m).every(x => x != null));
  const cur = ok.filter(m => m.season === season);
  if (cur.length >= MIN_N) return cur;
  const prev = ok.filter(m => m.season < season).map(m => m.season).sort().pop();
  return cur.concat(ok.filter(m => m.season === prev));
}
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;

function side(stat, m, fin) {
  const hS = venueSample(fin(m.home), m.home, true, m.season, m.date, stat), aS = venueSample(fin(m.away), m.away, false, m.season, m.date, stat);
  if (hS.length < MIN_N || aS.length < MIN_N) return null;
  const f = STATS[stat];
  const hFor = mean(hS.map(x => f(x)[0])), hAg = mean(hS.map(x => f(x)[1])), aFor = mean(aS.map(x => f(x)[1])), aAg = mean(aS.map(x => f(x)[0]));
  const home = (hFor + aAg) / 2, away = (aFor + hAg) / 2;
  const out = { home, away, total: home + away, homeFor: hFor, homeAgainst: hAg, awayFor: aFor, awayAgainst: aAg, nHome: hS.length, nAway: aS.length };
  if (LINES[stat]) out.lines = LINES[stat].map(line => { const o = overProb(line, out.total); return { line, over: o, under: 1 - o, fairOver: 1 / o, fairUnder: 1 / (1 - o) }; });
  return out;
}

/** fin(team) -> matchs terminés de l'équipe. Retourne null si ni corners ni cartons ne sont calculables. */
function cornersCards(m, fin) {
  const r = { corners: side('corners', m, fin), yellow: side('yellow', m, fin), sot: side('sot', m, fin) };
  return r.corners || r.yellow || r.sot ? r : null;
}

module.exports = { cornersCards, overProb, poissonCdf, MIN_N, LINES };
