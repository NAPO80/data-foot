'use strict';
// Elo maison calculé sur l'historique des championnats (départ 1500, avantage domicile inclus, K majoré selon l'écart de buts).
// Comparable uniquement à l'intérieur d'une même ligue. `pre` donne l'Elo AVANT chaque match (usage walk-forward).
const { isLeague } = require('./comps');

const HOME_ADV = 60, K = 20;

// track : true -> `hist` = { équipe: [[date, Elo après le match], ...] } (courbe dans le temps, ordre chronologique).
function run(matches, { k = K, ha = HOME_ADV, track = false } = {}) {
  const fin = matches.filter(m => m.status === 'FINISHED' && m.hg != null && isLeague(m.comp))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.ko || 0) - (b.ko || 0)));
  const r = {}, pre = new Map(), hist = Object.create(null);
  const g = t => (r[t] === undefined ? (r[t] = 1500) : r[t]);
  for (const m of fin) {
    const eh = g(m.home), ea = g(m.away);
    pre.set(m.id, [eh, ea]);
    const exp = 1 / (1 + Math.pow(10, -(eh + ha - ea) / 400));
    const s = m.hg > m.ag ? 1 : m.hg === m.ag ? 0.5 : 0;
    const d = k * (1 + Math.min(Math.abs(m.hg - m.ag), 3) * 0.25) * (s - exp);
    r[m.home] = eh + d; r[m.away] = ea - d;
    if (track) { (hist[m.home] || (hist[m.home] = [])).push([m.date, r[m.home]]); (hist[m.away] || (hist[m.away] = [])).push([m.date, r[m.away]]); }
  }
  return { ratings: r, pre, hist };
}

module.exports = { run, HOME_ADV };
