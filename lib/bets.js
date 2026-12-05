'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA, readJson, writeJson, isoDate } = require('./util');
const BS = require('./betstats');

const MARKETS = ['1', 'N', '2', 'O2.5', 'U2.5', 'BTTS', 'NoBTTS', 'Autre'];
const STATUS = ['pending', 'won', 'lost', 'void'];

// Format : { bankrolls: [{id, name, bankroll0}], active, bets: [{..., bankrollId}] }.
// Ancien format { bankroll0, bets } : migré vers une bankroll « Principale » (copie de sécurité data/bets.backup.json).
// Limites de perte (jeu responsable) : { day, week, maxStake } par bankroll, null = pas de limite ; ajoutées aux bankrolls existantes.
function migrate(d) {
  if (Array.isArray(d.bankrolls) && d.bankrolls.length) {
    if (!d.bankrolls.some(b => b.id === d.active)) d.active = d.bankrolls[0].id;
    for (const b of d.bankrolls) b.limits = BS.cleanLimits(b.limits);
    return d;
  }
  const bets = (d.bets || []).map(b => ({ ...b, bankrollId: b.bankrollId || 'main' }));
  return { bankrolls: [{ id: 'main', name: 'Principale', bankroll0: Number.isFinite(d.bankroll0) ? d.bankroll0 : 100, limits: BS.cleanLimits(null) }], active: 'main', bets };
}
function read(file = 'bets.json') {
  const raw = readJson(file, null);
  if (!raw) return migrate({});
  if (file !== 'bets.json') return migrate(raw); // espaces invités : aucune copie ni réécriture automatique
  const needLimits = Array.isArray(raw.bankrolls) && raw.bankrolls.some(b => !b.limits), snapshot = JSON.stringify(raw); // migrate() modifie raw
  const d = migrate(raw);
  if (!Array.isArray(raw.bankrolls)) { // migration persistée une seule fois
    try { const bk = path.join(DATA, 'bets.backup.json'); if (!fs.existsSync(bk)) fs.writeFileSync(bk, JSON.stringify(raw)); } catch { /* sans gravité */ }
    writeJson('bets.json', d);
  } else if (needLimits) { // ajout des limites : copie de sécurité du fichier tel quel (jamais écrasée)
    try { const bk = path.join(DATA, 'bets.backup.v2.json'); if (!fs.existsSync(bk)) fs.writeFileSync(bk, snapshot); } catch { /* sans gravité */ }
    writeJson('bets.json', d);
  }
  return d;
}

function validate(b, bankrollId) {
  const odd = Number(b.odd), stake = Number(b.stake);
  if (!(odd > 1 && odd < 1000)) throw new Error('Cote invalide (> 1)');
  if (!(stake > 0 && stake < 1e7)) throw new Error('Mise invalide (> 0)');
  if (!MARKETS.includes(b.market)) throw new Error('Marché invalide');
  const label = String(b.label || '').trim().slice(0, 120);
  if (!label) throw new Error('Match requis');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : new Date().toISOString().slice(0, 10);
  return { label, market: b.market, odd, stake, date, matchId: b.matchId ? String(b.matchId).slice(0, 200) : null, bankrollId };
}

// Statistiques d'une bankroll : d = { bankroll0, bets } (paris de cette bankroll uniquement).
function stats(d) {
  const settled = d.bets.filter(b => b.status === 'won' || b.status === 'lost');
  const profit = x => (x.status === 'won' ? x.stake * (x.odd - 1) : x.status === 'lost' ? -x.stake : 0);
  const totalProfit = d.bets.reduce((s, b) => s + profit(b), 0);
  const staked = settled.reduce((s, b) => s + b.stake, 0);
  const pendingStake = d.bets.filter(b => b.status === 'pending').reduce((s, b) => s + b.stake, 0);
  const won = settled.filter(b => b.status === 'won').length;
  return {
    bankroll0: d.bankroll0, bankroll: d.bankroll0 + totalProfit, available: d.bankroll0 + totalProfit - pendingStake,
    profit: totalProfit, staked, pendingStake, roi: staked ? totalProfit / staked : null,
    hitRate: settled.length ? won / settled.length : null, settled: settled.length, won, pending: d.bets.filter(b => b.status === 'pending').length,
  };
}

// Match rattaché à un pari (chargé à la demande : le store ne dépend pas de ce module).
const matchOf = id => { try { return require('./store').S.byId.get(id) || null; } catch { return null; } };
const compNames = () => { try { const C = require('./comps').COMPS; return Object.fromEntries(Object.entries(C).map(([k, v]) => [k, v.name])); } catch { return {}; } };

