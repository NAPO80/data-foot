'use strict';
const Store = require('./store');
const { COMPS, isLeague } = require('./comps');
const { teamStats, view: statView, avg } = require('./stats');
const { valueBets } = require('./model');
const Bets = require('./bets');
const Spaces = require('./spaces');
const MC = require('./matchctx');
const An = require('./analysis');
const OP = require('./oddsprofile');
const Algos = require('./algos');
const Ser = require('./series');
const GM = require('./goalMinutes');
const Live = require('./live');
const Lineups = require('./lineups');
const Kelly = require('./kelly');
const Combo = require('./combo');
const Top = require('./top');
const Calib = require('./calibration');
const E = require('./evaluation');
const Elo = require('./elo');
const { cornersCards } = require('./cornersCards');
const Upd = require('./update');
const Logos = require('./logos');
const Conf = require('./confidence');
const { loadEnv, isoDate } = require('./util');

const { S } = Store;
const log = [];
const err = (status, message) => ({ status, json: { error: message } });
const ok = json => ({ status: 200, json });
const today = () => isoDate(new Date());
const str = (v, max = 100) => String(v ?? '').slice(0, max);
const lim = (v, def, max) => Math.min(Math.max(parseInt(v, 10) || def, 1), max);

// Un match dure ~1h55 (mi-temps et arrêts de jeu compris) : au-delà de 2 h après le coup d'envoi, il est considéré comme terminé.
const MATCH_MS = 2 * 3600 * 1000;
const isLive = m => {
  if (m.status === 'FINISHED') return false;
  const lv = Live.peek(m.id);
  if (lv) return lv.state === 'in';
  return m.ko != null && Date.now() >= m.ko && Date.now() < m.ko + MATCH_MS;
};
const isOver = m => {
  if (m.status === 'FINISHED') return true;
  const lv = Live.peek(m.id);
  if (lv && lv.state === 'in') return false; // encore en cours selon le direct (prolongation, retard...)
  return m.ko != null ? Date.now() >= m.ko + MATCH_MS : m.date < today();
};

// Bankroll active de « Mes paris » + mise conseillée (Kelly 1/4, plafonnée à 2 %) : seulement si la value est positive.
// Paris de l'espace de la requête : propriétaire = data/bets.json, invité = data/bets_<id>.json, sans session = aucun fichier (bankroll fictive de 100 €).
const betsOf = ctx => (!ctx || ctx.role === 'owner' ? Bets : ctx.role === 'guest' ? Bets.make(Bets.spaceFile(ctx.space.id)) : null);
function activeBankroll(ctx) {
  const B = betsOf(ctx);
  if (!B) return { id: 'main', name: 'Principale', amount: 100 };
  const v = B.list(), b = v.bankrolls.find(x => x.id === v.active) || v.bankrolls[0];
  return { id: b.id, name: b.name, amount: b.stats.bankroll };
}
const withStake = (v, bk) => { const a = Kelly.advise(v.p, v.odd, bk.amount); return { ...v, stake: a ? a.stake : null, kellyFrac: a ? a.fraction : null, stakeCapped: a ? a.capped : false }; };

function card(m, withPred = true) {
  const pred = withPred && m.status !== 'FINISHED' ? Store.predict(m) : null;
  let bestEdge = null;
  if (pred && m.odds) { const vb = valueBets(pred, m.odds); if (vb.length) bestEdge = Math.max(...vb.map(v => v.edge)); }
  return {
    id: m.id, comp: m.comp, compName: (COMPS[m.comp] || {}).name || m.comp, date: m.date, time: m.time || null, round: m.round || null,
    home: m.home, away: m.away, status: m.status, hg: m.hg, ag: m.ag, hasOdds: !!m.odds, live: isLive(m), rel: An.reliability(m), conf: pred ? Conf.stars({ rel: An.reliability(m) }) : null,
    pred: pred ? { p1: pred.p1, pX: pred.pX, p2: pred.p2, over25: pred.over25, btts: pred.btts, likely: pred.likely } : null, bestEdge,
    fx: withPred ? MC.flags(m) : null,
  };
}

function matches(q) {
  const when = q.when || 'upcoming', t = today();
  const text = str(q.q).toLowerCase();
  let list = S.matches.filter(m => (!q.comp || m.comp === q.comp) && (!text || (m.home + ' ' + m.away).toLowerCase().includes(text)));
  if (q.from) list = list.filter(m => m.date >= q.from);
  if (q.to) list = list.filter(m => m.date <= q.to);
  if (when === 'upcoming') list = list.filter(m => !isOver(m) && m.date >= isoDate(new Date(Date.now() - 86400000))).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  else if (when === 'recent') list = list.filter(m => m.status === 'FINISHED').sort((a, b) => b.date.localeCompare(a.date));
  else list = list.sort((a, b) => b.date.localeCompare(a.date));
  if (q.odds === '1') list = list.filter(m => m.odds);
  const total = list.length;
  return ok({ total, today: t, matches: list.slice(0, lim(q.limit, 100, 300)).map(m => card(m)) });
}

function teams(q) {
  const text = str(q.q).toLowerCase();
  const map = new Map();
  for (const m of S.matches) for (const t of [m.home, m.away]) {
    const x = map.get(t) || { name: t, comps: new Set(), n: 0 };
    x.comps.add(m.comp); if (m.status === 'FINISHED') x.n++; map.set(t, x);
  }
  let out = [...map.values()].map(x => ({ name: x.name, comp: S.domestic.get(x.name) || null, comps: [...x.comps], n: x.n }));
  if (q.comp) out = out.filter(x => x.comps.includes(q.comp));
  if (text) out = out.filter(x => x.name.toLowerCase().includes(text));
  out.sort((a, b) => a.name.localeCompare(b.name));
  return ok({ teams: out.slice(0, 400) });
}

function eloInfo(team) {
  const c = S.elo[require('./aliases').teamKey(team)];
  return { clubelo: c ? c.elo : null, internal: S.internal[team] != null ? Math.round(S.internal[team]) : null, country: c ? c.country : null };
}

