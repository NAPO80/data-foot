'use strict';
const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const pct = (a, f) => (a.length ? a.filter(f).length / a.length : null);

// Vue d'un match du point de vue d'une équipe.
function view(m, team) {
  const home = m.home === team;
  const g = (h, a) => (home ? h : a);
  return {
    id: m.id, date: m.date, comp: m.comp, home, opp: home ? m.away : m.home,
    gf: g(m.hg, m.ag), ga: g(m.ag, m.hg), cf: g(m.hc, m.ac), ca: g(m.ac, m.hc),
    yc: g(m.hy, m.ay), rc: g(m.hr, m.ar), sf: g(m.hs, m.as), sotf: g(m.hst, m.ast),
    total: m.hg + m.ag, btts: m.hg > 0 && m.ag > 0,
    res: m.hg === m.ag ? 'N' : (g(m.hg > m.ag, m.ag > m.hg) ? 'V' : 'D'),
  };
}

function summary(vs) {
  const withC = vs.filter(v => v.cf != null && v.ca != null), withY = vs.filter(v => v.yc != null);
  return {
    n: vs.length,
    v: vs.filter(v => v.res === 'V').length, nul: vs.filter(v => v.res === 'N').length, d: vs.filter(v => v.res === 'D').length,
    gf: avg(vs.map(v => v.gf)), ga: avg(vs.map(v => v.ga)),
    over25: pct(vs, v => v.total > 2.5), btts: pct(vs, v => v.btts),
    cornersFor: avg(withC.map(v => v.cf)), cornersAgainst: avg(withC.map(v => v.ca)),
    cornersTotal: avg(withC.map(v => v.cf + v.ca)),
    yellow: avg(withY.map(v => v.yc)), red: avg(withY.map(v => v.rc || 0)),
    shots: avg(vs.filter(v => v.sf != null).map(v => v.sf)), shotsOnTarget: avg(vs.filter(v => v.sotf != null).map(v => v.sotf)),
  };
}

/** finished : matchs terminés de l'équipe (tous championnats), triés par date croissante. */
function teamStats(team, finished) {
  const vs = finished.map(m => view(m, team));
  return {
    all: summary(vs), home: summary(vs.filter(v => v.home)), away: summary(vs.filter(v => !v.home)),
    form: vs.slice(-5).reverse(), last: vs.slice(-10).reverse(),
  };
}

// Elo interne approximatif (K=20, départ 1500) : uniquement comparable à l'intérieur d'une même ligue.
function internalElo(matches) {
  const r = {};
  const g = t => (r[t] === undefined ? (r[t] = 1500) : r[t]);
  for (const m of matches) {
    if (m.status !== 'FINISHED' || m.hg == null || !/^(E|SP|I|D|F)/.test(m.comp)) continue;
    const eh = g(m.home), ea = g(m.away);
    const exp = 1 / (1 + Math.pow(10, -(eh + 60 - ea) / 400));
    const s = m.hg > m.ag ? 1 : m.hg === m.ag ? 0.5 : 0;
    const k = 20 * (1 + Math.min(Math.abs(m.hg - m.ag), 3) * 0.25);
    r[m.home] = eh + k * (s - exp); r[m.away] = ea - k * (s - exp);
  }
  return r;
}

module.exports = { teamStats, internalElo, view, avg };