// opts : { period: '7'|'30'|'all', today, matchOf } (tout facultatif ; surchargeable pour les tests).
function view(d, id, opts = {}) {
  const sel = d.bankrolls.find(b => b.id === id) || d.bankrolls.find(b => b.id === d.active) || d.bankrolls[0];
  const today = opts.today || isoDate(new Date()), mOf = opts.matchOf || matchOf;
  const betsOf = b => d.bets.filter(x => x.bankrollId === b.id);
  const mine = betsOf(sel).map(b => {   // + match, championnat et CLV (cote de clôture)
    const m = b.matchId ? mOf(b.matchId) : null, c = BS.betClv(b, m, today);
    return { ...b, comp: m ? m.comp : null, clv: c.clv, clvState: c.state };
  });
  const clv = BS.avgClv(mine);
  return {
    active: d.active, selected: sel.id, today,
    bankrolls: d.bankrolls.map(b => ({ ...b, stats: stats({ bankroll0: b.bankroll0, bets: betsOf(b) }), count: betsOf(b).length })),
    stats: stats({ bankroll0: sel.bankroll0, bets: betsOf(sel) }),
    clv: { avg: clv.clv, n: clv.n, pending: mine.filter(b => b.clvState === 'pending').length },
    limits: BS.cleanLimits(sel.limits), limitStatus: BS.limitStatus(betsOf(sel), sel.limits, today),
    breakdown: BS.breakdown(mine, { period: ['7', '30'].includes(opts.period) ? opts.period : 'all', today, bankroll0: sel.bankroll0, comps: opts.comps || compNames() }),
    bets: mine.slice().reverse(),
  };
}

const find = (d, id) => { const b = d.bankrolls.find(x => x.id === id); if (!b) throw new Error('Bankroll introuvable'); return b; };
const cleanName = n => { n = String(n || '').trim().slice(0, 40); if (!n) throw new Error('Nom requis'); return n; };
const cleanAmount = v => { v = Number(v); if (!(v >= 0 && v < 1e9)) throw new Error('Montant invalide'); return v; };


// Fabrique : toutes les opérations sur un fichier de paris donné (bets.json = propriétaire, bets_<id>.json = espace invité).
function make(file = 'bets.json') {
  const read_ = () => read(file);
  const save = d => writeJson(file, d);
  const list = (id, period) => view(read_(), id, { period });
  function add(body) {
    const d = read_();
    const bid = body.bankrollId ? find(d, String(body.bankrollId)).id : d.active;
    d.bets.push({ id: crypto.randomUUID(), ...validate(body, bid), status: 'pending', createdAt: new Date().toISOString() });
    save(d); return view(d, bid);
  }
  // Avertissements (jamais bloquants) avant l'ajout d'un pari : limites de perte du jour / de la semaine et mise maximale.
  function check(body) {
    const d = read_(), bid = body.bankrollId ? find(d, String(body.bankrollId)).id : d.active, bk = find(d, bid);
    const stake = Number(body.stake), date = /^\d{4}-\d{2}-\d{2}$/.test(body.date || '') ? body.date : undefined;
    if (!(stake > 0)) throw new Error('Mise invalide (> 0)');
    return { warnings: BS.checkNewBet(d.bets.filter(x => x.bankrollId === bid), bk.limits, { stake, date }, isoDate(new Date())) };
  }
  function setLimits(id, body) {
    const d = read_(), b = find(d, id || d.active); b.limits = BS.cleanLimits(body); save(d); return view(d, b.id);
  }
  function setStatus(id, status) {
    if (!STATUS.includes(status)) throw new Error('Statut invalide');
    const d = read_(); const b = d.bets.find(x => x.id === id);
    if (!b) throw new Error('Pari introuvable');
    b.status = status; save(d); return view(d, b.bankrollId);
  }
  function remove(id) {
    const d = read_(); const b = d.bets.find(x => x.id === id);
    d.bets = d.bets.filter(x => x.id !== id); save(d); return view(d, b && b.bankrollId);
  }
  function setBankroll(v, id) { // capital de départ
    const d = read_(); const b = find(d, id || d.active); b.bankroll0 = cleanAmount(v); save(d); return view(d, b.id);
  }
  function createBankroll(name, bankroll0) {
    const d = read_();
    if (d.bankrolls.length >= 20) throw new Error('20 bankrolls maximum');
    const b = { id: crypto.randomUUID(), name: cleanName(name), bankroll0: bankroll0 === undefined || bankroll0 === '' ? 100 : cleanAmount(bankroll0) };
    d.bankrolls.push(b); d.active = b.id; save(d); return view(d, b.id);
  }
  function renameBankroll(id, name) { const d = read_(); find(d, id).name = cleanName(name); save(d); return view(d, id); }
  function deleteBankroll(id) { // supprime aussi ses paris (confirmation côté interface)
    const d = read_(); find(d, id);
    if (d.bankrolls.length < 2) throw new Error('Impossible de supprimer la dernière bankroll');
    d.bankrolls = d.bankrolls.filter(b => b.id !== id); d.bets = d.bets.filter(b => b.bankrollId !== id);
    if (d.active === id) d.active = d.bankrolls[0].id;
    save(d); return view(d);
  }
  function setActive(id) { const d = read_(); find(d, id); d.active = id; save(d); return view(d, id); }
  return { list, check, setLimits, add, setStatus, remove, setBankroll, createBankroll, renameBankroll, deleteBankroll, setActive };
}

const owner = make('bets.json');
const spaceFile = id => 'bets_' + id + '.json';
// Fichier d'un nouvel espace invité : bankroll « Principale » à 100 €, jamais écrasé s'il existe.
function initSpace(id) { if (!fs.existsSync(path.join(DATA, spaceFile(id)))) writeJson(spaceFile(id), migrate({})); }

module.exports = { ...owner, make, spaceFile, initSpace, stats, view, migrate, MARKETS };
