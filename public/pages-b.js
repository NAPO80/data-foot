'use strict';
// Lot B : fil « Mes favoris », comparateur de forme, historique public du modèle, alertes value bets.
// Chargé AVANT app.js : uniquement des déclarations de fonctions (les helpers d'app.js - j, esc, pc, bar... - sont lus à l'appel).

const B_COL = ['var(--home)', 'var(--away)'];   // équipe A bleue, équipe B orange (comme domicile / extérieur)

// ---------- Mes favoris ----------
async function pageFavoris() {
  const f = favs(), n = f.comp.length + f.team.length;
  if (!n) {
    $app.innerHTML = `<h1>Mes favoris</h1><div class="card"><p>Vous ne suivez encore aucune équipe ni aucun championnat.</p>
      <p class="small muted">Cliquez sur l'étoile ☆ à côté d'une équipe (fiche équipe, page d'un match, cartes de match) ou d'un championnat (en-tête de groupe, classement) pour le suivre. Les favoris restent dans ce navigateur uniquement.</p>
      <div class="row"><a href="#/matchs">Voir les matchs</a><a href="#/equipes">Choisir une équipe</a><a href="#/classements">Choisir un championnat</a></div></div>`;
    return;
  }
  const d = await j('/api/favorites?' + new URLSearchParams({ teams: f.team.join('|'), comps: f.comp.join(',') }));
  const cn = c => (COMPS.find(x => x.code === c) || {}).name || c;
  const chips = [...f.comp.map(c => `<span class="row" style="gap:2px">${favStar('comp', c)}${compLogo(c, cn(c))}<a href="#/classements?comp=${enc(c)}">${esc(cn(c))}</a></span>`),
    ...f.team.map(t => `<span class="row" style="gap:2px">${favStar('team', t)}${teamLink(t)}</span>`)];
  const box = (rows, empty) => `<div class="card" style="padding:0">${rows.map(matchRow).join('') || `<p class="muted" style="padding:14px">${empty}</p>`}</div>`;
  $app.innerHTML = `<h1>Mes favoris</h1>
  <div class="card"><div class="row" style="gap:6px 18px">${chips.join('')}</div>
    <p class="small muted" style="margin:8px 0 0">Retirez un favori avec son étoile. Pour chaque équipe suivie : ses 3 prochains matchs et ses 3 derniers résultats ; pour chaque championnat suivi : les matchs les plus proches. Stockés dans ce navigateur (localStorage).</p></div>
  <h2>Prochains matchs</h2>${box(d.upcoming, 'Aucun match à venir connu pour vos favoris.')}
  <h2>Derniers résultats</h2>${box(d.recent, 'Aucun résultat récent pour vos favoris.')}
  ${savoir(`Les prédictions des matchs à venir sont des estimations d'un modèle simple qui ne bat pas le marché en moyenne. Vos favoris restent dans ce navigateur uniquement.`)}`;
}

// ---------- Graphiques SVG (sans librairie) ----------
const svgEsc = s => esc(s);
/** series : [{ name, color, pts: [[x, y, infobulle]] }] ; x numérique (temps ou rang). xLabels : [début, fin]. */
function lineChart({ series, yMin, yMax, yTicks = 4, yFmt = v => String(Math.round(v)), xLabels = ['', ''], label, w = 640, h = 210 }) {
  const P = { l: 36, r: 12, t: 10, b: 24 };
  const all = series.flatMap(s => s.pts).filter(p => p[1] != null);
  if (!all.length) return '<p class="muted small">Pas assez de données pour tracer ce graphique.</p>';
  const xs = all.map(p => p[0]), ys = all.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let lo = yMin != null ? yMin : Math.min(...ys), hi = yMax != null ? yMax : Math.max(...ys);
  if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
  if (yMin == null) { const pad = (hi - lo) * 0.1; lo -= pad; hi += pad; }
  const X = v => P.l + (x1 === x0 ? 0.5 : (v - x0) / (x1 - x0)) * (w - P.l - P.r), Y = v => P.t + (1 - (v - lo) / (hi - lo)) * (h - P.t - P.b);
  let g = '';
  for (let i = 0; i <= yTicks; i++) {
    const v = lo + (hi - lo) * i / yTicks, y = Y(v).toFixed(1);
    g += `<line x1="${P.l}" x2="${w - P.r}" y1="${y}" y2="${y}" stroke="var(--line)"/><text x="${P.l - 5}" y="${(+y + 4).toFixed(1)}" text-anchor="end" fill="var(--mut)" font-size="11">${svgEsc(yFmt(v))}</text>`;
  }
  const lines = series.map(s => {
    const pts = s.pts.filter(p => p[1] != null);
    const poly = `<polyline fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linejoin="round" points="${pts.map(p => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')}"/>`;
    const dots = pts.length <= 30 ? pts.map(p => `<circle cx="${X(p[0]).toFixed(1)}" cy="${Y(p[1]).toFixed(1)}" r="3.4" fill="${s.color}"><title>${svgEsc(s.name + (p[2] ? ' : ' + p[2] : ''))}</title></circle>`).join('') : '';
    return poly + dots;
  }).join('');
  const legend = series.map(s => `<span class="row" style="gap:4px"><svg width="22" height="8" aria-hidden="true"><line x1="0" x2="22" y1="4" y2="4" stroke="${s.color}" stroke-width="3"/></svg>${esc(s.name)}</span>`).join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="${esc(label)}" style="background:var(--card2);border-radius:8px">${g}${lines}
    <text x="${P.l}" y="${h - 6}" fill="var(--mut)" font-size="11">${svgEsc(xLabels[0])}</text><text x="${w - P.r}" y="${h - 6}" text-anchor="end" fill="var(--mut)" font-size="11">${svgEsc(xLabels[1])}</text></svg>
    <div class="row small" style="gap:6px 16px;margin-top:6px">${legend}</div>`;
}
/** Buts pour (vert) et contre (rouge) match par match, du plus ancien au plus récent ; V/N/D sous chaque paire. */
function goalBars(rows, name) {
  if (!rows.length) return '<p class="muted small">Aucun match.</p>';
  const w = 360, h = 190, P = { l: 24, r: 6, t: 10, b: 30 };
  const max = Math.max(3, ...rows.map(r => Math.max(r.gf, r.ga)));
  const slot = (w - P.l - P.r) / rows.length, bw = Math.max(2, Math.min(14, slot * 0.4));
  const Y = v => P.t + (1 - v / max) * (h - P.t - P.b), y0 = Y(0);
  let g = '';
  for (let v = 0; v <= max; v++) g += `<line x1="${P.l}" x2="${w - P.r}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--line)"/><text x="${P.l - 4}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" fill="var(--mut)" font-size="10">${v}</text>`;
  const bars = rows.map((r, i) => {
    const cx = P.l + slot * i + slot / 2, tip = `${dFr(r.date)} ${r.home ? 'vs' : '@'} ${r.opp} : ${r.gf}-${r.ga}`;
    return `<g><title>${svgEsc(tip)}</title>
      <rect x="${(cx - bw - 1).toFixed(1)}" y="${Y(r.gf).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, y0 - Y(r.gf)).toFixed(1)}" fill="var(--pos)"/>
      <rect x="${(cx + 1).toFixed(1)}" y="${Y(r.ga).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, y0 - Y(r.ga)).toFixed(1)}" fill="var(--neg)"/>
      <text x="${cx.toFixed(1)}" y="${h - 16}" text-anchor="middle" fill="var(--txt)" font-size="10" font-weight="700">${r.res}</text></g>`;
  }).join('');
  const gf = rows.reduce((s, r) => s + r.gf, 0), ga = rows.reduce((s, r) => s + r.ga, 0);
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="${esc(`${name} : ${gf} buts marqués et ${ga} encaissés sur ${rows.length} matchs`)}" style="background:var(--card2);border-radius:8px">${g}${bars}
    <text x="${P.l}" y="${h - 3}" fill="var(--mut)" font-size="10">ancien</text><text x="${w - P.r}" y="${h - 3}" text-anchor="end" fill="var(--mut)" font-size="10">récent</text></svg>`;
}

