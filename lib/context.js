'use strict';
// Contexte d'un match : repos / fatigue et enjeu au classement. Fonctions pures (listes de matchs en entrée), donc utilisables
// aussi dans le backtest des algorithmes : avec une date donnée, seuls les matchs STRICTEMENT antérieurs sont lus.
const { diffDays } = require('./betstats');

const EURO = ['CL', 'EL', 'ECL'];
const REST_WARN = 3;       // repos <= 3 jours : signalé
const LOAD_WARN = 4;       // >= 4 matchs sur les 14 derniers jours : signalé
const EURO_DAYS = 4;       // match européen dans les 4 jours suivants

// ---------- Règles des championnats (APPROXIMATION assumée, à ajuster si les règlements changent) ----------
//  n      : nombre de clubs (rounds = 2 x (n - 1) journées) ; nOld : valeur avant la saison 2023-24 (F1, F2 : 20 clubs)
//  top    : 1re division = places européennes (approx. : top 4 E0/SP1/I1/D1, top 3 F1) ; 2e division = montée directe (2)
//  topPO  : 2e division = dernière place des barrages de montée (E1 3-6, SP2 3-6, I2 3-8, D2 3e, F2 3-5)
//  rel    : relégations directes ; relPO : places de barrage de relégation (D1 16e, D2 16e, F1 16e, F2 16e, I2 approx.)
//  up     : true pour une 2e division (libellé « montée » au lieu de « Europe »)
const RULES = {
  E0: { n: 20, top: 4, rel: 3 },
  E1: { n: 24, top: 2, topPO: 6, rel: 3, up: true },
  SP1: { n: 20, top: 4, rel: 3 },
  SP2: { n: 22, top: 2, topPO: 6, rel: 4, up: true },
  I1: { n: 20, top: 4, rel: 3 },
  I2: { n: 20, top: 2, topPO: 8, rel: 3, relPO: 1, up: true },
  D1: { n: 18, top: 4, rel: 2, relPO: 1 },
  D2: { n: 18, top: 2, topPO: 3, rel: 2, relPO: 1, up: true },
  F1: { n: 18, nOld: 20, top: 3, rel: 2, relPO: 1 },
  // Portugal et Pays-Bas : 18 clubs, règles approximatives. Belgique, Turquie et Écosse n'ont pas de règles (play-offs avec points
  // partagés ou effectif variable selon les saisons) : l'enjeu n'est pas calculé pour ces championnats.
  P1: { n: 18, top: 3, rel: 2, relPO: 1 },
  N1: { n: 18, top: 4, rel: 2, relPO: 1 },
  F2: { n: 18, nOld: 20, top: 2, topPO: 5, rel: 2, relPO: 1, up: true },
};
// Saison « 2526 » : avant 2023-24, F1 et F2 avaient 20 clubs (et 3 relégués, sans barrage : approximation).
function rulesFor(comp, season) {
  const r = RULES[comp];
  if (!r) return null;
  if (r.nOld && Number(String(season).slice(0, 2)) < 23) return { ...r, n: r.nOld, rel: 3, relPO: 0 };
  return r;
}

// ---------- Repos ----------
/** list : matchs terminés de l'équipe triés par date croissante. Jours = écart de dates calendaires avec le dernier match. */
function restInfo(list, date) {
  let i = list.length - 1;
  while (i >= 0 && list[i].date >= date) i--;
  if (i < 0) return { days: null, last: null, n14: 0, tired: false, heavy: false };
  const last = list[i];
  let n14 = 0;
  for (let k = i; k >= 0 && diffDays(date, list[k].date) <= 14; k--) n14++;
  const days = diffDays(date, last.date);
  return { days, last: { date: last.date, comp: last.comp, home: last.home, away: last.away }, n14, tired: days <= REST_WARN, heavy: n14 >= LOAD_WARN };
}
/** Prochain match européen (non terminé) dans les EURO_DAYS jours suivant `date` ; upcoming : matchs à venir de l'équipe triés. */
function nextEuro(upcoming, date, exceptId) {
  const x = upcoming.find(u => u.date > date && u.id !== exceptId && EURO.includes(u.comp));
  return x && diffDays(x.date, date) <= EURO_DAYS ? { id: x.id, date: x.date, comp: x.comp, home: x.home, away: x.away, days: diffDays(x.date, date) } : null;
}

