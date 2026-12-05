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
    const cs = [['prob', '>=', 0], ['odd', '>=', 0], ['edge', '>=', -9], ['evprob', '>=', 0], ['histroi', '>=', -9], ['histn', '>=', 0], ['ppgGap', '>=', -9], ['rankGap', '>=', -99]]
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
    for (let i = 1; i < d.value.length; i++) assert.ok(d.value[i - 1].edge >= d.value[i].edge);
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
console.log(`\n${n} tests OK`);
