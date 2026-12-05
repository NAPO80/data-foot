'use strict';
// Compositions d'équipes et absences, via l'API publique ESPN (non officielle, sans clé).
// Constat (déc. 2026) : ESPN publie les compos ~1 h avant le coup d'envoi (vues à 55 min, absentes à 3 h). Aucune compo « probable ».
// ESPN ne publie AUCUNE blessure / suspension pour le football (summary.injuries absent, teams/<id>/injuries vide, roster sans blessure) :
// `absent` ne contient donc que les joueurs marqués inactifs par ESPN (en pratique : aucun). Un joueur ni titulaire ni remplaçant
// alors que la compo est publiée est signalé « hors groupe » (motif inconnu) par `impact`, jamais présenté comme blessé.
// Cache : 10 min avant et pendant le match (même après une réponse vide) ; permanent une fois le match terminé et les compos connues.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { CACHE, fetchText } = require('./util');

const TTL = 10 * 60 * 1000;          // au plus un appel ESPN par match toutes les 10 min
const ERR_TTL = 2 * 60 * 1000;       // après une erreur réseau : nouvelle tentative possible au bout de 2 min
const EARLY = 3 * 3600 * 1000;       // plus de 3 h avant le coup d'envoi : inutile d'interroger ESPN (rien de publié)

// ---------- Parseur pur ----------
const base = ab => String(ab || '').toUpperCase().split('-')[0];
// Ligne du terrain : 0 gardien, 1 défenseurs, 2 milieu défensif, 3 milieux/latéraux, 4 milieu offensif, 5 attaquants.
function rank(ab) {
  const b = base(ab);
  if (b === 'G' || b === 'GK') return 0;
  if (['CD', 'CB', 'LB', 'RB', 'SW', 'D'].includes(b)) return 1;
  if (b === 'DM' || b === 'CDM') return 2;
  if (['AM', 'CAM', 'LAM', 'RAM'].includes(b)) return 4;
  if (['F', 'CF', 'ST', 'LF', 'RF', 'LW', 'RW', 'FW', 'SS'].includes(b)) return 5;
  return 3; // CM, LM, RM, LWB, RWB, M...
}
// Position horizontale : 0 gauche, 1 axe, 2 droite.
function side(ab) {
  const s = String(ab || '').toUpperCase().split('-')[1];
  if (s) return s === 'L' ? 0 : s === 'R' ? 2 : 1;
  return /^L/.test(ab) ? 0 : /^R/.test(ab) ? 2 : 1;
}
const GROUP = ['G', 'D', 'M', 'M', 'M', 'F'];

/** Répartit les 11 titulaires en lignes (gardien, puis défense -> attaque) d'après la formation ; sinon par grands postes. */
function toLines(starters, formation) {
  if (!starters.length) return [];
  const sorted = starters.slice().sort((a, b) => rank(a.pos) - rank(b.pos) || side(a.pos) - side(b.pos) || a.place - b.place);
  const digits = /^\d(-\d)+$/.test(formation || '') ? formation.split('-').map(Number) : null;
  const coarse = starters.some(p => ['M', 'D'].includes(base(p.pos))); // ESPN ne détaille pas toujours les postes
  if (digits && !coarse && starters.length === 11 && digits.reduce((s, x) => s + x, 0) === 10) {
    const gk = sorted.filter(p => rank(p.pos) === 0), rest = sorted.filter(p => rank(p.pos) !== 0);
    if (gk.length === 1) {
      const lines = [gk];
      let i = 0;
      for (const n of digits) { lines.push(rest.slice(i, i + n)); i += n; }
      return lines;
    }
  }
  const lines = [];
  for (const g of ['G', 'D', 'M', 'F']) { const l = sorted.filter(p => GROUP[rank(p.pos)] === g); if (l.length) lines.push(l); }
  return lines;
}

function parseTeam(r) {
  const all = (r.roster || []).map(p => ({
    id: p.athlete && p.athlete.id != null ? String(p.athlete.id) : null,
    name: (p.athlete && (p.athlete.displayName || p.athlete.shortName)) || '?',
    n: String(p.jersey || (p.athlete && p.athlete.jersey) || ''),
    pos: (p.position && p.position.abbreviation) || '',
    starter: p.starter === true, active: p.active !== false,
    in: !!(p.subbedIn && (p.subbedIn === true || p.subbedIn.didSub)), out: !!(p.subbedOut && (p.subbedOut === true || p.subbedOut.didSub)),
    place: Number(p.formationPlace) || 99,
  }));
  const strip = ({ starter, active, ...p }) => p;
  const starters = all.filter(p => p.starter).map(strip);
  return {
    team: (r.team && r.team.displayName) || '', espnTeamId: r.team && r.team.id != null ? String(r.team.id) : null,
    published: starters.length >= 11, formation: r.formation || null,
    starters, lines: toLines(starters, r.formation),
    bench: all.filter(p => !p.starter && p.active).map(strip),
    absent: all.filter(p => !p.active).map(p => ({ id: p.id, name: p.name, n: p.n, reason: null })), // motif : non fourni par ESPN
  };
}

/** summary ESPN -> { state, home, away }. Tolère les champs manquants (compos non publiées = équipes vides). */
function parseSummary(sum) {
  const rosters = (sum && sum.rosters) || [];
  const find = s => rosters.find(r => r.homeAway === s);
  const empty = { team: '', espnTeamId: null, published: false, formation: null, starters: [], lines: [], bench: [], absent: [] };
  const h = find('home'), a = find('away');
  const t = sum && sum.header && sum.header.competitions && sum.header.competitions[0] && sum.header.competitions[0].status && sum.header.competitions[0].status.type;
  return { state: (t && t.state) || 'pre', home: h ? parseTeam(h) : empty, away: a ? parseTeam(a) : { ...empty } };
}

