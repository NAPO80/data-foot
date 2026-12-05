'use strict';
// Définitions des séries : { id, label, group, f(match, équipe, ctx) } × lieu (all / home / away).
// f renvoie true / false, ou null quand la donnée manque (mi-temps absente, minutes inconnues) : le match est alors ignoré.
// ctx = { gm } : buts avec minutes { matchId: [[côté, minute, add, période, pen, csc], ...] }.
const { isLate, isEarly } = require('./goalMinutes');

const GROUPS = [['res', 'Résultat'], ['buts', 'Buts'], ['mt', 'Mi-temps'], ['min', 'Minutes']];
const venueOk = (m, t, v) => v === 'all' || (v === 'home' ? m.home === t : m.away === t);

// Vues d'un match du point de vue d'une équipe.
const gf = (m, t) => (m.home === t ? m.hg : m.ag), ga = (m, t) => (m.home === t ? m.ag : m.hg);
const hasHt = m => m.hthg != null && m.htag != null;
const htf = (m, t) => (m.home === t ? m.hthg : m.htag), hta = (m, t) => (m.home === t ? m.htag : m.hthg);
const h2f = (m, t) => gf(m, t) - htf(m, t), h2a = (m, t) => ga(m, t) - hta(m, t);
const tot = m => m.hg + m.ag;
const ht = fn => (m, t) => (hasHt(m) ? fn(m, t) : null);
const mn = fn => (m, t, c) => { const g = c && c.gm && c.gm[m.id]; return g ? fn(g, m.home === t ? 'h' : 'a', m, t) : null; };

const DEFS = [
  // Résultat
  { id: 'win', label: 'Victoires', group: 'res', f: (m, t) => gf(m, t) > ga(m, t) },
  { id: 'draw', label: 'Nuls', group: 'res', f: (m, t) => gf(m, t) === ga(m, t) },
  { id: 'loss', label: 'Défaites', group: 'res', f: (m, t) => gf(m, t) < ga(m, t) },
  { id: 'noWin', label: 'Sans victoire', group: 'res', f: (m, t) => gf(m, t) <= ga(m, t) },
  { id: 'noDraw', label: 'Sans nul', group: 'res', f: (m, t) => gf(m, t) !== ga(m, t) },
  { id: 'unbeaten', label: 'Sans défaite (invaincu)', group: 'res', f: (m, t) => gf(m, t) >= ga(m, t) },
  { id: 'htLead', label: 'Mène à la mi-temps', group: 'res', f: ht((m, t) => htf(m, t) > hta(m, t)) },
  { id: 'htDraw', label: 'Nul à la mi-temps', group: 'res', f: ht((m, t) => htf(m, t) === hta(m, t)) },
  { id: 'htBehind', label: 'Mené à la mi-temps', group: 'res', f: ht((m, t) => htf(m, t) < hta(m, t)) },
  { id: 'h2Win', label: 'Gagne la 2e mi-temps', group: 'res', f: ht((m, t) => h2f(m, t) > h2a(m, t)) },
  // Buts
  { id: 'scores', label: 'Marque', group: 'buts', f: (m, t) => gf(m, t) >= 1 },
  { id: 'noScore', label: 'Ne marque pas', group: 'buts', f: (m, t) => gf(m, t) === 0 },
  { id: 'concedes', label: 'Encaisse', group: 'buts', f: (m, t) => ga(m, t) >= 1 },
  { id: 'cleanSheet', label: 'Clean sheet (n\'encaisse pas)', group: 'buts', f: (m, t) => ga(m, t) === 0 },
  { id: 'o05', label: '+0,5 but dans le match', group: 'buts', f: m => tot(m) >= 1 },
  { id: 'o15', label: '+1,5 but dans le match', group: 'buts', f: m => tot(m) >= 2 },
  { id: 'o25', label: '+2,5 buts dans le match', group: 'buts', f: m => tot(m) >= 3 },
  { id: 'o35', label: '+3,5 buts dans le match', group: 'buts', f: m => tot(m) >= 4 },
  { id: 'o45', label: '+4,5 buts dans le match', group: 'buts', f: m => tot(m) >= 5 },
  { id: 'u15', label: '-1,5 but dans le match', group: 'buts', f: m => tot(m) <= 1 },
  { id: 'u25', label: '-2,5 buts dans le match', group: 'buts', f: m => tot(m) <= 2 },
  { id: 'u35', label: '-3,5 buts dans le match', group: 'buts', f: m => tot(m) <= 3 },
  { id: 'btts', label: 'Les deux équipes marquent', group: 'buts', f: m => m.hg > 0 && m.ag > 0 },
  { id: 'noBtts', label: 'Une équipe ne marque pas', group: 'buts', f: m => m.hg === 0 || m.ag === 0 },
  { id: 'scores2', label: 'Marque 2 buts ou plus', group: 'buts', f: (m, t) => gf(m, t) >= 2 },
  { id: 'concedes2', label: 'Encaisse 2 buts ou plus', group: 'buts', f: (m, t) => ga(m, t) >= 2 },
  // Mi-temps
  { id: 'ht05', label: 'But en 1re mi-temps (+0,5 MT)', group: 'mt', f: ht(m => m.hthg + m.htag >= 1) },
  { id: 'ht00', label: '0-0 à la mi-temps', group: 'mt', f: ht(m => m.hthg + m.htag === 0) },
  { id: 'ht15', label: '+1,5 but en 1re mi-temps', group: 'mt', f: ht(m => m.hthg + m.htag >= 2) },
  { id: 'h2Goal', label: 'But en 2e mi-temps', group: 'mt', f: ht(m => tot(m) - m.hthg - m.htag >= 1) },
  { id: 'h2No', label: 'Aucun but en 2e mi-temps', group: 'mt', f: ht(m => tot(m) - m.hthg - m.htag === 0) },
  { id: 'h2More', label: '2e mi-temps plus prolifique que la 1re', group: 'mt', f: ht(m => tot(m) - m.hthg - m.htag > m.hthg + m.htag) },
  { id: 'h1More', label: '1re mi-temps au moins aussi prolifique que la 2e', group: 'mt', f: ht(m => m.hthg + m.htag >= tot(m) - m.hthg - m.htag && tot(m) > 0) },
  { id: 'htScores', label: 'L\'équipe marque en 1re mi-temps', group: 'mt', f: ht((m, t) => htf(m, t) >= 1) },
  { id: 'h2Scores', label: 'L\'équipe marque en 2e mi-temps', group: 'mt', f: ht((m, t) => h2f(m, t) >= 1) },
  { id: 'htConcedes', label: 'L\'équipe encaisse en 1re mi-temps', group: 'mt', f: ht((m, t) => hta(m, t) >= 1) },
  { id: 'h2Concedes', label: 'L\'équipe encaisse en 2e mi-temps', group: 'mt', f: ht((m, t) => h2a(m, t) >= 1) },
  // Minutes (saison en cours seulement, matchs avec minutes de buts)
  { id: 'late75', label: 'But après la 75e minute', group: 'min', current: true, f: mn(g => g.some(isLate)) },
  { id: 'late75For', label: 'L\'équipe marque après la 75e', group: 'min', current: true, f: mn((g, me) => g.some(x => isLate(x) && x[0] === me)) },
  { id: 'late75Against', label: 'L\'équipe encaisse après la 75e', group: 'min', current: true, f: mn((g, me) => g.some(x => isLate(x) && x[0] !== me)) },
  { id: 'early15', label: 'But dans les 15 premières minutes', group: 'min', current: true, f: mn(g => g.some(isEarly)) },
  { id: 'scoresFirst', label: 'L\'équipe marque en premier', group: 'min', current: true, f: mn((g, me) => g.length > 0 && g[0][0] === me) },
  { id: 'concedesFirst', label: 'L\'équipe encaisse en premier', group: 'min', current: true, f: mn((g, me) => g.length > 0 && g[0][0] !== me) },
];
const BY_ID = new Map(DEFS.map(d => [d.id, d]));

