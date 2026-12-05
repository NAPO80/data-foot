'use strict';
// Buteurs des championnats, via l'API publique ESPN (non officielle, sans clé).
// - Classement ESPN de la ligue : top 50 buteurs + top 50 passeurs (matchs joués, buts, passes).
// - Feuilles de match ESPN, journée par journée : détail des buts -> penalties, premier buteur,
//   doublés, domicile/extérieur, mi-temps, forme. Les journées terminées sont mises en cache.
const fs = require('fs');
const path = require('path');
const { CACHE, writeJson, fetchText, sleep, seasonCode, seasonOfDate, isoDate } = require('./util');
const { COMPS } = require('./comps');
const { sim } = require('./live');
const Logos = require('./logos');

const LEAGUES = Object.entries(COMPS).filter(([, v]) => v.espnLeague).map(([comp, v]) => ({ comp, slug: v.espnLeague }));
const base = slug => `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}`;
const file = n => path.join(CACHE, n);
const read = n => { try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch { return null; } };
const save = (n, j) => fs.writeFileSync(file(n), JSON.stringify(j));

// "45'+2'" -> 45.02 (pour trier les buts dans l'ordre du match)
const minuteSort = m => { const x = String(m || '').match(/(\d+)'?(?:\+(\d+))?/); return x ? +x[1] + (x[2] ? +x[2] / 100 : 0) : 999; };

function trimLeaders(j) {
  const out = {};
  for (const cat of j.stats || []) for (const l of cat.leaders || []) {
    const a = l.athlete || {};
    if (!a.id) continue;
    const st = n => { const s = (a.statistics || []).find(x => x.name === n); return s ? Number(s.value) : null; };
    out[a.id] = { id: String(a.id), name: a.displayName || a.shortName || '?', teamId: a.team && a.team.id ? String(a.team.id) : null,
      teamName: a.team && (a.team.displayName || a.team.name), apps: st('appearances'), goals: st('totalGoals'), assists: st('goalAssists') };
  }
  return Object.values(out);
}

function trimDay(j) {
  return { events: (j.events || []).map(e => {
    const c = (e.competitions && e.competitions[0]) || {};
    const cs = c.competitors || [];
    const side = s => { const t = cs.find(x => x.homeAway === s) || {}; return { id: t.team ? String(t.team.id) : null, name: t.team ? t.team.displayName : '?', score: Number(t.score) || 0 }; };
    return {
      id: String(e.id), date: e.date, completed: !!(e.status && e.status.type && e.status.type.completed),
      home: side('home'), away: side('away'),
      goals: (c.details || []).filter(d => d.scoringPlay).map(d => {
        const a = (d.athletesInvolved || [])[0] || {};
        return { min: (d.clock && d.clock.displayValue) || '', sort: minuteSort(d.clock && d.clock.displayValue), pid: a.id ? String(a.id) : null,
          name: a.displayName || a.shortName || '?', teamId: d.team && d.team.id ? String(d.team.id) : null, pen: !!d.penaltyKick, og: !!d.ownGoal };
      }),
    };
  }) };
}

// Téléchargement (appelé pendant « Mettre à jour »). matches = matchs connus (pour savoir quels jours interroger).
async function download(log, matches, now = new Date()) {
  const season = seasonCode(now, 0), today = isoDate(now).replace(/-/g, '');
  for (const { comp, slug } of LEAGUES) {
    const r = { leaders: 'ok', fetched: 0, skipped: 0, failed: 0 };
    try { save(`sc_leaders_${comp}.json`, trimLeaders(JSON.parse(await fetchText(`${base(slug)}/statistics`, { timeout: 15000 })))); }
    catch { r.leaders = read(`sc_leaders_${comp}.json`) ? 'cache' : 'échec'; }
    const days = [...new Set(matches.filter(m => m.comp === comp && m.season === season && m.status === 'FINISHED').map(m => m.date.replace(/-/g, '')))].sort();
    for (const day of days) {
      const name = `sc_day_${comp}_${day}.json`, c = read(name);
      if (c && day < today && c.events.length && c.events.every(e => e.completed)) { r.skipped++; continue; }
      try { const j = JSON.parse(await fetchText(`${base(slug)}/scoreboard?dates=${day}`, { timeout: 15000 })); Logos.ingest(j, comp); save(name, trimDay(j)); r.fetched++; }
      catch { r.failed++; }
      await sleep(120);
    }
    // Saison précédente (minutes de buts) : téléchargée une seule fois, cache permanent car terminée ; échec silencieux par jour.
    const prev = seasonCode(now, -1), pr = { fetched: 0, skipped: 0, failed: 0 };
    const pdays = [...new Set(matches.filter(m => m.comp === comp && m.season === prev && m.status === 'FINISHED').map(m => m.date.replace(/-/g, '')))].sort();
    for (const day of pdays) {
      const name = `sc_day_${comp}_${day}.json`, c = read(name);
      if (c && c.events.length && c.events.every(e => e.completed)) { pr.skipped++; continue; }
      try { save(name, trimDay(JSON.parse(await fetchText(`${base(slug)}/scoreboard?dates=${day}`, { timeout: 15000 })))); pr.fetched++; }
      catch { pr.failed++; }
      await sleep(150);
    }
    if (pdays.length) log(`[ESPN minutes] ${comp} saison ${prev} : ${pr.fetched} journée(s) téléchargée(s), ${pr.skipped} en cache, ${pr.failed} échec(s)`);
    log(`[ESPN buteurs] ${comp} : classement ${r.leaders}, ${r.fetched} journée(s) téléchargée(s), ${r.skipped} en cache, ${r.failed} échec(s)`);
  }
}

// Construction de data/scorers.json à partir du cache.
function build(matches, now = new Date()) {
  const season = seasonCode(now, 0);
  const files = fs.existsSync(CACHE) ? fs.readdirSync(CACHE) : [];
  const players = [];
  for (const { comp } of LEAGUES) {
    const leaders = read(`sc_leaders_${comp}.json`) || [];
    const events = files.filter(f => f.startsWith(`sc_day_${comp}_`)).map(read).filter(Boolean)
      .flatMap(d => d.events).filter(e => e.completed && seasonOfDate(String(e.date).slice(0, 10)) === season).sort((a, b) => a.date.localeCompare(b.date));

    // Équipe ESPN (id) -> nom local, en retrouvant chaque match ESPN dans nos données (coup d'envoi proche + noms proches).
    const ours = matches.filter(m => m.comp === comp && m.season === season && m.ko != null);
    const teamName = {};
    for (const e of events) {
      const ko = Date.parse(e.date);
      let best = null, bs = 0;
      for (const m of ours) {
        if (Math.abs(m.ko - ko) > 3 * 3600 * 1000) continue;
        const s = sim(m.home, e.home.name) + sim(m.away, e.away.name);
        if (s > bs) { bs = s; best = m; }
      }
      if (best && bs >= 1) { teamName[e.home.id] = best.home; teamName[e.away.id] = best.away; }
    }

    const P = new Map();
    const get = (pid, name, teamId) => {
      if (!P.has(pid)) P.set(pid, { id: pid, name, teamId, evGoals: 0, pens: 0, home: 0, away: 0, h1: 0, h2: 0, first: 0, braces: 0, scoredIn: 0, byEvent: {} });
      return P.get(pid);
    };
    const teamEvents = {}; // teamId -> [{id, date}] dans l'ordre
    for (const e of events) {
      for (const t of [e.home, e.away]) if (t.id) (teamEvents[t.id] = teamEvents[t.id] || []).push(e.id);
      const all = e.goals.slice().sort((a, b) => a.sort - b.sort);
      const per = new Map();
      for (const g of all) {
        if (g.og || !g.pid) continue;
        const p = get(g.pid, g.name, g.teamId);
        p.evGoals++;
        if (g.pen) p.pens++;
        if (g.teamId === e.home.id) p.home++; else p.away++;
        if (g.sort < 46) p.h1++; else p.h2++;
        per.set(g.pid, (per.get(g.pid) || 0) + 1);
      }
      if (all[0] && !all[0].og && all[0].pid) get(all[0].pid, all[0].name, all[0].teamId).first++;
      for (const [pid, n] of per) { const p = P.get(pid); p.scoredIn++; if (n >= 2) p.braces++; p.byEvent[e.id] = n; }
    }

    const ids = new Set([...leaders.map(l => l.id), ...P.keys()]);
    for (const id of ids) {
      const l = leaders.find(x => x.id === id) || {}, p = P.get(id) || {};
      const teamId = l.teamId || p.teamId;
      const goals = l.goals != null ? l.goals : p.evGoals || 0;
      if (!goals && !l.assists) continue;
      const apps = l.apps != null ? l.apps : null;
      const last5 = (teamEvents[teamId] || []).slice(-5).map(eid => (p.byEvent && p.byEvent[eid]) || 0);
      players.push({
        id, comp, name: l.name || p.name, team: teamName[teamId] || l.teamName || '?',
        apps, goals, assists: l.assists != null ? l.assists : null,
        pens: p.pens || 0, npg: goals - (p.pens || 0), gpm: apps ? goals / apps : null,
        scoredIn: p.scoredIn || 0, anytime: apps ? Math.min(1, (p.scoredIn || 0) / apps) : null,
        braces: p.braces || 0, first: p.first || 0, home: p.home || 0, away: p.away || 0, h1: p.h1 || 0, h2: p.h2 || 0,
        last5, detailed: p.evGoals || 0,
      });
    }
  }
  writeJson('scorers.json', { updatedAt: now.toISOString(), season, players });
  return players.length;
}

module.exports = { download, build, trimDay, trimLeaders, minuteSort, LEAGUES };