function teamDetail(q) {
  const name = str(q.name);
  let fin = Store.finishedOf(name).sort((a, b) => a.date.localeCompare(b.date));
  if (!fin.length && !Store.teamMatches(name).length) return err(404, 'Équipe inconnue');
  if (q.scope === 'cur') { const cur = fin.length ? fin[fin.length - 1].season : null; fin = fin.filter(m => m.season === cur); }
  const upcoming = Store.teamMatches(name).filter(m => m.status !== 'FINISHED').sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5).map(m => card(m));
  return ok({ name, comp: S.domestic.get(name) || null, compName: S.domestic.get(name) ? COMPS[S.domestic.get(name)].name : null, elo: eloInfo(name), stats: teamStats(name, fin), upcoming });
}

function matchDetail(q, ctx) {
  const m = S.byId.get(str(q.id, 200));
  if (!m) return err(404, 'Match introuvable');
  const pred = Store.predict(m), bk = activeBankroll(ctx);
  const fin = t => Store.finishedOf(t).sort((a, b) => a.date.localeCompare(b.date));
  const hs = teamStats(m.home, fin(m.home)), as = teamStats(m.away, fin(m.away));
  const h2h = S.matches.filter(x => x.status === 'FINISHED' && x.id !== m.id && ((x.home === m.home && x.away === m.away) || (x.home === m.away && x.away === m.home)))
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10).map(x => ({ date: x.date, comp: x.comp, home: x.home, away: x.away, hg: x.hg, ag: x.ag }));
  const h2hSummary = { n: h2h.length, home: h2h.filter(x => (x.home === m.home ? x.hg > x.ag : x.ag > x.hg)).length, draw: h2h.filter(x => x.hg === x.ag).length, away: h2h.filter(x => (x.home === m.away ? x.hg > x.ag : x.ag > x.hg)).length };
  const hv = hs.home, av = as.away;
  const c = (a, b, c2, d) => (a != null && b != null && c2 != null && d != null ? (a + b + c2 + d) / 2 : null);
  const expected = {
    corners: c(hv.cornersFor, av.cornersAgainst, av.cornersFor, hv.cornersAgainst),
    yellow: hv.yellow != null && av.yellow != null ? hv.yellow + av.yellow : null,
  };
  return ok({
    match: card(m, false), round: m.round || null, odds: m.odds, bestOdds: m.best, pred,
    bankroll: bk, value: pred && m.odds ? valueBets(pred, m.odds).map(v => ({ ...withStake(v, bk), conf: Conf.stars({ rel: An.reliability(m), p: v.p, odd: v.odd }) })) : [], conf: pred ? Conf.stars({ rel: An.reliability(m) }) : null, cornersCards: cornersCards(m, fin), valueBest: pred && m.best ? valueBets(pred, m.best) : [],
    htPred: An.htPredict(pred, m.comp), leagueStats: An.leagueStats(m.comp, m.season), rel: An.reliability(m),
    minutes: GM.matchMinutes(m, S, (S.goalMin && S.goalMin.matches) || {}), homeStats: hs, awayStats: as, h2h, h2hSummary, expected,
    elo: { home: eloInfo(m.home), away: eloInfo(m.away), date: S.eloDate },
    domestic: { home: S.domestic.get(m.home) || null, away: S.domestic.get(m.away) || null },
    context: MC.matchContext(m),
  });
}

// Recherche simple d'un match (±3 jours autour de `date`, aujourd'hui par défaut) pour rattacher un pari saisi à la main.
function matchFind(q) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(q.date || '') ? q.date : today(), text = str(q.q, 60).toLowerCase().trim();
  const t = Date.parse(date + 'T12:00:00Z'), near = d => Math.abs(Date.parse(d + 'T12:00:00Z') - t) <= 3 * 86400000;
  const list = S.matches.filter(m => near(m.date) && (!text || (m.home + ' ' + m.away).toLowerCase().includes(text)))
    .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || ''))).slice(0, 40);
  return ok({ date, matches: list.map(m => ({ id: m.id, date: m.date, time: m.time || null, home: m.home, away: m.away, comp: m.comp, compName: (COMPS[m.comp] || {}).name || m.comp })) });
}

function nextMatches() {
  const up = S.matches.filter(m => !isOver(m) && m.status !== 'FINISHED').sort((a, b) => (a.ko || Date.parse(a.date)) - (b.ko || Date.parse(b.date)));
  const next = new Map();
  for (const m of up) for (const [t, opp, home] of [[m.home, m.away, true], [m.away, m.home, false]]) if (!next.has(t)) next.set(t, { id: m.id, date: m.date, time: m.time || null, opp, home, comp: m.comp });
  return { up, next };
}

function seriesApi(q) {
  const comp = str(q.comp, 10);
  if (comp && !isLeague(comp)) return err(400, 'Championnat inconnu');
  const def = Ser.BY_ID.get(str(q.serie, 30)) || Ser.BY_ID.get('win'), venue = Ser.VENUES.includes(q.venue) ? q.venue : 'all';
  const min = Math.min(30, Math.max(1, parseInt(q.min, 10) || 3));
  const { next } = nextMatches();
  const r = An.series(comp, t => next.get(t) || null, { serie: def.id, venue, min });
  const base = comp ? An.seriesBase(comp, def, venue) : null;
  return ok({ comp, serie: def.id, label: def.label, group: def.group, current: !!def.current, venue, min, base, total: r.rows.length,
    groups: Ser.GROUPS.map(([id, label]) => ({ id, label })), defs: Ser.DEFS.map(d => ({ id: d.id, label: d.label, group: d.group, current: !!d.current })), rows: r.rows.slice(0, 200) });
}

function minutesRoute(q) {
  const comp = str(q.comp, 10);
  if (!isLeague(comp)) return err(400, 'Championnat inconnu');
  const venue = ['all', 'home', 'away'].includes(q.venue) ? q.venue : 'all';
  const rep = (S.goalMin && S.goalMin.report && S.goalMin.report[comp]) || {};
  const avail = Object.keys(rep).filter(x => rep[x].linked > 0).sort().reverse();
  const season = /^\d{4}$/.test(q.season || '') ? q.season : avail[0] || null;
  if (!season) return ok({ comp, season: null, seasonsAvailable: [], rows: [], league: null, coverage: null, labels15: GM.LABELS15, labels10: GM.LABELS10 });
  return ok(GM.minutesApi(S, comp, season, venue));
}

