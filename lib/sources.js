'use strict';
const { parseCSV } = require('./csv');
const { canon, teamKey } = require('./aliases');
const { isoDate, seasonOfDate, hhmm, wallToLocal } = require('./util');
const { FDORG_TO_COMP } = require('./comps');

const num = v => { if (v === undefined || v === null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const odd = v => { const n = num(v); return n && n > 1 ? n : null; };

function matchId(m) { return [m.comp, m.season, teamKey(m.home), teamKey(m.away)].join('|').replace(/\s+/g, '-'); }

function csvDate(s) {
  const m = String(s).match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  let y = +m[3]; if (y < 100) y += 2000;
  return `${y}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
}
const pick = (r, ...cols) => { for (const c of cols) { const v = odd(r[c]); if (v) return v; } return null; };

function oddsFrom(r) {
  const o = { h: pick(r, 'AvgH', 'B365H', 'PSH'), d: pick(r, 'AvgD', 'B365D', 'PSD'), a: pick(r, 'AvgA', 'B365A', 'PSA'),
    o: pick(r, 'Avg>2.5', 'B365>2.5', 'P>2.5'), u: pick(r, 'Avg<2.5', 'B365<2.5', 'P<2.5') };
  const b = { h: pick(r, 'MaxH'), d: pick(r, 'MaxD'), a: pick(r, 'MaxA'), o: pick(r, 'Max>2.5'), u: pick(r, 'Max<2.5') };
  const has = x => Object.values(x).some(Boolean);
  return { odds: has(o) ? o : null, best: has(b) ? b : null };
}

// Cotes de clôture (colonnes ...C... depuis 2019-20). Chaque triplet 1N2 / paire +-2,5 vient d'UNE SEULE source
// (moyenne du marché AvgC, sinon Pinnacle PSC, sinon Bet365 B365C) pour que la marge puisse être retirée proprement.
const CLOSE_SETS = {
  x: [['AvgCH', 'AvgCD', 'AvgCA'], ['PSCH', 'PSCD', 'PSCA'], ['B365CH', 'B365CD', 'B365CA']],
  ou: [['AvgC>2.5', 'AvgC<2.5'], ['PC>2.5', 'PC<2.5'], ['B365C>2.5', 'B365C<2.5']],
};
const closeSet = (r, sets) => { for (const s of sets) { const v = s.map(c => odd(r[c])); if (v.every(Boolean)) return v; } return null; };
function closingFrom(r) {
  const x = closeSet(r, CLOSE_SETS.x), ou = closeSet(r, CLOSE_SETS.ou);
  const c = { h: x ? x[0] : null, d: x ? x[1] : null, a: x ? x[2] : null, o: ou ? ou[0] : null, u: ou ? ou[1] : null };
  const b = { h: pick(r, 'MaxCH'), d: pick(r, 'MaxCD'), a: pick(r, 'MaxCA'), o: pick(r, 'MaxC>2.5'), u: pick(r, 'MaxC<2.5') };
  const has = v => Object.values(v).some(Boolean);
  return { closing: has(c) ? c : null, closingBest: has(b) ? b : null };
}

// football-data.co.uk : fichier de saison (résultats) ou fixtures.csv (à venir)
function parseFdCoUk(text, comp, { fixtures = false, season = null } = {}) {
  const out = [];
  for (const r of parseCSV(text)) {
    const rawDate = csvDate(r.Date);
    if (!rawDate || !r.HomeTeam || !r.AwayTeam) continue;
    // football-data.co.uk donne l'heure anglaise : conversion en heure locale.
    const { date, time, ko } = wallToLocal(rawDate, r.Time, 'Europe/London');
    const played = r.FTHG !== '' && r.FTHG !== undefined && num(r.FTHG) !== null;
    if (!fixtures && !played) continue;
    const c = fixtures ? r.Div : comp;
    const m = {
      comp: c, season: season || seasonOfDate(rawDate), date, time, ko,
      home: canon(r.HomeTeam), away: canon(r.AwayTeam),
      status: played ? 'FINISHED' : 'SCHEDULED',
      hg: played ? num(r.FTHG) : null, ag: played ? num(r.FTAG) : null,
      hthg: num(r.HTHG), htag: num(r.HTAG), htr: r.HTR || null,
      hs: num(r.HS), as: num(r.AS), hst: num(r.HST), ast: num(r.AST),
      hc: num(r.HC), ac: num(r.AC), hy: num(r.HY), ay: num(r.AY), hr: num(r.HR), ar: num(r.AR),
      ...oddsFrom(r), ...closingFrom(r), src: fixtures ? 'fd.co.uk/fixtures' : 'fd.co.uk',
    };
    out.push(m);
  }
  return out;
}

// openfootball (texte brut Football.TXT)
const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
function parseOpenFootball(text, comp, seasonStartYear) {
  const out = [];
  let year = seasonStartYear, lastMonth = null, date = null, round = '';
  for (let line of text.split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const rm = line.match(/^[▪»]\s*(.+)$/);
    if (rm) { round = rm[1].trim(); continue; }
    const dm = line.match(/^\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+([A-Z][a-z]{2})\s+(\d{1,2})(?:\s+(\d{4}))?\s*$/);
    if (dm) {
      const mo = MONTHS[dm[1]];
      if (dm[3]) year = +dm[3]; else if (lastMonth && mo < lastMonth && lastMonth >= 8 && mo <= 7) year += 1;
      lastMonth = mo;
      date = `${year}-${String(mo).padStart(2, '0')}-${String(dm[2]).padStart(2, '0')}`;
      continue;
    }
    if (!date || !/^\s+/.test(line)) continue;
    line = line.replace(/\s+@\s.*$/, '').trimEnd();
    const mm = line.match(/^\s*(?:(\d{1,2}[:.]\d{2})\s+)?(.+?)\s+v\s+(.+?)(?:\s+(\d+)-(\d+)\b.*)?$/);
    if (!mm) continue;
    const played = mm[4] !== undefined;
    let hg = played ? +mm[4] : null, ag = played ? +mm[5] : null;
    const aet = line.match(/(\d+)-(\d+)\s+a\.e\.t\./); // prolongation : score après 120 min (les tirs au but sont ignorés)
    if (played && aet) { hg = +aet[1]; ag = +aet[2]; }
    out.push({
      comp, season: seasonOfDate(date), ...wallToLocal(date, mm[1] ? mm[1].replace('.', ':') : null, 'Europe/Paris'),
      home: canon(mm[2].trim()), away: canon(mm[3].trim()), round,
      status: played ? 'FINISHED' : 'SCHEDULED', hg, ag,
      src: 'openfootball',
    });
  }
  return out;
}

// football-data.org v4
function parseFdOrg(json) {
  const out = [];
  for (const x of json.matches || []) {
    const comp = FDORG_TO_COMP[x.competition && x.competition.code];
    if (!comp || !x.homeTeam || !x.awayTeam || !x.homeTeam.name || !x.awayTeam.name) continue;
    const d = new Date(x.utcDate);
    const date = isoDate(d);
    const ft = x.score && x.score.fullTime;
    const played = x.status === 'FINISHED' && ft && ft.home !== null;
    out.push({
      comp, season: seasonOfDate(date), date, time: hhmm(d), ko: d.getTime(),
      home: canon(x.homeTeam.name), away: canon(x.awayTeam.name), round: x.stage || '',
      status: played ? 'FINISHED' : 'SCHEDULED', hg: played ? ft.home : null, ag: played ? ft.away : null, src: 'football-data.org',
    });
  }
  return out;
}

// ESPN (API publique non officielle) : un fichier de cache = une journée d'une compétition
function parseEspn(json, comp) {
  const out = [];
  for (const e of (json && json.events) || []) {
    const t = e.status && e.status.type;
    if (!t || /POSTPONED|CANCEL|ABANDON|SUSPEND/.test(t.name || '')) continue;
    const c = (e.competitions && e.competitions[0] && e.competitions[0].competitors) || [];
    const h = c.find(x => x.homeAway === 'home'), a = c.find(x => x.homeAway === 'away');
    if (!h || !a || !h.team || !a.team) continue;
    const d = new Date(e.date);
    if (isNaN(d)) continue;
    const date = isoDate(d), done = !!t.completed;
    out.push({
      comp, season: seasonOfDate(date), date, time: hhmm(d), ko: d.getTime(),
      home: canon(h.team.displayName), away: canon(a.team.displayName), round: (e.season && e.season.slug) || '',
      status: done ? 'FINISHED' : 'SCHEDULED', hg: done ? num(h.score) : null, ag: done ? num(a.score) : null, src: 'espn',
    });
  }
  return out.filter(m => m.status !== 'FINISHED' || (m.hg !== null && m.ag !== null));
}

// ClubElo : Rank,Club,Country,Level,Elo,From,To
function parseClubElo(text) {
  const clubs = {};
  for (const r of parseCSV(text)) {
    const elo = num(r.Elo);
    if (!r.Club || elo === null) continue;
    clubs[teamKey(r.Club)] = { name: canon(r.Club), elo: Math.round(elo * 10) / 10, country: r.Country, level: num(r.Level) };
  }
  return clubs;
}

// Fusion : les sources sont traitées par priorité décroissante ; une source de rang inférieur ne fait que combler les trous.
function mergeMatches(lists) {
  const groups = new Map(); // id de base -> entrées (même affiche jouée à plusieurs dates, ex. Coupes d'Europe)
  const dayDiff = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
  for (const list of lists) {
    for (const m of list) {
      const base = matchId(m);
      const arr = groups.get(base) || [];
      groups.set(base, arr);
      const ex = arr.find(e => dayDiff(e.date, m.date) <= 3);
      if (!ex) { arr.push({ ...m, id: arr.length ? base + '|' + m.date : base }); continue; }
      if (ex.status !== 'FINISHED' && m.status === 'FINISHED') Object.assign(ex, { status: 'FINISHED', hg: m.hg, ag: m.ag, date: m.date });
      for (const [k, v] of Object.entries(m)) {
        if (k !== 'id' && (ex[k] === undefined || ex[k] === null || ex[k] === '') && v !== null && v !== undefined) ex[k] = v;
      }
    }
  }
  return [...groups.values()].flat().sort((a, b) => a.date.localeCompare(b.date));
}

module.exports = { closingFrom, parseEspn, parseFdCoUk, parseOpenFootball, parseFdOrg, parseClubElo, mergeMatches, matchId };
