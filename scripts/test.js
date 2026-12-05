'use strict';
// Tests de logique sans ouvrir de port : node scripts/test.js
const assert = require('assert');
const M = require('../lib/model');
const { parseClubElo, parseOpenFootball, parseEspn } = require('../lib/sources');
const Store = require('../lib/store');
const { handle } = require('../lib/api');
const An = require('../lib/analysis');
const Bets = require('../lib/bets');
const OP = require('../lib/oddsprofile');
const Al = require('../lib/algos');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok -', name); };
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);

t('Poisson : 1N2 somme à 1, over/under et BTTS cohérents', () => {
  for (const [lh, la] of [[1.5, 1.1], [0.4, 3.2], [2.2, 2.2]]) {
    const s = M.summarize(M.scoreGrid(lh, la));
    near(s.p1 + s.pX + s.p2, 1); near(s.over25 + s.under25, 1); near(s.btts + s.bttsNo, 1);
    near(s.fair['1'], 1 / s.p1);
  }
  const s = M.summarize(M.scoreGrid(2.5, 0.6)); assert.ok(s.p1 > s.p2);
});
t('Value bets : marge = p*cote-1', () => {
  const p = M.summarize(M.scoreGrid(1.8, 0.9));
  const v = M.valueBets(p, { h: 2.0, d: 3.5, a: 4.0, o: 1.9, u: 1.95 });
  near(v[0].edge, p.p1 * 2.0 - 1); assert.strictEqual(v.length, 5);
});
t('ClubElo : parse CSV', () => {
  const c = parseClubElo('Rank,Club,Country,Level,Elo,From,To\nNone,Man City,ENG,1,2050.3,2026-12-01,2026-12-05\nNone,Paris SG,FRA,1,1980,2026-12-01,2026-12-05\n');
  assert.strictEqual(Object.keys(c).length, 2); assert.strictEqual(c['man city'].elo, 2050.3);
});
t('openfootball : score après prolongation, année du calendrier', () => {
  const m = parseOpenFootball('▪ Finals\n  Sat May 30 2026\n    18:00  Paris Saint-Germain FC (FRA) v Arsenal FC (ENG)  4-3 pen. 1-1 a.e.t. (1-1, 0-1)\n  Tue Aug 4\n    21:00  A (ENG) v B (ESP)\n', 'CL', 2025);
  assert.deepStrictEqual([m[0].hg, m[0].ag, m[1].status], [1, 1, 'SCHEDULED']);
});
t('ESPN : parseur (terminé, à venir, reporté)', () => {
  const ev = (date, name, completed, hs, as) => ({ date, season: { slug: 'league-phase' }, status: { type: { name, completed } },
    competitions: [{ competitors: [{ homeAway: 'home', score: hs, team: { displayName: 'Atalanta BC' } }, { homeAway: 'away', score: as, team: { displayName: 'Ajax Amsterdam' } }] }] });
  const m = parseEspn({ events: [ev('2026-11-26T17:45Z', 'STATUS_FULL_TIME', true, '2', '1'), ev('2026-12-10T20:00Z', 'STATUS_SCHEDULED', false, '0', '0'), ev('2026-12-11T20:00Z', 'STATUS_POSTPONED', false, '0', '0')] }, 'EL');
  assert.strictEqual(m.length, 2); assert.deepStrictEqual([m[0].status, m[0].hg, m[0].ag, m[0].home, m[0].away], ['FINISHED', 2, 1, 'Atalanta', 'Ajax']);
  assert.deepStrictEqual([m[1].status, m[1].hg], ['SCHEDULED', null]);
});

t('Séries : run() compte les matchs consécutifs les plus récents', () => {
  assert.strictEqual(An.run([1, 0, 0, 0], x => x === 0), 3);
  assert.strictEqual(An.run([0, 0, 1], x => x === 0), 0);
  assert.strictEqual(An.run([], x => x === 0), 0);
});
t('Bankrolls : migration de l\'ancien format vers « Principale »', () => {
  const d = Bets.migrate({ bankroll0: 250, bets: [{ id: 'a', status: 'won', stake: 10, odd: 2 }, { id: 'b', status: 'lost', stake: 10, odd: 2 }] });
  assert.strictEqual(d.bankrolls.length, 1); assert.strictEqual(d.bankrolls[0].name, 'Principale'); assert.strictEqual(d.active, 'main');
  assert.ok(d.bets.every(b => b.bankrollId === 'main'));
  const v = Bets.view(d, 'main'); near(v.stats.bankroll, 250); assert.strictEqual(v.stats.hitRate, 0.5); near(v.stats.roi, 0);
});
t('Bankrolls : créer, renommer, parier, activer, supprimer (répertoire temporaire)', () => {
  const dir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'df-'));
  const code = `
    const assert = require('assert'); const B = require('./lib/bets');
    let v = B.list(); assert.strictEqual(v.bankrolls.length, 1);
    v = B.createBankroll('Test', 50); const id = v.active; assert.notStrictEqual(id, 'main');
    v = B.add({ label: 'A - B', market: '1', odd: 2, stake: 10 }); assert.strictEqual(v.bets.length, 1); assert.strictEqual(v.bets[0].bankrollId, id);
    v = B.setStatus(v.bets[0].id, 'won'); assert.strictEqual(v.stats.bankroll, 60);
    assert.strictEqual(B.list('main').bets.length, 0); assert.strictEqual(B.list('main').stats.bankroll, 100);
    v = B.renameBankroll(id, 'Renommée'); assert.strictEqual(v.bankrolls.find(b => b.id === id).name, 'Renommée');
    v = B.setActive('main'); assert.strictEqual(v.active, 'main');
    v = B.deleteBankroll(id); assert.strictEqual(v.bankrolls.length, 1);
    assert.throws(() => B.deleteBankroll('main'));
    assert.throws(() => B.add({ label: 'x', market: '1', odd: 2, stake: 5, bankrollId: 'inconnue' }));`;
  require('child_process').execFileSync(process.execPath, ['-e', code], { cwd: require('path').join(__dirname, '..'), env: { ...process.env, DATA_FOOT_DIR: dir } });
  require('fs').rmSync(dir, { recursive: true, force: true });
});

t('Profilage de cotes : similarité, fréquences et ROI sur jeu synthétique', () => {
  const mk = (id, h, d, a, hg, ag, comp = 'E0', o, u) => ({ id, comp, status: 'FINISHED', date: '2026-01-01', hg, ag, hthg: hg ? 1 : 0, htag: 0, odds: { h, d, a, o, u } });
  const ms = [mk('1', 2.0, 3.4, 4.0, 2, 0, 'E0', 1.9, 1.9), mk('2', 2.1, 3.4, 3.9, 0, 1, 'E0', 1.9, 1.9), mk('3', 2.05, 3.3, 3.8, 1, 1, 'E0', 1.9, 1.9), mk('4', 1.5, 4, 7, 3, 0, 'E0'), mk('5', 2.0, 3.4, 4.0, 1, 0, 'SP1')];
  const target = { h: 2.0, d: 3.4, a: 4.0 };
  assert.deepStrictEqual(OP.similar(ms, target, 0.07).map(x => x.id), ['1', '2', '3', '5']);        // 4 : cotes trop éloignées
  assert.deepStrictEqual(OP.similar(ms, target, 0.07, { comp: 'E0' }).map(x => x.id), ['1', '2', '3']);
  assert.deepStrictEqual(OP.similar(ms, target, 0.02).map(x => x.id), ['1', '5']);                  // tolérance resserrée
  assert.deepStrictEqual(OP.similar(ms, target, 0.07, { excludeId: '1' }).map(x => x.id), ['2', '3', '5']);
  const r = OP.analyse(OP.similar(ms, target, 0.07, { comp: 'E0' }));
  near(r.summary.p1 + r.summary.pN + r.summary.p2, 1); near(r.summary.p1, 1 / 3); near(r.summary.over25, 0); near(r.summary.over15, 2 / 3);
  const o1 = r.outcomes['1']; near(o1.freq, 1 / 3); near(o1.roi, ((2.0 - 1) + -1 + -1) / 3); assert.ok(o1.roiCi[0] < o1.roi && o1.roi < o1.roiCi[1]);
  near(r.outcomes['O2.5'].implied, 0.5); near(r.outcomes['O2.5'].freq, 0); near(r.outcomes['O2.5'].roi, -1); near(r.outcomes['U2.5'].roi, 0.9);
  near(r.outcomes['O2.5'].freq + r.outcomes['U2.5'].freq, 1);
  assert.deepStrictEqual([OP.level(10), OP.level(30), OP.level(100), OP.level(101)], ['faible', 'moyen', 'moyen', 'bon']);
});