function eventsApi(q) {
  const ev = An.EVENTS[q.event] ? q.event : 'ht05', comp = str(q.comp, 10);
  const min = Math.max(1, parseInt(q.min, 10) || 3);
  const rows = [];
  for (const m of nextMatches().up) {
    if (comp && m.comp !== comp) continue;
    if (m.ko != null && m.ko <= Date.now()) continue; // match déjà commencé : plus pariable avant-match
    const e = An.eventProb(m, ev);
    if (!e || e.nHome < min || e.nAway < min) continue;
    const pred = Store.predict(m);
    const model = !pred ? null : ev === 'ht05' ? (An.htPredict(pred, m.comp) || {}).over05 ?? null : ev === 'o15' ? pred.over15 : ev === 'o25' ? pred.over25 : pred.btts;
    rows.push({ ...card(m, false), ...e, model });
  }
  rows.sort((a, b) => b.prob - a.prob || (b.nHome + b.nAway) - (a.nHome + a.nAway));
  return ok({ event: ev, label: An.EVENTS[ev].label, min, total: rows.length, rows: rows.slice(0, 150) });
}

// ---------- Algorithmes ----------
const upcomingForAlgos = () => nextMatches().up.filter(m => (m.ko != null ? m.ko > Date.now() : m.date >= today()));
const decorate = rows => rows.map(r => ({ ...r, compName: (COMPS[r.comp] || {}).name || r.comp }));
function algoMatches(a, snap = true) {
  const rows = Algos.matchesFor(a, S.matches, upcomingForAlgos());
  if (snap && a.active) Algos.snapshot(a, rows);
  return rows;
}
// Après une mise à jour : règle les paris suivis, puis enregistre les nouvelles correspondances des algorithmes actifs.
function algosAfterUpdate() {
  try { Algos.settleAll(S.byId, today()); for (const a of Algos.listAlgos()) if (a.active) algoMatches(a, true); } catch (e) { log.push('Algorithmes : ' + e.message); }
}
function algosApi(method, path, q, body) {
  const m = path.match(/^\/api\/algos(?:\/([\w-]+))?(?:\/(matches|backtest|tracking|delete|active))?$/);
  if (!m) return null;
  const [, id, action] = m;
  if (method === 'GET') {
    if (id === 'meta') return ok({ markets: Algos.MARKETS, fields: Algos.FIELDS, series: Algos.SERIES, legacy: Algos.LEGACY, ops: Algos.OPS, comps: Object.entries(COMPS).filter(([, c]) => c.league).map(([code, c]) => ({ code, name: c.name })), btMinPrior: Algos.BT_MIN_PRIOR });
    if (!id) {
      Algos.settleAll(S.byId, today());
      return ok({ algos: Algos.listAlgos().map(a => {
        const bt = Algos.cachedBacktest(a, S.matches);
        return { ...a, upcoming: algoMatches(a).length, backtest: { n: bt.n, roi: bt.roi ?? null, hitRate: bt.hitRate, hasOdds: bt.hasOdds }, tracking: Algos.tracking(a.id).stats };
      }) });
    }
    const a = Algos.getAlgo(id);
    if (!action) return ok({ algo: a });
    if (action === 'matches') return ok({ algo: a, rows: decorate(algoMatches(a)) });
    if (action === 'backtest') return ok({ algo: a, ...Algos.cachedBacktest(a, S.matches), minPrior: Algos.BT_MIN_PRIOR });
    if (action === 'tracking') { Algos.settleAll(S.byId, today()); return ok({ algo: a, ...Algos.tracking(id) }); }
  }
  if (method === 'POST') {
    if (!id) return ok({ algo: Algos.saveAlgo(body) });
    if (action === 'delete') { Algos.deleteAlgo(id); return ok({ deleted: true }); }
    if (action === 'active') return ok({ algo: Algos.setActive(id, body.active) });
  }
  return null;
}

function oddsProfileApi(q) {
  const m = S.byId.get(str(q.id, 200));
  if (!m) return err(404, 'Match introuvable');
  const tol = Math.min(Math.max(Number(q.tol) || 0.07, 0.01), 0.5);
  const p = OP.profile(m, { tol, scope: q.scope === 'all' ? 'all' : 'comp' });
  if (!p) return err(404, 'Pas de cotes pour ce match');
  return ok(p);
}

const VALUE_EDGE_MAX = 0.30;   // marge au-delà de laquelle un value bet est jugé peu crédible
function value(q, ctx) {
  const min = Math.min(Math.max(Number(q.min) || 0.05, 0), 1);
  // Marge maximale (défaut 30 %) : au-delà, c'est presque toujours une grosse cote où le modèle se trompe. q.max=0 : sans limite.
  const max = q.max === '0' ? Infinity : Math.min(Math.max(Number(q.max) || VALUE_EDGE_MAX, min), 10);
  const rows = [], bk = activeBankroll(ctx);
  for (const m of S.matches) {
    if (m.status === 'FINISHED' || !m.odds || (q.comp && m.comp !== q.comp)) continue;
    if (m.date < isoDate(new Date(Date.now() - 86400000))) continue;
    const pred = Store.predict(m); if (!pred) continue;
    let prof = null;
    for (const v of valueBets(pred, m.odds)) if (v.edge >= min && v.edge <= max) {
      if (!prof) prof = OP.profile(m, { tol: 0.07, scope: 'comp' }) || {};
      const o = prof.outcomes && prof.outcomes[v.market];
      rows.push({ ...card(m, false), ...withStake(v, bk), fair: 1 / v.p, conf: Conf.stars({ rel: An.reliability(m), p: v.p, odd: v.odd }), hist: o ? { roi: o.roi, n: o.n, ci: o.roiCi } : null });
    }
  }
  rows.sort((a, b) => b.conf.stars - a.conf.stars || b.edge - a.edge);   // les plus solides d'abord, puis la marge
  return ok({ min, max: max === Infinity ? 0 : max, bankroll: bk, total: rows.length, rows: rows.slice(0, 100) });
}

