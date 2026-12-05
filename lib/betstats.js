'use strict';
// Calculs purs sur les paris : CLV (cote de clôture), ROI détaillé par regroupement, limites de perte (jeu responsable).
// Dates = chaînes locales « AAAA-MM-JJ » (comparables telles quelles). Aucune dépendance au serveur : testable seul.

const MIN_N = 30;                       // en dessous : « échantillon trop petit »
const SETTLED = ['won', 'lost'];        // paris comptés dans le ROI (les remboursés et en cours sont exclus)
const profitOf = b => (b.status === 'won' ? b.stake * (b.odd - 1) : b.status === 'lost' ? -b.stake : 0);

// ---------- Dates ----------
const pad = n => String(n).padStart(2, '0');
const utc = d => { const [y, m, dd] = d.split('-').map(Number); return Date.UTC(y, m - 1, dd); };
const iso = ms => { const x = new Date(ms); return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`; };
const addDays = (d, n) => iso(utc(d) + n * 86400000);
const diffDays = (a, b) => Math.round((utc(a) - utc(b)) / 86400000);
const weekday = d => (new Date(utc(d)).getUTCDay() + 6) % 7;   // 0 = lundi
const weekStart = d => addDays(d, -weekday(d));
const WEEKDAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];

// ---------- CLV ----------
// Probabilité implicite de clôture, marge retirée (normalisation proportionnelle) : 1N2 sur 3 cotes, +/-2,5 sur 2 cotes.
const CLOSE_KEY = { '1': 'h', N: 'd', '2': 'a', 'O2.5': 'o', 'U2.5': 'u' };
const CLOSE_SET = { '1': ['h', 'd', 'a'], N: ['h', 'd', 'a'], '2': ['h', 'd', 'a'], 'O2.5': ['o', 'u'], 'U2.5': ['o', 'u'] };
function closingProb(closing, market) {
  const set = CLOSE_SET[market];
  if (!closing || !set) return null;
  if (!set.every(k => closing[k] > 1)) return null;
  const sum = set.reduce((s, k) => s + 1 / closing[k], 0);
  return 1 / closing[CLOSE_KEY[market]] / sum;
}
/** CLV = cote prise / cote de clôture « juste » - 1 = cote x proba normalisée - 1. */
function clvOf(odd, closing, market) {
  const p = closingProb(closing, market);
  return p == null || !(odd > 1) ? null : odd * p - 1;
}
/**
 * CLV d'un pari rattaché à un match. state : 'ok' | 'pending' (clôture pas encore publiée) | 'na' (non applicable).
 * Les CSV football-data arrivent quelques jours après le match : « en attente » jusqu'à 21 jours après la date du match,
 * et seulement pour les championnats (les coupes d'Europe n'ont jamais de clôture dans cette source).
 */
function betClv(bet, match, today) {
  if (!bet.matchId || !match || !CLOSE_SET[bet.market]) return { state: 'na', clv: null };
  const clv = clvOf(bet.odd, match.closing, bet.market);
  if (clv != null) return { state: 'ok', clv, closeProb: closingProb(match.closing, bet.market) };
  const league = match.comp && !['CL', 'EL', 'ECL'].includes(match.comp);
  const late = today && match.date && diffDays(today, match.date) > 21;
  return { state: league && !late ? 'pending' : 'na', clv: null };
}
/** Moyenne pondérée par la mise des CLV connues. */
function avgClv(bets) {
  let w = 0, s = 0, n = 0;
  for (const b of bets) if (b.clv != null) { w += b.stake; s += b.stake * b.clv; n++; }
  return { clv: w ? s / w : null, n };
}

// ---------- ROI détaillé ----------
function row(key, label, bets) {
  const staked = bets.reduce((s, b) => s + b.stake, 0), profit = bets.reduce((s, b) => s + profitOf(b), 0), won = bets.filter(b => b.status === 'won').length;
  const c = avgClv(bets);
  return { key, label, n: bets.length, staked, profit, roi: staked ? profit / staked : null, hit: bets.length ? won / bets.length : null, clv: c.clv, clvN: c.n, small: bets.length < MIN_N };
}
function group(bets, keyOf, labels) {
  const m = new Map();
  for (const b of bets) { const k = keyOf(b); if (!m.has(k)) m.set(k, []); m.get(k).push(b); }
  const keys = labels ? [...labels.keys()].filter(k => m.has(k)) : [...m.keys()].sort();
  return keys.map(k => row(k, labels ? labels.get(k) : k, m.get(k)));
}
const BUCKETS = [[0, 1.5, '< 1,5'], [1.5, 2, '1,5 - 2'], [2, 3, '2 - 3'], [3, 5, '3 - 5'], [5, Infinity, '> 5']];
const bucketOf = odd => { const i = BUCKETS.findIndex(([a, b]) => odd >= a && odd < b); return i < 0 ? 0 : i; };

/** period : '7' | '30' | 'all' (jours glissants, aujourd'hui inclus). comps : code -> nom. */
function inPeriod(bets, period, today) {
  const days = period === '7' ? 7 : period === '30' ? 30 : 0;
  return days ? bets.filter(b => b.date > addDays(today, -days) && b.date <= today) : bets;
}
function breakdown(bets, { period = 'all', today, bankroll0 = 0, comps = {} } = {}) {
  const settledAll = bets.filter(b => SETTLED.includes(b.status) && /^\d{4}-\d{2}-\d{2}$/.test(b.date || '')).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : String(a.createdAt || '').localeCompare(String(b.createdAt || ''))));
  const sel = inPeriod(settledAll, period, today);
  const labelsOf = arr => new Map(arr);
  // Courbe de bankroll : départ = capital + profit des paris terminés avant la période.
  const before = settledAll.filter(b => !sel.includes(b));
  let cum = bankroll0 + before.filter(b => sel.length && b.date < sel[0].date).reduce((s, b) => s + profitOf(b), 0);
  const curve = sel.length ? [{ date: sel[0].date, bankroll: cum }] : [];
  for (const b of sel) { cum += profitOf(b); curve.push({ date: b.date, bankroll: cum }); }
  return {
    period, total: row('all', 'Total', sel),
    byMarket: group(sel, b => b.market),
    byComp: group(sel, b => b.comp || '', null).map(r => ({ ...r, label: r.key ? comps[r.key] || r.key : 'Non rattaché' })),
    byOdds: group(sel, b => bucketOf(b.odd), labelsOf(BUCKETS.map(([, , l], i) => [i, l]))),
    byWeekday: group(sel, b => weekday(b.date), labelsOf(WEEKDAYS.map((l, i) => [i, l]))),
    curve,
  };
}

// ---------- Limites de perte ----------
const cleanLimit = v => { if (v === null || v === undefined || v === '') return null; const n = Number(v); if (!Number.isFinite(n) || n < 0 || n >= 1e7) throw new Error('Limite invalide'); return n > 0 ? Math.round(n * 100) / 100 : null; };
const cleanLimits = l => ({ day: cleanLimit(l && l.day), week: cleanLimit(l && l.week), maxStake: cleanLimit(l && l.maxStake) });

/** Perte nette (>= 0) et mises en cours sur [from, to] (dates des paris). */
function window(bets, from, to) {
  const inW = bets.filter(b => b.date >= from && b.date <= to);
  const net = inW.filter(b => SETTLED.includes(b.status)).reduce((s, b) => s + profitOf(b), 0);
  const pending = inW.filter(b => b.status === 'pending').reduce((s, b) => s + b.stake, 0);
  return { net, loss: Math.max(0, -net), pending };
}
function limitStatus(bets, limits, today) {
  const L = cleanLimits(limits), ws = weekStart(today);
  const mk = (limit, w) => ({ limit, loss: w.loss, pending: w.pending, reached: limit != null && w.loss >= limit, exceeded: limit != null && w.loss > limit });
  return { day: mk(L.day, window(bets, today, today)), week: mk(L.week, window(bets, ws, addDays(ws, 6))), maxStake: L.maxStake, any: L.day != null || L.week != null || L.maxStake != null };
}
/** Avertissements pour un pari à ajouter (pire cas : tout ce qui est en cours + cette mise est perdu). Jamais bloquant. */
function checkNewBet(bets, limits, { stake, date }, today) {
  const L = cleanLimits(limits), d = date || today, ws = weekStart(d), out = [];
  const fmt = x => x.toFixed(2).replace('.', ',') + ' €';
  if (L.maxStake != null && stake > L.maxStake) out.push(`Mise de ${fmt(stake)} supérieure à votre mise maximale par pari (${fmt(L.maxStake)}).`);
  for (const [k, from, to, name] of [['day', d, d, 'du jour'], ['week', ws, addDays(ws, 6), 'de la semaine']]) {
    if (L[k] == null) continue;
    const w = window(bets, from, to), worst = Math.max(0, -(w.net - w.pending - stake));
    if (worst > L[k]) out.push(`Ce pari pourrait porter la perte ${name} à ${fmt(worst)} (limite : ${fmt(L[k])}) ; perte actuelle ${fmt(w.loss)}, mises en cours ${fmt(w.pending)}.`);
  }
  return out;
}

module.exports = { MIN_N, closingProb, clvOf, betClv, avgClv, breakdown, inPeriod, bucketOf, BUCKETS, WEEKDAYS, weekday, weekStart, addDays, diffDays, cleanLimits, limitStatus, checkNewBet, profitOf };