t('Algorithmes : conditions (>=, <=, entre) et valeur non calculable', () => {
  assert.ok(Al.testCond({ op: '>=', a: 0.5 }, 0.5) && !Al.testCond({ op: '>=', a: 0.5 }, 0.49));
  assert.ok(Al.testCond({ op: '<=', a: 2 }, 2) && !Al.testCond({ op: '<=', a: 2 }, 2.01));
  assert.ok(Al.testCond({ op: 'between', a: 1.4, b: 2.5 }, 2) && !Al.testCond({ op: 'between', a: 1.4, b: 2.5 }, 3));
  assert.ok(!Al.testCond({ op: '>=', a: 0 }, null) && !Al.testCond({ op: '>=', a: 0 }, NaN));
  assert.throws(() => Al.clean({ name: 'x', market: 'ZZ', conditions: [] })); assert.throws(() => Al.clean({ name: '', market: '1' }));
  assert.throws(() => Al.clean({ name: 'x', market: '1', conditions: [{ field: 'prob', op: '~', a: 1 }] }));
  assert.throws(() => Al.clean({ name: 'x', market: '1', conditions: [{ field: 'series', op: '>=', a: 2, serie: 'nope' }] }));
  assert.deepStrictEqual(Al.clean({ name: 'x', market: '1', conditions: [{ field: 'odd', op: 'between', a: 3, b: 2 }] }).conditions[0], { field: 'odd', op: 'between', a: 2, b: 3 });
});
t('Algorithmes : ROI, intervalle de confiance et drawdown', () => {
  near(Al.maxDrawdown([1, -1, -1, 1, 1, -1, -1]), 2); near(Al.maxDrawdown([-1, -1, -1]), 3); near(Al.maxDrawdown([1, 1]), 0);
  const w = [1, 0, 0, 1, 1, 0, 0].map((x, i) => ({ date: `2026-0${1 + Math.floor(i / 3)}-10`, comp: 'E0', odd: 2, prob: 0.5, win: !!x }));
  const r = Al.summarizeBets(w);
  assert.strictEqual(r.n, 7); assert.strictEqual(r.won, 3); near(r.roi, -1 / 7); near(r.profit, -1); near(r.maxDrawdown, 2);
  assert.ok(r.roiCi[0] < r.roi && r.roi < r.roiCi[1]); near(r.curve[r.curve.length - 1].cum, r.profit);
  assert.strictEqual(r.byComp.length, 1); assert.strictEqual(r.byComp[0].n, 7); assert.strictEqual(r.byMonth.reduce((s, x) => s + x.n, 0), 7);
  const noOdds = Al.summarizeBets([{ date: '2026-01-01', comp: 'E0', odd: null, prob: 0.6, win: true }]); assert.strictEqual(noOdds.hasOdds, false); assert.strictEqual(noOdds.roi, undefined);
});
t('Algorithmes : règlement du suivi (gagné, perdu, remboursé, en cours)', () => {
  const E = (matchId, market, date) => ({ matchId, market, date, status: 'pending', odd: 2 });
  const entries = [E('a', '1', '2026-12-01'), E('b', 'O2.5', '2026-12-01'), E('gone', '1', '2026-11-01'), E('later', '1', '2026-12-04'), E('c', 'HT05', '2026-12-01')];
  const byId = new Map([['a', { status: 'FINISHED', hg: 2, ag: 0 }], ['b', { status: 'FINISHED', hg: 1, ag: 0 }], ['later', { status: 'SCHEDULED', date: '2026-12-04' }], ['c', { status: 'FINISHED', hg: 1, ag: 0, hthg: 0, htag: 0 }]]);
  Al.settleEntries(entries, byId, '2026-12-05');
  assert.deepStrictEqual(entries.map(e => e.status), ['won', 'lost', 'void', 'pending', 'lost']);
  const st = Al.trackingStats(entries); assert.strictEqual(st.settled, 3); assert.strictEqual(st.won, 1); near(st.roi, (1 - 1 - 1) / 3);
});
t('Algorithmes : CRUD, exemples, snapshots sans doublon (répertoire temporaire)', () => {
  const dir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'df-'));
  const code = `
    const assert = require('assert'); const A = require('./lib/algos');
    let l = A.listAlgos(); assert.strictEqual(l.length, 3); assert.ok(l.every(a => a.active === false && a.example));
    const a = A.saveAlgo({ name: 'Test', market: 'O2.5', comps: ['E0'], reliable: true, conditions: [{ field: 'prob', op: '>=', a: 0.5 }, { field: 'series', op: '>=', a: 2, serie: 'avec25', side: 'away' }] });
    assert.strictEqual(a.conditions[1].side, 'away'); assert.strictEqual(A.listAlgos().length, 4);
    const u = A.saveAlgo({ id: a.id, name: 'Renommé', market: '1', conditions: [] }); assert.strictEqual(u.name, 'Renommé'); assert.strictEqual(A.getAlgo(a.id).market, '1');
    assert.strictEqual(A.setActive(a.id, true).active, true);
    const row = { id: 'E0|2627|a|b', comp: 'E0', date: '2026-12-10', home: 'A', away: 'B', odd: 2, prob: 0.5, fair: 2 };
    assert.strictEqual(A.snapshot(u, [row]), 1); assert.strictEqual(A.snapshot(u, [row]), 0);
    assert.strictEqual(A.tracking(a.id).entries.length, 1);
    A.settleAll(new Map([[row.id, { status: 'FINISHED', hg: 1, ag: 0 }]]), '2026-12-11'); assert.strictEqual(A.tracking(a.id).entries[0].status, 'won');
    A.deleteAlgo(a.id); assert.strictEqual(A.listAlgos().length, 3); assert.strictEqual(A.tracking(a.id).entries.length, 0);
    assert.throws(() => A.getAlgo(a.id));`;
  require('child_process').execFileSync(process.execPath, ['-e', code], { cwd: require('path').join(__dirname, '..'), env: { ...process.env, DATA_FOOT_DIR: dir } });
  require('fs').rmSync(dir, { recursive: true, force: true });
});

Store.load();
if (Store.S.matches.length) {
  t('Données importées : championnats avec résultats et stats', () => {
    const fin = Store.S.matches.filter(m => m.comp === 'E0' && m.status === 'FINISHED');
    assert.ok(fin.length > 100); assert.ok(fin.some(m => m.hc != null && m.hy != null && m.odds));
  });
  t('Prédictions réelles : probabilités ≈ 1 sur tous les matchs à venir', () => {
    const ups = Store.S.matches.filter(m => m.status !== 'FINISHED'); let c = 0;
    for (const m of ups) { const p = Store.predict(m); if (!p) continue; near(p.p1 + p.pX + p.p2, 1); near(p.over25 + p.under25, 1); c++; }
    console.log(`   ${c}/${ups.length} matchs à venir avec prédiction`);
    assert.ok(c > 0);
  });
  t('Europe sans Elo : estimation par stats nationales, avec avertissement', () => {
    const m = { comp: 'CL', home: 'Arsenal', away: 'Real Madrid' };
    const p = Store.predict(m);
    if (p) { near(p.p1 + p.pX + p.p2, 1); assert.ok(p.warnings.length || Store.S.elo); console.log('   ', p.method, p.p1.toFixed(2), p.pX.toFixed(2), p.p2.toFixed(2)); }
  });
  t('Import réel ESPN : EL, ECL, LDC présents, noms unifiés, prédictions cohérentes', () => {
    for (const c of ['EL', 'ECL', 'CL']) {
      const fin = Store.S.matches.filter(m => m.comp === c && m.status === 'FINISHED'), up = Store.S.matches.filter(m => m.comp === c && m.status !== 'FINISHED');
      console.log(`   ${c} : ${fin.length} joués, ${up.length} à venir`);
      assert.ok(fin.length > 0, c + ' sans résultat'); assert.ok(fin.some(m => m.src === 'espn') || c === 'CL');
      for (const m of up) { const p = Store.predict(m); if (p) near(p.p1 + p.pX + p.p2, 1); }
    }
    const names = new Set(Store.S.matches.flatMap(m => [m.home, m.away]));
    assert.ok(!names.has('Atalanta BC') && !names.has('Ajax Amsterdam'));
    assert.ok(Store.S.matches.filter(m => m.comp === 'EL' && m.status !== 'FINISHED').some(m => Store.predict(m)));
  });
  t('Mi-temps : données CSV, prédiction cohérente, stats de ligue', () => {
    const e0 = Store.S.matches.filter(m => m.comp === 'E0' && An.hasHT(m)); assert.ok(e0.length > 100, 'HTHG/HTAG absents');
    assert.ok(e0.every(m => m.hthg <= m.hg && m.htag <= m.ag));
    const m = Store.S.matches.find(x => x.comp === 'E0' && x.status !== 'FINISHED') || Store.S.matches.find(x => x.comp === 'E0');
    const pred = Store.predict(m), h = An.htPredict(pred, 'E0');
    near(h.p1 + h.pX + h.p2, 1); near(h.over05 + h.under05, 1);
    assert.ok(h.lambdaH < pred.lambdaH && h.lambdaA < pred.lambdaA);
    near(h.over05, 1 - Math.exp(-(h.lambdaH + h.lambdaA)), 1e-6);
    const ls = An.leagueStats('E0', e0[e0.length - 1].season); near(ls.ht.p1 + ls.ht.pX + ls.ht.p2, 1); near(ls.ft.p1 + ls.ft.pX + ls.ft.p2, 1);
    assert.ok(ls.ft.over15 >= ls.ft.over25 && ls.ht.over05 <= ls.ft.over05);
    const d = handle('GET', '/api/match', { id: m.id }).json; assert.ok(d.htPred && d.leagueStats && d.rel);
  });
  t('Séries : réelles, cohérentes avec les matchs', () => {
    const get = (serie, venue = 'all') => handle('GET', '/api/series', { comp: 'E0', serie, venue, min: '1' }).json;
    const r = get('noBtts'); assert.ok(r.rows.length >= 3 && r.base && r.base.pct > 0 && r.base.pct < 1);
    const row = r.rows[0], list = Store.S.teamFin.get(row.team).filter(x => /^E0$|^E1$|^SP|^I|^D|^F/.test(x.comp));
    assert.strictEqual(row.len, An.run(list, x => !(x.hg > 0 && x.ag > 0)));
    assert.ok(r.rows.every((x, i) => !i || r.rows[i - 1].len >= x.len));
    const w = get('win'), u = get('unbeaten'), uv = new Map(u.rows.map(x => [x.team, x.len]));
    assert.ok(w.rows.every(x => uv.get(x.team) >= x.len));        // une série de victoires est aussi une série sans défaite
    const wh = get('win', 'home'); assert.ok(wh.rows.every(x => x.len >= 1));
  });
  t('Évènements : probabilités entre 0 et 1, triées, avec effectifs', () => {
    for (const ev of ['ht05', 'o15', 'o25', 'btts']) {
      const r = handle('GET', '/api/events', { event: ev, min: '3' }).json;
      assert.ok(r.rows.length > 0, ev);
      r.rows.forEach((x, i) => { assert.ok(x.prob >= 0 && x.prob <= 1 && x.nHome >= 3 && x.nAway >= 3); if (i) assert.ok(r.rows[i - 1].prob >= x.prob); if (x.model != null) assert.ok(x.model >= 0 && x.model <= 1); });
    }
  });
  t('Fiabilité : badge selon le nombre de matchs', () => {
    const r = An.reliability({ home: 'Arsenal', away: 'Chelsea' }); assert.strictEqual(r.ok, r.n >= 10);
    assert.strictEqual(An.reliability({ home: 'Inconnu A', away: 'Inconnu B' }).ok, false);
  });
  t('Profilage de cotes : données réelles cohérentes', () => {
    const m = Store.S.matches.find(x => x.status !== 'FINISHED' && x.odds && x.odds.h && x.odds.a);
    const p = OP.profile(m, { tol: 0.1, scope: 'all' });
    assert.ok(p.n > 0, 'échantillon vide'); near(p.summary.p1 + p.summary.pN + p.summary.p2, 1);
    for (const k of ['1', 'N', '2']) assert.ok(p.outcomes[k].n === p.n && p.outcomes[k].roiSe >= 0);
    near(p.outcomes['1'].freq + p.outcomes['N'].freq + p.outcomes['2'].freq, 1);
    near(p.outcomes['1'].implied + p.outcomes['N'].implied + p.outcomes['2'].implied, 1);
    assert.ok(p.last.length <= 10 && p.last.every(x => x.id !== m.id));
    const narrow = OP.profile(m, { tol: 0.04, scope: 'comp' }); assert.ok(narrow.n <= OP.profile(m, { tol: 0.15, scope: 'all' }).n);
    const api = handle('GET', '/api/oddsprofile', { id: m.id, tol: '0.07', scope: 'comp' }); assert.strictEqual(api.status, 200);
    assert.strictEqual(handle('GET', '/api/oddsprofile', { id: 'x' }).status, 404);
    const v = handle('GET', '/api/value', { min: '0.03' }).json; assert.ok(v.rows.every(r => r.hist === null || (r.hist.n > 0 && Number.isFinite(r.hist.roi))));
    console.log(`   ${m.home}-${m.away} : n=${p.n} (tol 10 %, tous champ.), ROI '1' ${(p.outcomes['1'].roi * 100).toFixed(1)} %`);
  });
  t('Algorithmes : ANTI-FUITE - un match passé n\'utilise ni son résultat ni des matchs postérieurs', () => {
    const all = Store.S.matches, fin = all.filter(m => m.comp === 'E0' && m.status === 'FINISHED' && m.odds && m.season === '2627');
    const m = fin[Math.floor(fin.length * 0.6)], later = fin.find(x => x.date > new Date(Date.parse(m.date) + 14 * 86400000).toISOString().slice(0, 10));
    assert.ok(m && later);
    // Même historique, mais tous les matchs de date >= m.date sont altérés (scores, mi-temps) : les valeurs de m ne doivent pas bouger.
    const mutated = all.map(x => (x.date >= m.date && x.status === 'FINISHED' ? { ...x, hg: x.hg + 3, ag: x.ag + 1, hthg: x.hthg == null ? null : x.hthg + 1, htag: x.htag } : x));
    const h1 = new Al.History(all), h2 = new Al.History(mutated);
    const cs = [['prob', '>=', 0], ['odd', '>=', 0], ['edge', '>=', -9], ['evprob', '>=', 0], ['histroi', '>=', -9], ['histn', '>=', 0], ['ppgGap', '>=', -9], ['rankGap', '>=', -99], ['restHome', '>=', 0], ['restAway', '>=', 0], ['enjeuHome', '>=', 0], ['enjeuAway', '>=', 0]]
      .map(([field, op, a]) => ({ field, op, a })).concat(Object.keys(Al.SERIES).flatMap(serie => ['home', 'away'].map(side => ({ field: 'series', op: '>=', a: 0, serie, side }))));
    const run = (h, x, mk) => Al.evaluate(h, x, { market: mk, comps: [], reliable: false, conditions: cs }, { date: x.date, asOf: Date.parse(x.date) });
    let comparedValues = 0, differing = 0;
    for (const mk of ['1', 'O2.5', 'BTTS', 'HT05', 'U2.5']) {
      const a = run(h1, m, mk), b = run(h2, m, mk);
      assert.deepStrictEqual(a.values.map(v => v.value), b.values.map(v => v.value), 'fuite détectée pour ' + mk);
      assert.strictEqual(a.prob, b.prob); assert.strictEqual(a.reliableN, b.reliableN);
      comparedValues += a.values.filter(v => v.value != null).length;
      differing += JSON.stringify(run(h1, later, mk).values.map(v => v.value)) !== JSON.stringify(run(h2, later, mk).values.map(v => v.value)) ? 1 : 0;
    }
    assert.ok(comparedValues > 40, 'trop peu de valeurs calculables pour conclure');
    assert.ok(differing > 0, 'le test est insensible : un match ultérieur devrait changer');
    // Le jour même n'est pas utilisé non plus (strictement antérieur).
    assert.ok(h1.team(m.home, m.date).every(x => x.date < m.date));
  });
  t('Algorithmes : backtest réel (exemples) cohérent, cache, correspondances à venir', () => {
    for (const a of Al.examples()) {
      const r = Al.cachedBacktest(a, Store.S.matches);
      assert.ok(r.n > 0 && r.n <= r.considered); assert.strictEqual(r.byComp.reduce((s, x) => s + x.n, 0), r.n); assert.strictEqual(r.byMonth.reduce((s, x) => s + x.n, 0), r.n);
      if (r.hasOdds) { near(r.curve[r.curve.length - 1].cum, r.profit, 1e-6); assert.ok(r.maxDrawdown >= 0 && r.roiCi[0] <= r.roi); }
      assert.strictEqual(Al.cachedBacktest(a, Store.S.matches), r, 'cache non utilisé');
      if (a.name.startsWith('Favori')) console.log(`   ${a.name} : ${r.n} paris, ${r.won} gagnés (${(r.hitRate * 100).toFixed(1)} %), ROI ${(r.roi * 100).toFixed(1)} %, IC95 [${(r.roiCi[0] * 100).toFixed(1)} ; ${(r.roiCi[1] * 100).toFixed(1)}] %, drawdown ${r.maxDrawdown.toFixed(1)} u`);
    }
    const none = { market: 'O1.5', comps: [], reliable: false, conditions: [{ field: 'odd', op: '>=', a: 1 }] };   // pas de cote CSV +1,5 : jamais de correspondance
    assert.strictEqual(Al.backtest(none, Store.S.matches).n, 0);
    const up = Store.S.matches.filter(x => x.status !== 'FINISHED');
    const rows = Al.matchesFor({ market: '1', comps: [], reliable: false, conditions: [{ field: 'prob', op: '>=', a: 0.3 }] }, Store.S.matches, up);
    assert.ok(rows.length > 0 && rows.every(r => r.prob >= 0.3 && r.values[0].pass));
    assert.ok(handle('GET', '/api/algos/meta').json.markets['1']);
  });
  t('API : /api/today', () => {
    const r = handle('GET', '/api/today'); assert.strictEqual(r.status, 200);
    const d = r.json; assert.ok(Array.isArray(d.live) && Array.isArray(d.value) && Array.isArray(d.safe) && d.today);
    assert.ok(d.value.length <= 8 && d.safe.length <= 8);
    for (let i = 1; i < d.value.length; i++) assert.ok(d.value[i - 1].conf.stars > d.value[i].conf.stars || (d.value[i - 1].conf.stars === d.value[i].conf.stars && d.value[i - 1].edge >= d.value[i].edge));   // étoiles puis marge
    for (let i = 1; i < d.safe.length; i++) assert.ok(d.safe[i - 1].p >= d.safe[i].p);
    assert.ok(d.safe.every(x => x.rel.ok && x.date === d.today && x.p > 0 && x.p <= 1));
    assert.ok(d.value.every(x => x.edge >= 0.03 && x.date === d.today));
  });
  t('API : routes principales', () => {
    for (const r of [['/api/status'], ['/api/matches', { when: 'upcoming' }], ['/api/matches', { when: 'recent', comp: 'E0' }], ['/api/teams', { q: 'arsenal' }], ['/api/value'], ['/api/bets']])
      assert.strictEqual(handle('GET', r[0], r[1] || {}).status, 200, r[0]);
    const up = handle('GET', '/api/matches', { when: 'upcoming', odds: '1' }).json.matches[0];
    const d = handle('GET', '/api/match', { id: up.id }).json; assert.ok(d.pred); near(d.pred.p1 + d.pred.pX + d.pred.p2, 1);
    assert.strictEqual(handle('GET', '/api/team', { name: up.home }).status, 200);
  });
}