// ---------- Favoris : prochains matchs et derniers résultats des équipes / championnats suivis ----------
// Les favoris restent dans le navigateur (localStorage) ; ils sont envoyés en paramètres (teams séparés par « | », comps par « , »).
function favoritesApi(q) {
  const teams = new Set(str(q.teams, 3000).split('|').map(x => x.trim()).filter(Boolean).slice(0, 60));
  const comps = new Set(str(q.comps, 300).split(',').map(x => x.trim()).filter(c => COMPS[c]).slice(0, 30));
  if (!teams.size && !comps.size) return ok({ teams: [...teams], comps: [...comps], upcoming: [], recent: [] });
  const mine = m => comps.has(m.comp) || teams.has(m.home) || teams.has(m.away);
  const key = m => (m.date + (m.time || ''));
  const upcoming = S.matches.filter(m => m.status !== 'FINISHED' && !isOver(m) && mine(m) && m.date >= isoDate(new Date(Date.now() - 86400000))).sort((a, b) => key(a).localeCompare(key(b)));
  const recent = S.matches.filter(m => m.status === 'FINISHED' && mine(m)).sort((a, b) => key(b).localeCompare(key(a)));
  // Équipes suivies : toujours leurs 3 prochains / 3 derniers matchs ; championnats suivis : complétés jusqu'à la limite.
  const pick = (list, per, max) => {
    const out = new Map(), cnt = new Map();
    for (const m of list) for (const t of [m.home, m.away]) if (teams.has(t) && (cnt.get(t) || 0) < per) { cnt.set(t, (cnt.get(t) || 0) + 1); out.set(m.id, m); }
    for (const m of list) { if (out.size >= max) break; if (comps.has(m.comp)) out.set(m.id, m); }
    return list.filter(m => out.has(m.id)).slice(0, max);
  };
  return ok({ teams: [...teams], comps: [...comps], upcoming: pick(upcoming, 3, 40).map(m => card(m)), recent: pick(recent, 3, 40).map(m => card(m, false)) });
}

// ---------- Comparateur de forme ----------
const FORM_WINDOW = 5;   // points glissants sur 5 matchs
let eloHistMemo = { ref: null, hist: null };
function eloHist() {
  if (eloHistMemo.ref !== S.matches) eloHistMemo = { ref: S.matches, hist: Elo.run(S.matches, { track: true }).hist };
  return eloHistMemo.hist;
}
const ptsOf = res => (res === 'V' ? 3 : res === 'N' ? 1 : 0);
function formSide(name, n) {
  const fin = Store.finishedOf(name).sort((a, b) => (a.ko || Date.parse(a.date)) - (b.ko || Date.parse(b.date)));
  const vs = fin.map(m => statView(m, name));
  const rows = vs.map((v, i) => {
    const w = vs.slice(Math.max(0, i - FORM_WINDOW + 1), i + 1);
    return { date: v.date, opp: v.opp, home: v.home, gf: v.gf, ga: v.ga, res: v.res, comp: v.comp, roll: w.reduce((s, x) => s + ptsOf(x.res), 0), rollN: w.length };
  }).slice(-n);
  const side = h => { const l = vs.filter(v => v.home === h).slice(-10); return { n: l.length, gf: avg(l.map(v => v.gf)), ga: avg(l.map(v => v.ga)), pts: l.length ? l.reduce((s, v) => s + ptsOf(v.res), 0) / l.length : null }; };
  const h = eloHist()[name] || null;
  const dom = S.domestic.get(name) || null;
  return { name, comp: dom, compName: dom ? COMPS[dom].name : null, rows, home: side(true), away: side(false),
    elo: h && h.length ? { now: Math.round(h[h.length - 1][1]), series: h.slice(-80).map(([d, r]) => [d, Math.round(r)]) } : null };
}
function compareApi(q) {
  const a = str(q.a), b = str(q.b), n = lim(q.n, 10, 30);
  if (!a || !b || a === b) return err(400, 'Choisissez deux équipes différentes');
  for (const t of [a, b]) if (!Store.teamMatches(t).length) return err(404, 'Équipe inconnue : ' + t);
  const h2h = S.matches.filter(x => x.status === 'FINISHED' && x.hg != null && ((x.home === a && x.away === b) || (x.home === b && x.away === a)))
    .sort((x, y) => y.date.localeCompare(x.date)).slice(0, 10).map(x => ({ id: x.id, date: x.date, comp: x.comp, home: x.home, away: x.away, hg: x.hg, ag: x.ag }));
  const win = t => h2h.filter(x => (x.home === t ? x.hg > x.ag : x.ag > x.hg)).length;
  const A = formSide(a, n), B = formSide(b, n);
  return ok({ n, window: FORM_WINDOW, a: A, b: B, sameLeague: !!(A.comp && A.comp === B.comp),
    h2h, h2hSummary: { n: h2h.length, a: win(a), draw: h2h.filter(x => x.hg === x.ag).length, b: win(b) } });
}

