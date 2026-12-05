'use strict';
// Modèle de Poisson : forces attaque/défense domicile/extérieur relatives à la moyenne de la ligue.
const HALF_LIFE_DAYS = 240;   // les matchs récents pèsent davantage
const PRIOR = 8;              // "matchs fictifs" à la moyenne de la ligue (évite les valeurs extrêmes)
// Total de buts : rapproché de la moyenne de la ligue (exposant < 1) et légèrement relevé (le modèle sous-estimait les buts).
// Réglé en walk-forward sur 2025-26, validé sur 2026-27 (log-loss +2,5 buts 0,699 -> 0,684).
const TOTAL_SHRINK = 0.4, TOTAL_BIAS = 1.04;
const MAX_GOALS = 10;
const ELO_HOME_ADV = 100;     // avantage du terrain en points Elo
const ELO_SLOPE = 0.0013;     // sensibilité des buts attendus à l'écart Elo
const DEFAULT_MU = 2.75;      // total de buts par match en coupe d'Europe (si pas assez de données)

const weight = (date, now, hl = HALF_LIFE_DAYS) => Math.pow(0.5, Math.max(0, (now - Date.parse(date)) / 86400000) / hl);

function leagueModel(matches, comp, now = Date.now(), opts = {}) {
  const hl = opts.halfLife || HALF_LIFE_DAYS, PRIOR_N = opts.prior == null ? PRIOR : opts.prior;
  const ms = matches.filter(m => m.comp === comp && m.status === 'FINISHED' && m.hg !== null && m.ag !== null);
  if (ms.length < 20) return null;
  let W = 0, H = 0, A = 0;
  const t = {};
  const get = n => t[n] || (t[n] = { hn: 0, hf: 0, ha: 0, an: 0, af: 0, aa: 0, n: 0 });
  for (const m of ms) {
    const w = weight(m.date, now, hl);
    W += w; H += w * m.hg; A += w * m.ag;
    const h = get(m.home), a = get(m.away);
    h.hn += w; h.hf += w * m.hg; h.ha += w * m.ag; h.n++;
    a.an += w; a.af += w * m.ag; a.aa += w * m.hg; a.n++;
  }
  const lgH = H / W, lgA = A / W;
  const teams = {};
  for (const [name, x] of Object.entries(t)) {
    teams[name] = {
      attH: ((x.hf + PRIOR_N * lgH) / (x.hn + PRIOR_N)) / lgH,
      defH: ((x.ha + PRIOR_N * lgA) / (x.hn + PRIOR_N)) / lgA,
      attA: ((x.af + PRIOR_N * lgA) / (x.an + PRIOR_N)) / lgA,
      defA: ((x.aa + PRIOR_N * lgH) / (x.an + PRIOR_N)) / lgH,
      n: x.n,
    };
  }
  return { comp, lgH, lgA, n: ms.length, teams };
}

function pmf(l, max = MAX_GOALS) {
  const p = [Math.exp(-l)];
  for (let k = 1; k <= max; k++) p[k] = p[k - 1] * l / k;
  return p;
}

// rho : correction de Dixon-Coles des petits scores (0 = Poisson indépendant).
function scoreGrid(lh, la, rho = 0) {
  const ph = pmf(lh), pa = pmf(la);
  const g = []; let tot = 0;
  for (let i = 0; i <= MAX_GOALS; i++) { g[i] = []; for (let j = 0; j <= MAX_GOALS; j++) { g[i][j] = ph[i] * pa[j]; tot += g[i][j]; } }
  if (rho) {
    const tau = [[1 - lh * la * rho, 1 + lh * rho], [1 + la * rho, 1 - rho]];
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { const d = g[i][j] * (tau[i][j] - 1); g[i][j] += d; tot += d; }
  }
  for (const r of g) for (let j = 0; j < r.length; j++) r[j] /= tot;   // renormalisation (queue tronquée)
  return g;
}

function summarize(g) {
  let p1 = 0, pX = 0, p2 = 0, over = 0, over15 = 0, btts = 0; const scores = [];
  for (let i = 0; i < g.length; i++) for (let j = 0; j < g[i].length; j++) {
    const p = g[i][j];
    if (i > j) p1 += p; else if (i === j) pX += p; else p2 += p;
    if (i + j >= 3) over += p;
    if (i + j >= 2) over15 += p;
    if (i > 0 && j > 0) btts += p;
    scores.push({ score: `${i}-${j}`, p });
  }
  scores.sort((a, b) => b.p - a.p);
  const fair = p => (p > 0 ? 1 / p : null);
  return {
    p1, pX, p2, over05: 1 - g[0][0], over15, over25: over, under25: 1 - over, btts, bttsNo: 1 - btts,
    topScores: scores.slice(0, 5), likely: scores[0].score,
    fair: { '1': fair(p1), 'N': fair(pX), '2': fair(p2), 'O2.5': fair(over), 'U2.5': fair(1 - over), 'BTTS': fair(btts), 'NoBTTS': fair(1 - btts) },
  };
}

const eloGoals = (mu, dElo) => { const x = ELO_SLOPE * (dElo + ELO_HOME_ADV); return [mu / 2 * Math.exp(x), mu / 2 * Math.exp(-x)]; };