/** 'confirmées' si au moins une compo est publiée ; 'indisponibles' sinon (ESPN ne fournit jamais de compo « probable »). */
const statusOf = p => (p.home.published || p.away.published ? 'confirmées' : 'indisponibles');

// ---------- Impact des meilleurs buteurs ----------
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
/** Statut d'un joueur dans une équipe dont la compo est publiée : 'starter' | 'bench' | 'absent' (hors groupe ou déclaré absent) | null (compo inconnue). */
function playerStatus(team, player) {
  if (!team || !team.published) return null;
  const hit = list => list.find(x => (player.id && x.id === String(player.id)) || (norm(x.name) === norm(player.name)));
  if (hit(team.starters)) return 'starter';
  if (hit(team.bench)) return 'bench';
  return 'absent';
}
/** top : [{id, name, goals}] (2 meilleurs buteurs de l'équipe), teamGoals : buts de l'équipe en championnat. */
function impact(team, top, teamGoals) {
  if (!team || !team.published) return [];
  return top.map(p => ({ id: p.id || null, name: p.name, goals: p.goals, share: teamGoals > 0 ? p.goals / teamGoals : null, status: playerStatus(team, p) }));
}

// ---------- Récupération et cache ----------
const mem = new Map();       // id -> { at, eventId, final, data, error }
const inflight = new Map();
const fileOf = id => path.join(CACHE, 'lu_' + crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 16) + '.json');
function readDisk(id) { try { return JSON.parse(fs.readFileSync(fileOf(id), 'utf8')); } catch { return null; } }
function writeDisk(id, e) { try { fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(fileOf(id), JSON.stringify({ at: e.at, eventId: e.eventId, final: e.final, data: e.data })); } catch { /* cache facultatif */ } }

/** Entrée de cache encore valable ? */
// Pendant le match (state 'in'), 1 min : remplacements et stats en direct restent à jour comme avant.
const LIVE_TTL = 60 * 1000;
const isFresh = (e, now) => !!e && (e.final || now - e.at < (e.error ? ERR_TTL : e.data && e.data.state === 'in' ? LIVE_TTL : TTL));
const httpError = (status, message) => Object.assign(new Error(message), { status });

function shape(m, parsed, extra = {}) {
  return { id: m.id, status: statusOf(parsed), state: parsed.state, source: 'ESPN', kickoff: m.ko || null,
    home: { ...parsed.home, team: m.home }, away: { ...parsed.away, team: m.away }, ...extra };
}
const none = (m, note) => shape(m, parseSummary(null), { note, fetchedAt: null });

/**
 * Compositions d'un match de notre base. deps (tests) : { disk: false pour ne pas écrire le cache, match, slugOf, findEvent(m) -> eventId|null, fetchSummary(slug, eventId) -> json, stats(sum) }.
 * Erreurs : Error avec .status (404 match introuvable, 502 réseau).
 */
async function get(id, deps, now = Date.now()) {
  const d = deps || realDeps();
  const m = d.match(id);
  if (!m) throw httpError(404, 'Match introuvable');
  const slug = d.slugOf(m.comp);
  if (!slug) return none(m, 'Compétition non couverte par ESPN pour les compositions.');
  let e = mem.get(id);
  if (!e && d.disk !== false) { e = readDisk(id); if (e) mem.set(id, e); }
  if (isFresh(e, now)) {
    if (e.error) throw httpError(502, e.error);
    return e.data;
  }
  if (m.status !== 'FINISHED' && m.ko && m.ko - now > EARLY) return none(m, 'Compositions pas encore publiées.'); // sans appel réseau
  if (inflight.has(id)) return inflight.get(id);
  const run = (async () => {
    try {
      let eventId = e && e.eventId;
      if (!eventId) eventId = await d.findEvent(m);
      if (!eventId) {
        const data = none(m, 'Match introuvable chez ESPN.');
        mem.set(id, { at: now, eventId: null, final: false, data });
        return data;
      }
      const sum = await d.fetchSummary(slug, eventId);
      const parsed = parseSummary(sum);
      const data = shape(m, parsed, { stats: d.stats ? d.stats(sum) : null, fetchedAt: new Date(now).toISOString() });
      const entry = { at: now, eventId, final: parsed.state === 'post' && statusOf(parsed) === 'confirmées', data };
      mem.set(id, entry);
      if (d.disk !== false) writeDisk(id, entry);
      return data;
    } catch (ex) {
      if (e && e.data) { mem.set(id, { ...e, at: now }); return { ...e.data, stale: true }; } // dernière version connue
      mem.set(id, { at: now, error: 'ESPN indisponible (' + (ex.message || 'erreur réseau') + ')', data: null });
      throw httpError(502, 'ESPN indisponible (' + (ex.message || 'erreur réseau') + ')');
    } finally { inflight.delete(id); }
  })();
  inflight.set(id, run);
  return run;
}

function realDeps() {
  const Store = require('./store'), Live = require('./live');
  return {
    match: id => Store.S.byId.get(id),
    slugOf: Live.slugOf,
    findEvent: async m => { const ev = Live.bestEvent(m, await Live.scoreboardOf(m.comp, m.date.replace(/-/g, ''))); return ev ? String(ev.id) : null; },
    fetchSummary: async (slug, eventId) => JSON.parse(await fetchText(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/summary?event=${encodeURIComponent(eventId)}`, { timeout: 15000 })),
    stats: Live.matchStats,
  };
}

const _reset = () => { mem.clear(); inflight.clear(); };

module.exports = { parseSummary, parseTeam, toLines, statusOf, playerStatus, impact, isFresh, get, TTL, ERR_TTL, EARLY, _reset };
