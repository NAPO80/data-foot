'use strict';
// Profilage de cotes : retrouve les matchs terminés dont les cotes (moyennes) étaient proches et compare
// proba implicite, fréquence réelle et ROI historique. Descriptif : un ROI passé positif ne garantit rien.
const { S } = require('./store');

const MARKETS = ['1', 'N', '2', 'O2.5', 'U2.5'];
const MIN_SAMPLE = 30;
const close = (a, b, tol) => a != null && b != null && Math.abs(a / b - 1) <= tol;

// Matchs terminés avec cotes 1N2 complètes, similaires à `odds` (cote dom. ET ext. à ±tol).
function similar(matches, odds, tol, { comp = null, excludeId = null } = {}) {
  return matches.filter(m => m.status === 'FINISHED' && m.hg != null && m.odds && m.odds.h && m.odds.d && m.odds.a
    && m.id !== excludeId && (!comp || m.comp === comp) && close(m.odds.h, odds.h, tol) && close(m.odds.a, odds.a, tol));
}

// Pour un match : issue gagnante ?, cote, proba implicite normalisée (sans marge).
function outcome(m, mk) {
  const o = m.odds, tot = m.hg + m.ag;
  if (mk === '1' || mk === 'N' || mk === '2') {
    const inv = [1 / o.h, 1 / o.d, 1 / o.a], s = inv[0] + inv[1] + inv[2];
    const i = { '1': 0, N: 1, '2': 2 }[mk];
    return { odd: [o.h, o.d, o.a][i], implied: inv[i] / s, win: mk === '1' ? m.hg > m.ag : mk === 'N' ? m.hg === m.ag : m.hg < m.ag };
  }
  if (!o.o || !o.u) return null;
  const io = 1 / o.o, iu = 1 / o.u, s = io + iu;
  return mk === 'O2.5' ? { odd: o.o, implied: io / s, win: tot >= 3 } : { odd: o.u, implied: iu / s, win: tot <= 2 };
}

const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
function analyse(sample) {
  const n = sample.length;
  const pc = (list, f) => (list.length ? list.filter(f).length / list.length : null);
  const ht = sample.filter(m => m.hthg != null && m.htag != null);
  const summary = {
    n, p1: pc(sample, m => m.hg > m.ag), pN: pc(sample, m => m.hg === m.ag), p2: pc(sample, m => m.hg < m.ag),
    over15: pc(sample, m => m.hg + m.ag >= 2), over25: pc(sample, m => m.hg + m.ag >= 3), btts: pc(sample, m => m.hg > 0 && m.ag > 0),
    avgGoals: n ? mean(sample.map(m => m.hg + m.ag)) : null,
    nHT: ht.length, ht05: pc(ht, m => m.hthg + m.htag >= 1), ht1: pc(ht, m => m.hthg > m.htag), htN: pc(ht, m => m.hthg === m.htag), ht2: pc(ht, m => m.hthg < m.htag),
  };
  const outcomes = {};
  for (const mk of MARKETS) {
    const rows = sample.map(m => outcome(m, mk)).filter(Boolean), k = rows.length;
    if (!k) { outcomes[mk] = null; continue; }
    const freq = rows.filter(r => r.win).length / k, implied = mean(rows.map(r => r.implied));
    const profits = rows.map(r => (r.win ? r.odd - 1 : -1)), roi = mean(profits);
    const sd = k > 1 ? Math.sqrt(profits.reduce((s, x) => s + (x - roi) ** 2, 0) / (k - 1)) : null;
    const se = sd == null ? null : sd / Math.sqrt(k);
    outcomes[mk] = {
      n: k, freq, implied, gap: freq - implied, freqSe: Math.sqrt(freq * (1 - freq) / k),
      roi, roiSe: se, roiCi: se == null ? null : [roi - 1.96 * se, roi + 1.96 * se],
    };
  }
  return { summary, outcomes };
}

const level = n => (n < MIN_SAMPLE ? 'faible' : n <= 100 ? 'moyen' : 'bon');

function profile(m, { tol = 0.07, scope = 'comp' } = {}) {
  if (!m.odds || !m.odds.h || !m.odds.a) return null;
  const sc = scope === 'all' ? 'all' : 'comp';
  const sample = similar(S.matches, m.odds, tol, { comp: sc === 'comp' ? m.comp : null, excludeId: m.id });
  const res = analyse(sample);
  const widen = sc === 'comp' && sample.length < MIN_SAMPLE ? { n: similar(S.matches, m.odds, tol, { excludeId: m.id }).length } : null;
  const last = sample.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10)
    .map(x => ({ id: x.id, date: x.date, comp: x.comp, home: x.home, away: x.away, hg: x.hg, ag: x.ag, hthg: x.hthg ?? null, htag: x.htag ?? null, odds: { h: x.odds.h, d: x.odds.d, a: x.odds.a, o: x.odds.o || null, u: x.odds.u || null } }));
  return { tol, scope: sc, n: sample.length, level: level(sample.length), minSample: MIN_SAMPLE, widen, target: { h: m.odds.h, d: m.odds.d, a: m.odds.a }, ...res, last };
}

module.exports = { similar, analyse, profile, outcome, level, MIN_SAMPLE };