// ---------- Historique public du modèle ----------
// Prédiction 1-N-2 calculée en walk-forward : pour chaque match, le modèle n'utilise que les matchs terminés AVANT sa date
// (voir lib/evaluation.js). Ce ne sont pas des pronostics publiés à l'époque, mais des prédictions reconstruites sans donnée future.
const HIST_DAYS = [7, 30, 90, 180, 365];
let histMemo = { ref: null, rows: new Map() };
function historyRows(from) {
  if (histMemo.ref !== S.matches) histMemo = { ref: S.matches, rows: new Map() };
  if (!histMemo.rows.has(from)) {
    const seasons = [...new Set(S.matches.filter(m => m.status === 'FINISHED' && isLeague(m.comp) && m.date >= from).map(m => m.season))];
    histMemo.rows.set(from, seasons.length ? E.walkForward(S.matches, { seasons, from, variants: ['default'] }) : []);
  }
  return histMemo.rows.get(from);
}
const PICK = ['1', 'N', '2'];
const argmax = v => v.indexOf(Math.max(...v));
function historyApi(q) {
  const comp = str(q.comp, 10);
  if (comp && !isLeague(comp)) return err(400, 'Championnat inconnu');
  const days = HIST_DAYS.includes(+q.days) ? +q.days : 30;
  const from = isoDate(new Date(Date.now() - days * 86400000)), t = today();
  const all = historyRows(from).filter(r => r.date <= t && (!comp || r.comp === comp));
  const finished = S.matches.filter(m => m.status === 'FINISHED' && m.hg != null && isLeague(m.comp) && m.date >= from && m.date <= t && (!comp || m.comp === comp)).length;
  const vec = r => [r.p.default.p1, r.p.default.pX, r.p.default.p2];
  const withMkt = all.filter(r => r.mkt);
  const sM = E.score(all, 'default'), sSame = E.score(withMkt, 'default'), sMkt = E.score(withMkt, 'mkt');
  const hit = rs => (rs.length ? rs.filter(r => argmax(vec(r)) === r.y).length / rs.length : null);
  const summary = {
    n: all.length, finished, skipped: finished - all.length, favHit: hit(all), favHits: all.filter(r => argmax(vec(r)) === r.y).length,
    homeRate: all.length ? all.filter(r => r.y === 0).length / all.length : null,
    nOdds: withMkt.length, model: { logLoss: sM.logLoss }, modelOnOdds: { logLoss: sSame.logLoss, favHit: hit(withMkt) },
    market: { logLoss: sMkt.logLoss, favHit: withMkt.length ? withMkt.filter(r => argmax(r.mkt) === r.y).length / withMkt.length : null },
  };
  const rows = all.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, lim(q.limit, 150, 400)).map(r => {
    const m = S.byId.get(r.id) || {}, v = vec(r), k = argmax(v);
    return { id: r.id, comp: r.comp, compName: (COMPS[r.comp] || {}).name || r.comp, date: r.date, home: m.home, away: m.away, hg: m.hg, ag: m.ag,
      p: { p1: v[0], pX: v[1], p2: v[2] }, pick: PICK[k], pickP: v[k], result: PICK[r.y], ok: k === r.y, mkt: r.mkt ? { p1: r.mkt[0], pX: r.mkt[1], p2: r.mkt[2] } : null };
  });
  return ok({ comp, days, from, to: t, daysOptions: HIST_DAYS, summary, total: all.length, rows });
}

// Classement calculé à partir des résultats chargés (3 pts victoire, 1 nul).
// Départage simplifié : points, différence de buts, buts marqués. Pénalités de points non prises en compte.
function standings(q) {
  const comp = str(q.comp, 10) || 'E0';
  if (!COMPS[comp]) return err(400, 'Compétition inconnue');
  const seasons = [...new Set(S.matches.filter(m => m.comp === comp).map(m => m.season))].sort();
  const season = seasons.includes(q.season) ? q.season : seasons[seasons.length - 1];
  const cup = !isLeague(comp);
  const all = S.matches.filter(m => m.comp === comp && m.season === season && (!cup || /^league/i.test(m.round || '')));
  const played = all.filter(m => m.status === 'FINISHED').sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const T = new Map();
  const row = n => T.get(n) || T.set(n, { team: n, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, hw: 0, hd: 0, hl: 0, aw: 0, ad: 0, al: 0, form: [] }).get(n);
  for (const m of all) { row(m.home); row(m.away); } // équipes sans match joué incluses
  for (const m of played) {
    for (const [t, gf, ga, side] of [[m.home, m.hg, m.ag, 'h'], [m.away, m.ag, m.hg, 'a']]) {
      const r = row(t), res = gf > ga ? 'V' : gf === ga ? 'N' : 'D';
      r.p++; r.gf += gf; r.ga += ga;
      if (res === 'V') { r.w++; r.pts += 3; r[side + 'w']++; } else if (res === 'N') { r.d++; r.pts++; r[side + 'd']++; } else { r.l++; r[side + 'l']++; }
      r.form.push(res);
    }
  }
  const table = [...T.values()].map(r => ({ ...r, gd: r.gf - r.ga, form: r.form.slice(-5) }))
    .sort((a, b) => b.pts - a.pts || b.gd - a.gd || b.gf - a.gf || a.team.localeCompare(b.team))
    .map((r, i) => ({ rank: i + 1, elo: S.internal[r.team] != null ? Math.round(S.internal[r.team]) : null, ...r }));
  return ok({ comp, compName: COMPS[comp].name, season, seasons, cup, played: played.length, table });
}

// Buteurs : stats + prochain match + probabilité de marquer (« buteur à tout moment »).
// λ = buts par match du joueur × (buts encaissés/match par l'adversaire ÷ moyenne de la ligue) ; p = 1 - e^-λ.
// Hypothèse : le joueur joue un temps comparable à ses matchs précédents.
function defenceTable(comp) {
  const fin = S.matches.filter(m => m.comp === comp && m.status === 'FINISHED' && m.season === (S.scorers.season || m.season));
  const ga = new Map();
  for (const m of fin) for (const [t, c, f] of [[m.home, m.ag, m.hg], [m.away, m.hg, m.ag]]) { const x = ga.get(t) || { n: 0, ga: 0, gf: 0 }; x.n++; x.ga += c; x.gf += f; ga.set(t, x); }
  const tot = [...ga.values()].reduce((s, x) => ({ n: s.n + x.n, ga: s.ga + x.ga }), { n: 0, ga: 0 });
  return { ga, avg: tot.n ? tot.ga / tot.n : null };
}
function scorers(q) {
  const comp = str(q.comp, 10), text = str(q.q).toLowerCase();
  const sorts = { goals: p => p.goals, anytime: p => p.anytime ?? -1, gpm: p => p.gpm ?? -1, first: p => p.first, pens: p => p.pens, assists: p => p.assists ?? -1, prob: p => p.next && p.next.prob != null ? p.next.prob : -1, form: p => p.last5.filter(Boolean).length };
  const sort = sorts[q.sort] ? q.sort : 'goals';
  const minApps = Math.max(0, parseInt(q.min, 10) || 0);
  const defs = new Map();
  const upcoming = S.matches.filter(m => m.status !== 'FINISHED' && !isOver(m)).sort((a, b) => (a.ko || 0) - (b.ko || 0));
  let list = (S.scorers.players || []).filter(p => (!comp || p.comp === comp) && (!text || (p.name + ' ' + p.team).toLowerCase().includes(text)) && (p.apps == null || p.apps >= minApps));
  list = list.map(p => {
    const m = upcoming.find(x => x.home === p.team || x.away === p.team);
    let next = null;
    if (m) {
      const home = m.home === p.team, opp = home ? m.away : m.home;
      if (!defs.has(p.comp)) defs.set(p.comp, defenceTable(p.comp));
      const d = defs.get(p.comp), o = d.ga.get(opp);
      let prob = null, factor = null;
      if (p.gpm != null && p.apps >= 3 && d.avg) {
        factor = o && o.n >= 3 ? Math.min(1.8, Math.max(0.55, (o.ga / o.n) / d.avg)) : 1;
        prob = 1 - Math.exp(-p.gpm * factor);
      }
      next = { id: m.id, date: m.date, time: m.time, comp: m.comp, home, opp, oppGaPerMatch: o && o.n ? o.ga / o.n : null, factor, prob, fair: prob ? 1 / prob : null };
    }
    return { ...p, compName: (COMPS[p.comp] || {}).name || p.comp, next };
  });
  const k = sorts[sort];
  list.sort((a, b) => k(b) - k(a) || b.goals - a.goals);
  return ok({ total: list.length, sort, updatedAt: S.scorers.updatedAt || null, players: list.slice(0, lim(q.limit, 100, 500)) });
}