/**
 * ctx : { league(comp) -> modèle|null, domestic(team) -> comp|null, elo(team) -> nombre|null, mu }
 * Retourne null si les données sont insuffisantes.
 */
function predict(match, ctx) {
  const warnings = [];
  let lh, la, method;
  const lm = ctx.league(match.comp);
  if (lm && ctx.isLeague(match.comp)) {
    method = 'Poisson de championnat';
    const h = lm.teams[match.home], a = lm.teams[match.away];
    if (!h) warnings.push(`Pas d'historique pour ${match.home} dans cette ligue (force moyenne supposée).`);
    if (!a) warnings.push(`Pas d'historique pour ${match.away} dans cette ligue (force moyenne supposée).`);
    if (h && h.n < 8) warnings.push(`Peu de matchs pour ${match.home} (${h.n}).`);
    if (a && a.n < 8) warnings.push(`Peu de matchs pour ${match.away} (${a.n}).`);
    const H = h || { attH: 1, defH: 1 }, A = a || { attA: 1, defA: 1 };
    lh = lm.lgH * H.attH * A.defA;
    la = lm.lgA * A.attA * H.defH;
    const shrink = ctx.totalShrink == null ? TOTAL_SHRINK : ctx.totalShrink, bias = ctx.totalBias == null ? TOTAL_BIAS : ctx.totalBias;
    const T = lh + la, L = lm.lgH + lm.lgA, T2 = bias * L * Math.pow(T / L, shrink);
    lh *= T2 / T; la *= T2 / T;
    // Ajustement optionnel par l'écart d'Elo interne (ctx.eloDiff(match) = Elo dom. - Elo ext.).
    if (ctx.eloBeta && ctx.eloDiff) { const d = ctx.eloDiff(match); if (d != null) { const f = Math.exp(ctx.eloBeta * d); lh *= f; la /= f; } }
  } else {
    method = 'Elo + stats de championnat';
    const mu = ctx.mu || DEFAULT_MU;
    const hl = ctx.domestic(match.home), al = ctx.domestic(match.away);
    const hm = hl && ctx.league(hl), am = al && ctx.league(al);
    const hs = hm && hm.teams[match.home], as_ = am && am.teams[match.away];
    const eh = ctx.elo(match.home), ea = ctx.elo(match.away);
    let statL = null, eloL = null;
    if (hs && as_) {
      const hf = Math.sqrt(hm.lgH / hm.lgA);
      const atkH = (hs.attH + hs.attA) / 2, defH = (hs.defH + hs.defA) / 2;
      const atkA = (as_.attH + as_.attA) / 2, defA = (as_.defH + as_.defA) / 2;
      statL = [mu / 2 * atkH * defA * hf, mu / 2 * atkA * defH / hf];
    } else {
      // Repli : forces mesurées dans la compétition européenne elle-même (échantillon réduit)
      const cm = ctx.league(match.comp), ch = cm && cm.teams[match.home], ca = cm && cm.teams[match.away];
      if (ch && ca) {
        statL = [cm.lgH * ch.attH * ca.defA, cm.lgA * ca.attA * ch.defH];
        warnings.push(`Stats de championnat introuvables : forces mesurées dans la compétition (${ch.n} et ${ca.n} matchs), échantillon réduit.`);
      } else warnings.push('Stats de championnat introuvables pour au moins un des deux clubs.');
    }
    if (eh != null && ea != null) eloL = eloGoals(mu, eh - ea);
    else warnings.push("Elo indisponible pour au moins un club : l'écart de niveau entre ligues n'est pas pris en compte.");
    if (statL && eloL) { lh = Math.sqrt(statL[0] * eloL[0]); la = Math.sqrt(statL[1] * eloL[1]); method = 'Elo + stats de championnat (moyenne géométrique)'; }
    else if (eloL) { [lh, la] = eloL; method = 'Elo seul'; }
    else if (statL) { [lh, la] = statL; method = 'Stats de championnat seules (non ajustées entre ligues)'; }
    else return null;
  }
  lh = Math.min(Math.max(lh, 0.15), 5); la = Math.min(Math.max(la, 0.15), 5);
  return { lambdaH: lh, lambdaA: la, method, warnings, ...summarize(scoreGrid(lh, la, ctx.rho || 0)) };
}

// Comparaison avec les cotes du bookmaker (marge = p * cote - 1).
function valueBets(pred, odds) {
  if (!pred || !odds) return [];
  const rows = [['1', 'Victoire domicile', pred.p1, odds.h], ['N', 'Match nul', pred.pX, odds.d], ['2', 'Victoire extérieur', pred.p2, odds.a],
    ['O2.5', 'Plus de 2,5 buts', pred.over25, odds.o], ['U2.5', 'Moins de 2,5 buts', pred.under25, odds.u]];
  return rows.filter(r => r[3]).map(([market, label, p, o]) => ({ market, label, p, odd: o, implied: 1 / o, edge: p * o - 1 }));
}

module.exports = { leagueModel, scoreGrid, summarize, predict, valueBets, pmf, DEFAULT_MU };