// Anciennes clés (algorithmes enregistrés, ancienne page) -> séries actuelles.
const LEGACY = { sansHT: ['ht00', 'all'], sans15: ['u15', 'all'], sansBtts: ['noBtts', 'all'], avec25: ['o25', 'all'], avecBtts: ['btts', 'all'], victoires: ['win', 'all'], invaincu: ['unbeaten', 'all'] };
const resolve = id => { const l = LEGACY[id]; return l ? BY_ID.get(l[0]) : BY_ID.get(id) || null; };
const VENUES = ['all', 'home', 'away'];

// Série en cours : matchs consécutifs les plus récents (list triée par date) vérifiant f ; les matchs sans donnée sont ignorés.
// Séries « minutes » : limitées à la saison la plus récente de la liste.
function runFor(list, def, team, venue, ctx) {
  let l = list.filter(m => venueOk(m, team, venue));
  if (def.current && l.length) { const s = l[l.length - 1].season; l = l.filter(m => m.season === s); }
  let n = 0;
  for (let i = l.length - 1; i >= 0; i--) {
    const r = def.f(l[i], team, ctx);
    if (r === null) continue;
    if (!r) break;
    n++;
  }
  return n;
}

// Fréquence de base du critère : sur les matchs de championnat de la saison donnée (point de vue de chaque équipe, lieu donné).
function baseFreq(matches, comp, season, def, venue, ctx) {
  let n = 0, k = 0;
  for (const m of matches) {
    if (m.comp !== comp || m.season !== season || m.status !== 'FINISHED' || m.hg == null) continue;
    for (const [t, isHome] of [[m.home, true], [m.away, false]]) {
      if (venue === 'home' && !isHome || venue === 'away' && isHome) continue;
      const r = def.f(m, t, ctx);
      if (r === null) continue;
      n++; if (r) k++;
    }
  }
  return { n, k, pct: n ? k / n : null };
}

module.exports = { DEFS, GROUPS, BY_ID, LEGACY, VENUES, resolve, runFor, baseFreq, venueOk };