function status(ctx) {
  loadEnv();
  const byComp = {};
  for (const m of S.matches) { const x = byComp[m.comp] || (byComp[m.comp] = { finished: 0, upcoming: 0 }); x[m.status === 'FINISHED' ? 'finished' : 'upcoming']++; }
  return ok({
    meta: S.meta, hasKey: !!process.env.FOOTBALL_DATA_ORG_KEY, updating: Upd.isRunning(), log: ctx && ctx.role !== 'owner' ? [] : log.slice(-60),
    unknownNames: ctx && ctx.role !== 'owner' ? [] : Upd.unknownNames(), eloDate: S.eloDate, eloClubs: Object.keys(S.elo).length, total: S.matches.length, today: today(),
    comps: Object.entries(COMPS).map(([code, c]) => ({ code, name: c.name, country: c.country, league: !!c.league, ...(byComp[code] || { finished: 0, upcoming: 0 }) })),
  });
}

function startUpdate() {
  if (Upd.isRunning()) return err(409, 'Mise à jour déjà en cours');
  loadEnv(); log.length = 0;
  Upd.runUpdate(l => log.push(l)).then(() => { Store.load(); algosAfterUpdate(); }).catch(e => log.push('ERREUR : ' + e.message));
  return { status: 202, json: { started: true } };
}

// Mise à jour automatique : au démarrage si les données ont plus de 3 h, puis toutes les 3 h (résultats et calendrier frais).
const AUTO_MS = 3 * 3600 * 1000;
function autoUpdate() {
  const last = S.meta && S.meta.updatedAt ? Date.parse(S.meta.updatedAt) : 0;
  if (!Upd.isRunning() && Date.now() - last >= AUTO_MS - 60000) startUpdate();
}
function startAutoUpdate() { setTimeout(autoUpdate, 5000); setInterval(autoUpdate, 15 * 60 * 1000).unref(); }

// Value bets d'un match (marge 3 à 30 %), avec mise Kelly 1/4 indicative et étoiles ; partagé par /api/today et /api/top.
// Marges > 30 % écartées : presque toujours des grosses cotes où le modèle se trompe, pas de vraies aubaines.
const valueRowsOf = (m, pred, bk) => valueBets(pred, m.odds).filter(v => v.edge >= 0.03 && v.edge <= VALUE_EDGE_MAX)
  .map(v => ({ ...card(m, false), ...withStake(v, bk), fair: 1 / v.p, conf: Conf.stars({ rel: An.reliability(m), p: v.p, odd: v.odd }) }));

// Page « Aujourd'hui » : direct, meilleurs value bets et paris les plus probables (matchs du jour non commencés).
const SAFE_LABELS = { '1': 'Victoire domicile', N: 'Match nul', '2': 'Victoire extérieur', 'O1.5': 'Plus de 1,5 but', BTTS: 'Les deux marquent' };
function todayApi(q = {}, ctx) {
  const t = today(), now = Date.now();
  const day = S.matches.filter(m => m.date === t && m.status !== 'FINISHED');
  const live = S.matches.filter(m => m.status !== 'FINISHED' && isLive(m)).sort((a, b) => (a.ko || 0) - (b.ko || 0)).map(m => card(m));
  const notStarted = day.filter(m => !isLive(m) && !isOver(m) && (m.ko == null || m.ko > now));
  const valueRows = [], safeRows = [], bk = activeBankroll(ctx);
  for (const m of notStarted) {
    const pred = Store.predict(m); if (!pred) continue;
    valueRows.push(...valueRowsOf(m, pred, bk));
    const rel = An.reliability(m);
    if (!rel.ok) continue;
    const best = [['1', pred.p1], ['N', pred.pX], ['2', pred.p2], ['O1.5', pred.over15], ['BTTS', pred.btts]].sort((a, b) => b[1] - a[1])[0];
    safeRows.push({ ...card(m, false), market: best[0], label: SAFE_LABELS[best[0]], p: best[1], fair: 1 / best[1], conf: Conf.stars({ rel }) });
  }
  valueRows.sort((a, b) => b.conf.stars - a.conf.stars || b.edge - a.edge);   // les plus solides d'abord, puis la marge
  safeRows.sort((a, b) => b.p - a.p);
  return ok({ today: t, bankroll: bk, live, value: valueRows.slice(0, q.all === '1' ? 150 : 8), safe: safeRows.slice(0, 8), total: day.length });
}

