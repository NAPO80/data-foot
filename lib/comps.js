'use strict';
// Compétitions gérées. fdorg = code football-data.org (clé gratuite).
const COMPS = {
  E0: { name: 'Premier League', country: 'Angleterre', fdorg: 'PL', league: true, espnLeague: 'eng.1' },
  E1: { name: 'Championship', country: 'Angleterre', fdorg: 'ELC', league: true, espnLeague: 'eng.2' },
  SP1: { name: 'La Liga', country: 'Espagne', fdorg: 'PD', league: true, espnLeague: 'esp.1' },
  SP2: { name: 'Segunda División', country: 'Espagne', league: true, espnLeague: 'esp.2' },
  I1: { name: 'Serie A', country: 'Italie', fdorg: 'SA', league: true, espnLeague: 'ita.1' },
  I2: { name: 'Serie B', country: 'Italie', league: true, espnLeague: 'ita.2' },
  D1: { name: 'Bundesliga', country: 'Allemagne', fdorg: 'BL1', league: true, espnLeague: 'ger.1' },
  D2: { name: '2. Bundesliga', country: 'Allemagne', league: true, espnLeague: 'ger.2' },
  F1: { name: 'Ligue 1', country: 'France', fdorg: 'FL1', league: true, espnLeague: 'fra.1' },
  F2: { name: 'Ligue 2', country: 'France', league: true, espnLeague: 'fra.2' },
  CL: { name: 'Ligue des champions', country: 'Europe', fdorg: 'CL', openfootball: 'cl.txt', espn: 'uefa.champions', league: false },
  EL: { name: 'Europa League', country: 'Europe', openfootball: 'el.txt', espn: 'uefa.europa', league: false },
  ECL: { name: 'Conference League', country: 'Europe', openfootball: 'conf.txt', espn: 'uefa.europa.conf', league: false },
};
const FDORG_TO_COMP = {};
for (const [k, v] of Object.entries(COMPS)) if (v.fdorg) FDORG_TO_COMP[v.fdorg] = k;
const isLeague = c => !!(COMPS[c] && COMPS[c].league);

module.exports = { COMPS, FDORG_TO_COMP, isLeague };