// ---------- Enjeu ----------
const TAGS = { title: 'Course au titre', top: 'Lutte pour l\'Europe', up: 'Lutte pour la montée', rel: 'Lutte pour le maintien', mid: 'Ventre mou', none: 'Plus rien à jouer' };
const near = (gap, rem) => gap <= Math.max(3, rem);   // « à portée » : écart <= 1 point par match restant (au moins 3)

/**
 * rows : tous les clubs du championnat { team, pts, p } (classement quelconque : trié ici).
 * Un « seuil K » = finir dans les K premiers. Avec M = points maximum de l'équipe (pts + 3 x matchs restants) :
 *  - atteint à coup sûr si moins de K autres clubs peuvent encore atteindre au moins ses points actuels ;
 *  - impossible si au moins K autres clubs ont déjà plus que M.
 * « Plus rien à jouer » = tous les seuils (titre, Europe/montée, barrages, maintien) sont soit acquis soit hors de portée.
 */
function enjeu(rows, team, comp, season) {
  const R = rulesFor(comp, season);
  if (!R) return null;
  const sorted = rows.slice().sort((a, b) => b.pts - a.pts || (b.gd || 0) - (a.gd || 0) || (b.gf || 0) - (a.gf || 0) || (a.team < b.team ? -1 : 1));
  const idx = sorted.findIndex(r => r.team === team);
  if (idx < 0) return null;
  const rounds = 2 * (R.n - 1), remOf = r => Math.max(0, rounds - r.p);
  const me = sorted[idx], rank = idx + 1, rem = remOf(me), max = me.pts + 3 * rem;
  const others = sorted.filter(r => r !== me);
  const canMatch = others.filter(o => o.pts + 3 * remOf(o) >= me.pts).length;   // clubs pouvant finir au moins à mes points actuels
  const above = others.filter(o => o.pts > max).length;                         // clubs déjà au-dessus de mon maximum
  const keys = [...new Set([1, R.top, R.topPO, R.n - R.rel - (R.relPO || 0), R.n - R.rel].filter(k => k >= 1 && k < sorted.length))];
  const settled = k => canMatch < k || above >= k;
  const pts = k => (sorted[k - 1] ? sorted[k - 1].pts : null);
  const out = {
    comp, season, rank, pts: me.pts, p: me.p, rem, teams: sorted.length,
    gapFirst: rank === 1 ? -(me.pts - (sorted[1] ? sorted[1].pts : me.pts)) : pts(1) - me.pts,   // > 0 : retard sur le leader ; <= 0 : avance sur le 2e
    // > 0 : points à gagner pour entrer dans les places ; <= 0 : avance sur le 1er club hors des places
    gapTop: rank > R.top ? pts(R.top) - me.pts : -(me.pts - (pts(R.top + 1) ?? me.pts)),
    topKind: R.up ? 'montée' : 'places européennes', topPlaces: R.top,
    // >= 0 : avance sur le 1er relégué ; < 0 : retard sur le dernier club sauvé
    gapRel: rank <= R.n - R.rel ? me.pts - (pts(R.n - R.rel + 1) ?? 0) : me.pts - pts(R.n - R.rel),
    relPlaces: R.rel + (R.relPO || 0),
  };
  const safeK = R.n - R.rel;
  let tag;
  if (out.p < 3) tag = 'mid';
  else if (keys.every(settled)) tag = 'none';
  else if (rank <= 3 && !settled(1) && near(out.gapFirst, rem)) tag = 'title';
  else if (rank <= R.top + 3 && !settled(R.top) && (rank <= R.top || near(out.gapTop, rem))) tag = R.up ? 'up' : 'top';
  else if (rank >= safeK - 2 && !settled(safeK) && (rank > safeK || near(out.gapRel, rem))) tag = 'rel';
  else tag = 'mid';
  out.tag = tag; out.label = TAGS[tag];
  out.score = tag === 'none' ? 0 : tag === 'mid' ? 1 : 2;   // utilisé par les algorithmes (0 rien, 1 neutre, 2 enjeu)
  out.strong = (tag === 'title' || tag === 'top' || tag === 'up' || tag === 'rel') && rem <= 8;
  return out;
}

module.exports = { RULES, TAGS, rulesFor, restInfo, nextEuro, enjeu, EURO, REST_WARN, LOAD_WARN, EURO_DAYS };
