'use strict';
const fs = require('fs');
const path = require('path');
const { CACHE, ensureDirs, writeJson, readJson, fetchText, isoDate, sleep, seasonCode } = require('./util');
const Scorers = require('./scorers');
const { COMPS, isLeague } = require('./comps');
const { teamKey } = require('./aliases');
const S = require('./sources');
const Logos = require('./logos');

const LEAGUES = Object.keys(COMPS).filter(c => COMPS[c].league);
const FD_ORG = Object.entries(COMPS).filter(([, v]) => v.fdorg).map(([k, v]) => ({ comp: k, code: v.fdorg }));

const cacheFile = n => path.join(CACHE, n);
const readCache = n => { try { return fs.readFileSync(cacheFile(n), 'utf8'); } catch { return null; } };

// Télécharge vers le cache ; en cas d'échec réseau, garde l'ancienne copie. Retourne {ok, state, error}.
async function download(url, name, { validate, headers } = {}) {
  try {
    const txt = await fetchText(url, { headers });
    if (validate && !validate(txt)) return { ok: false, state: 'absent', error: 'contenu inattendu' };
    fs.writeFileSync(cacheFile(name), txt);
    return { ok: true, state: 'frais' };
  } catch (e) {
    const error = e.message + (e.cause && e.cause.code ? ' (' + e.cause.code + ')' : '');
    const state = /HTTP 404/.test(error) ? 'absent' : (readCache(name) !== null ? 'cache' : 'echec');
    return { ok: false, state, error };
  }
}

const isFdCsv = t => /HomeTeam/.test(t.slice(0, 600)) && /Date/.test(t.slice(0, 600));
const seasonDash = (offset, now) => { const c = seasonCode(now, offset); const a = 2000 + +c.slice(0, 2); return `${a}-${c.slice(2)}`; };

const ymd = d => isoDate(d).replace(/-/g, '');
// Réduit la réponse ESPN aux champs utiles (cache léger).
function trimEspn(j) {
  return { events: (j.events || []).map(e => ({ date: e.date, season: { slug: e.season && e.season.slug }, status: { type: { name: e.status && e.status.type && e.status.type.name, completed: !!(e.status && e.status.type && e.status.type.completed) } },
    competitions: [{ competitors: ((e.competitions && e.competitions[0] && e.competitions[0].competitors) || []).map(c => ({ homeAway: c.homeAway, score: c.score, team: { displayName: c.team && c.team.displayName } })) }] })) };
}
async function downloadEspn(comp, slug, now) {
  const res = { fetched: 0, skipped: 0, failed: 0 };
  const startYear = +('20' + seasonCode(now, 0).slice(0, 2));
  const end = new Date(now.getTime() + 14 * 86400000), today = ymd(now);
  for (let d = new Date(startYear, 6, 1); d <= end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    if (![2, 3, 4].includes(d.getDay())) continue;
    const day = ymd(d), name = `espn_${comp}_${day}.json`;
    const cached = readCache(name);
    if (cached !== null && day < today) {
      try { if ((JSON.parse(cached).events || []).every(e => e.status.type.completed)) { res.skipped++; continue; } } catch { /* re-télécharger */ }
    }
    try {
      const txt = await fetchText(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${day}`, { timeout: 15000 });
      const j = JSON.parse(txt);
      try { Logos.ingest(j, comp); } catch { /* sans incidence */ }
      fs.writeFileSync(cacheFile(name), JSON.stringify(trimEspn(j)));
      res.fetched++;
    } catch { res.failed++; }
    await sleep(150);
  }
  return res;
}

// Championnats : calendrier et résultats ESPN sur une fenêtre glissante (J-4 à J+14), tous les jours.
// Comble les matchs au-delà de la semaine couverte par fixtures.csv et les résultats pas encore publiés dans les CSV.
async function downloadEspnWindow(comp, slug, now, back = 4, fwd = 14) {
  const res = { fetched: 0, skipped: 0, failed: 0 }, today = ymd(now);
  for (let i = -back; i <= fwd; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i), day = ymd(d), name = `espn_${comp}_${day}.json`;
    const cached = readCache(name);
    if (cached !== null && day < today) {
      try { if ((JSON.parse(cached).events || []).every(e => e.status.type.completed)) { res.skipped++; continue; } } catch { /* re-télécharger */ }
    }
    try {
      const j = JSON.parse(await fetchText(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${day}`, { timeout: 15000 }));
      try { Logos.ingest(j, comp); } catch { /* sans incidence */ }
      fs.writeFileSync(cacheFile(name), JSON.stringify(trimEspn(j)));
      res.fetched++;
    } catch { res.failed++; }
    await sleep(120);
  }
  return res;
}

