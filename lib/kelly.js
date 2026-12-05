'use strict';
// Mise conseillée : Kelly fractionné (1/4), plafonnée à 2 % de la bankroll, seulement si la value est positive.
const FRACTION = 0.25, CAP = 0.02;

/** Fraction de Kelly pleine (0 si pas de value). p = proba du modèle, odd = cote décimale. */
function kelly(p, odd) {
  if (!(p > 0 && p < 1) || !(odd > 1)) return 0;
  const f = (p * odd - 1) / (odd - 1);
  return f > 0 ? f : 0;
}

/** -> { kelly, fraction, stake, capped } ou null (pas de value, bankroll nulle ou données invalides). */
function advise(p, odd, bankroll) {
  const f = kelly(p, odd);
  if (f <= 0 || !(bankroll > 0)) return null;
  const frac = Math.min(f * FRACTION, CAP);
  return { kelly: f, fraction: frac, stake: Math.round(bankroll * frac * 100) / 100, capped: f * FRACTION > CAP };
}

module.exports = { kelly, advise, FRACTION, CAP };
