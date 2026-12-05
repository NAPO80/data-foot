'use strict';
const { readJson } = require('./util');
const { COMPS, isLeague } = require('./comps');
const { teamKey } = require('./aliases');
const M = require('./model');
const { internalElo } = require('./stats');

const S = { matches: [], byId: new Map(), elo: {}, eloDate: null, meta: null, models: new Map(), goalMin: { report: {}, matches: {} }, teamFin: new Map(), domestic: new Map(), internal: {}, mu: null };

function load() {
  S.matches = readJson('matches.json', []);
  S.byId = new Map(S.matches.map(m => [m.id, m]));
  const e = readJson('elo.json', { clubs: {} });
  S.elo = e.clubs || {}; S.eloDate = e.date || null;
  S.meta = readJson('meta.json', null);
  S.scorers = readJson('scorers.json', { players: [] });
  S.goalMin = readJson('goalminutes.json', { report: {}, matches: {} });
  S.models = new Map();
  // Championnat national d'une équipe = celui de son dernier match de ligue joué.
  S.domestic = new Map();
  for (const m of S.matches) if (m.status === 'FINISHED' && isLeague(m.comp)) { S.domestic.set(m.home, m.comp); S.domestic.set(m.away, m.comp); }
  // Matchs terminés par équipe (ordre chronologique) : base des séries, évènements et indicateurs de fiabilité.
  S.teamFin = new Map();
  for (const m of S.matches) if (m.status === 'FINISHED' && m.hg != null) for (const t of [m.home, m.away]) { if (!S.teamFin.has(t)) S.teamFin.set(t, []); S.teamFin.get(t).push(m); }
  for (const l of S.teamFin.values()) l.sort((a, b) => (a.ko || Date.parse(a.date)) - (b.ko || Date.parse(b.date)));
  S.internal = internalElo(S.matches);
  const eu = S.matches.filter(m => !isLeague(m.comp) && m.status === 'FINISHED');
  S.mu = eu.length >= 20 ? eu.reduce((s, m) => s + m.hg + m.ag, 0) / eu.length : null;
}

const league = comp => {
  if (!S.models.has(comp)) S.models.set(comp, M.leagueModel(S.matches, comp));
  return S.models.get(comp);
};
const eloOf = team => { const c = S.elo[teamKey(team)]; return c ? c.elo : null; };

const ctx = () => ({ league, isLeague, domestic: t => S.domestic.get(t) || null, elo: eloOf, mu: S.mu });
const predict = m => M.predict(m, ctx());

function teamMatches(team) {
  return S.matches.filter(m => m.home === team || m.away === team);
}
const finishedOf = team => teamMatches(team).filter(m => m.status === 'FINISHED' && m.hg != null);

module.exports = { S, load, league, eloOf, predict, teamMatches, finishedOf, COMPS };
