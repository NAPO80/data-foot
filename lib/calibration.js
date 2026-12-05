'use strict';
// Page « Le modèle a-t-il raison ? » : calibration, comparaison aux cotes, ROI des value bets passés (tout en walk-forward).
const E = require('./evaluation');
const M = require('./model');
const { clvOf } = require('./betstats');
const { COMPS } = require('./comps');
const { readJson, writeJson } = require('./util');

const THRESHOLDS = [0.03, 0.05, 0.10];
const wins = { '1': r => r.y === 0, N: r => r.y === 1, '2': r => r.y === 2, 'O2.5': r => r.over, 'U2.5': r => !r.over };
const bll = (p, hit) => -Math.log(Math.max(hit ? p : 1 - p, 1e-12)), bbr = (p, hit) => (p - (hit ? 1 : 0)) ** 2;

function metrics(rows) {
  const m = E.score(rows, 'default'), k = E.score(rows.filter(r => r.mkt), 'mkt'), same = E.score(rows.filter(r => r.mkt), 'default');
  const ou = rows.filter(r => r.mktOver != null);
  const ouM = ou.length ? { logLoss: ou.reduce((s, r) => s + bll(r.p.default.over25, r.over), 0) / ou.length, brier: ou.reduce((s, r) => s + bbr(r.p.default.over25, r.over), 0) / ou.length } : null;
  const ouK = ou.length ? { logLoss: ou.reduce((s, r) => s + bll(r.mktOver, r.over), 0) / ou.length, brier: ou.reduce((s, r) => s + bbr(r.mktOver, r.over), 0) / ou.length } : null;
  return { n: rows.length, nOdds: k.n, model: same, market: k, modelAll: m, nOU: ou.length, ouModel: ouM, ouMarket: ouK };
}

function valueRoi(rows, min) {
  let n = 0, won = 0, profit = 0, clvN = 0, clvSum = 0;   // CLV : cote du modèle / cote de clôture juste - 1 (clôture connue seulement)
  for (const r of rows) {
    if (!r.odds) continue;
    const q = r.p.default;
    for (const v of M.valueBets({ p1: q.p1, pX: q.pX, p2: q.p2, over25: q.over25, under25: 1 - q.over25 }, r.odds)) {
      if (v.edge < min) continue;
      n++; const w = wins[v.market](r); if (w) { won++; profit += v.odd - 1; } else profit -= 1;
      const c = clvOf(v.odd, r.closing, v.market); if (c != null) { clvN++; clvSum += c; }
    }
  }
  return { min, n, won, profit, roi: n ? profit / n : null, clv: clvN ? clvSum / clvN : null, clvN };
}

/** Moyenne pondérée de |fréquence - proba annoncée| (en points de proba). */
function meanGap(bins) { const n = bins.reduce((s, b) => s + b.n, 0); return n ? bins.reduce((s, b) => s + b.n * Math.abs(b.freq - b.avgP), 0) / n : null; }

function conclusion(c) {
  const out = [], g = c.compare.global, pc = x => (x * 100).toFixed(1).replace('.', ',') + ' %';
  if (g.market.logLoss != null) {
    const d = g.model.logLoss - g.market.logLoss;
    const ll = `log-loss ${g.model.logLoss.toFixed(3)} contre ${g.market.logLoss.toFixed(3)} pour les cotes, sur ${g.nOdds} matchs`;
    if (d > 0.01) out.push(`Le modèle est moins précis que les cotes des bookmakers (${ll}) : à utiliser comme second avis, pas comme source unique.`);
    else if (d < -0.01) out.push(`Le modèle est plus précis que les cotes sur cet échantillon (${ll}) : résultat à confirmer sur la durée.`);
    else out.push(`Le modèle est à peu près au niveau des cotes (${ll}).`);
  }
  const o = g.ouModel && g.ouMarket && g.ouModel.logLoss - g.ouMarket.logLoss;
  if (o > 0.01) out.push(`Sur plus/moins de 2,5 buts, il est aussi moins précis que les cotes (log-loss ${g.ouModel.logLoss.toFixed(3)} contre ${g.ouMarket.logLoss.toFixed(3)}).`);
  const gap = meanGap(c.calibration.x12);
  if (gap != null) out.push(gap <= 0.03 ? `Les probabilités annoncées sont globalement bien calibrées (écart moyen ${(gap * 100).toFixed(1).replace('.', ',')} points).` : `Les probabilités annoncées s'écartent de la réalité (écart moyen ${(gap * 100).toFixed(1).replace('.', ',')} points) : méfiance.`);
  const v = c.value.find(x => x.min === 0.05);
  if (v && v.n >= 30) {
    if (v.roi < 0) out.push(`Les value bets passés (marge ≥ 5 %) auraient perdu ${pc(-v.roi)} de leur mise (${v.n} paris) : une « marge » du modèle ne prouve pas une vraie value.`);
    else out.push(`Les value bets passés (marge ≥ 5 %) auraient rapporté ${pc(v.roi)} (${v.n} paris), mais l'échantillon reste trop petit pour conclure.`);
  } else out.push('Pas assez de value bets passés pour juger leur rentabilité.');
  return out.join(' ');
}

function compute(matches) {
  const seasons = [...new Set(matches.filter(m => m.status === 'FINISHED' && COMPS[m.comp] && COMPS[m.comp].league).map(m => m.season))].sort();
  const rows = E.walkForward(matches, { seasons, variants: ['default'] });
  const pts = (f) => rows.map(f);
  const x12 = [], one = [], draw = [], two = [];
  for (const r of rows) {
    const q = r.p.default;
    x12.push({ p: q.p1, hit: r.y === 0 }, { p: q.pX, hit: r.y === 1 }, { p: q.p2, hit: r.y === 2 });
    one.push({ p: q.p1, hit: r.y === 0 }); draw.push({ p: q.pX, hit: r.y === 1 }); two.push({ p: q.p2, hit: r.y === 2 });
  }
  const comps = [...new Set(rows.map(r => r.comp))].sort();
  const c = {
    n: rows.length, seasons, sig: signature(matches), at: new Date().toISOString(),
    calibration: { x12: E.calibrationBins(x12), '1': E.calibrationBins(one), N: E.calibrationBins(draw), '2': E.calibrationBins(two), over25: E.calibrationBins(pts(r => ({ p: r.p.default.over25, hit: r.over }))) },
    compare: { global: metrics(rows), byComp: comps.map(code => ({ comp: code, name: COMPS[code].name, ...metrics(rows.filter(r => r.comp === code)) })) },
    value: THRESHOLDS.map(t => valueRoi(rows, t)),
  };
  c.conclusion = rows.length ? conclusion(c) : 'Pas assez de matchs terminés pour évaluer le modèle.';
  return c;
}

const signature = ms => { const f = ms.filter(m => m.status === 'FINISHED'); return `v2|${f.length}|${f.reduce((d, m) => (m.date > d ? m.date : d), '')}`; };

let memo = null;
/** Résultat mis en cache : mémoire (même tableau de matchs) puis data/calibration.json (même signature), sinon recalcul. */
function get(matches) {
  if (memo && memo.ref === matches) return memo.value;
  let v = readJson('calibration.json', null);
  if (!v || v.sig !== signature(matches)) { v = compute(matches); try { writeJson('calibration.json', v); } catch { /* sans gravité */ } }
  memo = { ref: matches, value: v };
  return v;
}
function refresh(matches) { const v = compute(matches); writeJson('calibration.json', v); memo = null; return v; }

module.exports = { compute, get, refresh, conclusion, meanGap, valueRoi };