// Phase 1 : téléchargement dans data/cache
async function download_all(log, env) {
  ensureDirs();
  const now = new Date();
  const report = [];
  const add = (source, item, r) => { report.push({ source, item, state: r.state, error: r.error || null }); log(`[${source}] ${item} : ${r.state}${r.error ? ' - ' + r.error : ''}`); };

  // 1. football-data.co.uk (saison en cours + précédente ; antépénultième si la nouvelle saison n'existe pas encore)
  let seasons = [seasonCode(now, 0), seasonCode(now, -1)];
  const probe = await download(`https://www.football-data.co.uk/mmz4281/${seasons[0]}/E0.csv`, `fd_${seasons[0]}_E0.csv`, { validate: isFdCsv });
  add('football-data.co.uk', `${seasons[0]}/E0`, probe);
  if (probe.state === 'absent') seasons = [seasonCode(now, -1), seasonCode(now, -2)];
  for (const s of seasons) for (const c of LEAGUES) {
    if (s === seasons[0] && c === 'E0' && probe.ok) continue;
    add('football-data.co.uk', `${s}/${c}`, await download(`https://www.football-data.co.uk/mmz4281/${s}/${c}.csv`, `fd_${s}_${c}.csv`, { validate: isFdCsv }));
  }
  // 1 bis. Archives : 6 saisons plus anciennes, téléchargées une seule fois (une saison terminée ne change plus).
  // Elles servent aux tests sur le passé (algorithmes, fiabilité, profilage de cotes) et à l'Elo.
  for (let off = -2; off >= -7; off--) {
    const s = seasonCode(now, off);
    if (seasons.includes(s)) continue;
    for (const c of LEAGUES) {
      if (readCache(`fd_${s}_${c}.csv`) !== null) continue;
      add('football-data.co.uk (archive)', `${s}/${c}`, await download(`https://www.football-data.co.uk/mmz4281/${s}/${c}.csv`, `fd_${s}_${c}.csv`, { validate: isFdCsv }));
    }
  }
  add('football-data.co.uk', 'fixtures (à venir + cotes)', await download('https://www.football-data.co.uk/fixtures.csv', 'fd_fixtures.csv', { validate: isFdCsv }));

  // 2. ClubElo
  add('ClubElo', isoDate(now), await download(`http://api.clubelo.com/${isoDate(now)}`, 'elo.csv', { validate: t => /Club,Country/.test(t.slice(0, 200)) }));

  // 3. openfootball (CL / EL / ECL)
  for (const off of [0, -1]) {
    const sd = seasonDash(off, now);
    for (const [comp, v] of Object.entries(COMPS)) {
      if (!v.openfootball) continue;
      add('openfootball', `${comp} ${sd}`, await download(`https://raw.githubusercontent.com/openfootball/europe-champions-league/master/${sd}/${v.openfootball}`, `of_${sd}_${v.openfootball}`, { validate: t => / v /.test(t) }));
    }
  }

  // 3b. ESPN (API publique non officielle) : EL, ECL et LDC, jour par jour (mardi à jeudi), depuis le 1er juillet de la saison
  for (const [comp, v] of Object.entries(COMPS)) {
    if (!v.espn) continue;
    const r = await downloadEspn(comp, v.espn, now);
    report.push({ source: 'ESPN', item: comp, state: r.failed ? 'cache' : 'frais', error: r.failed ? `${r.failed} jour(s) en échec` : null });
    log(`[ESPN] ${comp} : ${r.fetched} jour(s) téléchargés, ${r.skipped} en cache, ${r.failed} échec(s)`);
  }

  // 3b bis. ESPN : calendrier/résultats récents des championnats
  for (const [comp, v] of Object.entries(COMPS)) {
    if (!v.espnLeague) continue;
    const r = await downloadEspnWindow(comp, v.espnLeague, now);
    report.push({ source: 'ESPN calendrier', item: comp, state: r.failed ? 'cache' : 'frais', error: r.failed ? `${r.failed} jour(s) en échec` : null });
    log(`[ESPN calendrier] ${comp} : ${r.fetched} jour(s) téléchargés, ${r.skipped} en cache, ${r.failed} échec(s)`);
  }

  // 3c. ESPN : buteurs des championnats (classement + feuilles de match)
  try { await Scorers.download(log, readJson('matches.json', []), now); }
  catch (e) { log('[ESPN buteurs] erreur : ' + e.message); }

  // 3d. ESPN : logos des équipes et des compétitions
  try { await Logos.download(log); } catch (e) { log('[ESPN logos] erreur : ' + e.message); }

  // 4. football-data.org (clé optionnelle, 10 requêtes/minute en gratuit)
  const key = env.FOOTBALL_DATA_ORG_KEY;
  if (!key) { report.push({ source: 'football-data.org', item: 'tout', state: 'ignoré', error: 'pas de clé FOOTBALL_DATA_ORG_KEY' }); log('[football-data.org] ignoré (pas de clé)'); }
  else {
    const headers = { 'X-Auth-Token': key };
    const jobs = FD_ORG.map(x => ({ ...x, status: 'SCHEDULED,TIMED', file: `fdorg_${x.code}_up.json` }));
    jobs.push({ comp: 'CL', code: 'CL', status: 'FINISHED', file: 'fdorg_CL_done.json' });
    let stop = false;
    for (const j of jobs) {
      if (stop) { report.push({ source: 'football-data.org', item: j.code, state: 'ignoré', error: 'arrêt après erreur' }); continue; }
      const r = await download(`https://api.football-data.org/v4/competitions/${j.code}/matches?status=${j.status}`, j.file, { headers, validate: t => t.trim().startsWith('{') });
      add('football-data.org', `${j.code} ${j.status}`, r);
      if (/HTTP 40[13]|HTTP 429/.test(r.error || '')) stop = true;
      await sleep(7000);
    }
  }
  return report;
}

