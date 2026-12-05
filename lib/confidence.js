'use strict';
// Note de confiance (1 à 5 étoiles) d'un pari. Ce n'est PAS une garantie : elle mesure la solidité des données et la
// cohérence avec le marché, pas la probabilité de gagner. Règle : 1 étoile de base + points, bornée à 1..5.
//   +1 données fiables : au moins 10 matchs analysés pour chacune des deux équipes
//   +1 échantillon large : au moins 20 matchs analysés pour chacune des deux équipes
//   +1 marge plausible : la marge du modèle (p x cote - 1) est comprise entre +3 % et +15 %
//   +1 accord avec les cotes : écart |proba modèle - proba implicite| <= 10 points ET marge <= 30 %
//   -1 écart énorme avec les cotes (> 20 points OU marge > 50 %, typique des grosses cotes) : plus probablement une erreur du modèle qu'une aubaine
// Sans cote (matchs « sûrs »), les deux derniers critères ne sont pas évaluables : maximum 3 étoiles.
const RELIABLE = 10, LARGE = 20;

function stars({ rel, p, odd } = {}) {
  const n = rel && rel.n != null ? rel.n : rel ? Math.min(rel.nHome || 0, rel.nAway || 0) : 0;
  const parts = [];
  const add = (label, pts, text) => parts.push({ label, pts, text });
  add('Données fiables', n >= RELIABLE ? 1 : 0, `${n} match(s) analysés pour l'équipe la moins documentée (seuil ${RELIABLE})`);
  add('Échantillon large', n >= LARGE ? 1 : 0, `seuil ${LARGE} matchs`);
  if (odd > 1 && p > 0) {
    const edge = p * odd - 1, gap = Math.abs(p - 1 / odd);
    add('Marge plausible', edge >= 0.03 && edge <= 0.15 ? 1 : 0, `marge du modèle ${(edge * 100).toFixed(1)} % (plausible entre +3 % et +15 %)`);
    add('Accord avec les cotes', gap > 0.20 || edge > 0.50 ? -1 : gap <= 0.10 && edge <= 0.30 ? 1 : 0, `écart de ${(gap * 100).toFixed(0)} points avec la proba implicite, marge ${(edge * 100).toFixed(0)} % (+1 si ≤ 10 points et marge ≤ 30 % ; -1 si > 20 points ou marge > 50 % : un écart énorme est suspect)`);
  } else add('Cotes', 0, 'pas de cote : accord avec le marché non vérifiable (3 étoiles maximum)');
  const count = Math.max(1, Math.min(5, 1 + parts.reduce((s, x) => s + x.pts, 0)));
  return { stars: count, parts };
}

module.exports = { stars, RELIABLE, LARGE };
