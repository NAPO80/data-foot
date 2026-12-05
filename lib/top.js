'use strict';
// Page « Top du jour » : logique pure (sans accès aux données), testée dans scripts/test.js.
// Rien ici n'est une garantie : ce sont des probabilités d'un modèle simple, pas des certitudes.
const Combo = require('./combo');
const Ser = require('./series');

const SAFE_P = 0.65;        // probabilité minimale du modèle pour un « pari le plus sûr »
const SAFE_ODD = 1.25;      // cote minimale du marché (quand elle existe) : en dessous, le gain ne vaut pas le risque
const TREND_P = 0.55;       // probabilité minimale du modèle pour garder une tendance (« modèle d'accord »)
const PART_CAP = 0.6;       // part maximale des buts de l'équipe attribuée à un joueur
const PART_PRIOR = 5;       // buts fictifs ajoutés aux buts de l'équipe : tire les petits échantillons vers le bas
const PLAY_SHARE = 0.9;     // temps de jeu moyen d'un titulaire (remplacements, rotation)
const BOOK_MARGIN = 0.94;   // cote bookmaker estimée ≈ 0,94 / p quand la cote réelle manque
const TREND_RUN = 4;        // série minimale « de suite »
const TREND_WINDOW = 7, TREND_HITS = 6;   // ou « 6 sur les 7 derniers »
const PER_MATCH = 1;        // un seul pari par match dans une même liste (le plus probable) : évite des paris redondants ou contradictoires
const COMBO_MIN_P = 0.40;   // on n'ajoute une 3e sélection que si la probabilité jointe reste >= 40 %

/** Marchés évalués pour un match : [clé, libellé, proba modèle, cote du marché ou null]. */
function markets(m, pred) {
  const o = m.odds || {}, p1 = pred.p1, pX = pred.pX, p2 = pred.p2;
  return [
    ['1', `Victoire ${m.home}`, p1, o.h], ['N', 'Match nul', pX, o.d], ['2', `Victoire ${m.away}`, p2, o.a],
    ['1N', `${m.home} ou nul`, p1 + pX, null], ['N2', `Nul ou ${m.away}`, pX + p2, null], ['12', 'Pas de match nul', p1 + p2, null],
    ['O1.5', 'Plus de 1,5 but', pred.over15, null], ['U1.5', 'Moins de 1,5 but', 1 - pred.over15, null],
    ['O2.5', 'Plus de 2,5 buts', pred.over25, o.o], ['U2.5', 'Moins de 2,5 buts', pred.under25, o.u],
    ['BTTS', 'Les deux équipes marquent', pred.btts, null], ['NoBTTS', 'Une équipe ne marque pas', pred.bttsNo, null],
  ].map(([market, label, p, odd]) => ({ market, label, p, odd: odd > 1 ? odd : null }));
}

/** Paris « les plus sûrs » d'un match : proba >= 65 % ET (pas de cote OU cote >= 1,25). */
function safeOf(m, pred) {
  // Sans cote réelle, on estime la cote du bookmaker (marge ~6 %) : un pari à 85 % serait proposé vers 1,10, sans intérêt.
  return markets(m, pred).filter(x => x.p >= SAFE_P && (x.odd != null ? x.odd : BOOK_MARGIN / x.p) >= SAFE_ODD).map(x => ({ ...x, fair: 1 / x.p }));
}

/** Garde au plus n lignes par match (liste déjà triée). */
function capPerMatch(rows, n = PER_MATCH) {
  const seen = new Map();
  return rows.filter(r => { const k = (seen.get(r.id) || 0) + 1; seen.set(r.id, k); return k <= n; });
}

/** Probabilité estimée qu'un joueur marque : 1 - exp(-lambda * part * 0,9),
 *  part = buts joueur / (buts équipe + 5), plafonnée à 0,6 (prudence sur les petits échantillons et le temps de jeu). */
function scorerProb(lambda, goals, teamGoals) {
  if (!(lambda > 0) || !(goals > 0) || !(teamGoals > 0)) return null;
  const part = Math.min(goals / (teamGoals + PART_PRIOR), PART_CAP), p = 1 - Math.exp(-lambda * part * PLAY_SHARE);
  return { part, p, fair: 1 / p };
}