// Compositions + absences (ESPN) d'un match, avec l'impact des 2 meilleurs buteurs de chaque équipe (avertissement seulement : le modèle n'en tient pas compte).
function topScorersOf(team) {
  return (S.scorers.players || []).filter(p => p.team === team && p.goals >= 1).sort((a, b) => b.goals - a.goals).slice(0, 2);
}
function lineupsApi(q) {
  const id = str(q.id, 200), m = S.byId.get(id);
  if (!m) return err(404, 'Match introuvable');
  return Lineups.get(id).then(d => {
    const imp = (side, team) => {
      const top = topScorersOf(team), tg = top.length ? defenceTable(top[0].comp).ga.get(team) : null;
      return Lineups.impact(d[side], top, tg && tg.gf);
    };
    return ok({ ...d, impact: { home: imp('home', m.home), away: imp('away', m.away) } });
  }, e => err(e.status || 502, e.message));
}
// Top du jour : statut de compo (ids ESPN des titulaires / remplaçants) pour quelques matchs (15 max, cache 10 min par match).
function lineupStatusApi(q) {
  const ids = [...new Set(str(q.ids, 4000).split(',').map(x => x.trim()).filter(Boolean))].slice(0, 15);
  return Promise.allSettled(ids.map(id => (S.byId.has(id) ? Lineups.get(id) : Promise.reject(new Error('inconnu'))))).then(rs => {
    const out = {}, side = t => (t.published ? { starters: t.starters.map(x => ({ id: x.id, name: x.name })), bench: t.bench.map(x => ({ id: x.id, name: x.name })) } : null);
    rs.forEach((r, i) => {
      const d = r.status === 'fulfilled' ? r.value : null;
      out[ids[i]] = d ? { published: d.home.published || d.away.published, home: side(d.home), away: side(d.away), homeTeam: d.home.team, awayTeam: d.away.team } : { published: null };
    });
    return ok(out);
  });
}

// Page « Top du jour » : q.days = 1..3 jours, q.from = 0 (aujourd'hui) ou 1 (à partir de demain).
// Paris les plus sûrs, value bets, buteurs probables, tendances confirmées par le modèle et combiné prudent.
function topApi(q = {}, uctx) {
  const days = Math.min(3, Math.max(1, parseInt(q.days, 10) || 1)), from = parseInt(q.from, 10) === 1 ? 1 : 0, now = Date.now();
  const dates = [];
  for (let k = from; k < from + days; k++) { const d = new Date(); d.setDate(d.getDate() + k); dates.push(isoDate(d)); }
  const ms = S.matches.filter(m => m.status !== 'FINISHED' && dates.includes(m.date) && !isLive(m) && !isOver(m) && (m.ko == null || m.ko > now))
    .sort((a, b) => (a.ko || 0) - (b.ko || 0) || (a.time || '').localeCompare(b.time || ''));
  const bk = activeBankroll(uctx), ctx = { gm: (S.goalMin && S.goalMin.matches) || {} };
  const items = ms.map(m => ({ m, pred: Store.predict(m) })).filter(x => x.pred);
  const safe = [], value = [], trends = [], firstOf = new Map();
  for (const { m, pred } of items) {
    for (const [t, home] of [[m.home, true], [m.away, false]]) if (!firstOf.has(t)) firstOf.set(t, { m, pred, home });
    value.push(...valueRowsOf(m, pred, bk));
    const rel = An.reliability(m);
    if (!rel.ok) continue;
    const base = card(m, false), conf = Conf.stars({ rel });
    for (const x of Top.safeOf(m, pred)) safe.push({ ...base, ...x, conf });
    const listOf = t => (S.teamFin.get(t) || []).filter(x => isLeague(x.comp));
    for (const x of Top.trendsOf(m, pred, listOf, ctx)) trends.push({ ...base, ...x, conf, modelAgrees: true });
  }
  safe.sort((a, b) => b.p - a.p);
  const safeTop = Top.capPerMatch(safe).slice(0, 10);
  value.sort((a, b) => b.conf.stars - a.conf.stars || b.edge - a.edge);
  const trendTop = Top.capPerMatch(Top.sortTrends(trends)).slice(0, 10);
  // Buteurs : classement de la saison du fichier des buteurs, équipe qui joue sur la période (son 1er match).
  const defs = new Map(), players = [];
  for (const p of (S.scorers.players || [])) {
    const nx = firstOf.get(p.team);
    if (!nx || !(p.goals >= 1) || !(p.apps >= 3)) continue;
    if (!defs.has(p.comp)) defs.set(p.comp, defenceTable(p.comp));
    const tg = defs.get(p.comp).ga.get(p.team);
    const est = Top.scorerProb(nx.home ? nx.pred.lambdaH : nx.pred.lambdaA, p.goals, tg && tg.gf);
    if (!est) continue;
    players.push({ ...card(nx.m, false), pid: p.id, name: p.name, team: p.team, pcomp: p.comp, pcompName: (COMPS[p.comp] || {}).name || p.comp, goals: p.goals, apps: p.apps, teamGoals: tg.gf,
      lambda: nx.home ? nx.pred.lambdaH : nx.pred.lambdaA, part: est.part, p: est.p, fair: est.fair });
  }
  players.sort((a, b) => b.p - a.p || b.goals - a.goals);
  return ok({ days, from, dates, total: ms.length, bankroll: bk, safe: safeTop, value: value.slice(0, 10), trends: trendTop, scorers: players.slice(0, 200),
    scorersUpdatedAt: S.scorers.updatedAt || null, combo: Top.pickCombo(safe),
    thresholds: { safeP: Top.SAFE_P, safeOdd: Top.SAFE_ODD, trendP: Top.TREND_P, partCap: Top.PART_CAP } });
}

// Combiné : sélections { id, market } relues côté serveur (proba du modèle et cote actuelles).
function comboApi(body, ctx) {
  const sels = Array.isArray(body.sels) ? body.sels.slice(0, Combo.MAX_LEGS + 1) : [];
  const bk = activeBankroll(ctx), legs = [], missing = [];
  for (const s of sels) {
    const m = S.byId.get(str(s.id, 200));
    const pred = m && m.status !== 'FINISHED' ? Store.predict(m) : null;
    const v = pred && m.odds ? valueBets(pred, m.odds).find(x => x.market === s.market) : null;
    if (!v) { missing.push({ id: str(s.id, 200), market: str(s.market, 10) }); continue; }
    legs.push({ matchId: m.id, id: m.id, home: m.home, away: m.away, compName: (COMPS[m.comp] || {}).name || m.comp, date: m.date, market: v.market, label: v.label, p: v.p, odd: v.odd, edge: v.edge });
  }
  const total = legs.length ? Combo.compute(legs, bk.amount) : null;
  return ok({ bankroll: bk, legs, missing, total });
}

