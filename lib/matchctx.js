'use strict';
// Contexte d'un match à partir des données chargées (S) : repos, fatigue, match européen proche, enjeu au classement.
const Store = require('./store');
const C = require('./context');
const { isLeague, COMPS } = require('./comps');

const { S } = Store;
let cache = { ref: null, season: new Map(), up: new Map(), tables: new Map() };
const fresh = () => { if (cache.ref !== S.matches) cache = { ref: S.matches, season: new Map(), up: new Map(), tables: new Map() }; return cache; };

const seasonList = (comp, season) => {
  const c = fresh(), k = comp + '|' + season;
  if (!c.season.has(k)) c.season.set(k, S.matches.filter(m => m.comp === comp && m.season === season));
  return c.season.get(k);
};
// Classement avec les seuls matchs terminés strictement avant `date` ; tous les clubs de la saison y figurent (même sans match).
function tableAt(comp, season, date) {
  const c = fresh(), k = `${comp}|${season}|${date}`;
  if (c.tables.has(k)) return c.tables.get(k);
  const T = new Map(), row = n => T.get(n) || T.set(n, { team: n, p: 0, pts: 0, gd: 0, gf: 0 }).get(n);
  for (const m of seasonList(comp, season)) {
    const h = row(m.home), a = row(m.away);
    if (m.status !== 'FINISHED' || m.hg == null || m.date >= date) continue;
    h.p++; a.p++; h.gf += m.hg; a.gf += m.ag; h.gd += m.hg - m.ag; a.gd += m.ag - m.hg;
    if (m.hg > m.ag) h.pts += 3; else if (m.hg < m.ag) a.pts += 3; else { h.pts++; a.pts++; }
  }
  const rows = [...T.values()];
  c.tables.set(k, rows);
  return rows;
}
function upcomingOf(team) {
  const c = fresh();
  if (!c.up.has(team)) c.up.set(team, Store.teamMatches(team).filter(m => m.status !== 'FINISHED').sort((a, b) => a.date.localeCompare(b.date)));
  return c.up.get(team);
}

function teamCtx(m, team) {
  const rest = C.restInfo(S.teamFin.get(team) || [], m.date);
  const euro = C.nextEuro(upcomingOf(team), m.date, m.id);
  const comp = isLeague(m.comp) ? m.comp : S.domestic.get(team) || null;
  const en = comp ? C.enjeu(tableAt(comp, m.season, m.date), team, comp, m.season) : null;
  return { team, rest, euro, enjeu: en ? { ...en, compName: COMPS[comp].name } : null };
}
function matchContext(m) { return { home: teamCtx(m, m.home), away: teamCtx(m, m.away) }; }

// Indicateurs discrets des lignes de match (matchs à venir) : fatigue et enjeu fort, avec infobulle.
function flags(m) {
  if (m.status === 'FINISHED') return null;
  const parts = { fatigue: [], enjeu: [] };
  for (const [side, t] of [['dom.', m.home], ['ext.', m.away]]) {
    const x = teamCtx(m, t);
    if (x.rest.tired) parts.fatigue.push(`${t} : ${x.rest.days} j de repos`);
    else if (x.rest.heavy) parts.fatigue.push(`${t} : ${x.rest.n14} matchs en 14 j`);
    if (x.enjeu && x.enjeu.strong) parts.enjeu.push(`${t} : ${x.enjeu.label.toLowerCase()}`);
  }
  return parts.fatigue.length || parts.enjeu.length ? { fatigue: parts.fatigue.join(' · ') || null, enjeu: parts.enjeu.join(' · ') || null } : null;
}

module.exports = { matchContext, flags, tableAt };
