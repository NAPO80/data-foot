'use strict';
// Évalue en walk-forward (aucune donnée du futur) l'ancien modèle, ses variantes et les cotes du marché : npm run evaluate
const Store = require('../lib/store');
const E = require('../lib/evaluation');
Store.load();
const names = Object.keys(E.VARIANTS);
const rows = E.walkForward(Store.S.matches, { variants: names });
const withMkt = rows.filter(r => r.mkt);
const seasons = [...new Set(rows.map(r => r.season))].sort();
console.log(`Matchs évalués : ${rows.length} (dont ${withMkt.length} avec cotes) ; saisons ${seasons.join(', ')} ; historique minimal 60 matchs par championnat.`);
const f = x => (x == null ? '  -  ' : x.toFixed(4));
function table(title, sub) {
  console.log(`\n${title} (n = ${sub.length}, tous avec cotes)`);
  console.log('variante'.padEnd(10), 'log-loss'.padStart(9), 'Brier'.padStart(9), ' Δ log-loss vs défaut');
  const base = E.score(sub, 'default');
  for (const n of [...names, 'mkt']) {
    const s = E.score(sub, n);
    console.log((n === 'mkt' ? 'cotes' : n).padEnd(10), f(s.logLoss).padStart(9), f(s.brier).padStart(9), n === 'default' || n === 'mkt' ? '' : ((s.logLoss - base.logLoss) >= 0 ? '+' : '') + (s.logLoss - base.logLoss).toFixed(4));
  }
}
table('Toutes saisons', withMkt);
for (const s of seasons) table(`Saison ${s}`, withMkt.filter(r => r.season === s));