// ---------- Lot 3 : Kelly, combiné, calibration, corners, modèle ----------
const Kelly = require('../lib/kelly'), Combo = require('../lib/combo'), Ev = require('../lib/evaluation'), CC = require('../lib/cornersCards'), Calib = require('../lib/calibration');
t('Kelly : 1/4 de Kelly, plafond 2 %, rien sans value', () => {
  near(Kelly.kelly(0.6, 2), 0.2);                       // (0,6*2-1)/(2-1)
  let a = Kelly.advise(0.6, 2, 1000); assert.strictEqual(a.capped, true); near(a.stake, 20);   // 0,25*0,2 = 5 % -> plafonné à 2 %
  a = Kelly.advise(0.52, 2, 1000); assert.strictEqual(a.capped, false); near(a.fraction, 0.25 * 0.04); near(a.stake, 10);
  assert.strictEqual(Kelly.advise(0.5, 2, 1000), null); assert.strictEqual(Kelly.advise(0.4, 2, 1000), null);
  assert.strictEqual(Kelly.advise(0.6, 2, 0), null); assert.strictEqual(Kelly.advise(0.6, 1, 100), null);
});
t('Combiné : produit des probas et des cotes, value, mise, doublon refusé', () => {
  const r = Combo.compute([{ matchId: 'a', p: 0.6, odd: 1.9 }, { matchId: 'b', p: 0.5, odd: 2.2 }], 1000);
  near(r.p, 0.3); near(r.odd, 4.18); near(r.fair, 1 / 0.3); near(r.edge, 0.3 * 4.18 - 1); assert.ok(r.advice && r.advice.stake <= 20);
  assert.strictEqual(Combo.compute([{ matchId: 'a', p: 0.4, odd: 2 }], 100).advice, null);
  assert.throws(() => Combo.compute([{ matchId: 'a', p: 0.6, odd: 1.9 }, { matchId: 'a', p: 0.3, odd: 3 }], 100), /même match/);
  assert.throws(() => Combo.compute([], 100)); assert.throws(() => Combo.compute([{ matchId: 'a', p: 0.5, odd: 1 }], 100));
});
t('Calibration : tranches de 10 %', () => {
  const pts = [{ p: 0.05, hit: false }, { p: 0.07, hit: true }, { p: 0.55, hit: true }, { p: 0.58, hit: false }, { p: 0.59, hit: true }, { p: 1, hit: true }];
  const b = Ev.calibrationBins(pts);
  assert.deepStrictEqual(b.map(x => x.n), [2, 3, 1]); near(b[0].avgP, 0.06); near(b[0].freq, 0.5); near(b[1].freq, 2 / 3); assert.strictEqual(b[2].from, 0.9);
  near(Calib.meanGap([{ n: 1, avgP: 0.5, freq: 0.6 }, { n: 3, avgP: 0.5, freq: 0.5 }]), 0.025);
});
t('Corners : Poisson +/- cohérent, et seuil de 6 matchs', () => {
  near(CC.poissonCdf(2, 1.5), Math.exp(-1.5) * (1 + 1.5 + 1.125)); near(CC.overProb(9.5, 10) + CC.poissonCdf(9, 10), 1);
  const mk = (i, home, away, season, c = 5) => ({ id: `${home}${i}`, home, away, season, date: `2026-0${1 + (i % 9)}-1${i % 9}`, hc: c, ac: 4, hy: 2, ay: 2, hst: 4, ast: 3 });
  const A = Array.from({ length: 6 }, (_, i) => mk(i, 'A', 'X', '2627', 6)), B = Array.from({ length: 6 }, (_, i) => mk(i, 'Y', 'B', '2627', 5));
  const fin = x => (x === 'A' ? A : x === 'B' ? B : A.slice(0, 2));
  const r = CC.cornersCards({ home: 'A', away: 'B', season: '2627', date: '2026-12-20' }, fin);
  near(r.corners.homeFor, 6); near(r.corners.total, ((6 + 5) / 2) + ((4 + 4) / 2)); near(r.corners.lines[0].over + r.corners.lines[0].under, 1); assert.strictEqual(r.yellow.lines.length, 2);
  assert.strictEqual(CC.cornersCards({ home: 'A', away: 'C', season: '2627', date: '2026-12-20' }, fin), null);   // C : 0 match à l'extérieur
});
t('Modèle : Dixon-Coles (rho=0 = Poisson, somme à 1), Elo walk-forward', () => {
  const g0 = M.scoreGrid(1.4, 1.1), g1 = M.scoreGrid(1.4, 1.1, -0.1), z = g => g.flat().reduce((s, x) => s + x, 0);
  near(z(g1), 1); assert.deepStrictEqual(M.scoreGrid(1.4, 1.1, 0), g0); assert.ok(g1[0][0] > g0[0][0] && g1[1][1] > g0[1][1] && g1[1][0] < g0[1][0]);
  const { run } = require('../lib/elo');
  const fx = [{ id: '1', comp: 'E0', date: '2026-01-01', status: 'FINISHED', home: 'A', away: 'B', hg: 2, ag: 0 }, { id: '2', comp: 'E0', date: '2026-01-08', status: 'FINISHED', home: 'B', away: 'A', hg: 1, ag: 1 }];
  const e = run(fx); assert.deepStrictEqual(e.pre.get('1'), [1500, 1500]); assert.ok(e.pre.get('2')[1] > e.pre.get('2')[0]);
});
t('Évaluation walk-forward : cohérente (échantillon réel)', () => {
  if (!Store.S.matches.length) return;
  const rows = Ev.walkForward(Store.S.matches, { variants: ['default'] });
  assert.ok(rows.length > 100);
  const lastSeason = Math.max(...rows.map(r => +r.season));
  assert.ok(rows.every(r => r.p.default && Math.abs(r.p.default.p1 + r.p.default.pX + r.p.default.p2 - 1) < 1e-9));
  const s = Ev.score(rows, 'default'); assert.ok(s.logLoss > 0.8 && s.logLoss < 1.2 && s.brier > 0.4 && s.brier < 0.8 && lastSeason > 0);
  const c = Calib.compute(Store.S.matches); assert.ok(c.n >= rows.length);   // la fiabilité couvre toutes les saisons, l'évaluation par défaut les 2 dernières assert.ok(typeof c.conclusion === 'string' && c.conclusion.length > 20);
  assert.ok(c.calibration.x12.every(b => b.n > 0 && b.avgP >= b.from - 1e-9 && b.avgP <= b.to + 1e-9));
});
t('API : calibration, combiné, mise conseillée, Elo du classement', () => {
  if (!Store.S.matches.length) return;
  const cal = handle('GET', '/api/calibration'); assert.strictEqual(cal.status, 200); assert.ok(cal.json.calibration.over25.length && cal.json.compare.byComp.length);
  const ups = handle('GET', '/api/matches', { when: 'upcoming', odds: '1', limit: 3 }).json.matches;
  if (ups.length >= 2) {
    const r = handle('POST', '/api/combo', {}, { sels: [{ id: ups[0].id, market: '1' }, { id: ups[1].id, market: '2' }] });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json.legs.length, 2); near(r.json.total.p, r.json.legs[0].p * r.json.legs[1].p); near(r.json.total.odd, r.json.legs[0].odd * r.json.legs[1].odd, 1e-9);
    assert.strictEqual(handle('POST', '/api/combo', {}, { sels: [{ id: ups[0].id, market: '1' }, { id: ups[0].id, market: '2' }] }).status, 400);
    assert.strictEqual(handle('POST', '/api/combo', {}, { sels: [{ id: 'inconnu', market: '1' }] }).json.missing.length, 1);
    const d = handle('GET', '/api/match', { id: ups[0].id }).json; assert.ok(d.bankroll && d.value.every(v => (v.edge > 0) === (v.stake != null) || v.stake == null));
    assert.ok(d.value.every(v => v.stake == null || v.stake <= d.bankroll.amount * 0.02 + 0.01));
  }
  const v = handle('GET', '/api/value', { min: '0.03' }).json; assert.ok(v.bankroll && v.rows.every(x => x.stake == null || x.edge > 0));
  const st = handle('GET', '/api/standings', { comp: 'E0' }).json; assert.ok(st.table.every(x => x.elo == null || x.elo > 1000));
});
t('Logos : ingestion ESPN, clé d\'alias, repli prudent, persistance (répertoire temporaire)', () => {
  const dir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'df-'));
  const code = `
    const assert = require('assert'); const L = require('./lib/logos');
    const team = (n, id, logo) => ({ team: { id, displayName: n, ...(logo ? { logo } : {}) } });
    const sb = { leagues: [{ logos: [{ href: 'http://a.espncdn.com/i/leaguelogos/soccer/500/23.png', rel: ['default'] }, { href: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/23.png', rel: ['dark'] }] }],
      events: [{ competitions: [{ competitors: [team('Manchester City', '382', 'https://a.espncdn.com/i/teamlogos/soccer/500/382.png'), team('Bolton Wanderers', '358')] }] }] };
    assert.strictEqual(L.ingest(sb, 'E0'), true);
    assert.strictEqual(L.ingest(sb, 'E0'), false); // idempotent
    L.ingest({ events: [{ competitions: [{ competitors: [team('Evil', '1', 'https://evil.example/x.png')] }] }] });
    const r = L.forNames(['Man City', 'Bolton', 'Evil', 'Inconnu FC']);
    assert.strictEqual(r['Man City'], 'https://a.espncdn.com/i/teamlogos/soccer/500/382.png'); // alias
    assert.strictEqual(r['Bolton'], 'https://a.espncdn.com/i/teamlogos/soccer/500/358.png');    // repli par id + sous-ensemble de mots
    assert.ok(r['Evil'] === undefined || r['Evil'].startsWith('https://a.espncdn.com/')); // hôte non ESPN refusé
    assert.strictEqual(r['Inconnu FC'], undefined);
    assert.ok(L.load().comps.E0.includes('500-dark/23.png')); // variante sombre, en https
    const disk = JSON.parse(require('fs').readFileSync(require('path').join(process.env.DATA_FOOT_DIR, 'logos.json'), 'utf8'));
    assert.ok(disk.teams && disk.comps.E0);`;
  require('child_process').execFileSync(process.execPath, ['-e', code], { cwd: require('path').join(__dirname, '..'), env: { ...process.env, DATA_FOOT_DIR: dir } });
  require('fs').rmSync(dir, { recursive: true, force: true });
});
t('Logos : /api/logos expose équipes et compétitions', () => {
  const r = handle('GET', '/api/logos').json;
  assert.ok(r.teams && r.comps && r.coverage.total >= r.coverage.teams);
  assert.ok(Object.values(r.teams).every(u => /^https:\/\/a\.espncdn\.com\//.test(u)));
});
t('Confiance : étoiles 1 à 5, écart énorme pénalisé, sans cote max 3', () => {
  const Conf = require('../lib/confidence');
  const rel = n => ({ nHome: n, nAway: n + 5, n });
  assert.strictEqual(Conf.stars({ rel: rel(25), p: 0.55, odd: 2.0 }).stars, 5);   // marge 10 %, écart 4,5 pts, 25 matchs
  assert.strictEqual(Conf.stars({ rel: rel(12), p: 0.55, odd: 2.0 }).stars, 4);   // fiable mais pas « large »
  assert.strictEqual(Conf.stars({ rel: rel(25), p: 0.60, odd: 3.0 }).stars, 2);   // marge 80 %, écart 27 pts : suspect
  assert.strictEqual(Conf.stars({ rel: rel(3), p: 0.5, odd: 2.0 }).stars, 2);     // peu de données, accord parfait
  assert.strictEqual(Conf.stars({ rel: rel(3), p: 0.9, odd: 3.0 }).stars, 1);     // minimum 1
  assert.strictEqual(Conf.stars({ rel: rel(30) }).stars, 3);                       // sans cote
  const s = Conf.stars({ rel: rel(30), p: 0.5, odd: 2.2 }); assert.ok(s.parts.length === 4 && s.stars >= 1 && s.stars <= 5);
  const v = handle('GET', '/api/value', { min: '0.03' }).json; assert.ok(v.rows.every(x => x.conf && x.conf.stars >= 1 && x.conf.stars <= 5));
  const td = handle('GET', '/api/today').json; assert.ok(td.safe.every(x => x.conf.stars <= 3));
});

t('Minutes de buts : parsing, tranches, rattachement, csc, incohérences', () => {
  const GM = require('../lib/goalMinutes');
  assert.deepStrictEqual(GM.parseMinute("21'"), { eff: 21, add: 0, p: 1 });
  assert.deepStrictEqual(GM.parseMinute("45'+2'"), { eff: 45, add: 2, p: 1 });
  assert.deepStrictEqual(GM.parseMinute("90'+3'"), { eff: 90, add: 3, p: 2 });
  assert.deepStrictEqual(GM.parseMinute("57'"), { eff: 57, add: 0, p: 2 });
  assert.strictEqual(GM.parseMinute(''), null);
  const b = (min) => GM.bin15(['h', ...Object.values(GM.parseMinute(min))]);
  assert.deepStrictEqual(["15'", "16'", "45'+1'", "46'", "75'", "76'", "90'+4'"].map(b), [0, 1, 2, 3, 4, 5, 5]);
  const mk = (id, date, home, away, hg, ag) => ({ id, comp: 'E0', season: '2627', date, home, away, hg, ag, status: 'FINISHED' });
  const matches = [mk('a', '2026-08-15', 'Arsenal', 'Chelsea', 2, 1), mk('b', '2026-08-16', 'Man City', 'Liverpool', 1, 0), mk('c', '2026-08-17', 'Everton', 'Fulham', 3, 0)];
  const goal = (min, teamId, extra = {}) => ({ min, sort: 0, teamId, pen: false, og: false, ...extra });
  const ev = (id, date, h, a, goals) => ({ comp: 'E0', id, date, completed: true, home: { id: h[0], name: h[1] }, away: { id: a[0], name: a[1] }, goals });
  const events = [
    // date UTC la veille (±1 jour) ; csc : teamId = bénéficiaire (ici Chelsea marque contre son camp -> Arsenal crédité)
    ev('e1', '2026-08-14T23:00Z', ['1', 'Arsenal'], ['2', 'Chelsea'], [goal("88'", '2'), goal("12'", '1'), goal("45'+2'", '1', { og: true })]),
    // équipes inversées côté ESPN : rattaché quand même, côtés remis à l'endroit
    ev('e2', '2026-08-16T15:00Z', ['9', 'Liverpool'], ['8', 'Manchester City'], [goal("90'+1'", '8')]),
    // incohérent : 1 but ESPN pour 3 au score
    ev('e3', '2026-08-17T15:00Z', ['5', 'Everton'], ['6', 'Fulham'], [goal("30'", '5')]),
  ];
  const r = GM.link(events, matches);
  assert.deepStrictEqual(r.goals.a.map(g => g[0] + g[1]), ['h12', 'h45', 'a88']);       // trié par minute ; csc compté pour Arsenal
  assert.strictEqual(r.goals.a[1][5], 1); assert.strictEqual(r.goals.a[1][2], 2);          // drapeau csc et temps additionnel conservés
  assert.deepStrictEqual(r.goals.b.map(g => g[0] + g[1] + '+' + g[2]), ['h90+1']);         // Man City est bien à domicile côté local
  assert.ok(!r.goals.c); assert.strictEqual(r.report.E0['2627'].inconsistent, 1); assert.strictEqual(r.report.E0['2627'].linked, 2);
  const gm = r.goals;
  const ag = GM.teamAgg('Arsenal', [matches[0]], gm);
  assert.strictEqual(ag.n, 1); assert.strictEqual(ag.goalsFor, 2); assert.strictEqual(ag.goalsAgainst, 1);
  assert.deepStrictEqual(ag.for15, [0.5, 0, 0.5, 0, 0, 0]); assert.deepStrictEqual(ag.against15, [0, 0, 0, 0, 0, 1]);
  assert.strictEqual(ag.late, 1); assert.strictEqual(ag.early15, 1); assert.strictEqual(ag.firstScored, 1); assert.strictEqual(ag.winFirst, 1);
  near(ag.avgFirst, 12);
});
t('Séries : table de définitions (43 séries), séries en cours, lieu, mi-temps manquante', () => {
  const Ser = require('../lib/series');
  assert.ok(Ser.DEFS.length >= 40); assert.strictEqual(new Set(Ser.DEFS.map(d => d.id)).size, Ser.DEFS.length);
  assert.ok(Ser.DEFS.every(d => Ser.GROUPS.some(g => g[0] === d.group)));
  const mk = (i, home, away, hg, ag, hthg, htag, season = '2627') => ({ id: 'm' + i, comp: 'E0', season, home, away, hg, ag, hthg, htag, status: 'FINISHED' });
  // Équipe X, du plus ancien au plus récent
  const L = [mk(1, 'X', 'A', 0, 2, 0, 1), mk(2, 'B', 'X', 1, 2, 1, 0), mk(3, 'X', 'C', 3, 0, 2, 0), mk(4, 'D', 'X', 1, 1, null, null), mk(5, 'X', 'E', 2, 0, 1, 0)];
  const run = (id, v = 'all', ctx = {}) => Ser.runFor(L, Ser.BY_ID.get(id), 'X', v, ctx);
  assert.strictEqual(run('win'), 1);                 // m5 gagné, le nul m4 coupe
  assert.strictEqual(run('unbeaten'), 4);            // m5, m4, m3, m2 ; la défaite m1 coupe
  assert.strictEqual(run('cleanSheet'), 1);          // m5 seul (m4 : 1 encaissé)
  assert.strictEqual(run('o15'), 5); assert.strictEqual(run('o25'), 0);   // totaux 2,3,3,2,2
  assert.strictEqual(run('htLead'), 2);              // m5, (m4 sans mi-temps : ignoré), m3 ; m2 mené à la MT coupe
  assert.strictEqual(run('win', 'home'), 2); assert.strictEqual(run('win', 'away'), 0);   // domicile : m5, m3 ; extérieur : m4 nul
  assert.strictEqual(run('draw'), 0); assert.strictEqual(run('noDraw'), 1);
  const gm = { m5: [['h', 80, 0, 2, 0, 0]], m3: [['h', 10, 0, 1, 0, 0]], m2: [['h', 70, 0, 2, 0, 0], ['a', 85, 0, 2, 0, 0]] };
  assert.strictEqual(run('late75', 'all', { gm }), 1);       // m5 oui ; m3 (but à la 10e) coupe ; m4 sans minutes ignoré
  assert.strictEqual(run('scoresFirst', 'all', { gm }), 2);  // m5, m3 ; m2 : l'adversaire ouvre le score
  assert.strictEqual(run('late75', 'all', {}), 0);           // sans données de minutes : aucune série
  const base = Ser.baseFreq(L, 'E0', '2627', Ser.BY_ID.get('win'), 'all', {});
  assert.strictEqual(base.n, 10); assert.strictEqual(base.k, 4);   // victoires : X 3 (m2, m3, m5) + A (m1) ; point de vue des deux équipes
  assert.strictEqual(Ser.resolve('avec25').id, 'o25');             // ancienne clé d'algorithme
  const api = handle('GET', '/api/series', { comp: 'E0', serie: 'btts', venue: 'home', min: '1' }).json;
  assert.ok(Array.isArray(api.rows) && api.defs.length >= 40 && api.venue === 'home');
});
// ---------- CLV, ROI détaillé, limites de perte, contexte de match ----------
const BS = require('../lib/betstats');
const Ctx = require('../lib/context');
const { closingFrom, parseFdCoUk } = require('../lib/sources');
t('Cotes de clôture : colonnes Avg puis Pinnacle puis Bet365, un seul bookmaker par triplet', () => {
  const c = closingFrom({ AvgCH: '2.00', AvgCD: '3.50', AvgCA: '4.00', 'AvgC>2.5': '1.90', 'AvgC<2.5': '1.95', MaxCH: '2.10', MaxCD: '3.60', MaxCA: '4.20' });
  assert.deepStrictEqual(c.closing, { h: 2, d: 3.5, a: 4, o: 1.9, u: 1.95 });
  assert.deepStrictEqual(c.closingBest, { h: 2.1, d: 3.6, a: 4.2, o: null, u: null });
  // Moyenne incomplète (pas de AvgCA) : repli complet sur Pinnacle, jamais un mélange de sources.
  assert.deepStrictEqual(closingFrom({ AvgCH: '2.00', AvgCD: '3.50', PSCH: '2.05', PSCD: '3.40', PSCA: '3.90' }).closing, { h: 2.05, d: 3.4, a: 3.9, o: null, u: null });
  assert.strictEqual(closingFrom({ AvgH: '2.0' }).closing, null);   // anciennes saisons : pas de clôture
  const csv = 'Div,Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,AvgH,AvgD,AvgA,AvgCH,AvgCD,AvgCA\nE0,16/08/2025,17:30,Arsenal,Chelsea,2,1,2.1,3.4,3.6,1.95,3.5,4.1\n';
  const m = parseFdCoUk(csv, 'E0', { season: '2526' })[0];
  assert.deepStrictEqual(m.closing, { h: 1.95, d: 3.5, a: 4.1, o: null, u: null }); assert.strictEqual(m.odds.h, 2.1);
});
t('CLV : marge du bookmaker retirée (proba implicite normalisée)', () => {
  near(BS.closingProb({ h: 2, d: 4, a: 4 }, '1'), 0.5);                       // sans marge : 1/2
  const cl = { h: 1.8, d: 3.6, a: 4.5, o: 1.8, u: 2.0 }, sum = 1 / 1.8 + 1 / 3.6 + 1 / 4.5;   // somme 1,0556 : marge 5,6 %
  near(BS.closingProb(cl, '1'), 1 / 1.8 / sum);
  near(BS.closingProb(cl, '1') + BS.closingProb(cl, 'N') + BS.closingProb(cl, '2'), 1);
  near(BS.clvOf(2.0, cl, '1'), 2.0 * (1 / 1.8 / sum) - 1);                    // cote prise x proba normalisée - 1
  near(BS.clvOf(1.8, cl, '1'), 1 / sum - 1);                                  // prise à la cote de clôture brute : négatif (c'est la marge)
  near(BS.closingProb(cl, 'O2.5') + BS.closingProb(cl, 'U2.5'), 1);
  assert.strictEqual(BS.clvOf(2, { h: 2, d: 3, a: null }, '1'), null); assert.strictEqual(BS.clvOf(2, cl, 'BTTS'), null);
});
t('CLV par pari : ok / en attente / non applicable ; moyenne pondérée par la mise', () => {
  const m = { comp: 'E0', date: '2026-12-01', closing: { h: 2, d: 4, a: 4, o: 1.9, u: 1.9 } };
  const b = { matchId: 'x', market: '1', odd: 2.2, stake: 10 };
  near(BS.betClv(b, m, '2026-12-03').clv, 0.1); assert.strictEqual(BS.betClv(b, m, '2026-12-03').state, 'ok');
  assert.strictEqual(BS.betClv(b, { comp: 'E0', date: '2026-12-02', closing: null }, '2026-12-03').state, 'pending');
  assert.strictEqual(BS.betClv(b, { comp: 'E0', date: '2026-10-01', closing: null }, '2026-12-03').state, 'na');   // clôture jamais publiée
  assert.strictEqual(BS.betClv(b, { comp: 'CL', date: '2026-12-02', closing: null }, '2026-12-03').state, 'na');   // coupes : pas de clôture
  assert.strictEqual(BS.betClv({ ...b, matchId: null }, m, '2026-12-03').state, 'na');
  assert.strictEqual(BS.betClv({ ...b, market: 'BTTS' }, m, '2026-12-03').state, 'na');
  const a = BS.avgClv([{ stake: 10, clv: 0.1 }, { stake: 30, clv: -0.02 }, { stake: 100, clv: null }]);
  near(a.clv, (10 * 0.1 + 30 * -0.02) / 40); assert.strictEqual(a.n, 2);
});
t('ROI détaillé : marché, championnat, tranche de cote, jour, période glissante et courbe', () => {
  const B = (date, market, odd, stake, status, comp, clv) => ({ date, market, odd, stake, status, comp: comp || null, clv: clv ?? null, createdAt: date });
  const bets = [
    B('2026-12-05', '1', 1.5, 10, 'won', 'E0', 0.05),     // samedi ; cote 1,5 = début de la tranche 1,5 - 2
    B('2026-12-04', '2', 4.0, 10, 'lost', 'E0'),          // vendredi ; 3 - 5
    B('2026-12-02', 'N', 5.0, 10, 'lost', null),          // mercredi ; 5 = début de « > 5 » ; non rattaché
    B('2026-11-28', '1', 1.49, 20, 'won', 'F1', -0.03),   // samedi ; < 1,5
    B('2026-12-05', '1', 2.0, 5, 'pending', 'E0'), B('2026-12-05', '1', 2.0, 5, 'void', 'E0'),   // exclus du ROI
  ];
  const all = BS.breakdown(bets, { period: 'all', today: '2026-12-05', bankroll0: 100, comps: { E0: 'Premier League', F1: 'Ligue 1' } });
  assert.strictEqual(all.total.n, 4); near(all.total.staked, 50); near(all.total.profit, 5 - 10 - 10 + 9.8); assert.ok(all.total.small);
  assert.deepStrictEqual(all.byOdds.map(r => [r.label, r.n]), [['< 1,5', 1], ['1,5 - 2', 1], ['3 - 5', 1], ['> 5', 1]]);
  assert.deepStrictEqual(all.byWeekday.map(r => [r.label, r.n]), [['Mercredi', 1], ['Vendredi', 1], ['Samedi', 2]]);
  assert.deepStrictEqual(all.byComp.map(r => [r.label, r.n]).sort(), [['Ligue 1', 1], ['Non rattaché', 1], ['Premier League', 2]]);
  const m1 = all.byMarket.find(r => r.key === '1'); assert.strictEqual(m1.n, 2); near(m1.hit, 1); near(m1.clv, (10 * 0.05 + 20 * -0.03) / 30);
  assert.strictEqual(BS.breakdown(bets, { period: '7', today: '2026-12-05' }).total.n, 3);   // 28/11 est à 7 jours pile : exclu
  assert.strictEqual(BS.breakdown(bets, { period: '7', today: '2026-12-04' }).total.n, 3);   // 28/11 inclus ; le 05/12 est dans le futur : exclu
  assert.strictEqual(BS.breakdown(bets, { period: '30', today: '2026-12-05' }).total.n, 4);
  assert.deepStrictEqual(all.curve.map(c => Math.round(c.bankroll * 10) / 10), [100, 109.8, 99.8, 89.8, 94.8]);
  const w7 = BS.breakdown(bets, { period: '7', today: '2026-12-05', bankroll0: 100 });
  assert.deepStrictEqual(w7.curve.map(c => Math.round(c.bankroll * 10) / 10), [109.8, 99.8, 89.8, 94.8]);   // départ = capital + profit avant la période
});
t('Limites de perte : jour (00:00), semaine (lundi), bornes de date, avertissements non bloquants', () => {
  assert.strictEqual(BS.weekStart('2026-12-06'), '2026-11-30');                 // dimanche -> lundi précédent
  assert.strictEqual(BS.weekStart('2026-11-30'), '2026-11-30');                 // lundi -> lui-même
  assert.strictEqual(BS.weekStart('2026-12-07'), '2026-12-07');
  const B = (date, stake, status) => ({ date, stake, odd: 2, status });
  const bets = [B('2026-12-05', 30, 'lost'), B('2026-12-05', 10, 'won'), B('2026-12-04', 25, 'lost'), B('2026-11-30', 15, 'lost'), B('2026-11-29', 100, 'lost'), B('2026-12-05', 8, 'pending')];
  const st = BS.limitStatus(bets, { day: 20, week: 60, maxStake: 50 }, '2026-12-05');
  near(st.day.loss, 20); assert.ok(st.day.reached && !st.day.exceeded); near(st.day.pending, 8);   // 30 perdus - 10 gagnés = 20 = limite : atteinte
  near(st.week.loss, 60); assert.ok(st.week.reached);                           // 20 + 25 + 15 ; le dimanche 29/11 (semaine précédente) est exclu
  assert.ok(BS.limitStatus(bets, { day: 19 }, '2026-12-05').day.exceeded);
  assert.ok(!BS.limitStatus(bets, { day: 21 }, '2026-12-05').day.reached);
  assert.strictEqual(BS.limitStatus(bets, { week: 1 }, '2026-12-07').week.loss, 0);   // lundi suivant : nouvelle semaine
  assert.strictEqual(BS.limitStatus(bets, { week: 1 }, '2026-12-06').week.loss, 60);  // dimanche : encore la même semaine
  assert.ok(!BS.limitStatus(bets, {}, '2026-12-05').any);
  assert.strictEqual(BS.limitStatus([B('2026-12-04', 90, 'lost')], { day: 50 }, '2026-12-05').day.loss, 0);   // la veille ne compte pas dans le jour
  assert.strictEqual(BS.checkNewBet([], { day: 50, week: 100, maxStake: 20 }, { stake: 10, date: '2026-12-05' }, '2026-12-05').length, 0);
  assert.strictEqual(BS.checkNewBet([], { maxStake: 20 }, { stake: 25, date: '2026-12-05' }, '2026-12-05').length, 1);
  const w = BS.checkNewBet(bets, { day: 100, week: 80 }, { stake: 15, date: '2026-12-05' }, '2026-12-05');
  assert.strictEqual(w.length, 1); assert.ok(/semaine/.test(w[0]));             // semaine : 60 perdus + 8 en cours + 15 = 83 > 80 ; jour : 43 < 100
  assert.throws(() => BS.cleanLimits({ day: -5 })); assert.strictEqual(BS.cleanLimits({ day: 0, week: '' }).day, null);
});
t('Migration bets.json : limites ajoutées sans toucher aux paris ; vue avec CLV et championnat', () => {
  const d = Bets.migrate({ bankrolls: [{ id: 'a', name: 'A', bankroll0: 50 }], active: 'a', bets: [{ id: '1', bankrollId: 'a', stake: 5 }] });
  assert.deepStrictEqual(d.bankrolls[0].limits, { day: null, week: null, maxStake: null }); assert.strictEqual(d.bets.length, 1);
  const old = Bets.migrate({ bankroll0: 80, bets: [{ id: 'x', stake: 1 }] });
  assert.strictEqual(old.bankrolls[0].bankroll0, 80); assert.strictEqual(old.bets[0].bankrollId, 'main'); assert.ok(old.bankrolls[0].limits);
  const bet = { id: '1', bankrollId: 'a', stake: 5, odd: 2, market: '1', status: 'won', date: '2026-12-05', matchId: 'm1', label: 'x' };
  const v = Bets.view({ ...d, bets: [bet] }, 'a', { today: '2026-12-05', matchOf: () => ({ comp: 'E0', date: '2026-12-01', closing: { h: 2, d: 4, a: 4 } }), comps: { E0: 'PL' } });
  assert.strictEqual(v.bets[0].comp, 'E0'); near(v.bets[0].clv, 0); near(v.clv.avg, 0); assert.strictEqual(v.breakdown.byComp[0].label, 'PL');
});
t('Repos : jours depuis le dernier match, matchs sur 14 jours, uniquement le passé', () => {
  const F = (date, comp = 'E0') => ({ date, comp, home: 'A', away: 'B' });
  const list = [F('2026-11-10'), F('2026-11-22'), F('2026-11-25', 'CL'), F('2026-11-29'), F('2026-12-02', 'CL'), F('2026-12-10')];   // le dernier est postérieur au match testé
  const r = Ctx.restInfo(list, '2026-12-05');
  assert.strictEqual(r.days, 3); assert.ok(r.tired);                            // 2 -> 5 décembre : 3 jours
  assert.strictEqual(r.n14, 4); assert.ok(r.heavy);                             // 22/11, 25/11, 29/11, 02/12 (10/11 hors 14 jours, 10/12 futur)
  const r2 = Ctx.restInfo(list, '2026-12-06'); assert.strictEqual(r2.days, 4); assert.ok(!r2.tired);
  assert.strictEqual(Ctx.restInfo(list, '2026-11-10').days, null);              // rien avant : inconnu
  assert.strictEqual(Ctx.restInfo([F('2026-12-05')], '2026-12-05').days, null); // un match du même jour n'est pas compté
  const up = [{ id: 'n1', date: '2026-12-08', comp: 'E0' }, { id: 'n2', date: '2026-12-09', comp: 'EL', home: 'A', away: 'Z' }, { id: 'n3', date: '2026-12-20', comp: 'CL' }];
  assert.strictEqual(Ctx.nextEuro(up, '2026-12-05', 'x').days, 4);             // européen dans 4 jours : signalé
  assert.strictEqual(Ctx.nextEuro(up, '2026-12-04', 'x'), null);                // 5 jours : trop loin
  assert.strictEqual(Ctx.nextEuro(up, '2026-12-05', 'n2'), null);               // le match testé lui-même est ignoré
});
t('Enjeu : titre, Europe, ventre mou, maintien et « plus rien à jouer » (impossible mathématiquement)', () => {
  // Premier League fictive : 20 clubs, 38 journées ; 34 jouées, donc 12 points au maximum à prendre. 3 relégués (17e = dernier sauvé).
  const pts = [80, 70, 64, 60, 55, 52, 50, 48, 46, 45, 44, 43, 42, 40, 38, 33, 31, 30, 28, 20];
  const mk = ov => pts.map((p, i) => ({ team: 'T' + (i + 1), pts: ov['T' + (i + 1)] ?? p, p: 34, gd: 50 - i * 5, gf: 60 - i }));
  const E = (team, ov = {}) => Ctx.enjeu(mk(ov), team, 'E0', '2526');
  assert.strictEqual(E('T1').tag, 'title'); assert.strictEqual(E('T1').label, 'Course au titre');   // le 2e (70 + 12 = 82) peut encore le rattraper
  assert.strictEqual(E('T1', { T2: 66 }).tag, 'none');                          // 66 + 12 = 78 < 80 et plus de 4 pts d'avance sur la 4e place : tout est joué
  assert.strictEqual(E('T3').tag, 'top');                                       // titre hors de portée (80 > 64 + 12), 4e place encore disputée
  assert.strictEqual(E('T4').label, 'Lutte pour l\'Europe');
  assert.strictEqual(E('T5').tag, 'mid');                                       // à 5 pts de la 4e place avec 4 matchs : ventre mou
  assert.strictEqual(E('T10').tag, 'none'); assert.strictEqual(E('T10').label, 'Plus rien à jouer');   // ni Europe, ni titre (max 57), ni relégation (15 clubs max peuvent le rejoindre < 17)
  assert.strictEqual(E('T17').tag, 'rel'); assert.strictEqual(E('T20').tag, 'rel');
  assert.strictEqual(E('T20', { T20: 17 }).tag, 'none');                        // 17 + 12 = 29 < 30 : 18 clubs au-dessus, relégation certaine
  assert.strictEqual(E('T10').rem, 4); assert.strictEqual(E('T1').gapFirst, -10); assert.strictEqual(E('T5').gapTop, 5); assert.strictEqual(E('T17').gapRel, 1);
  assert.strictEqual(Ctx.enjeu(mk({}).map(r => ({ ...r, p: 2 })), 'T3', 'E0', '2526').tag, 'mid');   // début de saison : pas d'enjeu
  assert.strictEqual(Ctx.enjeu(mk({}), 'ZZ', 'E0', '2526'), null); assert.strictEqual(Ctx.enjeu(mk({}), 'T1', 'CL', '2526'), null);
  // Règles par championnat
  for (const c of ['E0', 'E1', 'SP1', 'SP2', 'I1', 'I2', 'D1', 'D2', 'F1', 'F2']) assert.ok(Ctx.rulesFor(c, '2526').n >= 18 && Ctx.rulesFor(c, '2526').rel >= 2, c);
  assert.strictEqual(Ctx.rulesFor('F1', '2526').n, 18); assert.strictEqual(Ctx.rulesFor('F1', '2223').n, 20);
  assert.strictEqual(Ctx.rulesFor('SP2', '2526').rel, 4); assert.strictEqual(Ctx.rulesFor('D1', '2526').relPO, 1);
  const L2 = Array.from({ length: 18 }, (_, i) => ({ team: 'F' + i, pts: 60 - i * 3, p: 30, gd: 0, gf: 0 }));   // Ligue 2 : montée
  assert.strictEqual(Ctx.enjeu(L2, 'F2', 'F2', '2526').tag, 'up'); assert.strictEqual(Ctx.enjeu(L2, 'F2', 'F2', '2526').label, 'Lutte pour la montée');
});
t('Contexte réel : /api/match expose repos et enjeu, les lignes de match les signalent', () => {
  const up = Store.S.matches.find(m => m.status !== 'FINISHED' && m.comp === 'E0');
  if (!up) return;
  const c = handle('GET', '/api/match', { id: up.id }).json.context;
  for (const side of ['home', 'away']) assert.ok(c[side].rest && 'days' in c[side].rest && 'n14' in c[side].rest);
  assert.ok(c.home.enjeu && c.home.enjeu.rank >= 1 && ['title', 'top', 'rel', 'mid', 'none'].includes(c.home.enjeu.tag));
  const list = handle('GET', '/api/matches', { when: 'upcoming', limit: '50' }).json.matches; assert.ok(list.every(x => x.fx === null || x.fx.fatigue || x.fx.enjeu));
  assert.strictEqual(handle('GET', '/api/matchfind', { q: up.home.slice(0, 4), date: up.date }).status, 200);
  const chk = handle('POST', '/api/bets/check', {}, { stake: 5, date: up.date }).json; assert.ok(Array.isArray(chk.warnings));
});

// ---------- Lot B : championnats, favoris, comparateur, historique ----------
t('Championnats ajoutés : configuration et alias (P1, N1, B1, T1, SC0)', () => {
  const { COMPS, isLeague } = require('../lib/comps'), { teamKey } = require('../lib/aliases');
  for (const [c, slug] of [['P1', 'por.1'], ['N1', 'ned.1'], ['B1', 'bel.1'], ['T1', 'tur.1'], ['SC0', 'sco.1']]) { assert.ok(isLeague(c), c); assert.strictEqual(COMPS[c].espnLeague, slug); }
  for (const [a, b] of [['Sp Lisbon', 'Sporting CP'], ['Union St.-Gilloise', 'St. Gilloise'], ['Heart of Midlothian', 'Hearts'], ['RKC Waalwijk', 'Waalwijk'], ['İstanbul Başakşehir', 'Buyuksehyr'], ['Vitória SC', 'Guimaraes']]) assert.strictEqual(teamKey(a), teamKey(b), a);
});
t('Elo : courbe dans le temps (track) cohérente avec les notes finales', () => {
  const Elo = require('../lib/elo');
  const ms = [['2026-01-01', 'A', 'B', 2, 0], ['2026-01-08', 'B', 'C', 1, 1], ['2026-01-15', 'C', 'A', 0, 3]].map(([date, home, away, hg, ag], i) => ({ id: 'e' + i, comp: 'E0', date, home, away, hg, ag, status: 'FINISHED' }));
  const r = Elo.run(ms, { track: true });
  assert.strictEqual(r.hist.A.length, 2); assert.strictEqual(r.hist.B.length, 2);
  near(r.hist.A[1][1], r.ratings.A); assert.ok(r.hist.A[0][1] > 1500);
  assert.strictEqual(Elo.run(ms).hist && Object.keys(Elo.run(ms).hist).length, 0);
});
t('Historique : walk-forward sans donnée du futur (changer le résultat d\'un match ne change pas sa prédiction)', () => {
  const E = require('../lib/evaluation');
  const teams = ['A', 'B', 'C', 'D', 'E', 'F'];
  const mk = (flip) => {
    const out = []; let k = 0;
    for (let r = 0; r < 14; r++) for (let i = 0; i < 3; i++) {
      const rot = [teams[0], ...teams.slice(1).map((_, j, arr) => arr[(j + r) % 5])];   // tournoi à la ronde : chaque équipe joue à chaque journée
      const h = (r + i) % 2 ? rot[i] : rot[5 - i], a = (r + i) % 2 ? rot[5 - i] : rot[i];
      const day = String(1 + k).padStart(3, '0'); k++;
      const date = new Date(Date.UTC(2026, 0, 1) + k * 86400000 * 2).toISOString().slice(0, 10);
      let hg = (k * 7) % 4, ag = (k * 5 + 1) % 3;
      if (flip && k === 30) { hg = 9; ag = 0; }                    // résultat altéré : le match n° 30
      out.push({ id: 'w' + day, comp: 'E0', season: '2526', date, home: h, away: a, hg, ag, status: 'FINISHED', odds: { h: 2, d: 3.2, a: 3.6 } });
    }
    return out;
  };
  const base = mk(false), alt = mk(true);
  const a = E.walkForward(base, { seasons: ['2526'], minPrior: 20 }), b = E.walkForward(alt, { seasons: ['2526'], minPrior: 20 });
  assert.ok(a.length > 5);
  const ia = a.findIndex(r => r.id === 'w030'), ib = b.findIndex(r => r.id === 'w030');
  assert.ok(ia >= 0 && ib >= 0);
  for (let i = 0; i < ia; i++) assert.deepStrictEqual(a[i].p.default, b[i].p.default);   // avant le match altéré : identique
  assert.deepStrictEqual(a[ia].p.default, b[ib].p.default);                                // le match lui-même : identique (prédit avant le coup d'envoi)
  assert.notDeepStrictEqual(a[ia + 3].p.default, b[ib + 3].p.default);                     // après : le modèle apprend du résultat
  const f = E.walkForward(base, { seasons: ['2526'], minPrior: 20, from: base[40].date });
  assert.ok(f.length < a.length && f.every(r => r.date >= base[40].date));
  const same = a.find(r => r.id === f[0].id); assert.deepStrictEqual(same.p.default, f[0].p.default);   // `from` ne change pas la prédiction
});
t('API /api/history : récapitulatif cohérent, filtres validés', () => {
  assert.strictEqual(handle('GET', '/api/history', { comp: 'ZZZ' }).status, 400);
  assert.strictEqual(handle('GET', '/api/history', { comp: 'CL' }).status, 400);
  const r = handle('GET', '/api/history', { days: '90' }); assert.strictEqual(r.status, 200);
  const d = r.json, s = d.summary;
  assert.strictEqual(d.days, 90); assert.ok(d.to >= d.from); assert.strictEqual(handle('GET', '/api/history', { days: '5' }).json.days, 30);
  assert.ok(s.favHits <= s.n && s.n <= s.finished && s.nOdds <= s.n);
  if (s.n) { near(s.favHit, s.favHits / s.n); assert.ok(d.rows.length <= s.n); }
  if (s.nOdds) assert.ok(s.market.logLoss > 0 && s.modelOnOdds.logLoss > 0);
  for (const x of d.rows) {
    assert.ok(x.date >= d.from && x.date <= d.to && x.hg != null);
    near(x.p.p1 + x.p.pX + x.p.p2, 1); assert.strictEqual(x.ok, x.pick === x.result);
    assert.strictEqual(x.result, x.hg > x.ag ? '1' : x.hg === x.ag ? 'N' : '2');
  }
});
t('API /api/compare : validation et forme sur N matchs', () => {
  assert.strictEqual(handle('GET', '/api/compare', { a: 'X', b: 'X' }).status, 400);
  assert.strictEqual(handle('GET', '/api/compare', { a: 'Équipe inconnue 1', b: 'Équipe inconnue 2' }).status, 404);
  const m = Store.S.matches.find(x => x.status === 'FINISHED' && x.comp === 'E0'); if (!m) return;
  const r = handle('GET', '/api/compare', { a: m.home, b: m.away, n: '6' }); assert.strictEqual(r.status, 200);
  for (const side of [r.json.a, r.json.b]) {
    assert.ok(side.rows.length <= 6 && side.rows.length > 0);
    for (const x of side.rows) { assert.ok(x.roll >= 0 && x.roll <= 3 * x.rollN && x.rollN <= r.json.window); }
    if (side.elo) assert.ok(side.elo.series.length > 0);
  }
  assert.ok(r.json.h2h.length >= 1 && r.json.h2hSummary.a + r.json.h2hSummary.draw + r.json.h2hSummary.b === r.json.h2hSummary.n);
  assert.strictEqual(handle('GET', '/api/compare', { a: m.home, b: m.away, n: '999' }).json.n, 30);
});
t('API /api/favorites : filtre par équipe et championnat, entrées invalides ignorées', () => {
  assert.deepStrictEqual(handle('GET', '/api/favorites', {}).json.upcoming, []);
  const m = Store.S.matches.find(x => x.status === 'FINISHED' && x.comp === 'F1'); if (!m) return;
  const r = handle('GET', '/api/favorites', { teams: m.home, comps: 'F1,BIDON' }).json;
  assert.deepStrictEqual(r.comps, ['F1']);
  assert.ok(r.recent.length > 0 && r.recent.every(x => x.status === 'FINISHED' && (x.comp === 'F1' || x.home === m.home || x.away === m.home)));
  assert.ok(r.upcoming.every(x => x.status !== 'FINISHED'));
  const only = handle('GET', '/api/favorites', { teams: m.home }).json; assert.ok(only.recent.length <= 3 && only.recent.every(x => x.home === m.home || x.away === m.home));
});
t('API /api/today?all=1 : liste complète des value bets pour les alertes', () => {
  const a = handle('GET', '/api/today', {}).json, b = handle('GET', '/api/today', { all: '1' }).json;
  assert.ok(a.value.length <= 8 && b.value.length >= a.value.length);
  for (const v of b.value) assert.ok(v.id && v.market && v.edge >= 0.03 && v.edge <= 0.30);
});

// ---------- Top du jour (lib/top.js, /api/top) ----------
const Top = require('../lib/top');
const topPred = (o = {}) => ({ p1: 0.5, pX: 0.25, p2: 0.25, over15: 0.8, over25: 0.5, under25: 0.5, btts: 0.5, bttsNo: 0.5, ...o });
t('Top : seuils des paris sûrs (proba >= 65 %, cote >= 1,25 quand elle existe)', () => {
  const m = { id: 'a', home: 'A', away: 'B', odds: { h: 1.2, d: 4, a: 8, o: 1.9, u: 1.9 } };
  const ks = pr => Top.safeOf(m, pr).map(x => x.market);
  assert.ok(!ks(topPred({ p1: 0.70, pX: 0.2, p2: 0.1 })).includes('1'), 'cote 1,20 < 1,25 : exclu');
  m.odds.h = 1.25; assert.ok(ks(topPred({ p1: 0.70, pX: 0.2, p2: 0.1 })).includes('1'), 'cote 1,25 : gardé');
  assert.ok(!ks(topPred({ p1: 0.649, pX: 0.2, p2: 0.151 })).includes('1'), 'proba 64,9 % : exclu');
  assert.ok(ks(topPred({ p1: 0.65, pX: 0.2, p2: 0.15 })).includes('1'), 'proba 65 % : gardé');
  const dc = Top.safeOf({ ...m, odds: null }, topPred({ p1: 0.5, pX: 0.2, p2: 0.3 }));
  assert.deepStrictEqual(dc.map(x => x.market).sort(), ['1N'], 'sans cote : cote estimée 0,94/p ; 12 (80 %) et +1,5 (≈ 1,1) exclus');
  assert.ok(dc.every(x => x.odd == null && Math.abs(x.fair - 1 / x.p) < 1e-9));
});
t('Top : formule buteur 1 - exp(-lambda x part x 0,9), part = buts / (buts équipe + 5) plafonnée à 0,6', () => {
  const r = Top.scorerProb(1.5, 6, 20); near(r.part, 6 / 25); near(r.p, 1 - Math.exp(-1.5 * (6 / 25) * 0.9)); near(r.fair, 1 / r.p);
  const c = Top.scorerProb(2, 20, 20); near(c.part, 0.6); near(c.p, 1 - Math.exp(-2 * 0.6 * 0.9));
  assert.strictEqual(Top.scorerProb(1.5, 0, 20), null); assert.strictEqual(Top.scorerProb(1.5, 3, 0), null);
});
t('Top : combiné sans doublon de match, probabilité jointe et cote', () => {
  const rows = [{ id: 'm1', p: 0.9, odd: 1.3, fair: 1.11 }, { id: 'm1', p: 0.88, odd: null, fair: 1.14 }, { id: 'm2', p: 0.85, odd: null, fair: 1.18 }, { id: 'm3', p: 0.8, odd: 1.4, fair: 1.25 }];
  const c = Top.pickCombo(rows);
  assert.deepStrictEqual(c.legs.map(l => l.id), ['m1', 'm2', 'm3']); assert.strictEqual(new Set(c.legs.map(l => l.id)).size, c.legs.length);
  near(c.p, 0.9 * 0.85 * 0.8); near(c.odd, 1.3 * 1.18 * 1.4); near(c.fair, 1 / c.p); assert.strictEqual(c.estimated, true);
  assert.strictEqual(Top.pickCombo([{ id: 'x', p: 0.9, fair: 1.1 }, { id: 'x', p: 0.8, fair: 1.25 }]), null, 'un seul match : pas de combiné');
  assert.strictEqual(Top.pickCombo([{ id: 'a', p: 0.66, fair: 1.5 }, { id: 'b', p: 0.66, fair: 1.5 }, { id: 'c', p: 0.66, fair: 1.5 }]).legs.length, 2, '3e jambe refusée sous 40 % de probabilité jointe');
});
t('Top : tendances gardées seulement si le modèle est d\'accord (>= 55 %)', () => {
  const mk = (res, gh = 2, ga = 1) => res.map((r, i) => ({ comp: 'E0', season: '2526', home: 'A', away: 'X' + i, hg: r ? 3 : 0, ag: r ? 1 : 0 }));
  const hot = mk([1, 1, 1, 1, 1, 1, 1, 1]);   // A a joué +2,5 buts 8 fois de suite
  const m = { id: 'a', home: 'A', away: 'B' }, listOf = tm => (tm === 'A' ? hot : []);
  const has = rows => rows.some(r => r.market === 'O2.5');
  assert.ok(has(Top.trendsOf(m, topPred({ over25: 0.60, under25: 0.40 }), listOf, {})), 'modèle d\'accord : gardé');
  assert.ok(!has(Top.trendsOf(m, topPred({ over25: 0.54, under25: 0.46 }), listOf, {})), 'modèle à 54 % : écarté');
  const r = Top.trendsOf(m, topPred({ over25: 0.60, under25: 0.40 }), listOf, {}).find(x => x.market === 'O2.5');
  assert.strictEqual(r.series[0].run, 8);
  // 6 sur 7 sans série de 4 : gardé ; 5 sur 7 : écarté
  const O25 = require('../lib/series').BY_ID.get('o25');
  const sixOf7 = mk([1, 1, 1, 0, 1, 1, 1]), fiveOf7 = mk([1, 0, 1, 0, 1, 1, 1]);   // du plus ancien au plus récent
  const t6 = Top.trendOf(sixOf7, O25, 'A', {}); assert.deepStrictEqual([t6.run, t6.k, t6.n], [3, 6, 7]); assert.ok(Top.trendKept(t6));
  assert.ok(Top.trendKept({ run: 0, k: 6, n: 7 }) && !Top.trendKept({ run: 3, k: 5, n: 7 }) && Top.trendKept({ run: 4, k: 4, n: 4 }));
  assert.ok(!Top.trendKept(Top.trendOf(fiveOf7, O25, 'A', {})));
});
t('API /api/top : structure, seuils respectés, pas de doublon dans le combiné', () => {
  for (const days of ['1', '3', 'x', '9']) {
    const r = handle('GET', '/api/top', { days }).json;
    assert.ok(r.dates.length >= 1 && r.dates.length <= 3);
    assert.ok(r.safe.length <= 10 && r.value.length <= 10 && r.trends.length <= 10);
    for (const s of r.safe) { assert.ok(s.p >= 0.65); assert.ok(s.odd == null || s.odd >= 1.25); }
    for (let i = 1; i < r.safe.length; i++) assert.ok(r.safe[i - 1].p >= r.safe[i].p);
    for (const v of r.value) assert.ok(v.edge >= 0.03 && v.edge <= 0.30);
    for (const x of r.trends) assert.ok(x.p >= 0.55 && x.series.length >= 1);
    for (const p of r.scorers) { assert.ok(p.part <= 0.6 + 1e-9); near(p.p, 1 - Math.exp(-p.lambda * p.part * 0.9)); }
    if (r.combo) { const ids = r.combo.legs.map(l => l.id); assert.strictEqual(new Set(ids).size, ids.length); assert.ok(ids.length >= 2 && ids.length <= 3); }
  }
  assert.strictEqual(handle('GET', '/api/top', { from: '1' }).json.dates.length, 1);
});

// ---------- Compositions ESPN (échantillons réels réduits dans scripts/fixtures/) ----------
const LU = require('../lib/lineups');
const fx = n => require('./fixtures/' + n + '.json');
t('Compos : parseur (4-2-3-1 terminé, lignes, remplaçants, changements)', () => {
  const p = LU.parseSummary(fx('espn_summary_post'));
  assert.strictEqual(p.state, 'post'); assert.strictEqual(LU.statusOf(p), 'confirmées');
  for (const s of [p.home, p.away]) {
    assert.ok(s.published && s.starters.length === 11 && s.bench.length === 9 && s.formation === '4-2-3-1');
    assert.deepStrictEqual(s.lines.map(l => l.length), [1, 4, 2, 3, 1]);
    assert.strictEqual(s.absent.length, 0);
  }
  assert.ok(p.away.starters.some(x => x.out) && p.away.bench.some(x => x.in));
});
t('Compos : postes détaillés absents (3-4-2-1) -> grands postes ; compo non publiée', () => {
  const p = LU.parseSummary(fx('espn_summary_coarse'));
  assert.deepStrictEqual(p.home.lines.map(l => l.length), [1, 3, 6, 1]);
  const u = LU.parseSummary(fx('espn_summary_unpublished'));
  assert.strictEqual(LU.statusOf(u), 'indisponibles'); assert.ok(!u.home.published && u.home.lines.length === 0);
  assert.strictEqual(LU.statusOf(LU.parseSummary(null)), 'indisponibles'); // champs manquants : pas d'exception
  assert.strictEqual(LU.parseSummary({ rosters: [{ homeAway: 'home' }] }).home.published, false);
});
t('Compos : impact des meilleurs buteurs (titulaire / remplaçant / hors groupe / inconnu)', () => {
  const p = LU.parseSummary(fx('espn_summary_post')), h = p.home;
  const st = h.starters[0], bn = h.bench[0];
  const r = LU.impact(h, [{ id: st.id, name: st.name, goals: 9 }, { id: null, name: bn.name, goals: 5 }, { id: '1', name: 'Inconnu Total', goals: 4 }], 30);
  assert.deepStrictEqual(r.map(x => x.status), ['starter', 'bench', 'absent']); near(r[0].share, 0.3);
  assert.deepStrictEqual(LU.impact(LU.parseSummary(null).home, [{ id: '1', name: 'X', goals: 3 }], 10), []);
});
const pend = [], ta = (name, fn) => pend.push(fn().then(() => { n++; console.log('ok -', name); }));
ta('Compos : cache (10 min, permanent après match, 1 appel max, erreurs)', async () => {
  LU._reset();
  const m = { id: 'T|1', comp: 'E0', home: 'A', away: 'B', ko: 1e12, status: 'SCHEDULED', date: '2026-12-05' };
  let calls = 0, fail = false;
  const deps = { disk: false, match: id => (id === m.id ? m : null), slugOf: () => 'eng.1', findEvent: async () => '1', stats: () => null,
    fetchSummary: async () => { calls++; if (fail) throw new Error('réseau'); return fx('espn_summary_unpublished'); } };
  const now = m.ko - 3600 * 1000;
  await LU.get(m.id, deps, now); await LU.get(m.id, deps, now + 9 * 60 * 1000);
  assert.strictEqual(calls, 1);
  await LU.get(m.id, deps, now + 11 * 60 * 1000); assert.strictEqual(calls, 2);
  assert.strictEqual((await LU.get(m.id, deps, m.ko - 5 * 3600 * 1000 + 1e9)).status, 'indisponibles');
  await assert.rejects(() => LU.get('absent', deps, now), e => e.status === 404);
  LU._reset(); fail = true; calls = 0;
  await assert.rejects(() => LU.get(m.id, deps, now), e => e.status === 502);
  await assert.rejects(() => LU.get(m.id, deps, now + 60 * 1000), e => e.status === 502); assert.strictEqual(calls, 1);
  assert.ok(LU.isFresh({ final: true, at: 0 }, 1e15) && !LU.isFresh({ at: 0 }, LU.TTL + 1) && !LU.isFresh(undefined, 0));
});

Promise.all(pend).then(() => console.log(`\n${n} tests OK`), e => { console.error(e); process.exit(1); });