// Un même club peut garder deux graphies selon la source (ex. "Atalanta" / "Atalanta BC") : on retient une graphie
// par clé de rapprochement, en priorité celle des championnats (football-data.co.uk), sinon la plus fréquente.
function unifyNames(matches) {
  const cnt = new Map();
  for (const m of matches) for (const t of [m.home, m.away]) {
    const k = teamKey(t), c = cnt.get(k) || new Map();
    c.set(t, (c.get(t) || 0) + (isLeague(m.comp) ? 1e6 : 1)); cnt.set(k, c);
  }
  const best = new Map([...cnt].map(([k, c]) => [k, [...c].sort((a, b) => b[1] - a[1])[0][0]]));
  for (const m of matches) { m.home = best.get(teamKey(m.home)); m.away = best.get(teamKey(m.away)); }
  return matches;
}

let lastUnknown = [];
// Phase 2 : reconstruction de matches.json / elo.json depuis le cache
function rebuild(log = () => {}) {
  const now = new Date();
  const horizon = isoDate(new Date(now.getTime() + 45 * 86400000));
  const lists = { results: [], upcoming: [], fdorg: [], of: [], espn: [] };
  const files = fs.existsSync(CACHE) ? fs.readdirSync(CACHE) : [];
  for (const f of files) {
    const txt = readCache(f);
    try {
      let m;
      if ((m = f.match(/^fd_(\d{4})_(\w+)\.csv$/))) lists.results.push(...S.parseFdCoUk(txt, m[2], { season: m[1] }));   // saison = celle du fichier (ex. 2019-20 finie en août)
      else if (f === 'fd_fixtures.csv') lists.upcoming.push(...S.parseFdCoUk(txt, null, { fixtures: true }).filter(x => COMPS[x.comp]));
      else if ((m = f.match(/^of_(\d{4})-\d\d_(.+)$/))) {
        const comp = Object.keys(COMPS).find(c => COMPS[c].openfootball === m[2]);
        lists.of.push(...S.parseOpenFootball(txt, comp, +m[1]));
      } else if ((m = f.match(/^espn_(\w+)_\d{8}\.json$/))) lists.espn.push(...S.parseEspn(JSON.parse(txt), m[1]));
      else if (/^fdorg_.*\.json$/.test(f)) lists.fdorg.push(...S.parseFdOrg(JSON.parse(txt)));
    } catch (e) { log(`cache ${f} illisible : ${e.message}`); }
  }
  lists.fdorg = lists.fdorg.filter(x => x.status === 'FINISHED' || x.date <= horizon);
  // Championnats : un match ESPN n'est gardé que si les deux clubs sont déjà connus dans ce championnat (CSV). Un nom
  // ESPN non reconnu créerait sinon un faux club en double dans le classement et le modèle.
  const known = new Map();
  for (const x of [...lists.results, ...lists.upcoming]) { const k = known.get(x.comp) || new Set(); k.add(teamKey(x.home)); k.add(teamKey(x.away)); known.set(x.comp, k); }
  const unknown = new Set();
  lists.espn = lists.espn.filter(x => {
    if (!isLeague(x.comp)) return true;
    const k = known.get(x.comp); if (!k) return false;
    const ok = k.has(teamKey(x.home)) && k.has(teamKey(x.away));
    if (!ok) for (const t of [x.home, x.away]) if (!k.has(teamKey(t))) unknown.add(`${x.comp} ${t}`);
    return ok;
  });
  if (unknown.size) log(`ESPN : ${unknown.size} nom(s) de club non reconnu(s), matchs ignorés : ${[...unknown].slice(0, 20).join(', ')}`);
  lastUnknown = [...unknown];
  // Priorité : CSV (résultats + stats) > fixtures.csv (cotes) > openfootball > football-data.org
  const matches = unifyNames(S.mergeMatches([lists.results, lists.upcoming, lists.of, lists.espn, lists.fdorg]));
  // Un match "à venir" dont la date est passée depuis plus de 3 jours et sans résultat est ignoré (données périmées).
  const stale = isoDate(new Date(now.getTime() - 3 * 86400000));
  const clean = matches.filter(m => m.status === 'FINISHED' || m.date >= stale);
  writeJson('matches.json', clean);
  try { require('./calibration').refresh(clean); } catch (e) { log('Calibration : erreur ' + e.message); }
  try { Logos.fromCache(); } catch (e) { log('Logos : erreur ' + e.message); }
  try { log(`Buteurs : ${Scorers.build(clean, now)} joueur(s).`); } catch (e) { log('Buteurs : erreur ' + e.message); }
  try { require('./goalMinutes').build(clean, log); } catch (e) { log('Minutes de buts : erreur ' + e.message); }

  const eloTxt = readCache('elo.csv');
  let eloCount = 0;
  if (eloTxt) { const clubs = S.parseClubElo(eloTxt); eloCount = Object.keys(clubs).length; writeJson('elo.json', { date: isoDate(now), clubs }); }
  return { matches: clean.length, finished: clean.filter(m => m.status === 'FINISHED').length, upcoming: clean.filter(m => m.status !== 'FINISHED').length, elo: eloCount };
}

let running = false;
async function runUpdate(log = console.log, env = process.env) {
  if (running) throw new Error('Une mise à jour est déjà en cours');
  running = true;
  try {
    log('Téléchargement des sources...');
    const report = await download_all(log, env);
    const summary = rebuild(log);
    const meta = { updatedAt: new Date().toISOString(), summary, report };
    writeJson('meta.json', meta);
    log(`Terminé : ${summary.matches} matchs (${summary.finished} joués, ${summary.upcoming} à venir), ${summary.elo} clubs Elo.`);
    return meta;
  } finally { running = false; }
}

module.exports = { runUpdate, rebuild, isRunning: () => running, unknownNames: () => lastUnknown };
