'use strict';
// Combiné : produit des probabilités et des cotes (sélections supposées indépendantes) + mise Kelly 1/4.
const { advise } = require('./kelly');

const MAX_LEGS = 12;

/** legs : [{ matchId, p, odd, ... }] ; bankroll : nombre. Deux sélections du même match sont refusées (non indépendantes). */
function compute(legs, bankroll) {
  if (!Array.isArray(legs) || !legs.length) throw new Error('Aucune sélection');
  if (legs.length > MAX_LEGS) throw new Error(`${MAX_LEGS} sélections maximum`);
  const seen = new Set();
  for (const l of legs) {
    if (!(l.p > 0 && l.p < 1) || !(l.odd > 1)) throw new Error('Sélection invalide');
    if (seen.has(l.matchId)) throw new Error('Deux sélections du même match ne sont pas indépendantes : le produit des probabilités serait faux. Gardez une seule sélection par match.');
    seen.add(l.matchId);
  }
  const p = legs.reduce((s, l) => s * l.p, 1), odd = legs.reduce((s, l) => s * l.odd, 1);
  return { n: legs.length, p, odd, fair: 1 / p, edge: p * odd - 1, advice: advise(p, odd, bankroll) };
}

module.exports = { compute, MAX_LEGS };