// ---------- Comparateur de forme ----------
function teamPicker(id, label, value) {
  return `<div class="tpick"><label class="small muted" for="${id}">${label}</label><input id="${id}" value="${esc(value)}" placeholder="Rechercher une équipe" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="${id}-s"><div class="tsug card" id="${id}-s" role="listbox" hidden></div></div>`;
}
async function pageComparer(p) {
  const a = p.get('a') || '', b = p.get('b') || '', n = [5, 10, 15, 20].includes(+p.get('n')) ? +p.get('n') : 10;
  const go = o => { const x = { a, b, n, ...o }; location.hash = '#/comparer?' + new URLSearchParams(Object.entries(x).filter(([, v]) => v)); };
  $app.innerHTML = `<h1>Comparer deux équipes</h1>
  <div class="filters" style="align-items:flex-end">${teamPicker('pk-a', 'Équipe A', a)}${teamPicker('pk-b', 'Équipe B', b)}
    <span class="tabs row" aria-label="Nombre de matchs">${[5, 10, 15, 20].map(k => `<button type="button" data-n="${k}" class="${k === n ? 'on' : ''}">${k} matchs</button>`).join('')}</span>
    ${a && b ? `<button type="button" id="pk-sw" title="Inverser A et B">⇄</button>` : ''}</div>
  <div id="cmp-body"><p class="muted">${a && b ? 'Chargement…' : 'Choisissez deux équipes (tapez au moins 2 lettres), par exemple pour préparer un match.'}</p></div>`;
  $app.querySelectorAll('[data-n]').forEach(x => x.onclick = () => go({ n: x.dataset.n }));
  const sw = document.getElementById('pk-sw'); if (sw) sw.onclick = () => go({ a: b, b: a });
  for (const [id, key] of [['pk-a', 'a'], ['pk-b', 'b']]) {
    const inp = document.getElementById(id), box = document.getElementById(id + '-s'); let timer = null, list = [];
    const pick = name => go({ [key]: name });
    const show = () => { box.hidden = !list.length; inp.setAttribute('aria-expanded', String(!!list.length)); box.innerHTML = list.map(t => `<button type="button" role="option" data-t="${esc(t.name)}">${esc(t.name)} <span class="small muted">${esc((COMPS.find(c => c.code === t.comp) || {}).name || 'Coupes d\'Europe')}</span></button>`).join(''); box.querySelectorAll('[data-t]').forEach(x => x.onclick = () => pick(x.dataset.t)); };
    inp.oninput = () => {
      clearTimeout(timer);
      const q = inp.value.trim();
      if (q.length < 2) { list = []; show(); return; }
      timer = setTimeout(async () => { try { list = (await j('/api/teams?' + new URLSearchParams({ q }))).teams.slice(0, 8); } catch { list = []; } show(); }, 200);
    };
    inp.onkeydown = e => { if (e.key === 'Enter' && list.length) { e.preventDefault(); pick(list[0].name); } if (e.key === 'Escape') { list = []; show(); } };
  }
  if (!a || !b) return;
  const body = document.getElementById('cmp-body');
  let d;
  try { d = await j('/api/compare?' + new URLSearchParams({ a, b, n })); } catch (e) { body.innerHTML = `<div class="note">${esc(e.message)}</div>`; return; }
  const A = d.a, B = d.b, ser = (s, i) => ({ name: s.name, color: B_COL[i], pts: s.rows.map((r, k) => [k, r.roll, `${dFr(r.date)} ${r.home ? 'vs' : '@'} ${r.opp} ${r.gf}-${r.ga} : ${r.roll} pts sur ${r.rollN} matchs`]) });
  const avgRow = (label, fa, fb, fmt = f1) => `<tr><td class="n">${fmt(fa)}</td><td style="text-align:center" class="muted">${label}</td><td class="n">${fmt(fb)}</td></tr>`;
  const sumPts = s => s.rows.reduce((t, r) => t + (r.res === 'V' ? 3 : r.res === 'N' ? 1 : 0), 0);
  const formTable = s => `<div class="card scroll"><b>${tname(s.name)}</b><table><tbody>${s.rows.slice().reverse().map(r => `<tr><td class="small muted">${dFr(r.date)}</td><td>${resPill(r.res)}</td><td>${r.home ? 'vs' : '@'} ${teamLink(r.opp)}</td><td class="n">${r.gf} - ${r.ga}</td></tr>`).join('')}</tbody></table></div>`;
  const eloOk = A.elo && B.elo;
  const eloSeries = [A, B].map((s, i) => ({ name: s.name, color: B_COL[i], pts: (s.elo ? s.elo.series : []).map(([dt, r]) => [Date.parse(dt), r, `${dFr(dt)} : Elo ${r}`]) }));
  const ex = eloSeries.flatMap(s => s.pts.map(x => x[0]));
  body.innerHTML = `
  <div class="grid g2">
    ${[A, B].map((s, i) => `<div class="card" style="border-top:3px solid ${B_COL[i]}"><b>${tname(s.name, '')}</b> <span class="pill">${esc(s.compName || 'Coupes d\'Europe')}</span>
      <div class="kpi">${sumPts(s)} pts<small>sur ses ${s.rows.length} derniers matchs (${s.rows.filter(r => r.res === 'V').length} V, ${s.rows.filter(r => r.res === 'N').length} N, ${s.rows.filter(r => r.res === 'D').length} D)${s.elo ? ` · Elo interne ${s.elo.now}` : ''}</small></div></div>`).join('')}
  </div>
  <h2>Forme : points sur les 5 derniers matchs (glissants)</h2>
  <div class="card">${lineChart({ series: [ser(A, 0), ser(B, 1)], yMin: 0, yMax: 15, yTicks: 5, xLabels: ['plus ancien', 'plus récent'], label: `Points glissants sur 5 matchs, ${A.name} et ${B.name}, ${d.n} derniers matchs` })}
    <p class="small muted" style="margin:6px 0 0">Chaque point = total de points (3 victoire, 1 nul) sur les 5 matchs jusqu'à cette date, tous championnats et coupes confondus. Maximum 15. Survolez un point pour le détail.</p></div>
  <h2>Buts marqués et encaissés</h2>
  <div class="grid g2">${[A, B].map((s, i) => `<div class="card" style="border-top:3px solid ${B_COL[i]}"><b>${esc(s.name)}</b>${goalBars(s.rows, s.name)}<p class="small muted" style="margin:6px 0 0"><span style="color:var(--pos)">■</span> marqués (barre de gauche) · <span style="color:var(--neg)">■</span> encaissés (droite) · lettre = résultat</p></div>`).join('')}</div>
  <h2>Domicile / extérieur (10 derniers matchs de chaque type)</h2>
  <div class="card scroll"><table><thead><tr><th class="n">${esc(A.name)}</th><th></th><th class="n">${esc(B.name)}</th></tr></thead><tbody>
    ${avgRow(`Buts marqués à domicile (${A.home.n} / ${B.home.n} matchs)`, A.home.gf, B.home.gf)}${avgRow('Buts encaissés à domicile', A.home.ga, B.home.ga)}${avgRow('Points par match à domicile', A.home.pts, B.home.pts)}
    ${avgRow(`Buts marqués à l'extérieur (${A.away.n} / ${B.away.n} matchs)`, A.away.gf, B.away.gf)}${avgRow('Buts encaissés à l\'extérieur', A.away.ga, B.away.ga)}${avgRow('Points par match à l\'extérieur', A.away.pts, B.away.pts)}
  </tbody></table></div>
  <div class="xp"><h2>Elo interne dans le temps</h2>
  <div class="card">${eloOk ? lineChart({ series: eloSeries, yTicks: 4, xLabels: [dFr(new Date(Math.min(...ex)).toISOString().slice(0, 10)), dFr(new Date(Math.max(...ex)).toISOString().slice(0, 10))], label: `Elo interne de ${A.name} et ${B.name} dans le temps` }) : '<p class="muted small">Elo indisponible : au moins une des deux équipes n\'a pas de match de championnat dans les données.</p>'}
    <p class="small muted" style="margin:6px 0 0">Elo maison calculé sur les matchs de championnat chargés (départ 1500, avantage domicile inclus, 80 derniers matchs). ${d.sameLeague ? '' : '<b>Les deux équipes ne sont pas dans le même championnat : les niveaux ne sont pas comparables, seule l\'évolution de chaque courbe a un sens.</b>'}</p></div></div>
  <h2>Confrontations directes</h2>
  <div class="card">${d.h2h.length ? `<p class="small muted">${d.h2hSummary.n} match(s) dans les données chargées : ${esc(A.name)} ${d.h2hSummary.a} V · ${d.h2hSummary.draw} N · ${esc(B.name)} ${d.h2hSummary.b} V</p><div class="scroll"><table><tbody>${d.h2h.map(x => `<tr><td class="small muted">${dFr(x.date)}</td><td>${esc(x.home)}</td><td class="n"><a href="#/match/${enc(x.id)}">${x.hg} - ${x.ag}</a></td><td>${esc(x.away)}</td><td class="small muted">${esc((COMPS.find(c => c.code === x.comp) || {}).name || x.comp)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Aucune confrontation dans les données chargées.</p>'}</div>
  <h2>Derniers matchs</h2><div class="grid g2">${formTable(A)}${formTable(B)}</div>
  ${savoir(`La forme récente est fragile : sur ${d.n} matchs, une série de bons ou de mauvais résultats vient souvent de la chance. Les cotes en tiennent déjà compte. Aucun gain garanti.`)}`;
}

// ---------- Historique public du modèle ----------
async function pageHistorique(p) {
  const comp = p.get('comp') || '', days = [7, 30, 90, 180, 365].includes(+p.get('days')) ? +p.get('days') : 30;
  const go = o => { const x = { comp, days, ...o }; location.hash = '#/historique?' + new URLSearchParams(Object.entries(x).filter(([, v]) => v)); };
  const d = await j('/api/history?' + new URLSearchParams({ comp, days, limit: 150 }));
  const s = d.summary, ll = x => (x == null ? '–' : x.toFixed(3).replace('.', ','));
  const opts = COMPS.filter(c => c.league).map(c => `<option value="${c.code}" ${c.code === comp ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const per = { 7: '7 jours', 30: '30 jours', 90: '3 mois', 180: '6 mois', 365: '1 an' };
  let verdict = '';
  if (s.nOdds >= 1 && s.market.logLoss != null) {
    const diff = s.modelOnOdds.logLoss - s.market.logLoss;
    verdict = s.nOdds < 100 ? `Échantillon trop petit (${s.nOdds} matchs avec cotes) pour conclure : l'écart ci-dessous peut venir du hasard.`
      : diff > 0.01 ? 'Sur cette période, le modèle est moins précis que les cotes des bookmakers.' : diff < -0.01 ? 'Sur cette période, le modèle est un peu plus précis que les cotes : à confirmer sur de longues périodes, cela ne prouve pas un avantage durable.' : 'Sur cette période, le modèle est à peu près au niveau des cotes.';
  }
  $app.innerHTML = `<h1>Historique du modèle</h1>
  <div class="filters"><select id="hc" aria-label="Championnat"><option value="">Tous les championnats</option>${opts}</select>
    <span class="tabs row">${d.daysOptions.map(k => `<button type="button" data-d="${k}" class="${k === d.days ? 'on' : ''}">${per[k]}</button>`).join('')}</span>
    <span class="muted small">${dFr(d.from)} au ${dFr(d.to)}</span></div>
  ${s.n ? `<div class="grid g4">
    <div class="card kpi">${s.favHit == null ? '–' : pc(s.favHit)}<small>Bon favori : le résultat le plus probable selon le modèle s'est produit (${s.favHits} sur ${s.n})</small></div>
    <div class="card kpi">${s.homeRate == null ? '–' : pc(s.homeRate)}<small>Pour comparaison : part de victoires à domicile (toujours parier « 1 »)</small></div>
    <div class="card kpi">${ll(s.model.logLoss)}<small>Log-loss du modèle (plus bas = mieux ; 1,099 = hasard 1/3 chacun)</small></div>
    <div class="card kpi">${ll(s.market.logLoss)}<small>Log-loss des cotes (marge retirée), sur les ${s.nOdds} matchs avec cotes. Modèle sur les mêmes matchs : ${ll(s.modelOnOdds.logLoss)}</small></div>
  </div>
  ${verdict ? `<div class="note">${esc(verdict)}</div>` : ''}` : '<div class="note">Aucun match évalué sur cette sélection (période trop courte, championnat sans assez d\'historique ou données non à jour).</div>'}
  ${s.skipped > 0 ? `<p class="small muted">${s.skipped} match(s) terminé(s) sans prédiction : moins de 60 matchs d'historique dans le championnat avant la rencontre.</p>` : ''}
  <div class="card scroll"><table><thead><tr><th>Date</th><th>Match</th><th class="n">Score</th><th>Prédiction du modèle</th><th>Verdict</th></tr></thead><tbody>
  ${d.rows.map(r => `<tr><td class="small muted">${dFr(r.date)}<div>${esc(r.compName)}</div></td>
    <td><a href="#/match/${enc(r.id)}">${esc(r.home)} - ${esc(r.away)}</a></td><td class="n"><b>${r.hg} - ${r.ag}</b></td>
    <td style="min-width:200px">${bar(r.p.p1, r.p.pX, r.p.p2)}<div class="small muted">Favori : ${r.pick === '1' ? esc(r.home) : r.pick === '2' ? esc(r.away) : 'nul'} (${pc(r.pickP)})</div></td>
    <td><span class="pill ${r.ok ? 'v' : 'd'}">${r.ok ? 'Juste' : 'Faux'}</span><div class="small muted">résultat : ${r.result === '1' ? 'domicile' : r.result === '2' ? 'extérieur' : 'nul'}</div></td></tr>`).join('') || '<tr><td class="muted">Aucun match.</td></tr>'}
  </tbody></table></div>
  ${d.total > d.rows.length ? `<p class="small muted">${d.rows.length} matchs affichés sur ${d.total} (les plus récents). Le récapitulatif porte sur les ${d.total}.</p>` : ''}
  ${savoir(`Chaque prédiction est recalculée match par match avec les seuls résultats connus avant la rencontre (« walk-forward », voir <a href="#/fiabilite">Fiabilité du modèle</a>) : ce n'est pas un pronostic publié à l'époque, mais aucune donnée du futur n'est utilisée. Les réglages du modèle ont été choisis sur des saisons passées, ce qui peut le flatter. Un favori à 45 % se trompe souvent : c'est normal. Les cotes ne couvrent qu'une partie des matchs. Aucun gain garanti.`)}`;
  document.getElementById('hc').onchange = e => go({ comp: e.target.value });
  $app.querySelectorAll('[data-d]').forEach(b => b.onclick = () => go({ days: b.dataset.d }));
}

// ---------- Alertes value bets (page ouverte uniquement) ----------
const ALERT_EVERY_MS = 10 * 60 * 1000;
function alertCfg() {
  const c = lsGet('df.alerts', {}) || {};
  return { on: c.on === true, comps: Array.isArray(c.comps) ? c.comps.filter(x => typeof x === 'string').slice(0, 40) : [], min: Math.min(Math.max(Number(c.min) || 0.05, 0.03), 0.3) };
}
function hasNotif() { return typeof Notification !== 'undefined'; }
const alertPermText = () => (!hasNotif() ? 'non pris en charge par ce navigateur : les alertes s\'afficheront dans la page'
  : Notification.permission === 'granted' ? 'autorisées' : Notification.permission === 'denied' ? 'refusées : les alertes s\'afficheront dans la page (message en bas d\'écran)' : 'pas encore demandées (la demande se fait quand vous activez les alertes)');
function alertsCardHtml() {
  const c = alertCfg(), last = lsGet('df.alertLast', null);
  const leagues = COMPS.filter(x => x.league);
  return `<details class="card" id="alerts" ${c.on ? 'open' : ''}><summary><b>Alertes value bets</b> <span class="pill ${c.on ? 'v' : ''}">${c.on ? 'activées' : 'désactivées'}</span></summary>
    <div class="row" style="margin:8px 0"><label class="small">Marge minimale <input id="al-min" type="number" min="3" max="30" step="1" value="${Math.round(c.min * 100)}" style="width:70px"> %</label>
      <span class="small muted">(entre 3 et 30 %, au-delà les marges sont jugées peu crédibles)</span></div>
    <div class="small muted" style="margin-bottom:4px">Championnats surveillés (aucun coché = tous) :</div>
    <div class="row" style="gap:4px 14px;margin-bottom:8px">${leagues.map(x => `<label class="small"><input type="checkbox" data-alc="${esc(x.code)}" ${c.comps.includes(x.code) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('')}</div>
    <div class="row"><button type="button" class="${c.on ? '' : 'primary'}" id="al-toggle">${c.on ? 'Désactiver les alertes' : 'Activer les alertes'}</button><button type="button" id="al-save">Enregistrer les réglages</button><button type="button" id="al-test" ${c.on ? '' : 'disabled'}>Vérifier maintenant</button></div>
    <p class="small muted" style="margin:8px 0 0">Les alertes ne fonctionnent que tant que cette page reste ouverte : vérification toutes les 10 minutes des matchs du jour (cotes disponibles seulement pour les grands championnats). Chaque value bet n'est signalé qu'une fois. Notifications du navigateur : ${esc(alertPermText())}.${last ? ` Dernière vérification : ${new Date(last.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}, ${last.match} value bet(s) correspondant à vos critères, ${last.fresh} nouveau(x).` : ''}</p></details>`;
}
function alertsMount() {
  const h = $app.querySelector('h1'); if (!h || document.getElementById('alerts')) return;
  h.insertAdjacentHTML('afterend', alertsCardHtml());
  const read = () => { const comps = [...document.querySelectorAll('[data-alc]')].filter(x => x.checked).map(x => x.dataset.alc); const min = Math.min(30, Math.max(3, Number(document.getElementById('al-min').value) || 5)) / 100; return { comps, min }; };
  const save = o => { const c = { ...alertCfg(), ...read(), ...o }; lsSet('df.alerts', c); return c; };
  const rerender = () => { const el = document.getElementById('alerts'); if (el) el.remove(); alertsMount(); };
  document.getElementById('al-save').onclick = () => { save({}); notify('Réglages des alertes enregistrés'); rerender(); alertsCheck(true); };
  document.getElementById('al-test').onclick = () => alertsCheck(true);
  document.getElementById('al-toggle').onclick = async () => {
    const on = !alertCfg().on;
    // La permission du navigateur n'est demandée qu'ici, à ce clic.
    if (on && hasNotif() && Notification.permission === 'default') { try { await Promise.resolve(Notification.requestPermission()); } catch { /* repli : message dans la page */ } }
    save({ on });
    notify(on ? (hasNotif() && Notification.permission === 'granted' ? 'Alertes activées (notifications du navigateur)' : 'Alertes activées : messages dans la page (notifications du navigateur non autorisées)') : 'Alertes désactivées', 4500);
    rerender();
    if (on) alertsCheck(true);
  };
  morningCfgMount();
}
const alertId = v => `${v.id}|${v.market}`;
function alertShow(title, body, tag) {
  if (hasNotif() && Notification.permission === 'granted') {
    try { new Notification(title, { body, tag, icon: 'icon.svg' }); return true; } catch { /* certains navigateurs mobiles refusent : repli */ }
  }
  return false;
}
let alertBusy = false;
async function alertsCheck(manual) {
  const c = alertCfg();
  if (!c.on || alertBusy) return;
  alertBusy = true;
  try {
    const d = await j('/api/today?all=1');
    const seen = lsGet('df.alertSeen', {}) || {}, now = Date.now();
    for (const k of Object.keys(seen)) if (now - seen[k] > 3 * 86400000) delete seen[k];   // ménage : 3 jours
    const match = d.value.filter(v => v.edge >= c.min - 1e-9 && (!c.comps.length || c.comps.includes(v.comp)));
    const fresh = match.filter(v => !seen[alertId(v)]);
    for (const v of fresh) seen[alertId(v)] = now;
    lsSet('df.alertSeen', seen);
    lsSet('df.alertLast', { at: now, match: match.length, fresh: fresh.length });
    const label = v => `${v.home} - ${v.away} : ${v.label}`, body = v => `Marge +${pc(v.edge, 1)} · cote ${f1(v.odd)} · modèle ${pc(v.p)} (peut être une erreur du modèle)`;
    if (fresh.length) {
      const native = hasNotif() && Notification.permission === 'granted';
      let shown = 0;
      if (native) { for (const v of fresh.slice(0, 5)) if (alertShow('Value bet : ' + label(v), body(v), alertId(v))) shown++; }
      if (native && fresh.length > 5) alertShow(`${fresh.length - 5} autre(s) value bet(s)`, 'Ouvrez Data Foot pour la liste. Rappel : en moyenne ils ne battent pas la cote de clôture.', 'df-more');
      if (!native || !shown) notify(`${fresh.length} nouveau(x) value bet(s) : ${fresh.slice(0, 3).map(label).join(' ; ')}${fresh.length > 3 ? '…' : ''} (rappel : en moyenne ils ne battent pas la cote de clôture)`, 10000);
    } else if (manual) notify(match.length ? `Aucun nouveau value bet (${match.length} déjà signalé(s))` : 'Aucun value bet correspondant à vos critères pour le moment');
    const box = document.getElementById('alerts');
    if (box && manual) { box.remove(); alertsMount(); }
  } catch (e) { if (manual) notify('Alertes : ' + e.message); }
  finally { alertBusy = false; }
}
function alertsStart() {
  setInterval(alertsCheck, ALERT_EVERY_MS);
  setTimeout(alertsCheck, 4000);
  morningStart();
}

// ---------- Top du jour (#/top) : paris les plus probables, value, buteurs, tendances, combiné prudent ----------
const TOP_PERIODS = [['today', 'Aujourd\'hui', 'days=1'], ['tomorrow', 'Demain', 'days=1&from=1'], ['3', '3 prochains jours', 'days=3']];
async function pageTop(p) {
  const per = TOP_PERIODS.find(x => x[0] === p.get('d')) || TOP_PERIODS[0];
  const comp = p.get('comp') || '';
  const d = await j('/api/top?' + per[2]);
  const multi = d.dates.length > 1;
  const go = o => { const n = { d: per[0], comp, ...o }; location.hash = '#/top?' + new URLSearchParams(Object.entries(n).filter(([k, v]) => v && !(k === 'd' && v === 'today'))); };
  const when = x => `${multi ? dFr(x.date) + ' ' : ''}${x.time ? esc(x.time) : ''}`;
  const head = x => `<div class="tc-m"><div class="tn-l">${tname(x.home)} <span class="muted">-</span> ${tname(x.away)}</div><div class="small muted">${compLogo(x.comp, x.compName, 'sm')} ${esc(x.compName)} · ${when(x)}</div></div>`;
  const nums = x => `<div class="tc-n"><span class="pill v" title="Probabilité estimée par le modèle">${pc(x.p)}</span>
    <span class="small">Cote ${x.odd ? '<b>' + f1(x.odd) + '</b>' : '<span class="muted">non disponible</span>'}</span> <span class="small muted">· cote juste ${f1(x.fair)}</span>${help('cotejuste')}</div>`;
  const card = (x, body) => `<a class="tcard" href="#/match/${enc(x.id)}">${head(x)}<div class="tc-b">${body}</div></a>`;
  const empty = t => `<p class="muted" style="padding:14px">${t}</p>`;
  const list = (rows, fn, none) => `<div class="tcards">${rows.length ? rows.map(fn).join('') : empty(none)}</div>`;
  const safeC = x => card(x, `<b>${esc(x.label)}</b> ${starsHtml(x.conf)}${pbar(x.p, 'g')}${nums(x)}`);
  const valueC = x => card(x, `<b>${esc(x.label)}</b> <span class="pill v">marge +${pc(x.edge, 1)}</span> ${starsHtml(x.conf)}${nums(x)}${x.stake != null ? `<div class="small xp">Mise indicative <b>${money(x.stake)}</b> <span class="muted">(Kelly 1/4, plafonnée à 2 % de la bankroll)</span></div>` : ''}`);
  const trendC = x => card(x, `<b>${esc(x.label)}</b> <span class="pill v" title="La probabilité du modèle pour ce pari est d'au moins 55 %">modèle d'accord</span> ${starsHtml(x.conf)}
    <ul class="tc-s">${x.series.map(s => `<li>${esc(s.text)}</li>`).join('')}</ul>${nums(x)}`);
  const comps = [...new Map(d.scorers.map(x => [x.pcomp, x.pcompName])).entries()];
  const sc = d.scorers.filter(x => !comp || x.pcomp === comp).slice(0, 15);
  // Compo ESPN (publiée ~1 h avant le match) : badge Titulaire / Remplaçant / Absent, sinon « Compo pas encore connue ».
  let luSt = {};
  const luOf = x => {
    const s = luSt[x.id], t = s && s.published ? (x.team === s.homeTeam ? s.home : x.team === s.awayTeam ? s.away : null) : null;
    if (!t) return null;
    const is = l => l.some(q => (x.pid && q.id === String(x.pid)) || q.name === x.name);
    return is(t.starters) ? 'starter' : is(t.bench) ? 'bench' : 'absent';
  };
  const LU = { starter: ['Titulaire', 'v'], bench: ['Remplaçant', 'warn'], absent: ['Absent (pas dans le groupe)', 'd'] };
  const scorerC = x => {
    const st = luOf(x), b = st ? LU[st] : ['Compo pas encore connue', 'n'];
    return card(x, `<b>${esc(x.name)}</b> <span class="pill ${b[1]} lu-st" title="Source : compositions ESPN, publiées environ 1 h avant le match">${b[0]}</span> <span class="muted small">${esc(x.team)} · ${x.goals} but(s) en ${x.apps} match(s)</span>
    ${st && st !== 'starter' ? '<div class="small" style="color:var(--warn)">Ne débute pas le match : la probabilité ci-dessous suppose qu\'il joue autant que d\'habitude.</div>' : ''}
    <div class="tc-n"><span class="pill v" title="Probabilité estimée de marquer">${pc(x.p)}</span> <span class="small">cote juste <b>${f1(x.fair)}</b></span>${help('cotejuste')}</div>
    <div class="small muted xp">Part des buts de l'équipe ${pc(x.part)} (${x.goals} buts sur ${x.teamGoals} + 5 de prudence, plafonnée à ${pc(d.thresholds.partCap)}) · buts attendus de l'équipe ${f1(x.lambda)}</div>`);
  };
  const scList = () => list([...sc.filter(x => { const s = luOf(x); return !s || s === 'starter'; }), ...sc.filter(x => { const s = luOf(x); return s && s !== 'starter'; })], scorerC, 'Aucun buteur du classement ne joue sur cette période.');
  const cb = d.combo;
  const combo = cb ? `<div class="card"><div class="tcards" style="margin:0">${cb.legs.map(l => `<a class="tcard" href="#/match/${enc(l.id)}">${head(l)}<div class="tc-b"><b>${esc(l.label)}</b> <span class="pill v">${pc(l.p)}</span> <span class="small">cote ${l.odd ? f1(l.odd) : '<span class="muted">' + f1(l.fair) + ' (estimée)</span>'}</span></div></a>`).join('')}</div>
    <p style="margin:10px 0 4px"><b>Probabilité jointe ${pc(cb.p)}</b> · cote combinée ${cb.estimated ? '≈ ' : ''}<b>${f1(cb.odd)}</b> · cote juste ${f1(cb.fair)}</p>
    <p class="small muted" style="margin:0">Sélections de matchs différents, supposées indépendantes. ${cb.estimated ? 'Cote estimée par la cote juste du modèle pour les sélections sans cote du marché : à remplacer par la vraie cote. ' : ''}Chaque sélection ajoutée fait chuter la probabilité : ${cb.legs.length} sélections à 70 % ne passent ensemble qu'environ ${pc(Math.pow(0.7, cb.legs.length))} du temps.</p></div>`
    : empty('Pas assez de paris les plus probables sur des matchs différents pour proposer un combiné.');
  $app.innerHTML = `<h1>Top du jour</h1>
  <div class="filters"><div class="seg-ctl" role="group" aria-label="Période">${TOP_PERIODS.map(([k, l]) => `<button type="button" data-per="${k}" aria-pressed="${k === per[0]}">${l}</button>`).join('')}</div>
    <span class="muted small">${d.total} match(s) à venir sur la période</span></div>
  ${savoir(`<b>« Sûr » ne veut pas dire gagné</b> : un pari à 70 % est perdu 3 fois sur 10. Les paris listés ici sont simplement les plus probables selon le modèle (au moins ${pc(d.thresholds.safeP)}, avec une cote d'au moins ${f1(d.thresholds.safeOdd)} quand elle existe).
    Les tendances seules prédisent peu : c'est pourquoi on ne garde que celles que le modèle confirme (au moins ${pc(d.thresholds.trendP)}). Les buteurs sont une estimation qui ne connaît pas le temps de jeu ; le badge de compo vient d'ESPN, une fois publiée.
    <b>En moyenne, le modèle ne bat pas les cotes de clôture</b> (voir <a href="#/fiabilite">Fiabilité du modèle</a>). Jeu responsable : ne misez que ce que vous pouvez perdre, 18+, aide : <a href="https://www.joueurs-info-service.fr" target="_blank" rel="noopener noreferrer">joueurs-info-service.fr</a>.`)}
  <h2>Paris les plus probables</h2><p class="muted small">Issues 1/N/2, double chance, plus/moins de 1,5 et 2,5 buts, les deux équipes marquent. Triés par probabilité, un seul pari par match (le plus probable) ; équipes avec au moins 10 matchs analysés.</p>
  ${list(d.safe, safeC, 'Aucun pari ne passe les seuils sur cette période.')}
  <h2>Meilleures cotes (value) ${help('value')}</h2><p class="muted small">Cote du marché supérieure à la cote juste du modèle (marge de 3 à 30 %), triée par étoiles puis marge. Un écart peut être une simple erreur du modèle.</p>
  ${list(d.value, valueC, 'Aucun value bet crédible sur cette période (cotes disponibles seulement pour les grands championnats).')}
  <h2>Top buteurs</h2><p class="muted small">Estimation, ne connaît pas le temps de jeu. Quand la compo est publiée (environ 1 h avant le match), le badge indique si le joueur est titulaire ; les non-titulaires passent en bas de liste. Probabilité = 1 - exp(-buts attendus de l'équipe × part du joueur × 0,9), volontairement prudente (petits échantillons, remplacements).</p>
  <div class="filters"><select id="top-comp" aria-label="Championnat"><option value="">Tous les championnats</option>${comps.map(([c, n]) => `<option value="${esc(c)}"${c === comp ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
  <div id="top-sc">${scList()}</div>
  <h2>Tendances confirmées par le modèle</h2><p class="muted small">Séries en cours des deux équipes (4 matchs de suite ou 6 sur les 7 derniers), gardées seulement si le modèle donne au moins ${pc(d.thresholds.trendP)} à ce pari.</p>
  ${list(d.trends, trendC, 'Aucune tendance confirmée par le modèle sur cette période.')}
  <h2>Combiné prudent</h2>${combo}`;
  $app.querySelectorAll('[data-per]').forEach(b => b.addEventListener('click', () => go({ d: b.dataset.per })));
  const sel = document.getElementById('top-comp'); if (sel) sel.addEventListener('change', () => go({ comp: sel.value }));
  // Compos des seuls matchs des buteurs affichés (le serveur met en cache 10 min par match).
  const mids = [...new Set(sc.map(x => x.id))];
  if (mids.length) j('/api/lineupstatus?ids=' + enc(mids.join(','))).then(r => {
    const box = document.getElementById('top-sc');
    if (!box || !location.hash.startsWith('#/top')) return;
    luSt = r; box.innerHTML = scList();
  }).catch(() => { /* badges « pas encore connue » conservés */ });
}

// ---------- Résumé du matin (carte de l'Accueil + notification optionnelle) ----------
// Fonctions pures : sélection des ligues, des value bets, texte du résumé, déclenchement.
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const morningLeagues = (alertComps, favComps) => (alertComps.length ? alertComps : favComps.length ? favComps : []);   // [] = toutes
const morningScope = (alertComps, favComps) => (alertComps.length ? 'tes ligues surveillées (alertes)' : favComps.length ? 'tes championnats favoris' : 'tous les championnats');
function morningValuePick(value, comps, min, n = 3) {
  return value.filter(v => v.edge >= min - 1e-9 && (!comps.length || comps.includes(v.comp)))
    .sort((a, b) => ((b.conf && b.conf.stars) || 0) - ((a.conf && a.conf.stars) || 0) || b.edge - a.edge).slice(0, n);
}
function morningLine(nSafe, nValue, nFav, hasFav) {
  const s = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  return [s(nSafe, 'pari probable', 'paris probables'), `${nValue} value`, ...(hasFav ? [s(nFav, 'match de tes favoris', 'matchs de tes favoris')] : [])].join(' · ');
}
function morningNotifBody(m) {
  const s = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  const x = m.favMs[0] || m.safe[0];
  const tail = x ? `, ${x.home} – ${x.away}${x.time ? ' ' + x.time : ''}…` : '';
  return `${s(m.safe.length, 'pari probable', 'paris probables')}, ${s(m.value.length, 'value bet', 'value bets')}${tail}`;
}
const morningDue = (cfg, now, sent) => cfg.on && sent !== dayKey(now) && now.getHours() * 60 + now.getMinutes() >= cfg.hour * 60;
function morningCfg() { const c = lsGet('df.morningCfg', {}) || {}; const h = Number(c.hour); return { on: c.on === true, hour: Number.isInteger(h) && h >= 0 && h <= 23 ? h : 8 }; }

// Données : réutilise /api/top (paris probables), /api/today?all=1 (value bets, comme les alertes) et la liste des matchs du jour.
async function morningData(dayMatches) {
  const [top, td] = await Promise.all([j('/api/top?days=1'), j('/api/today?all=1')]);
  const today = top.dates[0];
  const ms = dayMatches || (await j(`/api/matches?${new URLSearchParams({ when: 'all', from: today, to: today, limit: 300 })}`).catch(() => ({ matches: [] }))).matches;
  const ac = alertCfg(), fc = favs().comp, raw = lsGet('df.alerts', null);
  const comps = morningLeagues(ac.comps, fc), min = raw && Number(raw.min) > 0 ? ac.min : 0.03;
  const pending = ms.filter(m => m.status !== 'FINISHED');
  const favMs = hasFavs() ? pending.filter(favMatch).sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99')) : [];
  const noMatch = !top.total && !pending.length;
  const tomorrow = noMatch ? await j('/api/top?days=1&from=1').catch(() => null) : null;
  return { today, safe: top.safe.slice(0, 3), value: morningValuePick(td.value, comps, min), scope: morningScope(ac.comps, fc), min, favMs, noMatch, tomorrow };
}
let MORNING_FIRST = null;   // jour détecté comme « première ouverture » pendant cette session de la page
function morningCardHtml(m) {
  const day = dayKey(), st0 = lsGet('df.morningState', {}) || {};
  if (st0.day !== day) { MORNING_FIRST = day; lsSet('df.morningState', { day }); }
  const st = st0.day === day ? st0 : {}, toggled = typeof st.open === 'boolean';
  const first = MORNING_FIRST === day && !toggled, open = toggled ? st.open : first;   // 1re ouverture du jour : dépliée et mise en évidence, ensuite repliée
  const row = x => `<a class="mm-row" href="#/match/${enc(x.id)}"><span class="mm-t">${x.time ? esc(x.time) : ''}</span><span class="mm-m"><b>${esc(x.home)} - ${esc(x.away)}</b><span class="small muted">${esc(x.label)}</span></span>${x.p != null ? `<span class="pill v">${pc(x.p)}</span>` : ''}<span class="small mm-o">${x.odd ? 'cote <b>' + f1(x.odd) + '</b>' : 'cote juste <b>' + f1(x.fair) + '</b>'}</span></a>`;
  const vrow = x => `<a class="mm-row" href="#/match/${enc(x.id)}"><span class="mm-t">${x.time ? esc(x.time) : ''}</span><span class="mm-m"><b>${esc(x.home)} - ${esc(x.away)}</b><span class="small muted">${esc(x.label)} · proba ${pc(x.p)} · cote ${f1(x.odd)}</span></span><span class="pill v">+${pc(x.edge, 1)}</span>${starsHtml(x.conf)}</a>`;
  const none = t => `<p class="small muted" style="margin:4px 0">${t}</p>`;
  let body;
  if (m.noMatch) {
    const t = m.tomorrow && m.tomorrow.safe.slice(0, 3);
    body = `<p style="margin:4px 0"><b>Pas de match aujourd'hui dans tes championnats.</b></p>${t && t.length ? `<h3 class="mm-h">Aperçu de demain : paris probables</h3>${t.map(x => row({ ...x, time: x.time })).join('')}` : none('Rien non plus de prévu demain.')}`;
  } else {
    body = `<h3 class="mm-h">Les 3 paris les plus probables</h3>${m.safe.map(row).join('') || none('Aucun pari ne passe les seuils aujourd\'hui.')}
      <h3 class="mm-h">Value bets de tes ligues <span class="small muted">(${esc(m.scope)}, marge d'au moins ${Math.round(m.min * 100)} %)</span></h3>${m.value.map(vrow).join('') || none('Aucun value bet crédible aujourd\'hui (cotes disponibles seulement pour les grands championnats).')}
      <h3 class="mm-h">Les matchs de tes favoris aujourd'hui</h3>${hasFavs()
        ? (m.favMs.length ? `<div class="mm-fav">${m.favMs.slice(0, 5).map(matchRow).join('')}</div>${m.favMs.length > 5 ? `<p class="small muted" style="margin:4px 0">+ ${m.favMs.length - 5} autre(s) dans <a href="#/favoris">Mes favoris</a></p>` : ''}` : none('Aucun de tes favoris ne joue aujourd\'hui.'))
        : `<p class="small" style="margin:4px 0"><a class="mm-btn" href="#/favoris">Choisir mes favoris</a></p>`}`;
  }
  const line = m.noMatch ? 'pas de match aujourd\'hui' : morningLine(m.safe.length, m.value.length, m.favMs.length, hasFavs());
  return `<details class="card morning${first ? ' mm-new' : ''}" id="morning"${open ? ' open' : ''}><summary><b>Ton résumé du jour</b>${first ? ' <span class="pill v">nouveau</span>' : ''}<span class="small muted mm-line">${esc(line)}</span></summary>
    ${body}<p class="small" style="margin:8px 0 0"><a class="mm-btn" href="#/top">Tout voir dans Top du jour</a></p></details>
    <p class="small muted" style="margin:0 0 var(--gap)">Probables ≠ gagnés ; en moyenne le modèle ne bat pas les cotes de clôture. <a href="#/guide">Voir le Guide</a></p>`;
}
function morningCardMount() {
  const el = document.getElementById('morning'); if (!el) return;
  el.querySelector('summary').addEventListener('click', () => lsSet('df.morningState', { day: dayKey(), open: !el.open }));   // l'état change après le clic : on enregistre l'inverse
}

// Réglage dans Mes paris (sous les alertes) et notification (uniquement si Data Foot est ouvert).
function morningCfgMount() {
  const anchor = document.getElementById('alerts') || $app.querySelector('h1'); if (!anchor || document.getElementById('morning-cfg')) return;
  const c = morningCfg();
  anchor.insertAdjacentHTML('afterend', `<div class="card" id="morning-cfg"><label class="mm-chk"><input type="checkbox" id="mm-on" ${c.on ? 'checked' : ''}> <b>Résumé du matin</b></label>
    <label class="small" style="margin-left:12px">à <input id="mm-hour" type="number" min="0" max="23" step="1" value="${c.hour}" style="width:70px"> h</label>
    <p class="small muted" style="margin:8px 0 0"><b>Fonctionne quand Data Foot est ouvert (onglet ou appli installée)</b> : il n'y a pas de serveur de notifications push. Une seule notification par jour, à l'ouverture après l'heure choisie ou quand l'heure arrive. Notifications du navigateur : ${esc(alertPermText())}.</p></div>`);
  const save = o => { const n = { ...morningCfg(), ...o }; lsSet('df.morningCfg', n); return n; };
  document.getElementById('mm-hour').onchange = e => { const h = Math.min(23, Math.max(0, parseInt(e.target.value, 10) || 0)); e.target.value = h; save({ hour: h }); notify(`Résumé du matin : ${h} h`); };
  document.getElementById('mm-on').onchange = async e => {
    const on = e.target.checked;
    if (on && hasNotif() && Notification.permission === 'default') { try { await Promise.resolve(Notification.requestPermission()); } catch { /* repli : message dans la page */ } }   // demandée à ce clic seulement
    save({ on });
    notify(on ? 'Résumé du matin activé (tant que Data Foot est ouvert)' : 'Résumé du matin désactivé', 4000);
    const el = document.getElementById('morning-cfg'); if (el) el.remove(); morningCfgMount();
    if (on) morningCheck();
  };
}
let morningBusy = false;
async function morningCheck() {
  const cfg = morningCfg();
  if (morningBusy || !morningDue(cfg, new Date(), lsGet('df.morningSent', ''))) return;
  morningBusy = true;
  try {
    const m = await morningData();
    if (m.noMatch && !(m.tomorrow && m.tomorrow.safe.length)) { lsSet('df.morningSent', dayKey()); return; }
    const title = 'Ton résumé du jour', body = m.noMatch ? 'Pas de match aujourd\'hui dans tes championnats.' : morningNotifBody(m);
    let shown = false;
    if (hasNotif() && Notification.permission === 'granted') {
      try { const n = new Notification(title, { body, tag: 'df-morning', icon: 'icon.svg' }); n.onclick = () => { try { window.focus(); } catch { /* ignoré */ } location.hash = '#/accueil'; n.close(); }; shown = true; } catch { /* repli ci-dessous */ }
    }
    if (!shown) notify(`${title} : ${body}`, 10000);
    lsSet('df.morningSent', dayKey());
  } catch { /* réessai à la prochaine minute */ }
  finally { morningBusy = false; }
}
function morningStart() { setInterval(morningCheck, 60000); setTimeout(morningCheck, 5000); }

// ---------- Espaces : identité, connexion invité, gestion par le propriétaire ----------
function whoRender() {
  const el = document.getElementById('who'); if (!el) return;
  document.body.classList.toggle('notowner', ME.role !== 'owner');
  if (ME.role === 'owner') el.innerHTML = '<span class="nm">Propriétaire</span>';
  else if (ME.role === 'guest') el.innerHTML = `<span class="nm" title="Espace connecté">${esc(ME.name)}</span><button class="sm" id="logout">Se déconnecter</button>`;
  else el.innerHTML = '<a href="#/connexion">Se connecter</a>';
  const b = document.getElementById('logout');
  if (b) b.onclick = async () => { try { await post('/api/logout'); } catch { /* session déjà fermée */ } location.hash = '#/accueil'; location.reload(); };
}

function pageConnexion() {
  if (ME.role === 'owner') { location.hash = '#/paris'; return; }
  if (ME.role === 'guest') { location.hash = '#/paris'; return; }
  $app.innerHTML = `<h1>Connexion</h1>
  <p class="muted">Entrez le nom de votre espace et le code d'accès reçu du propriétaire. Vos paris sont privés : seul votre espace y a accès.</p>
  <form class="card" id="lg-form" autocomplete="off" style="max-width:380px">
    <label class="small muted" for="lg-name">Nom de l'espace</label><input id="lg-name" maxlength="40" required style="width:100%;margin-bottom:8px" autocapitalize="off">
    <label class="small muted" for="lg-code">Code d'accès</label><input id="lg-code" type="password" maxlength="40" required style="width:100%;margin-bottom:10px" autocapitalize="characters">
    <button class="primary" type="submit">Se connecter</button> <span id="lg-err" class="small" role="alert"></span></form>`;
  document.getElementById('lg-form').onsubmit = async e => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); btn.disabled = true;
    try { await post('/api/login', { name: document.getElementById('lg-name').value, code: document.getElementById('lg-code').value }); location.hash = '#/paris'; location.reload(); }
    catch (er) { btn.disabled = false; document.getElementById('lg-err').textContent = er.message; document.getElementById('lg-code').value = ''; }
  };
}

// Section « Espaces invités » (page Données, propriétaire uniquement).
async function spacesSection() {
  const host = document.createElement('div'); host.className = 'owner-only';
  $app.appendChild(host);
  let shown = null;   // { name, code } affiché une seule fois
  const draw = async () => {
    const { spaces } = await j('/api/spaces');
    host.innerHTML = `<h2>Espaces invités</h2>
    <p class="small muted">Partagez le code par message privé ; il donne accès à cet espace seulement.</p>
    ${shown ? `<div class="note"><b>Code de « ${esc(shown.name)} »</b> : affiché une seule fois, copiez-le maintenant.<div class="code-once" id="sp-code">${esc(shown.code)}</div>
      <div class="row" style="margin-top:6px"><button class="sm primary" id="sp-copy">Copier</button><button class="sm" id="sp-hide">Fermer</button></div></div>` : ''}
    <form class="row" id="sp-new" style="margin-bottom:8px"><input id="sp-name" placeholder="Nom de l'espace (ex. prénom)" maxlength="40" required aria-label="Nom du nouvel espace"><button class="primary" type="submit">Créer un espace</button></form>
    <div class="card scroll"><table><thead><tr><th>Espace</th><th>Créé</th><th>Dernière connexion</th><th class="n">Paris</th><th></th></tr></thead><tbody>
    ${spaces.map(s => `<tr><td>${esc(s.name)}</td><td class="small">${new Date(s.createdAt).toLocaleDateString('fr-FR')}</td><td class="small">${s.lastLogin ? new Date(s.lastLogin).toLocaleString('fr-FR') : 'jamais'}</td><td class="n">${s.bets}</td>
      <td><span class="row"><button class="sm" data-reset="${esc(s.id)}">Nouveau code</button><button class="sm" data-del="${esc(s.id)}">Supprimer</button></span></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Aucun espace invité.</td></tr>'}</tbody></table></div>
    <p class="small muted">« Nouveau code » déconnecte l'invité. « Supprimer » déplace son fichier de paris dans data/trash/ (récupérable).</p>`;
    const run = fn => async () => { try { await fn(); } catch (e) { notify(e.message); } draw().catch(e => notify(e.message)); };
    document.getElementById('sp-new').onsubmit = ev => { ev.preventDefault(); run(async () => { const r = await post('/api/spaces', { name: document.getElementById('sp-name').value }); shown = { name: r.name, code: r.code }; })(); };
    host.querySelectorAll('[data-reset]').forEach(b => b.onclick = run(async () => { const r = await post('/api/spaces/reset', { id: b.dataset.reset }); shown = { name: r.name, code: r.code }; }));
    host.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {   // confirmation en 2 clics
      if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Confirmer ?'; b.classList.add('primary'); setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = 'Supprimer'; b.classList.remove('primary'); } }, 4000); return; }
      run(async () => { await post('/api/spaces/delete', { id: b.dataset.del }); shown = null; })();
    });
    const cp = document.getElementById('sp-copy');
    if (cp) {
      cp.onclick = async () => {
        try { await navigator.clipboard.writeText(shown.code); notify('Code copié'); }
        catch { const r = document.createRange(); r.selectNodeContents(document.getElementById('sp-code')); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); notify('Sélectionné : copiez avec Cmd+C'); }
      };
      document.getElementById('sp-hide').onclick = () => { shown = null; draw(); };
    }
  };
  try { await draw(); } catch (e) { host.innerHTML = `<div class="note">${esc(e.message)}</div>`; }
}
