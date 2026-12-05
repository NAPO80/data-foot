'use strict';
// Évaluation walk-forward du modèle (aucune donnée du futur) : probabilités 1N2 / +2,5 buts pour chaque match terminé,
// comparées au résultat réel et aux cotes moyennes normalisées. Sert à scripts/evaluate.js et à la page « fiabilité ».
const M = require('./model');
const Elo = require('./elo');
const { History, BT_MIN_PRIOR } = require('./algos');
const { isLeague } = require('./comps');

// Variantes du modèle. `default` = modèle actuellement utilisé par Store.predict.
const VARIANTS = {
  default: {},
  ancien: { prior: 4, totalShrink: 1, totalBias: 1 },   // modèle avant la correction du total de buts
  hl120: { halfLife: 120 }, hl365: { halfLife: 365 }, hl500: { halfLife: 500 },
  dc05: { rho: -0.05 }, dc10: { rho: -0.10 }, dc15: { rho: -0.15 },
  elo03: { eloBeta: 0.0003 }, elo06: { eloBeta: 0.0006 }, elo10: { eloBeta: 0.001 },
};
const DEFAULT_PARAMS = VARIANTS.default;

const norm = (a) => { const s = a.reduce((x, y) => x + y, 0); return a.map(x => x / s); };
const eps = 1e-12;
const logLoss = (p, y) => -Math.log(Math.max(p[y], eps));
const brier = (p, y) => p.reduce((s, x, i) => s + (x - (i === y ? 1 : 0)) ** 2, 0);

/** Cotes moyennes -> probabilités normalisées [1, N, 2] (marge retirée proportionnellement) ou null. */
function implied(m) {
  const o = m.odds; if (!o || !o.h || !o.d || !o.a) return null;
  return norm([1 / o.h, 1 / o.d, 1 / o.a]);
}
function impliedOU(m) {
  const o = m.odds; if (!o || !o.o || !o.u) return null;
  return norm([1 / o.o, 1 / o.u])[0];
}

/**
 * Prédictions walk-forward pour les variantes demandées.
 * opts : { seasons: [..] (défaut : 2 dernières saisons), variants: [noms], minPrior, from: 'AAAA-MM-JJ' (ne garde que les matchs à partir de cette date ;
 * l'historique utilisé pour prédire reste celui d'AVANT chaque match) }
 * Retourne [{ id, comp, season, date, y, over, mkt, mktOver, p: { variante: {p1,pX,p2,over25} } }]
 */
function walkForward(matches, opts = {}) {
  const h = new History(matches);
  const league = matches.filter(m => m.status === 'FINISHED' && m.hg != null && isLeague(m.comp));
  const allSeasons = [...new Set(league.map(m => m.season))].sort();
  const seasons = opts.seasons || allSeasons.slice(-2);
  const names = opts.variants || ['default'];
  const minPrior = opts.minPrior == null ? BT_MIN_PRIOR : opts.minPrior;
  const elo = Elo.run(matches).pre;
  const models = new Map();
  const model = (comp, date, v) => {
    const key = `${comp}|${date}|${v.halfLife || 0}|${v.prior || ''}`;
    if (!models.has(key)) models.set(key, M.leagueModel(h.comp(comp, date), comp, Date.parse(date), { halfLife: v.halfLife, prior: v.prior }));
    return models.get(key);
  };
  const out = [];
  for (const m of league) {
    if (!seasons.includes(m.season) || (opts.from && m.date < opts.from)) continue;
    if (h.comp(m.comp, m.date).length < minPrior) continue;
    const p = {};
    for (const name of names) {
      const v = VARIANTS[name] || {};
      const pr = M.predict(m, {
        league: c => model(c, m.date, v), isLeague, domestic: () => null, elo: () => null, mu: null,
        rho: v.rho || 0, totalShrink: v.totalShrink, totalBias: v.totalBias, eloBeta: v.eloBeta || 0, eloDiff: x => { const e = elo.get(x.id); return e ? e[0] - e[1] : null; },
      });
      if (!pr) { p[name] = null; continue; }
      p[name] = { p1: pr.p1, pX: pr.pX, p2: pr.p2, over25: pr.over25 };
    }
    if (names.some(n => !p[n])) continue;
    out.push({ id: m.id, comp: m.comp, season: m.season, date: m.date, y: m.hg > m.ag ? 0 : m.hg === m.ag ? 1 : 2, over: m.hg + m.ag >= 3,
      mkt: implied(m), mktOver: impliedOU(m), odds: m.odds || null, closing: m.closing || null, p });
  }
  return out;
}

const vec = q => [q.p1, q.pX, q.p2];
/** Log-loss et Brier moyens d'un jeu de lignes ; source : nom de variante ou 'mkt'. */
function score(rows, source) {
  let ll = 0, br = 0, n = 0;
  for (const r of rows) {
    const p = source === 'mkt' ? r.mkt : vec(r.p[source]);
    if (!p) continue;
    ll += logLoss(p, r.y); br += brier(p, r.y); n++;
  }
  return { n, logLoss: n ? ll / n : null, brier: n ? br / n : null };
}

/** Tranches de 10 % : proba annoncée moyenne vs fréquence réelle. points = [{p, hit}] */
function calibrationBins(points, width = 0.1) {
  const nb = Math.round(1 / width), bins = Array.from({ length: nb }, (_, i) => ({ from: i * width, to: (i + 1) * width, n: 0, sumP: 0, hits: 0 }));
  for (const { p, hit } of points) { const b = bins[Math.min(nb - 1, Math.floor(p / width))]; b.n++; b.sumP += p; b.hits += hit ? 1 : 0; }
  return bins.filter(b => b.n).map(b => ({ from: b.from, to: b.to, n: b.n, avgP: b.sumP / b.n, freq: b.hits / b.n }));
}

module.exports = { VARIANTS, DEFAULT_PARAMS, walkForward, score, calibrationBins, implied, logLoss, brier };