// Routes de paris (bets, bankrolls, stats, CLV, limites) : fichier de l'espace de la requête, connexion requise.
const BET_GET = new Set(['/api/bets']);
const BET_POST = new Set(['/api/bets', '/api/bets/check', '/api/bets/limits', '/api/bets/status', '/api/bets/delete', '/api/bankroll', '/api/bankrolls', '/api/bankrolls/rename', '/api/bankrolls/delete', '/api/bankrolls/active']);
// Routes qui modifient les données communes ou gèrent les espaces : propriétaire uniquement.
const isOwnerOnly = (method, path) => path === '/api/update' || path.startsWith('/api/spaces') || (method === 'POST' && path.startsWith('/api/algos'));

function spacesApi(method, path, body) {
  if (method === 'GET' && path === '/api/spaces') return ok({ spaces: Spaces.listSpaces(Bets) });
  if (method !== 'POST') return null;
  if (path === '/api/spaces') return ok(Spaces.createSpace(body.name, Bets));
  if (path === '/api/spaces/reset') return ok(Spaces.resetCode(str(body.id, 64)));
  if (path === '/api/spaces/delete') return ok(Spaces.deleteSpace(str(body.id, 64)));
  return null;
}

// Routeur pur (testable sans ouvrir de port). ctx : identité de la requête (Spaces.contextOf) ; absent = propriétaire (usage interne, tests).
function handle(method, path, q = {}, body = {}, ctx = Spaces.OWNER) {
  try {
    if (method === 'GET' && path === '/api/me') return ok({ role: ctx.role, name: ctx.space ? ctx.space.name : null, remote: ctx.remote });
    if (method === 'POST' && path === '/api/login') {
      if (ctx.role === 'owner') return err(400, 'Vous êtes déjà propriétaire (accès local).');
      if (!ctx.remote) return err(400, 'Connexion impossible');
      const r = Spaces.login(str(body.name, 80), str(body.code, 80));
      return { status: 200, json: { role: 'guest', name: r.space.name }, cookie: Spaces.cookieHeader(r.token, ctx.secure) };
    }
    if (method === 'POST' && path === '/api/logout') {
      Spaces.closeSession(ctx.token);
      return { status: 200, json: { ok: true }, cookie: Spaces.clearCookieHeader(ctx.secure) };
    }
    if (ctx.role !== 'owner' && isOwnerOnly(method, path)) return err(403, 'Action réservée au propriétaire du site.');
    if ((method === 'GET' && BET_GET.has(path)) || (method === 'POST' && BET_POST.has(path))) {
      const B = betsOf(ctx);
      if (!B) return err(401, 'Connexion requise pour accéder à Mes paris.');
      if (method === 'GET') return ok(B.list(str(q.bankroll, 64), str(q.period, 4)));
      if (path === '/api/bets') return ok(B.add(body));
      if (path === '/api/bets/check') return ok(B.check(body));
      if (path === '/api/bets/limits') return ok(B.setLimits(str(body.id, 64), body));
      if (path === '/api/bets/status') return ok(B.setStatus(str(body.id, 64), body.status));
      if (path === '/api/bets/delete') return ok(B.remove(str(body.id, 64)));
      if (path === '/api/bankroll') return ok(B.setBankroll(body.bankroll, str(body.id, 64)));
      if (path === '/api/bankrolls') return ok(B.createBankroll(body.name, body.bankroll0));
      if (path === '/api/bankrolls/rename') return ok(B.renameBankroll(str(body.id, 64), body.name));
      if (path === '/api/bankrolls/delete') return ok(B.deleteBankroll(str(body.id, 64)));
      if (path === '/api/bankrolls/active') return ok(B.setActive(str(body.id, 64)));
    }
    if (path.startsWith('/api/spaces')) { const r = spacesApi(method, path, body); if (r) return r; }
    if (method === 'GET') {
      if (path === '/api/status') return status(ctx);
      if (path === '/api/matches') return matches(q);
      if (path === '/api/teams') return teams(q);
      if (path === '/api/team') return teamDetail(q);
      if (path === '/api/match') return matchDetail(q, ctx);
      if (path === '/api/value') return value(q, ctx);
      if (path === '/api/today') return todayApi(q, ctx);
      if (path === '/api/top') return topApi(q, ctx);
      if (path === '/api/favorites') return favoritesApi(q);
      if (path === '/api/compare') return compareApi(q);
      if (path === '/api/history') return historyApi(q);
      if (path === '/api/calibration') return ok(Calib.get(S.matches));
      if (path === '/api/matchfind') return matchFind(q);
      if (path === '/api/oddsprofile') return oddsProfileApi(q);
      if (path === '/api/series') return seriesApi(q);
      if (path === '/api/minutes') return minutesRoute(q);
      if (path === '/api/events') return eventsApi(q);
      if (path === '/api/standings') return standings(q);
      if (path === '/api/logos') return ok(Logos.api(S.matches.flatMap(m => [m.home, m.away])));
      if (path === '/api/scorers') return scorers(q);
      if (path === '/api/lineups') return lineupsApi(q);
      if (path === '/api/lineupstatus') return lineupStatusApi(q);
      if (path === '/api/live') return Live.getLive().then(c => ok({ at: c.at, live: c.data }), e => err(502, e.message));
    }
    if (method === 'POST') {
      if (path === '/api/update') return startUpdate();
      if (path === '/api/combo') return comboApi(body, ctx);
    }
    if (path.startsWith('/api/algos')) { const r = algosApi(method, path, q, body); if (r) return r; }
    return err(404, 'Route inconnue');
  } catch (e) { return err(e.status || 400, e.message); }
}

module.exports = { handle, startAutoUpdate };