/** Combiné prudent : 2 ou 3 sélections de matchs DIFFÉRENTS parmi les paris les plus sûrs (triés par proba décroissante). */
function pickCombo(safeRows) {
  const legs = [], used = new Set();
  for (const r of safeRows) {
    if (used.has(r.id)) continue;
    const next = [...legs, r];
    if (next.length === 3 && next.reduce((s, x) => s * x.p, 1) < COMBO_MIN_P) break;
    legs.push(r); used.add(r.id);
    if (legs.length === 3) break;
  }
  if (legs.length < 2) return null;
  // Cote du marché si elle existe, sinon cote juste (marquée « estimée »).
  const c = Combo.compute(legs.map(l => ({ matchId: l.id, p: l.p, odd: l.odd || l.fair })), 0);
  return { legs, p: c.p, odd: c.odd, fair: c.fair, estimated: legs.some(l => !l.odd) };
}

// Séries retenues -> pari correspondant : { id série, libellé court, proba du modèle (pred, côté), clé de cote }.
const TREND_DEFS = [
  { serie: 'o25', market: 'O2.5', label: 'Plus de 2,5 buts', p: pr => pr.over25, odd: o => o.o },
  { serie: 'u25', market: 'U2.5', label: 'Moins de 2,5 buts', p: pr => pr.under25, odd: o => o.u },
  { serie: 'o15', market: 'O1.5', label: 'Plus de 1,5 but', p: pr => pr.over15 },
  { serie: 'btts', market: 'BTTS', label: 'Les deux équipes marquent', p: pr => pr.btts },
  { serie: 'noBtts', market: 'NoBTTS', label: 'Une équipe ne marque pas', p: pr => pr.bttsNo },
  { serie: 'win', market: 'WIN', label: 'Victoire de l\'équipe', p: (pr, home) => (home ? pr.p1 : pr.p2), odd: (o, home) => (home ? o.h : o.a) },
  { serie: 'unbeaten', market: 'UNB', label: 'Équipe invaincue (victoire ou nul)', p: (pr, home) => (home ? pr.p1 + pr.pX : pr.pX + pr.p2) },
];

/** Série d'une équipe (liste de matchs terminés triée par date) : { run consécutifs, k sur les 7 derniers }. */
function trendOf(list, def, team, ctx) {
  const run = Ser.runFor(list, def, team, 'all', ctx);
  let n = 0, k = 0;
  for (let i = list.length - 1; i >= 0 && n < TREND_WINDOW; i--) {
    const r = def.f(list[i], team, ctx);
    if (r === null) continue;
    n++; if (r) k++;
  }
  return { run, k, n };
}
const trendKept = t => t.run >= TREND_RUN || (t.n >= TREND_WINDOW && t.k >= TREND_HITS);

/**
 * Tendances d'un match : pour chaque équipe et chaque série retenue, on ne garde que celles où le modèle va dans le même sens
 * (proba >= 55 %). listOf(équipe) -> matchs de championnat terminés. Lignes fusionnées par pari (les deux équipes peuvent confirmer).
 */
function trendsOf(m, pred, listOf, ctx) {
  const o = m.odds || {}, out = new Map();
  for (const [team, home] of [[m.home, true], [m.away, false]]) {
    const list = listOf(team);
    if (!list || !list.length) continue;
    for (const d of TREND_DEFS) {
      const p = d.p(pred, home);
      if (!(p >= TREND_P)) continue;
      const sd = Ser.BY_ID.get(d.serie), t = trendOf(list, sd, team, ctx);
      if (!trendKept(t)) continue;
      const key = d.market === 'WIN' || d.market === 'UNB' ? d.market + ':' + team : d.market;
      const odd = d.odd ? d.odd(o, home) : null;
      // Même règle que les paris sûrs : cote réelle, ou cote bookmaker estimée (0,94 / p), d'au moins 1,25.
      if ((odd > 1 ? odd : BOOK_MARGIN / p) < SAFE_ODD) continue;
      const text = t.run >= TREND_RUN ? `${t.run} matchs de suite` : `${t.k} des ${t.n} derniers matchs`;
      const row = out.get(key) || { id: m.id, market: key, label: d.market === 'WIN' ? `Victoire ${team}` : d.market === 'UNB' ? `${team} ne perd pas` : d.label,
        p, fair: 1 / p, odd: odd > 1 ? odd : null, series: [], strength: 0 };
      row.series.push({ team, text: `${team} : ${sd.label.toLowerCase()}, ${text}`, run: t.run, k: t.k, n: t.n });
      row.strength += Math.max(t.run, t.k);
      out.set(key, row);
    }
  }
  return [...out.values()];
}
const sortTrends = rows => rows.sort((a, b) => b.series.length - a.series.length || b.strength - a.strength || b.p - a.p);

module.exports = { SAFE_P, SAFE_ODD, TREND_P, PART_CAP, TREND_RUN, markets, safeOf, capPerMatch, scorerProb, pickCombo, trendOf, trendKept, trendsOf, sortTrends };
