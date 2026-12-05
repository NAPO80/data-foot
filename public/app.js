'use strict';
const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pc = (x, d = 0) => (x == null ? '–' : (x * 100).toFixed(d) + ' %');
const f1 = (x, d = 2) => (x == null ? '–' : Number(x).toFixed(d));
const money = x => (x == null ? '–' : (x < 0 ? '-' : '') + Math.abs(x).toFixed(2) + ' €');
const enc = encodeURIComponent;
// Message temporaire en bas de l'écran (remplace alert(), bloqué dans certains navigateurs).
// Libellé de journée : les identifiants techniques d'ESPN (ex. « 2026-27-ligue-1 ») ne sont pas affichés.
const roundLbl = r => (r && !/^\d{4}-\d{2}-/.test(r) ? ' · ' + esc(r) : '');
const notify = (msg, ms = 3000) => {
  document.querySelectorAll('.toast').forEach(x => x.remove());
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  t.setAttribute('role', 'status');
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
};
const dFr = iso =>{ const [y, m, d] = iso.split('-'); return `${d}/${m}/${y.slice(2)}`; };
const j = async (url, opts) => {
  const r = await fetch(url, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Erreur ' + r.status);
  return data;
};
const post = (url, body) => j(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
let COMPS = [];
let ME = { role: 'owner', name: null, remote: false };   // identité côté serveur (/api/me)
const isOwner = () => ME.role === 'owner';

// Barre 1/N/2 : trois segments colorés (domicile bleu, nul gris, extérieur orange), % dans les segments assez larges.
function bar(p1, pX, p2, big) {
  const seg = (p, c, l) => `<span class="seg ${c}" style="flex:${Math.max(p, 0.001)} 1 0" title="${l} : ${pc(p, 1)}">${p >= 0.24 ? `${l[0] === 'D' ? '1' : l[0] === 'N' ? 'N' : '2'}&nbsp;` : ''}${p >= 0.09 ? Math.round(p * 100) + '%' : ''}</span>`;
  return `<div class="tri${big ? ' big' : ''}" role="img" aria-label="Domicile ${pc(p1)}, nul ${pc(pX)}, extérieur ${pc(p2)}">${seg(p1, 'h', 'Domicile')}${seg(pX, 'x', 'Nul')}${seg(p2, 'a', 'Extérieur')}</div>`;
}
// Barre simple pour un marché (+2,5, BTTS...).
const pbar = (p, cls = '') => `<div class="pbar ${cls}" role="img" aria-label="${pc(p)}"><i style="width:${Math.min(100, Math.max(0, p * 100))}%"></i></div>`;

// ---------- Logos (ESPN) : table nom -> URL chargée une fois, repli en pastille d'initiales ----------
let LOGOS = null;
const loadLogos = async () => { if (!LOGOS) LOGOS = await j('/api/logos').catch(() => ({ teams: {}, comps: {} })); };
const hueOf = n => { let h = 0; for (const c of String(n)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; };
const initials = n => { const w = String(n).replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean); return ((w.length > 1 ? w[0][0] + w[1][0] : (w[0] || '?').slice(0, 2))).toUpperCase(); };
const badge = (n, cls = '') => `<span class="logo badge ${cls}" style="background:hsl(${hueOf(n)} 38% 30%)" aria-hidden="true">${esc(initials(n))}</span>`;
const logoImg = (url, n, cls) => `<img class="logo ${cls}" src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-n="${esc(n)}">`;
const logo = (n, cls = '') => { const u = LOGOS && LOGOS.teams[n]; return u ? logoImg(u, n, cls) : badge(n, cls); };
const compLogo = (code, name, cls = 'sm') => { const u = LOGOS && LOGOS.comps[code]; return u ? logoImg(u, name || code, cls) : badge(name || code, cls); };
// Image en erreur : on la remplace par la pastille (l'événement error ne remonte pas : phase de capture).
document.addEventListener('error', e => {
  const t = e.target;
  if (t && t.tagName === 'IMG' && t.classList.contains('logo')) t.outerHTML = badge(t.dataset.n || '?', t.className.replace(/\blogo\b/, '').trim());
}, true);
const tname = (n, cls = 'sm') => `<span class="tn">${logo(n, cls)}<span>${esc(n)}</span></span>`;

// ---------- Confiance (étoiles) : calculée par le serveur (lib/confidence.js) ----------
const starsHtml = c => {
  if (!c) return '';
  const tip = `Confiance ${c.stars}/5 : indice de solidité des données et de cohérence avec les cotes, pas une garantie.\n` +
    c.parts.map(x => `${x.pts > 0 ? '+1' : x.pts < 0 ? '-1' : ' 0'}  ${x.label} : ${x.text}`).join('\n');
  return `<span class="stars" title="${esc(tip)}" aria-label="Confiance ${c.stars} sur 5">${'★'.repeat(c.stars)}<i>${'★'.repeat(5 - c.stars)}</i></span>`;
};
// ---------- Mode Simple / Expert : classe sur <body>, les blocs experts portent .xp (masqués en Simple) ----------
const getMode = () => (lsGet('df.mode', 'simple') === 'expert' ? 'expert' : 'simple');
function applyMode() {
  const m = getMode();
  document.body.classList.toggle('expert', m === 'expert');
  document.body.classList.toggle('simple', m === 'simple');
  document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
}
document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { lsSet('df.mode', b.dataset.mode); applyMode(); }));

// ---------- Glossaire : « ? » focusable (title + clic / Entrée = message), lié au guide ----------
const GLOSS = {
  proba: ['Probabilité', 'Chance estimée par le modèle qu\'un résultat se produise (ex. 41 % pour une victoire à domicile). C\'est une estimation, pas une certitude.'],
  cotejuste: ['Cote juste', 'Cote équivalente à la probabilité du modèle : 1 / probabilité. Si un bookmaker propose plus, le modèle y voit de la valeur ; il peut aussi se tromper.'],
  value: ['Value bet', 'Pari dont la cote proposée est supérieure à la cote juste du modèle. Cela peut être une vraie aubaine ou simplement une erreur du modèle.'],
  marge: ['Marge', 'Écart entre la probabilité du modèle et celle déduite de la cote (proba x cote - 1). Une marge positive n\'est pas un gain garanti.'],
  margebook: ['Marge du bookmaker', 'Commission cachée dans les cotes : les probabilités implicites d\'un match totalisent plus de 100 %. Elle est retirée pour comparer au modèle.'],
  clv: ['CLV', 'Closing Line Value : cote prise comparée à la cote de clôture sans marge. Positive sur de nombreux paris, c\'est un bon signe ; sur peu de paris, cela ne prouve rien.'],
  etoiles: ['Étoiles de confiance', 'Solidité des données et cohérence avec les cotes, de 1 à 5 étoiles. Ce n\'est pas la probabilité de gagner.'],
};
const help = k => { const g = GLOSS[k]; return g ? `<button type="button" class="help" data-help="${k}" title="${esc(g[0] + ' : ' + g[1])}" aria-label="${esc('Aide : ' + g[0] + '. ' + g[1])}">?</button>` : ''; };
document.addEventListener('click', e => {
  const h = e.target.closest && e.target.closest('[data-help]');
  if (h) { e.preventDefault(); e.stopPropagation(); const g = GLOSS[h.dataset.help]; if (g) notify(`${g[0]} : ${g[1]}`, 7000); }
});

// Encadré unique et repliable par page : ouvert la 1re fois, fermé ensuite (mémorisé par page).
let CUR = '';
const savoir = html => `<details class="savoir"${lsGet('df.seen.' + CUR, false) ? '' : ' open'}><summary>À savoir</summary><div>${html} <a href="#/guide">Voir le Guide</a></div></details>`;
const starsNote = `<p class="small muted">Étoiles : confiance dans les données et la cohérence avec les cotes (survolez pour le détail). Ce n'est pas une garantie de gain.${help('etoiles')}</p>`;

// ---------- Verdict en une phrase (mode Simple) ----------
// Favori du modèle : domicile / nul / extérieur, avec un qualificatif selon sa probabilité.
function favorite(m, p) {
  const o = [['1', p.p1], ['N', p.pX], ['2', p.p2]].sort((a, b) => b[1] - a[1]);
  const [k, v] = o[0], gap = v - o[1][1];
  const name = k === '1' ? m.home : k === '2' ? m.away : null;
  const pct = Math.round(v * 100);
  let text, level;
  if (v < 0.40 && gap < 0.06) { text = 'Match très ouvert : le modèle ne voit pas de favori net'; level = 0; }
  else if (!name) { text = `Le modèle voit plutôt un match nul (${pct} %)`; level = 1; }
  else {
    const q = v < 0.45 ? 'légèrement favori' : v < 0.58 ? 'favori' : v < 0.70 ? 'nettement favori' : 'très largement favori';
    text = `Le modèle voit ${name} ${q} (${pct} %)`; level = v < 0.45 ? 1 : 2;
  }
  return { key: k, name, pct, text, short: level === 0 ? 'Match ouvert, pas de favori net' : name ? `${name} ${v < 0.45 ? 'léger favori' : 'favori'} · ${pct} %` : `Nul probable · ${pct} %` };
}
const confWord = c => (c ? (c.stars >= 4 ? 'élevée' : c.stars >= 3 ? 'moyenne' : 'faible') : '');
const resPill = r => `<span class="pill ${r === 'V' ? 'v' : r === 'D' ? 'd' : 'n'}">${r}</span>`;
const teamLink = n => `<a class="tn" href="#/equipe/${enc(n)}">${logo(n, 'sm')}<span>${esc(n)}</span></a>`;

// ---------- Favoris (localStorage uniquement) ----------
// Les clés sont préfixées par espace pour les invités (deux espaces sur un même navigateur ne se mélangent pas) ; propriétaire : clés d'origine.
const lsKey = k => (ME.role === 'guest' ? k.replace(/^df\./, 'df.sp:' + ME.name.toLowerCase() + '.') : ME.role === 'anon' ? k.replace(/^df\./, 'df.anon.') : k);
const lsGet = (k, def) => { try { const v = localStorage.getItem(lsKey(k)); return v == null ? def : JSON.parse(v); } catch { return def; } };
const lsSet = (k, v) => { try { localStorage.setItem(lsKey(k), JSON.stringify(v)); } catch { /* stockage indisponible */ } };
const favs = () => { const f = lsGet('df.fav', {}); return { comp: Array.isArray(f.comp) ? f.comp : [], team: Array.isArray(f.team) ? f.team : [] }; };
const isFav = (kind, key) => favs()[kind].includes(key);
const favStar = (kind, key) => `<button type="button" class="star ${isFav(kind, key) ? 'on' : ''}" data-fav="${kind}" data-key="${esc(key)}" title="Ajouter ou retirer des favoris" aria-label="Favori">${isFav(kind, key) ? '★' : '☆'}</button>`;
const favOnly = () => lsGet('df.favOnly', false) === true;
const hasFavs = () => { const f = favs(); return f.comp.length + f.team.length > 0; };
const favMatch = m => { const f = favs(); return f.comp.includes(m.comp) || f.team.includes(m.home) || f.team.includes(m.away); };
const favToggleBtn = () => `<button type="button" class="favtoggle ${favOnly() ? 'on' : ''}" id="favonly" aria-pressed="${favOnly()}">★ Favoris</button>`;
const favEmpty = '<p class="muted" style="padding:14px">Aucun match pour vos favoris. Ajoutez des ★ sur une compétition ou une équipe (ou désactivez le filtre).</p>';
// Combiné : sélections { id, market, label } en localStorage ; probas et cotes relues par le serveur (/api/combo).
const comboGet = () => { const c = lsGet('df.combo', []); return Array.isArray(c) ? c.filter(x => x && x.id && x.market) : []; };
const comboBtn = (m, market, label) => `<button type="button" class="sm" data-combo="${esc(m.id)}" data-market="${esc(market)}" data-label="${esc(label || `${m.home} - ${m.away}`)}" title="Ajouter au combiné">+ combiné</button>`;
const stakeCell = v => (v.stake != null ? `<b>${money(v.stake)}</b><div class="small muted">Kelly 1/4${v.stakeCapped ? ', plafonné à 2 %' : ''}</div>` : '<span class="muted">–</span>');
document.addEventListener('click', e => {
  const cb = e.target.closest && e.target.closest('[data-combo]');
  if (cb) {
    e.preventDefault(); e.stopPropagation();
    const c = comboGet(), id = cb.dataset.combo;
    const same = c.find(x => x.id === id);
    if (same && same.market === cb.dataset.market) return notify('Déjà dans le combiné');
    if (same) return notify('Un seul pari par match : deux sélections du même match ne sont pas indépendantes.');
    if (c.length >= 12) return notify('12 sélections maximum');
    c.push({ id, market: cb.dataset.market, label: cb.dataset.label });
    lsSet('df.combo', c); notify(`Ajouté au combiné (${c.length})`);
    return;
  }
  const b = e.target.closest && e.target.closest('[data-fav]');
  if (b) {
    e.preventDefault();
    const f = favs(), list = f[b.dataset.fav], i = list.indexOf(b.dataset.key);
    if (i >= 0) list.splice(i, 1); else list.push(b.dataset.key);
    lsSet('df.fav', f);
    document.querySelectorAll('[data-fav]').forEach(x => { if (x.dataset.fav === b.dataset.fav && x.dataset.key === b.dataset.key) { const on = i < 0; x.classList.toggle('on', on); x.textContent = on ? '★' : '☆'; } });
    if ((favOnly() && /^#\/(matchs|accueil|aujourdhui)?(\?|$)/.test(location.hash || '#/')) || /^#\/favoris/.test(location.hash)) route();
    return;
  }
  const t = e.target.closest && e.target.closest('#favonly');
  if (t) { lsSet('df.favOnly', !favOnly()); route(); }
});

const relBadge = r => (r ? `<span class="pill ${r.ok ? 'v' : 'warn'}" title="Matchs analysés : ${r.nHome} (domicile), ${r.nAway} (extérieur)">${r.ok ? 'fiable (≥10 matchs)' : 'peu de données'}</span>` : '');

// Indicateurs discrets : fatigue (repos court / calendrier chargé) et enjeu fort ; détail dans l'infobulle.
const fxIcons = fx => (fx ? `${fx.fatigue ? ` <span class="fx warn" title="Fatigue : ${esc(fx.fatigue)}">⏱</span>` : ''}${fx.enjeu ? ` <span class="fx" title="Enjeu fort : ${esc(fx.enjeu)}">⚑</span>` : ''}` : '');
function matchRow(m) {
  const mid = enc(m.id), fin = m.status === 'FINISHED';
  const res = fin
    ? `<span class="score" style="font-size:18px">${m.hg} - ${m.ag}</span>`
    : (m.pred ? `${bar(m.pred.p1, m.pred.pX, m.pred.p2)}<div class="small muted" style="margin-top:3px">${esc(favorite(m, m.pred).short)} ${starsHtml(m.conf)}</div>` : '<span class="muted small">pas de prédiction</span>');
  const edge = m.bestEdge != null && m.bestEdge >= 0.05 ? ` <span class="pill v xp" title="Écart modèle / cote, à prendre avec prudence">marge ${pc(m.bestEdge)}</span>` : '';
  return `<a class="mrow${m.live ? ' live' : ''}" href="#/match/${mid}">
    <div class="mtime">${m.time ? `<b>${esc(m.time)}</b>` : ''}<span>${dFr(m.date)}</span>${m.live ? '<span class="livebadge">EN DIRECT</span>' : ''}<span data-live="${esc(m.id)}"></span></div>
    <div class="mteams"><div class="tl">${tname(m.home)}${favStar('team', m.home)}</div><div class="tl">${tname(m.away)}${favStar('team', m.away)}</div><div class="small muted">${esc(m.compName)}${roundLbl(m.round)}${m.hasOdds ? '<span class="xp"> · cotes</span>' : ''}${edge} ${fin ? '' : relBadge(m.rel)}${fxIcons(m.fx)}</div><div class="small" data-live-ev="${esc(m.id)}"></div></div>
    <div class="mres">${res}</div></a>`;
}

// ---------- Pages ----------
async function pageMatchs(p) {
  const f = { comp: p.get('comp') || '', when: p.get('when') || 'upcoming', q: p.get('q') || '', odds: p.get('odds') || '' };
  const d = await j(`/api/matches?${new URLSearchParams({ ...f, limit: 150 })}`);
  const opts = COMPS.map(c => `<option value="${c.code}" ${f.comp === c.code ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const only = favOnly();
  const list = only ? d.matches.filter(favMatch) : d.matches;
  // Regroupement par compétition (favorites en premier), étoile sur chaque en-tête.
  const groups = new Map();
  for (const m of list) { if (!groups.has(m.comp)) groups.set(m.comp, { name: m.compName, ms: [] }); groups.get(m.comp).ms.push(m); }
  const gl = [...groups.entries()].sort((a, b) => isFav('comp', b[0]) - isFav('comp', a[0]));
  const body = gl.map(([code, g]) => `<div class="chead">${favStar('comp', code)} ${compLogo(code, g.name)} <b>${esc(g.name)}</b></div>${g.ms.map(matchRow).join('')}`).join('');
  $app.innerHTML = `<h1>Matchs</h1>
  <div class="filters">
    <span class="tabs row"><button data-w="upcoming" class="${f.when === 'upcoming' ? 'on' : ''}">À venir</button><button data-w="recent" class="${f.when === 'recent' ? 'on' : ''}">Récents</button></span>
    <select id="fc"><option value="">Toutes les compétitions</option>${opts}</select>
    <input id="fq" placeholder="Rechercher une équipe" value="${esc(f.q)}">
    <label class="small muted"><input type="checkbox" id="fo" ${f.odds ? 'checked' : ''}> avec cotes</label>
    ${favToggleBtn()}
    <span class="muted small">${only ? list.length : d.total} match(s)</span>
  </div>
  <div class="card" style="padding:0">${body || (only ? favEmpty : '<p class="muted" style="padding:14px">Aucun match. Lancez une mise à jour dans « Données ».</p>')}</div>`;
  const go = o => { const n = { ...f, ...o }; location.hash = '#/matchs?' + new URLSearchParams(Object.entries(n).filter(([, v]) => v)); };
  $app.querySelectorAll('[data-w]').forEach(b => b.onclick = () => go({ when: b.dataset.w }));
  document.getElementById('fc').onchange = e => go({ comp: e.target.value });
  document.getElementById('fo').onchange = e => go({ odds: e.target.checked ? '1' : '' });
  document.getElementById('fq').onkeydown = e => { if (e.key === 'Enter') go({ q: e.target.value }); };
}

async function pageClassements(p) {
  const comp = p.get('comp') || 'F1';
  const d = await j(`/api/standings?${new URLSearchParams({ comp, season: p.get('season') || '' })}`);
  const opts = COMPS.map(c => `<option value="${c.code}" ${c.code === comp ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const sOpts = d.seasons.map(s => `<option value="${s}" ${s === d.season ? 'selected' : ''}>20${s.slice(0, 2)}-${s.slice(2)}</option>`).join('');
  // Coupes d'Europe (phase de ligue) : 1-8 qualifiés pour les 8es, 9-24 barrages, 25+ éliminés.
  const zone = r => !d.cup || !r.p ? '' : r.rank <= 8 ? 'var(--pos)' : r.rank <= 24 ? 'var(--warn)' : 'var(--live)';
  const sign = n => (n > 0 ? '+' + n : n);
  const rows = d.table.map(r => `<tr>
    <td class="n" style="border-left:3px solid ${zone(r) || 'transparent'}">${r.rank}</td><td>${teamLink(r.team)}</td>
    <td class="n">${r.p}</td><td class="n">${r.w}</td><td class="n">${r.d}</td><td class="n">${r.l}</td>
    <td class="n">${r.gf}</td><td class="n">${r.ga}</td><td class="n">${sign(r.gd)}</td><td class="n"><b>${r.pts}</b></td><td class="n muted" title="Elo interne">${r.elo ?? '–'}</td>
    <td class="small muted n">${r.hw}-${r.hd}-${r.hl}</td><td class="small muted n">${r.aw}-${r.ad}-${r.al}</td>
    <td><span class="row" style="gap:2px">${r.form.map(resPill).join('')}</span></td></tr>`).join('');
  $app.innerHTML = `<h1 class="mhead">${compLogo(comp, d.compName, 'lg')} Classements</h1>
  <div class="filters"><select id="sc">${opts}</select><select id="ss">${sOpts}</select>${favStar('comp', comp)}<span class="muted small">${d.played} match(s) joué(s)${d.cup ? ' · phase de ligue' : ''}</span></div>
  <div class="card" style="padding:0;overflow-x:auto"><table><thead><tr>
    <th>#</th><th>Équipe</th><th class="n">J</th><th class="n">G</th><th class="n">N</th><th class="n">P</th><th class="n">BP</th><th class="n">BC</th><th class="n">Diff</th><th class="n">Pts</th><th class="n" title="Elo interne, comparable dans la même ligue seulement">Elo</th><th class="n" title="Victoires-nuls-défaites à domicile">Dom.</th><th class="n" title="Victoires-nuls-défaites à l'extérieur">Ext.</th><th>Forme</th>
  </tr></thead><tbody>${rows || '<tr><td colspan="14" class="muted">Aucun match joué.</td></tr>'}</tbody></table></div>
  <p class="small muted">Calculé à partir des résultats chargés (3 pts la victoire). Départage : points, différence de buts, buts marqués. Les retraits de points sur décision administrative ne sont pas pris en compte.${d.cup ? ' Couleurs : vert = 8es de finale directs, orange = barrages, rouge = éliminé.' : ''}</p>`;
  const go = o => { location.hash = '#/classements?' + new URLSearchParams({ comp, ...o }); };
  document.getElementById('sc').onchange = e => go({ comp: e.target.value });
  document.getElementById('ss').onchange = e => go({ season: e.target.value });
}

async function pageButeurs(p) {
  const f = { comp: p.get('comp') || '', sort: p.get('sort') || 'goals', q: p.get('q') || '', min: p.get('min') || '' };
  const d = await j(`/api/scorers?${new URLSearchParams({ ...f, limit: 150 })}`);
  const leagues = COMPS.filter(c => c.league);
  const SORTS = { goals: 'Buts', prob: 'Proba buteur (prochain match)', anytime: '% de matchs avec but', gpm: 'Buts par match', form: 'Forme (5 derniers)', first: 'Premier buteur', pens: 'Penalties', assists: 'Passes décisives' };
  const formCell = l => l.map(n => `<span class="pill ${n ? 'v' : 'n'}" title="${n ? n + ' but(s)' : 'pas de but'}">${n ? (n > 1 ? n : '⚽') : '·'}</span>`).join('');
  const nextCell = x => !x.next ? '<span class="muted">–</span>'
    : `<a href="#/match/${enc(x.next.id)}">${x.next.home ? 'vs' : '@'} ${esc(x.next.opp)}</a><br><span class="muted">${dFr(x.next.date)} ${esc(x.next.time || '')}</span>`;
  const rows = d.players.map((x, i) => `<tr>
    <td class="n muted">${i + 1}</td>
    <td style="white-space:nowrap"><b>${esc(x.name)}</b><br><span class="small muted">${teamLink(x.team)}${f.comp ? '' : ' · ' + esc(x.compName)}</span></td>
    <td class="n">${x.apps ?? '–'}</td><td class="n"><b>${x.goals}</b></td><td class="n">${x.pens || 0}</td><td class="n">${x.assists ?? '–'}</td>
    <td class="n">${x.gpm != null ? f1(x.gpm) : '–'}</td><td class="n">${x.anytime != null ? pc(x.anytime) : '–'}</td>
    <td class="n">${x.first}</td><td class="n">${x.braces}</td>
    <td class="n small">${x.home} / ${x.away}</td><td class="n small">${x.h1} / ${x.h2}</td>
    <td><span style="display:inline-flex;gap:2px;flex-wrap:nowrap;white-space:nowrap">${formCell(x.last5)}</span></td>
    <td class="small" style="white-space:nowrap">${nextCell(x)}</td>
    <td class="n">${x.next && x.next.prob != null ? `<b>${pc(x.next.prob)}</b>` : '–'}</td>
    <td class="n">${x.next && x.next.fair ? f1(x.next.fair) : '–'}</td></tr>`).join('');
  $app.innerHTML = `<h1>Buteurs</h1>
  <div class="filters">
    <select id="bc"><option value="">Tous les championnats</option>${leagues.map(c => `<option value="${c.code}" ${c.code === f.comp ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
    <select id="bs">${Object.entries(SORTS).map(([k, v]) => `<option value="${k}" ${k === d.sort ? 'selected' : ''}>Trier : ${v}</option>`).join('')}</select>
    <select id="bm">${['', '3', '5', '8'].map(v => `<option value="${v}" ${v === f.min ? 'selected' : ''}>${v ? 'Min. ' + v + ' matchs' : 'Tous les joueurs'}</option>`).join('')}</select>
    <input id="bq" placeholder="Joueur ou équipe" value="${esc(f.q)}">
    <span class="muted small">${d.total} joueur(s)</span>
  </div>
  ${d.total ? '' : '<div class="note">Aucune donnée buteurs. Lancez « Mettre à jour » dans la page Données.</div>'}
  <div class="card" style="padding:0;overflow-x:auto"><table><thead><tr>
    <th>#</th><th>Joueur</th><th class="n" title="Matchs joués">MJ</th><th class="n">Buts</th><th class="n" title="Penalties marqués">Pen.</th><th class="n" title="Passes décisives">PD</th>
    <th class="n" title="Buts par match joué">B/M</th><th class="n" title="Part des matchs joués où il a marqué au moins un but">% marque</th>
    <th class="n" title="Nombre de fois où il a marqué le premier but du match">1er but.</th><th class="n" title="Matchs avec 2 buts ou plus">Doublés</th>
    <th class="n" title="Buts à domicile / à l'extérieur">Dom/Ext</th><th class="n" title="Buts en 1re / 2e mi-temps">1MT/2MT</th>
    <th title="Ses buts lors des 5 derniers matchs de son équipe (du plus ancien au plus récent)">Forme</th><th>Prochain match</th>
    <th class="n" title="Probabilité estimée qu'il marque au prochain match">Proba</th><th class="n" title="Cote juste = 1 / proba (sans marge bookmaker)">Cote juste</th>
  </tr></thead><tbody>${rows}</tbody></table></div>
  <p class="small muted">Source : ESPN (API publique non officielle). Buts, matchs et passes : classement officiel ESPN de la ligue (top 50 buteurs et passeurs). Penalties, premier buteur, doublés, domicile/extérieur, mi-temps et forme : calculés à partir des feuilles de match ESPN chargées.
  Proba : buts par match du joueur ajustés selon la défense de l'adversaire (buts encaissés par match vs moyenne de la ligue), en supposant qu'il joue autant que d'habitude. Vérifiez les compos avant de parier. Outil d'analyse, aucun gain garanti.</p>`;
  const go = o => { location.hash = '#/buteurs?' + new URLSearchParams(Object.entries({ ...f, ...o }).filter(([, v]) => v)); };
  document.getElementById('bc').onchange = e => go({ comp: e.target.value });
  document.getElementById('bs').onchange = e => go({ sort: e.target.value });
  document.getElementById('bm').onchange = e => go({ min: e.target.value });
  document.getElementById('bq').onkeydown = e => { if (e.key === 'Enter') go({ q: e.target.value }); };
}

async function pageEquipes(p) {
  const comp = p.get('comp') || '', q = p.get('q') || '';
  const d = await j(`/api/teams?${new URLSearchParams({ comp, q })}`);
  const opts = COMPS.map(c => `<option value="${c.code}" ${comp === c.code ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  $app.innerHTML = `<h1>Équipes</h1><div class="filters"><select id="fc"><option value="">Toutes</option>${opts}</select><input id="fq" placeholder="Rechercher" value="${esc(q)}"></div>
  <div class="grid g4">${d.teams.map(t => `<a class="card" href="#/equipe/${enc(t.name)}" style="margin:0"><b>${tname(t.name, '')}</b><div class="small muted">${esc((COMPS.find(c => c.code === t.comp) || {}).name || 'Coupes d\'Europe')} · ${t.n} matchs</div></a>`).join('')}</div>`;
  const go = o => { const n = { comp, q, ...o }; location.hash = '#/equipes?' + new URLSearchParams(Object.entries(n).filter(([, v]) => v)); };
  document.getElementById('fc').onchange = e => go({ comp: e.target.value });
  document.getElementById('fq').onkeydown = e => { if (e.key === 'Enter') go({ q: e.target.value }); };
}

function statTable(rows, cols) {
  return `<div class="scroll"><table><thead><tr><th></th>${cols.map(c => `<th class="n">${c}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr><td>${r[0]}</td>${r.slice(1).map(x => `<td class="n">${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
const sRow = (label, s) => [label, s.n, `${s.v}-${s.nul}-${s.d}`, f1(s.gf), f1(s.ga), pc(s.over25), pc(s.btts), f1(s.cornersFor, 1), f1(s.cornersAgainst, 1), f1(s.yellow, 1), f1(s.red, 2)];
const S_COLS = ['M', 'V-N-D', 'Buts +', 'Buts -', 'Over 2,5', 'BTTS', 'Corners +', 'Corners -', 'Jaunes', 'Rouges'];

async function pageEquipe(name, p) {
  const scope = p.get('scope') || 'all';
  const d = await j(`/api/team?name=${enc(name)}&scope=${scope}`);
  const s = d.stats;
  $app.innerHTML = `<h1 class="mhead">${favStar('team', d.name)} ${logo(d.name, 'xl')} ${esc(d.name)} <span class="pill">${esc(d.compName || 'Coupes d\'Europe')}</span></h1>
  <div class="row" style="margin-bottom:12px"><span class="tabs row"><button class="${scope === 'all' ? 'on' : ''}" data-s="all">2 saisons</button><button class="${scope === 'cur' ? 'on' : ''}" data-s="cur">Saison en cours</button></span></div>
  <div class="grid g4">
    <div class="card kpi">${d.elo.clubelo != null ? Math.round(d.elo.clubelo) : '–'}<small>Elo ClubElo${d.elo.clubelo == null ? ' (indisponible)' : ''}</small></div>
    <div class="card kpi">${d.elo.internal ?? '–'}<small>Elo interne (comparable dans la même ligue seulement)</small></div>
    <div class="card kpi">${f1(s.all.gf)} / ${f1(s.all.ga)}<small>Buts marqués / encaissés par match</small></div>
    <div class="card kpi">${pc(s.all.over25)} · ${pc(s.all.btts)}<small>Over 2,5 · BTTS</small></div>
  </div>
  <h2>Forme (5 derniers)</h2>
  <div class="card row">${s.form.map(v => `${resPill(v.res)} <span class="small">${esc(v.opp)} (${v.home ? 'D' : 'E'}) ${v.gf}-${v.ga}</span>`).join('&nbsp;&nbsp;') || '<span class="muted">Aucun match</span>'}</div>
  <h2>Statistiques</h2>
  <div class="card">${statTable([sRow('Tous', s.all), sRow('Domicile', s.home), sRow('Extérieur', s.away)], S_COLS)}
  <p class="small muted">Corners et cartons : moyennes par match sur les matchs où la donnée existe (championnats uniquement).</p></div>
  <h2>Prochains matchs</h2><div class="card" style="padding:0">${d.upcoming.map(matchRow).join('') || '<p class="muted" style="padding:14px">Aucun match à venir connu.</p>'}</div>
  <h2>10 derniers matchs</h2>
  <div class="card scroll"><table><tbody>${s.last.map(v => `<tr><td class="small muted">${dFr(v.date)}</td><td>${resPill(v.res)}</td><td>${v.home ? 'vs' : '@'} ${teamLink(v.opp)}</td><td class="n">${v.gf} - ${v.ga}</td><td class="small muted">${esc(v.comp)}</td></tr>`).join('')}</tbody></table></div>`;
  $app.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { location.hash = `#/equipe/${enc(name)}?scope=${b.dataset.s}`; });
}

const MT_TABS = [['prono', 'Prono'], ['stats', 'Stats'], ['minutes', 'Minutes'], ['compos', 'Compos'], ['h2h', 'Face-à-face']];
function oddsCell(o) { return o ? f1(o) : '–'; }

// Bloc « Contexte » : repos, charge du calendrier, match européen proche, enjeu au classement.
const cName = code => (COMPS.find(c => c.code === code) || {}).name || code;
function contextHtml(c) {
  if (!c) return '';
  const pts = n => `${Math.abs(n)} pt${Math.abs(n) > 1 ? 's' : ''}`;
  const one = x => {
    const r = x.rest, e = x.enjeu, w = t => `<td class="n ctxwarn">${t}</td>`, ok = t => `<td class="n">${t}</td>`;
    const lines = e ? [
      e.rank === 1 ? `en tête, ${e.gapFirst <= 0 ? pts(e.gapFirst) + ' d\'avance sur le 2e' : ''}` : `à ${pts(e.gapFirst)} du leader`,
      e.gapTop > 0 ? `à ${pts(e.gapTop)} des ${e.topKind} (${e.topPlaces} premiers)` : `dans les ${e.topKind} (${e.topPlaces} premiers), ${pts(e.gapTop)} d'avance`,
      e.gapRel >= 0 ? `${pts(e.gapRel)} d'avance sur la zone de relégation` : `dans la zone de relégation, à ${pts(e.gapRel)} du maintien`,
    ] : [];
    return `<div class="card"><b>${esc(x.team)}</b><table><tbody>
      <tr><td>Repos depuis le dernier match</td>${r.days == null ? ok('inconnu') : (r.tired ? w : ok)(`${r.days} jour${r.days > 1 ? 's' : ''}${r.tired ? ' (court)' : ''}`)}</tr>
      <tr><td>Matchs sur les 14 derniers jours</td>${(r.heavy ? w : ok)(r.n14 + (r.heavy ? ' (chargé)' : ''))}</tr>
      ${x.euro ? `<tr><td>Match européen dans les 4 jours</td>${w(`${esc(cName(x.euro.comp))}, dans ${x.euro.days} j`)}</tr>` : ''}
      ${e ? `<tr><td>Enjeu</td>${ok(`<span class="pill ${e.score === 2 ? 'v' : e.score === 0 ? 'n' : ''}">${esc(e.label)}</span>`)}</tr>
      <tr><td>${esc(e.compName)}</td>${ok(`${e.rank}<sup>e</sup> · ${e.pts} pts · ${e.rem} match${e.rem > 1 ? 's' : ''} restant${e.rem > 1 ? 's' : ''}`)}</tr>` : '<tr><td>Enjeu</td><td class="n muted">classement indisponible</td></tr>'}
    </tbody></table>${lines.length ? `<ul class="small muted" style="margin:6px 0 0;padding-left:18px">${lines.filter(Boolean).map(l => `<li>${l}</li>`).join('')}</ul>` : ''}</div>`;
  };
  return `<h2>Contexte</h2><div class="grid g2">${one(c.home)}${one(c.away)}</div>
    <p class="small muted">En orange : repos de 3 jours ou moins, 4 matchs ou plus en 14 jours, match européen dans les 4 jours. Repos = jours depuis le dernier match terminé de la base (championnats et coupes d'Europe ; les coupes nationales n'y figurent pas). Enjeu : classement à la date du match, règles de relégation / places européennes / montée approximatives (« plus rien à jouer » = impossible mathématiquement d'atteindre ou de perdre une place clé).</p>`;
}
async function pageMatch(id) {
  const d = await j(`/api/match?id=${enc(id)}`);
  const m = d.match, p = d.pred;
  const hs = d.homeStats, as = d.awayStats;
  let predHtml = '<div class="note">Données insuffisantes pour produire une prédiction.</div>';
  if (p) {
    const fair = k => f1(p.fair[k]);
    predHtml = `<div class="grid g3">
      <div class="card"><b>1N2</b>${help('proba')}<div style="margin:8px 0">${bar(p.p1, p.pX, p.p2, true)}<div class="small muted" style="margin-top:4px">${esc(m.home)} · nul · ${esc(m.away)}</div></div>
        <table><tbody><tr><td>${esc(m.home)} (1)</td><td class="n">${pc(p.p1, 1)}</td><td class="n muted xp">cote juste ${fair('1')}</td></tr>
        <tr><td>Nul (N)</td><td class="n">${pc(p.pX, 1)}</td><td class="n muted xp">${fair('N')}</td></tr>
        <tr><td>${esc(m.away)} (2)</td><td class="n">${pc(p.p2, 1)}</td><td class="n muted xp">${fair('2')}</td></tr></tbody></table></div>
      <div class="card"><b>Buts</b><table><tbody>
        <tr><td>Plus de 2,5${pbar(p.over25)}</td><td class="n">${pc(p.over25, 1)}</td><td class="n muted xp">${fair('O2.5')}</td></tr>
        <tr><td>Moins de 2,5${pbar(p.under25)}</td><td class="n">${pc(p.under25, 1)}</td><td class="n muted xp">${fair('U2.5')}</td></tr>
        <tr><td>Les deux marquent${pbar(p.btts)}</td><td class="n">${pc(p.btts, 1)}</td><td class="n muted xp">${fair('BTTS')}</td></tr>
        <tr><td>Une équipe ne marque pas${pbar(p.bttsNo)}</td><td class="n">${pc(p.bttsNo, 1)}</td><td class="n muted xp">${fair('NoBTTS')}</td></tr></tbody></table>
        <p class="small muted xp">Buts attendus (Poisson) : ${f1(p.lambdaH)} - ${f1(p.lambdaA)}</p></div>
      <div class="card"><b>Scores les plus probables</b><table><tbody>${p.topScores.map((s, i) => `<tr><td>${i === 0 ? '<b>' + s.score + '</b>' : s.score}</td><td class="n">${pc(s.p, 1)}</td><td class="n muted xp">${f1(1 / s.p, 1)}</td></tr>`).join('')}</tbody></table></div>
    </div><p class="small" style="margin:6px 0">Confiance dans l'analyse : ${starsHtml(d.conf)} <span class="muted">(qualité des données seule, sans les cotes)</span></p><p class="small muted xp">Méthode : ${esc(p.method)}. « Cote juste » ${help('cotejuste')} = 1 / probabilité du modèle (sans marge de bookmaker).</p>
    ${p.warnings.map(w => `<div class="note">${esc(w)}</div>`).join('')}`;
  }
  const verdictHtml = p ? `<div class="vcard"><span class="verdict">${esc(favorite(m, p).text)}</span>${starsHtml(d.conf)}${d.conf ? `<span class="muted small">Confiance ${confWord(d.conf)}</span>` : ''}</div>` : '';
  let valueHtml = '';
  if (d.value.length) {
    const best = Object.fromEntries(d.valueBest.map(v => [v.market, v]));
    valueHtml = `<h2>Cotes et marges (value bets) ${help('value')}</h2><div class="card scroll"><table><thead><tr><th>Marché</th><th class="n">Proba modèle</th><th class="n">Cote (moy.)</th><th class="n">Proba implicite ${help('margebook')}</th><th class="n">Marge ${help('marge')}</th><th class="n">Confiance</th><th class="n">Meilleure cote</th><th class="n" title="Kelly 1/4, plafonnée à 2 % de la bankroll active">Mise conseillée</th><th></th></tr></thead><tbody>
    ${d.value.map(v => `<tr><td>${esc(v.label)}</td><td class="n">${pc(v.p, 1)}</td><td class="n">${f1(v.odd)}</td><td class="n">${pc(v.implied, 1)}</td><td class="n ${v.edge >= 0.05 ? 'pos' : v.edge < 0 ? 'neg' : ''}">${v.edge >= 0 ? '+' : ''}${pc(v.edge, 1)}</td><td class="n">${starsHtml(v.conf)}</td><td class="n">${best[v.market] ? f1(best[v.market].odd) : '–'}</td><td class="n">${stakeCell(v)}</td>
      <td><button class="sm" data-add="${esc(v.market)}" data-odd="${v.odd}">+ pari</button> ${m.status === 'FINISHED' ? '' : comboBtn(m, v.market, `${m.home} - ${m.away} : ${v.label}`)}</td></tr>`).join('')}</tbody></table>
    ${savoir(`Une marge positive signifie seulement que le modèle estime une probabilité supérieure à celle des cotes, ce qui peut être une erreur de sa part. Les étoiles mesurent la solidité des données, pas la chance de gagner. Aucun gain garanti.${help('etoiles')}`)}
    <p class="small muted">Mise conseillée = bankroll active${d.bankroll ? ` (« ${esc(d.bankroll.name)} », ${money(d.bankroll.amount)})` : ''} x 1/4 de Kelly, plafonnée à 2 %, uniquement si la marge est positive.</p></div>`;
  } else if (m.status !== 'FINISHED') valueHtml = '<p class="small muted">Pas de cotes disponibles pour ce match (football-data.co.uk ne publie les cotes que pour la semaine à venir des grands championnats).</p>';

  const xpWrap = h => (h ? `<div class="xp">${h}</div>` : '');
  let ccHtml = '';
  if (m.status !== 'FINISHED') {
    const cc = d.cornersCards, ft = x => (x == null ? '–' : f1(x, 1));
    const lines = (st, name) => st && st.lines ? `<table><thead><tr><th>${name}</th><th class="n">Proba</th><th class="n">Cote juste</th></tr></thead><tbody>${st.lines.map(l => `<tr><td>+${String(l.line).replace('.', ',')}</td><td class="n">${pc(l.over, 0)}</td><td class="n muted">${f1(l.fairOver)}</td></tr><tr><td>-${String(l.line).replace('.', ',')}</td><td class="n">${pc(l.under, 0)}</td><td class="n muted">${f1(l.fairUnder)}</td></tr>`).join('')}</tbody></table>` : '';
    const blk = (st, name, unit) => st ? `<div class="card"><b>${name}</b><div class="kpi">${ft(st.total)}<small>${unit} attendus (${esc(m.home)} ${ft(st.home)} · ${esc(m.away)} ${ft(st.away)})</small></div>${lines(st, 'Ligne')}<p class="small muted">Base : ${st.nHome} matchs à domicile, ${st.nAway} à l'extérieur.</p></div>` : '';
    ccHtml = `<h2>Corners & cartons</h2>` + (cc ? `<div class="grid g3">${blk(cc.corners, 'Corners', 'corners')}${blk(cc.yellow, 'Cartons jaunes', 'cartons')}${cc.sot ? `<div class="card"><b>Tirs cadrés</b><div class="kpi">${ft(cc.sot.total)}<small>attendus (${esc(m.home)} ${ft(cc.sot.home)} · ${esc(m.away)} ${ft(cc.sot.away)})</small></div><p class="small muted">Base : ${cc.sot.nHome} / ${cc.sot.nAway} matchs.</p></div>` : ''}</div>
    <p class="small muted">Moyenne de chaque équipe pour / contre à domicile ou à l'extérieur (saison en cours, complétée par la précédente), puis loi de Poisson sur le total. Pas de cotes pour ces marchés : cote juste = 1 / probabilité. Indicatif.</p>` : '<p class="small muted">Données insuffisantes : il faut au moins 6 matchs avec statistiques pour chaque équipe (domicile / extérieur). Pas de corners ni de cartons pour cette compétition ou ces équipes.</p>');
  }

  let htHtml = '';
  const h = d.htPred;
  if (h) {
    const hf = k => f1(h.fair[k]);
    htHtml = `<h2>Mi-temps</h2><div class="grid g3">
      <div class="card"><b>1N2 à la mi-temps</b><div style="margin:8px 0">${bar(h.p1, h.pX, h.p2, true)}</div>
        <table><tbody><tr><td>${esc(m.home)} (1)</td><td class="n">${pc(h.p1, 1)}</td><td class="n muted">${hf('1')}</td></tr>
        <tr><td>Nul (N)</td><td class="n">${pc(h.pX, 1)}</td><td class="n muted">${hf('N')}</td></tr>
        <tr><td>${esc(m.away)} (2)</td><td class="n">${pc(h.p2, 1)}</td><td class="n muted">${hf('2')}</td></tr></tbody></table></div>
      <div class="card"><b>Buts à la mi-temps</b><table><tbody>
        <tr><td>Plus de 0,5 but MT</td><td class="n">${pc(h.over05, 1)}</td><td class="n muted">${hf('O0.5')}</td></tr>
        <tr><td>Aucun but MT</td><td class="n">${pc(h.under05, 1)}</td><td class="n muted">${hf('U0.5')}</td></tr>
        <tr><td>Plus de 1,5 but MT</td><td class="n">${pc(h.over15, 1)}</td><td class="n muted">${f1(1 / h.over15)}</td></tr></tbody></table></div>
      <div class="card"><b>Buts attendus MT</b><div class="kpi">${f1(h.lambdaH)} - ${f1(h.lambdaA)}<small>${esc(m.home)} - ${esc(m.away)}</small></div></div></div>
    <p class="small muted">Méthode : buts attendus MT = buts attendus du match x part des buts marqués en 1re mi-temps (domicile ${pc(h.shareH, 1)}, extérieur ${pc(h.shareA, 1)}), mesurée sur ${h.n} matchs ${h.scope === 'comp' ? 'de la compétition' : 'de toutes les compétitions (pas assez de données MT dans celle-ci)'}, puis loi de Poisson. Cotes justes = 1 / probabilité.</p>`;
  }
  valueHtml = xpWrap(valueHtml); ccHtml = xpWrap(ccHtml); htHtml = xpWrap(htHtml);
  const ls = d.leagueStats;
  const lsHtml = ls && ls.n ? `<h2>Statistiques de la compétition (saison ${esc(ls.season)}, ${ls.n} matchs)</h2><div class="card scroll"><table><thead><tr><th></th><th class="n">+0,5 but</th><th class="n">+1,5</th><th class="n">+2,5</th><th class="n">BTTS</th><th class="n">Buts / match</th><th class="n">1</th><th class="n">N</th><th class="n">2</th></tr></thead><tbody>
    <tr><td>Mi-temps ${ls.ht ? '(' + ls.nHT + ' matchs)' : ''}</td>${ls.ht ? `<td class="n">${pc(ls.ht.over05)}</td><td class="n">–</td><td class="n">–</td><td class="n">–</td><td class="n">${f1(ls.ht.avgGoals)}</td><td class="n">${pc(ls.ht.p1)}</td><td class="n">${pc(ls.ht.pX)}</td><td class="n">${pc(ls.ht.p2)}</td>` : '<td colspan="8" class="muted">pas de données mi-temps pour cette compétition</td>'}</tr>
    <tr><td>Match</td><td class="n">${pc(ls.ft.over05)}</td><td class="n">${pc(ls.ft.over15)}</td><td class="n">${pc(ls.ft.over25)}</td><td class="n">${pc(ls.ft.btts)}</td><td class="n">${f1(ls.ft.avgGoals)}</td><td class="n">${pc(ls.ft.p1)}</td><td class="n">${pc(ls.ft.pX)}</td><td class="n">${pc(ls.ft.p2)}</td></tr></tbody></table></div>` : '';

  const cmp = (label, a, b, fmt = f1) => `<tr><td class="n">${fmt(a)}</td><td style="text-align:center" class="muted">${label}</td><td class="n">${fmt(b)}</td></tr>`;
  const hh = hs.home, aa = as.away;
  const defTab = m.live ? 'stats' : 'prono';
  const eh = d.elo.home, ea = d.elo.away;
  const eloHtml = eh.internal != null || ea.internal != null ? `<p class="small muted xp">Elo interne : ${esc(m.home)} ${eh.internal ?? '–'} · ${esc(m.away)} ${ea.internal ?? '–'} (calculé sur l'historique, avantage domicile inclus ; comparable dans la même ligue seulement). Affiché à titre indicatif : il n'améliore pas les prévisions du modèle.</p>` : '';
  $app.innerHTML = `<h1 class="mhead"><span class="mt">${logo(m.home, 'xl')}<a href="#/equipe/${enc(m.home)}">${esc(m.home)}</a>${favStar('team', m.home)}</span> <span class="mvs">vs</span> <span class="mt">${logo(m.away, 'xl')}<a href="#/equipe/${enc(m.away)}">${esc(m.away)}</a>${favStar('team', m.away)}</span></h1>
  <p class="muted" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">${compLogo(m.comp, m.compName)} ${esc(m.compName)}${roundLbl(d.round)} · ${dFr(m.date)} ${esc(m.time || '')} ${m.status === 'FINISHED' ? '' : relBadge(d.rel)} ${m.status === 'FINISHED' ? `· <b class="score">Résultat : ${m.hg} - ${m.ag}</b>` : `<span data-live="${esc(m.id)}" data-big="1"></span>`}</p>
  ${m.status === 'FINISHED' ? '' : `<div data-live-ev="${esc(m.id)}" data-big="1" data-home="${esc(m.home)}" data-away="${esc(m.away)}"></div>`}
  <div class="tabs row mtabs" role="tablist">${MT_TABS.map(([k, l]) => `<button type="button" data-mt="${k}" class="${k === defTab ? 'on' : ''}${k === 'minutes' ? ' xp' : ''}">${l}</button>`).join('')}</div>
  <div class="mpanel" data-p="prono" ${defTab === 'prono' ? '' : 'hidden'}><div id="lu-warn"></div>${verdictHtml}${predHtml}${eloHtml}${contextHtml(d.context)}${ccHtml}${htHtml}${valueHtml}${d.odds ? '<div id="oddsprofile" class="xp"></div>' : ''}</div>
  <div class="mpanel" data-p="stats" ${defTab === 'stats' ? '' : 'hidden'}><div id="lstats"></div>${lsHtml}
  <h2>Comparaison des équipes</h2>
  <div class="card scroll"><table><thead><tr><th class="n">${esc(m.home)} (domicile)</th><th></th><th class="n">${esc(m.away)} (extérieur)</th></tr></thead><tbody>
    ${cmp('Elo ClubElo', eh.clubelo, ea.clubelo, x => (x == null ? '–' : Math.round(x))).replace('<tr>', '<tr class="xp">')}
    ${cmp('Elo interne', eh.internal, ea.internal, x => x ?? '–').replace('<tr>', '<tr class="xp">')}
    ${cmp('Matchs (dom./ext.)', hh.n, aa.n, x => x)}
    ${cmp('Buts marqués / match', hh.gf, aa.gf)}${cmp('Buts encaissés / match', hh.ga, aa.ga)}
    ${cmp('Over 2,5', hh.over25, aa.over25, pc)}${cmp('BTTS', hh.btts, aa.btts, pc)}
    ${cmp('Corners pour', hh.cornersFor, aa.cornersFor, x => f1(x, 1))}${cmp('Corners contre', hh.cornersAgainst, aa.cornersAgainst, x => f1(x, 1))}
    ${cmp('Cartons jaunes', hh.yellow, aa.yellow, x => f1(x, 1))}
    </tbody></table>
    <p class="small muted">Estimation : ${d.expected.corners != null ? f1(d.expected.corners, 1) + ' corners' : '– corners'}, ${d.expected.yellow != null ? f1(d.expected.yellow, 1) + ' cartons jaunes' : '– cartons'} au total (moyennes simples, indicatif).</p></div>
  <div class="grid g2"><div class="card"><b>Forme ${esc(m.home)}</b><div class="row" style="margin-top:6px">${hs.form.map(v => resPill(v.res)).join('')}</div></div>
  <div class="card"><b>Forme ${esc(m.away)}</b><div class="row" style="margin-top:6px">${as.form.map(v => resPill(v.res)).join('')}</div></div></div>
  </div>
  <div class="mpanel xp" data-p="minutes" ${defTab === 'minutes' ? '' : 'hidden'}><div id="minpanel">${minutesPanel(d.minutes, m)}</div></div>
  <div class="mpanel" data-p="compos" ${defTab === 'compos' ? '' : 'hidden'}>${savoir('Source ESPN (non officielle). Les compositions sont publiées environ 1 h avant le coup d\'envoi. Les absences ne sont affichées que si ESPN les publie, ce qui n\'est pas le cas pour les blessures et suspensions en football : le modèle ne connaît pas les absents.')}<div id="lineups" data-id="${esc(m.id)}"></div></div>
  <div class="mpanel" data-p="h2h" ${defTab === 'h2h' ? '' : 'hidden'}><h2>Face-à-face</h2>
  <div class="card">${d.h2h.length ? `<p class="small muted">${d.h2hSummary.n} match(s) dans les données chargées (2 saisons environ) : ${esc(m.home)} ${d.h2hSummary.home} V · ${d.h2hSummary.draw} N · ${esc(m.away)} ${d.h2hSummary.away} V</p><table><tbody>${d.h2h.map(x => `<tr><td class="small muted">${dFr(x.date)}</td><td>${tname(x.home)}</td><td class="n"><b>${x.hg} - ${x.ag}</b></td><td>${tname(x.away)}</td><td class="small muted">${esc(x.comp)}</td></tr>`).join('')}</tbody></table>` : '<span class="muted">Aucun face-à-face dans les données chargées.</span>'}</div></div>`;
  // Compos et stats du match : chargées à la demande (à l'ouverture de l'onglet Stats ou Compos).
  const openTab = k => {
    $app.querySelectorAll('[data-mt]').forEach(b => b.classList.toggle('on', b.dataset.mt === k));
    $app.querySelectorAll('.mpanel').forEach(x => { x.hidden = x.dataset.p !== k; });
    if (k === 'stats' || k === 'compos') { const lu = document.getElementById('lineups'); if (lu && !lu.dataset.loaded) loadLineups(m.id); }
  };
  $app.querySelectorAll('[data-mt]').forEach(b => b.onclick = () => openTab(b.dataset.mt));
  const minRedraw = () => { document.getElementById('minpanel').innerHTML = minutesPanel(d.minutes, m); wireMin(); };
  const wireMin = () => {
    $app.querySelectorAll('[data-ms]').forEach(b => b.onclick = () => { lsSet('df.minScope', b.dataset.ms); minRedraw(); });
    $app.querySelectorAll('[data-mw]').forEach(b => b.onclick = () => { lsSet('df.minWin', b.dataset.mw); minRedraw(); });
  };
  wireMin();
  $app.querySelector('.mtabs').insertAdjacentHTML('beforebegin', `<p class="row" style="margin:6px 0"><a href="#/comparer?a=${enc(m.home)}&b=${enc(m.away)}">Comparer la forme des deux équipes (graphiques)</a><span class="muted small">· ${favStar('comp', m.comp)} suivre ${esc(m.compName)}</span></p>`);
  openTab(defTab);
  if (m.status !== 'FINISHED') loadLineups(m.id); // avertissement « buteur pas titulaire » dans l'onglet Prono (cache serveur 10 min)
  if (d.odds) loadOddsProfile(m, { tol: '0.07', scope: 'comp' });
  $app.querySelectorAll('[data-add]').forEach(b => b.onclick = () => {
    // Saisie de la mise directement dans la ligne (prompt() est bloqué dans certains navigateurs).
    const box = document.createElement('span');
    box.className = 'row';
    box.style.gap = '4px';
    box.innerHTML = `<input type="number" min="0.01" step="0.01" value="10" style="width:70px" aria-label="Mise en euros"> € <button type="button">OK</button><button type="button">✕</button>`;
    const [inp, okB, noB] = box.querySelectorAll('input,button');
    b.replaceWith(box);
    inp.focus(); inp.select();
    noB.onclick = () => box.replaceWith(b);
    const send = () => {
      const stake = +inp.value;
      if (!(stake > 0)) return notify('Mise invalide');
      okB.disabled = true;
      placeBet({ label: `${m.home} - ${m.away}`, market: b.dataset.add, odd: +b.dataset.odd, stake, date: m.date, matchId: m.id }, box)
        .then(() => { box.textContent = `ajouté (${stake} €)`; notify('Pari ajouté'); })
        .catch(e => { okB.disabled = false; if (e.message !== 'annulé') notify(e.message); });
    };
    okB.onclick = send;
    inp.onkeydown = e => { if (e.key === 'Enter') send(); if (e.key === 'Escape') noB.onclick(); };
  });
}

// ---------- Profilage de cotes (page match) ----------
async function loadOddsProfile(m, opt) {
  const box = document.getElementById('oddsprofile');
  if (!box) return;
  let o;
  try { o = await j(`/api/oddsprofile?id=${enc(m.id)}&tol=${opt.tol}&scope=${opt.scope}`); } catch (e) { box.innerHTML = ''; return; }
  const sm = o.summary, lv = { faible: 'warn', moyen: '', bon: 'v' }[o.level];
  const names = { '1': esc(m.home) + ' (1)', N: 'Nul (N)', '2': esc(m.away) + ' (2)', 'O2.5': 'Plus de 2,5', 'U2.5': 'Moins de 2,5' };
  const rows = ['1', 'N', '2', 'O2.5', 'U2.5'].map(k => {
    const x = o.outcomes[k];
    if (!x) return `<tr><td>${names[k]}</td><td colspan="5" class="muted">cotes +/-2,5 indisponibles</td></tr>`;
    const ci = x.roiCi ? `<div class="small muted">IC 95 % : ${pc(x.roiCi[0])} à ${pc(x.roiCi[1])}</div>` : '';
    return `<tr><td>${names[k]}</td><td class="n">${pc(x.implied, 1)}</td><td class="n">${pc(x.freq, 1)}<div class="small muted">± ${pc(1.96 * x.freqSe, 1)}</div></td><td class="n ${x.gap >= 0 ? 'pos' : 'neg'}">${x.gap >= 0 ? '+' : ''}${pc(x.gap, 1)}</td><td class="n ${x.roi >= 0 ? 'pos' : 'neg'}">${x.roi >= 0 ? '+' : ''}${pc(x.roi, 1)}${ci}</td><td class="n">${x.n}</td></tr>`;
  }).join('');
  const sel = (id, vals, cur) => `<select id="${id}">${vals.map(v => `<option value="${v[0]}" ${String(v[0]) === String(cur) ? 'selected' : ''}>${v[1]}</option>`).join('')}</select>`;
  box.innerHTML = `<h2>Profilage de cotes</h2><div class="card">
    <div class="row" style="margin-bottom:8px"><span class="small muted">Matchs passés dont les cotes dom. et ext. sont à</span>
      ${sel('op-tol', [['0.04', '±4 %'], ['0.07', '±7 %'], ['0.10', '±10 %'], ['0.15', '±15 %']], opt.tol)}
      ${sel('op-scope', [['comp', 'même championnat'], ['all', 'tous les championnats']], opt.scope)}
      <span class="pill ${lv}">${o.n} match(s) : fiabilité ${o.level}</span></div>
    <p class="small muted">Cotes du match : ${f1(o.target.h)} / ${f1(o.target.d)} / ${f1(o.target.a)}.</p>
    ${o.widen ? `<div class="note">Moins de ${o.minSample} matchs comparables dans ce championnat. Élargir à tous les championnats donnerait ${o.widen.n} match(s) (le comportement des cotes peut différer d'une ligue à l'autre). <button class="sm" id="op-widen">Élargir</button></div>` : ''}
    ${o.n ? `<p class="small">Sur ces ${o.n} matchs : 1 ${pc(sm.p1)} · N ${pc(sm.pN)} · 2 ${pc(sm.p2)} | +1,5 ${pc(sm.over15)} · +2,5 ${pc(sm.over25)} · BTTS ${pc(sm.btts)} | ${f1(sm.avgGoals)} buts/match${sm.nHT ? ` | MT (${sm.nHT} matchs) : +0,5 ${pc(sm.ht05)} · 1 ${pc(sm.ht1)} · N ${pc(sm.htN)} · 2 ${pc(sm.ht2)}` : ''}</p>
    <div class="scroll"><table><thead><tr><th>Issue</th><th class="n">Proba implicite (sans marge)</th><th class="n">Fréquence réelle</th><th class="n">Écart</th><th class="n">ROI historique</th><th class="n">n</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="small muted">ROI historique = profit moyen par unité misée à chaque match de l'échantillon, à la cote moyenne de ce match. Un échantillon réduit donne un intervalle très large. Un ROI passé positif ne garantit rien pour le prochain match : outil d'analyse, aucun gain garanti.</p>
    <details><summary class="small">10 derniers matchs comparables</summary><div class="scroll"><table><thead><tr><th>Date</th><th>Match</th><th class="n">Cotes 1 / N / 2</th><th class="n">Score (MT)</th></tr></thead><tbody>${o.last.map(x => `<tr><td class="small muted">${dFr(x.date)}</td><td><a href="#/match/${enc(x.id)}">${esc(x.home)} - ${esc(x.away)}</a> <span class="small muted">${esc(x.comp)}</span></td><td class="n">${f1(x.odds.h)} / ${f1(x.odds.d)} / ${f1(x.odds.a)}</td><td class="n">${x.hg} - ${x.ag}${x.hthg != null ? ` <span class="muted">(${x.hthg}-${x.htag})</span>` : ''}</td></tr>`).join('')}</tbody></table></div></details>` : '<p class="muted">Aucun match comparable à cette tolérance.</p>'}</div>`;
  const again = o2 => loadOddsProfile(m, { ...opt, ...o2 });
  document.getElementById('op-tol').onchange = e => again({ tol: e.target.value });
  document.getElementById('op-scope').onchange = e => again({ scope: e.target.value });
  const w = document.getElementById('op-widen'); if (w) w.onclick = () => again({ scope: 'all' });
}

async function pageValue(p) {
  const min = p.get('min') || '0.05', max = p.get('max') || '0.30';
  const d = await j(`/api/value?min=${min}&max=${max}`);
  $app.innerHTML = `<h1>Value bets</h1>
  ${savoir(`Un écart entre le modèle et la cote peut être une simple erreur du modèle (blessures et compositions ne sont pas prises en compte). <b>Testés sur les saisons passées, ces value bets auraient perdu de l'argent</b> (voir <a href="#/fiabilite">Fiabilité du modèle</a>). Les étoiles mesurent la solidité des données, pas la chance de gagner. Aucun gain garanti.${help('etoiles')}`)}
  <div class="filters"><label class="small muted">Marge minimale</label><select id="mn">${['0.03', '0.05', '0.10', '0.15'].map(v => `<option value="${v}" ${v === min ? 'selected' : ''}>${v * 100} %</option>`).join('')}</select><label class="small muted">Marge maximale</label><select id="mx">${[['0.15', '15 %'], ['0.30', '30 %'], ['0', 'sans limite']].map(([v, l]) => `<option value="${v}" ${v === max ? 'selected' : ''}>${l}</option>`).join('')}</select><span class="muted small">${d.total} résultat(s), triés par étoiles puis par marge · mise conseillée sur la bankroll « ${esc(d.bankroll.name)} » (${money(d.bankroll.amount)}), Kelly 1/4 plafonné à 2 %</span></div>
  <div class="card scroll"><table><thead><tr><th>Date</th><th>Match</th><th>Marché</th><th class="n">Proba modèle</th><th class="n">Cote</th><th class="n">Cote juste</th><th class="n">Marge</th><th class="n">Confiance</th><th class="n" title="Kelly 1/4, plafonnée à 2 % de la bankroll active">Mise conseillée</th><th class="n" title="Profit moyen par unité misée sur des matchs passés aux cotes similaires (même championnat, ±7 %)">ROI historique (cotes similaires)</th><th></th></tr></thead><tbody>
  ${d.rows.map(r => `<tr><td class="small muted">${dFr(r.date)}</td><td><a href="#/match/${enc(r.id)}">${tname(r.home)}<br>${tname(r.away)}</a><div class="small muted">${esc(r.compName)}</div></td><td>${esc(r.label)}</td><td class="n">${pc(r.p, 1)}</td><td class="n">${f1(r.odd)}</td><td class="n">${f1(r.fair)}</td><td class="n pos">+${pc(r.edge, 1)}</td><td class="n">${starsHtml(r.conf)}</td><td class="n">${stakeCell(r)}</td><td class="n">${r.hist ? `<span class="${r.hist.roi >= 0 ? 'pos' : 'neg'}">${r.hist.roi >= 0 ? '+' : ''}${pc(r.hist.roi, 1)}</span><div class="small muted">n = ${r.hist.n}${r.hist.n < 30 ? ' (faible)' : ''}</div>` : '<span class="muted">–</span>'}</td><td>${comboBtn(r, r.market, `${r.home} - ${r.away} : ${r.label}`)}</td></tr>`).join('') || '<tr><td colspan="11" class="muted">Aucun écart à ce seuil (ou pas de cotes : mettez à jour les données).</td></tr>'}</tbody></table></div>`;
  const go = () => { location.hash = `#/value?min=${document.getElementById('mn').value}&max=${document.getElementById('mx').value}`; };
  document.getElementById('mn').onchange = go; document.getElementById('mx').onchange = go;
}

const MARKETS = [['1', 'Victoire domicile (1)'], ['N', 'Nul (N)'], ['2', 'Victoire extérieur (2)'], ['O2.5', 'Plus de 2,5'], ['U2.5', 'Moins de 2,5'], ['BTTS', 'Les deux marquent'], ['NoBTTS', 'Une équipe ne marque pas'], ['Autre', 'Autre']];
const eur = x => (x == null ? '–' : `${Number(x).toFixed(Number(x) % 1 ? 2 : 0).replace('.', ',')} €`);
const sgnPc = (x, d = 1) => (x == null ? '–' : `${x >= 0 ? '+' : ''}${pc(x, d)}`);
const JIS = 'Joueurs Info Service : 09 74 75 13 13 (gratuit, anonyme)';

// ---------- Limites de perte (jeu responsable) ----------
// Bandeau : perte nette du jour / de la semaine (lundi) contre les limites de la bankroll ; rouge si atteinte ou dépassée.
function limitBanner(d) {
  const ls = d && d.limitStatus;
  if (!ls || !ls.any) return '';
  const part = (name, x) => (x.limit == null ? '' : `<span>${name} : <b>${eur(x.loss)}</b> / limite ${eur(x.limit)}${x.pending ? ` <span class="muted">(+ ${eur(x.pending)} en cours)</span>` : ''}${x.exceeded ? ' · dépassée' : x.reached ? ' · atteinte' : ''}</span>`);
  const red = ls.day.reached || ls.week.reached;
  return `<div class="limitbar${red ? ' red' : ''}" role="${red ? 'alert' : 'status'}"><div class="row" style="gap:6px 18px">${part('Perte du jour', ls.day)}${part('Perte de la semaine', ls.week)}${ls.maxStake != null ? `<span>Mise max. par pari : <b>${eur(ls.maxStake)}</b></span>` : ''}</div>
    ${red ? `<div style="margin-top:4px"><b>Limite de perte atteinte.</b> Faites une pause : c'est votre décision, rien n'est bloqué.<div class="small">${JIS}</div></div>` : ''}</div>`;
}
// Avertissement visible avant un ajout qui dépasserait une limite ; confirmation en 2 clics (confirm() est bloqué dans certains navigateurs).
function askLimits(warnings, host) {
  return new Promise(res => {
    const box = document.createElement('div');
    box.className = 'limitwarn'; box.setAttribute('role', 'alert');
    box.innerHTML = `<b>Attention : limite de jeu responsable</b><ul>${warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul><div class="small">${JIS}</div>
      <div class="row" style="margin-top:6px"><button type="button" class="danger">Ajouter quand même</button><button type="button">Annuler</button></div>`;
    host.insertAdjacentElement('afterend', box);
    const [yes, no] = box.querySelectorAll('button');
    yes.onclick = () => { box.remove(); res(true); };
    no.onclick = () => { box.remove(); res(false); };
    box.scrollIntoView({ block: 'nearest' });
  });
}
// Ajout d'un pari avec contrôle des limites (jamais bloquant : l'utilisateur confirme).
async function placeBet(payload, host) {
  const c = await post('/api/bets/check', { bankrollId: payload.bankrollId, stake: payload.stake, date: payload.date });
  if (c.warnings.length && !(await askLimits(c.warnings, host))) throw new Error('annulé');
  return post('/api/bets', payload);
}

// Courbe de bankroll (SVG fait main) : points = fin de chaque pari terminé, ligne pointillée = capital de départ de la période.
function bankrollSvg(curve) {
  if (curve.length < 2) return '<p class="muted small">Pas assez de paris terminés pour tracer une courbe.</p>';
  const W = 640, H = 180, P = 10, v = curve.map(c => c.bankroll), lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const x = i => P + (i / (curve.length - 1)) * (W - 2 * P), y = b => H - P - ((b - lo) / span) * (H - 2 * P);
  const pts = curve.map((c, i) => `${x(i).toFixed(1)},${y(c.bankroll).toFixed(1)}`).join(' '), last = v[v.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Évolution de la bankroll" style="background:var(--card2);border-radius:8px">
    <line x1="${P}" x2="${W - P}" y1="${y(v[0]).toFixed(1)}" y2="${y(v[0]).toFixed(1)}" stroke="var(--mut)" stroke-dasharray="4 4"/>
    <polyline fill="none" stroke="${last >= v[0] ? 'var(--pos)' : 'var(--neg)'}" stroke-width="2" points="${pts}"/>
    <text x="${P + 4}" y="14" fill="var(--mut)" font-size="11">max ${hi.toFixed(0)} €</text><text x="${P + 4}" y="${H - 14}" fill="var(--mut)" font-size="11">min ${lo.toFixed(0)} €</text>
    <text x="${W - P - 4}" y="14" fill="var(--mut)" font-size="11" text-anchor="end">${dFr(curve[0].date)} → ${dFr(curve[curve.length - 1].date)} · ${curve.length - 1} paris</text></svg>`;
}
const clvTxt = (c, st) => (c != null ? `<span class="${c >= 0 ? 'pos' : 'neg'}">${sgnPc(c)}</span>` : st === 'pending' ? '<span class="pill warn" title="Cote de clôture pas encore publiée (les fichiers football-data arrivent quelques jours après le match)">en attente</span>' : '<span class="muted">–</span>');
function roiTable(title, rows, first) {
  return `<h3 class="small muted" style="margin:14px 0 6px">${title}</h3><div class="card scroll"><table><thead><tr><th>${first}</th><th class="n">Paris</th><th class="n">Mise</th><th class="n">Profit</th><th class="n">ROI</th><th class="n">Réussite</th><th class="n xp" title="Closing Line Value moyenne, pondérée par la mise">CLV moy.</th></tr></thead><tbody>
  ${rows.map(r => `<tr><td>${esc(r.label)}${r.small ? ' <span class="pill warn" title="Moins de 30 paris : le résultat peut s\'expliquer par la chance">échantillon trop petit</span>' : ''}</td><td class="n">${r.n}</td><td class="n">${money(r.staked)}</td><td class="n ${r.profit >= 0 ? 'pos' : 'neg'}">${money(r.profit)}</td><td class="n">${roiTxt(r.roi)}</td><td class="n">${pc(r.hit)}</td><td class="n xp">${r.clv != null ? `${clvTxt(r.clv)} <span class="small muted">(${r.clvN})</span>` : '<span class="muted">–</span>'}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Aucun pari terminé sur la période.</td></tr>'}</tbody></table></div>`;
}

async function pageParis() {
  if (ME.role === 'anon') return pageConnexion();
  const period = lsGet('df.parisPeriod', 'all');
  const d = await j(`/api/bets?period=${period}`);
  const s = d.stats, sel = d.bankrolls.find(b => b.id === d.selected), br = d.breakdown;
  const stLabel = { pending: 'En cours', won: 'Gagné', lost: 'Perdu', void: 'Remboursé' };
  $app.innerHTML = `<h1>Mes paris</h1>
  ${savoir(`Un suivi n'est pas un conseil : un échantillon de moins de 30 paris ne prouve rien (la chance domine). En moyenne, les value bets et les alertes ne battent pas la cote de clôture (voir <a href="#/fiabilite">Fiabilité du modèle</a>) : un écart peut être une simple erreur du modèle. 18+, fixez vos limites avant de jouer. Aucun gain garanti.`)}
  <div class="row" style="margin-bottom:10px">${d.bankrolls.map(b => `<button class="${b.id === d.active ? 'primary' : ''}" data-act="${esc(b.id)}" title="Choisir comme bankroll active">${esc(b.name)} · ${money(b.stats.bankroll)}</button>`).join('')}
    <button class="sm" id="bk-new">+ Nouvelle</button><button class="sm" id="bk-ren">Renommer</button><button class="sm" id="bk-del" ${d.bankrolls.length < 2 ? 'disabled' : ''}>Supprimer</button></div>
  <div id="bk-panel"></div>
  ${limitBanner(d)}
  <p class="small muted">Bankroll active : <b>${esc(d.bankrolls.find(b => b.id === d.active).name)}</b> (les nouveaux paris, y compris depuis la page d'un match, y sont ajoutés).${d.selected !== d.active ? ` Affichée : <b>${esc(sel.name)}</b>.` : ''}</p>
  <div class="grid g4">
    <div class="card kpi">${money(s.bankroll)}<small>Bankroll (départ ${money(s.bankroll0)})</small></div>
    <div class="card kpi ${s.profit >= 0 ? 'pos' : 'neg'}">${money(s.profit)}<small>Profit / perte</small></div>
    <div class="card kpi">${s.roi == null ? '–' : pc(s.roi, 1)}<small>ROI (sur paris terminés)</small></div>
    <div class="card kpi">${s.hitRate == null ? '–' : pc(s.hitRate)}<small>Taux de réussite (${s.won}/${s.settled})</small></div>
  </div>
  <div class="card xp"><div class="row" style="gap:6px 18px"><span><b>CLV moyenne</b>${help('clv')} (pondérée par la mise) : ${d.clv.avg == null ? '<b>–</b>' : `<b class="${d.clv.avg >= 0 ? 'pos' : 'neg'}">${sgnPc(d.clv.avg)}</b>`} <span class="muted small">sur ${d.clv.n} pari(s)${d.clv.pending ? `, ${d.clv.pending} en attente de la cote de clôture` : ''}</span></span></div>
    <p class="small muted" style="margin:6px 0 0">CLV (Closing Line Value) = cote prise / cote de clôture « juste » (marge du bookmaker retirée) - 1. Une CLV moyenne positive sur beaucoup de paris est le meilleur signe d'un parieur gagnant, plus fiable que le ROI à court terme (qui dépend beaucoup de la chance). Calculée pour les paris rattachés à un match (1, N, 2, +/-2,5) ; les cotes de clôture arrivent quelques jours après le match.</p></div>
  <h2>Ajouter un pari</h2>
  <div class="card"><div class="row small" style="margin-bottom:6px"><span class="muted">Rattacher à un match (facultatif, ±3 jours) :</span><input id="mf-q" placeholder="Équipe..." style="width:150px" aria-label="Rechercher une équipe"><input id="mf-d" type="date" aria-label="Date autour de laquelle chercher"><button type="button" class="sm" id="mf-go">Chercher</button><span id="mf-sel"></span></div>
  <div id="mf-res" class="row small" style="margin-bottom:8px;gap:4px"></div>
  <form id="bf" class="row">
    <input name="label" placeholder="Match (ex. Arsenal - Chelsea)" required maxlength="120" style="flex:2;min-width:180px">
    <select name="market">${MARKETS.map(m => `<option value="${m[0]}">${m[1]}</option>`).join('')}</select>
    <input name="odd" type="number" step="0.01" min="1.01" placeholder="Cote" required style="width:90px">
    <input name="stake" type="number" step="0.01" min="0.01" placeholder="Mise €" required style="width:100px">
    <button class="primary">Ajouter</button>
  </form></div>
  <div class="row small muted" style="margin-bottom:10px">Capital de départ : <input id="b0" type="number" min="0" step="1" value="${s.bankroll0}" style="width:100px"><button id="b0s" class="sm">Enregistrer</button> · disponible hors paris en cours : ${money(s.available)}</div>
  <details class="card"><summary><b>Limites de perte (jeu responsable)</b> <span class="small muted">facultatives, pour la bankroll « ${esc(sel.name)} »</span></summary>
    <div class="row" style="margin-top:8px"><label class="small">Perte max. par jour <input id="lm-day" type="number" min="0" step="1" value="${d.limits.day ?? ''}" style="width:90px"> €</label>
    <label class="small">Perte max. par semaine (lundi) <input id="lm-week" type="number" min="0" step="1" value="${d.limits.week ?? ''}" style="width:90px"> €</label>
    <label class="small">Mise max. par pari <input id="lm-max" type="number" min="0" step="1" value="${d.limits.maxStake ?? ''}" style="width:90px"> €</label><button id="lm-save" class="sm">Enregistrer</button></div>
    <p class="small muted" style="margin:6px 0 0">Vide ou 0 = pas de limite. Perte = paris terminés de la période (gains déduits), selon la date du pari. Un avertissement apparaît à l'ajout d'un pari qui ferait dépasser une limite ; vous gardez toujours le dernier mot. ${JIS}.</p></details>
  <div class="card scroll"><table><thead><tr><th>Date</th><th>Match</th><th>Marché</th><th class="n">Cote</th><th class="n">Mise</th><th class="n xp" title="Closing Line Value : cote prise contre cote de clôture sans marge">CLV${help('clv')}</th><th>Statut</th><th></th></tr></thead><tbody>
  ${d.bets.map(b => `<tr><td class="small muted">${dFr(b.date)}</td><td>${b.matchId ? `<a href="#/match/${enc(b.matchId)}">${esc(b.label)}</a>` : esc(b.label)}</td><td>${esc(b.market)}</td><td class="n">${f1(b.odd)}</td><td class="n">${money(b.stake)}</td><td class="n xp">${clvTxt(b.clv, b.clvState)}</td>
   <td><span class="pill ${b.status === 'won' ? 'v' : b.status === 'lost' ? 'd' : ''}">${stLabel[b.status]}</span></td>
   <td class="row">${b.status === 'pending' ? `<button class="sm" data-st="won" data-id="${b.id}">Gagné</button><button class="sm" data-st="lost" data-id="${b.id}">Perdu</button><button class="sm" data-st="void" data-id="${b.id}">Remboursé</button>` : `<button class="sm" data-st="pending" data-id="${b.id}">Rouvrir</button>`}<button class="sm" data-del="${b.id}">Suppr.</button></td></tr>`).join('') || '<tr><td colspan="8" class="muted">Aucun pari dans cette bankroll.</td></tr>'}</tbody></table></div>
  <h2>ROI détaillé</h2>
  <div class="row" style="margin-bottom:8px">${[['7', '7 jours'], ['30', '30 jours'], ['all', 'Tout']].map(([k, l]) => `<button class="sm ${k === br.period ? 'primary' : ''}" data-per="${k}">${l}</button>`).join('')}<span class="small muted">${br.total.n} pari(s) terminé(s) (gagnés / perdus ; remboursés et en cours exclus)</span></div>
  ${br.total.n < 30 ? `<div class="note">Échantillon trop petit (${br.total.n} pari(s), moins de 30) : le ROI ci-dessous dépend surtout de la chance et ne prouve rien.</div>` : ''}
  ${roiTable('Total', [br.total], 'Période')}
  <div class="card">${bankrollSvg(br.curve)}</div>
  <div class="xp">${roiTable('Par marché', br.byMarket, 'Marché')}${roiTable('Par championnat (paris rattachés à un match)', br.byComp, 'Championnat')}${roiTable('Par tranche de cote', br.byOdds, 'Cote')}${roiTable('Par jour de la semaine (date du pari)', br.byWeekday, 'Jour')}</div>
  <p class="small muted">Suivi local, stocké dans data/bets.json. Rien n'est envoyé nulle part.</p>`;
  const wrap = fn => e => fn(e).then(() => route()).catch(er => { if (er.message !== 'annulé') notify(er.message); });
  // Rattachement facultatif à un match : recherche simple parmi les matchs à ±3 jours.
  const form = document.getElementById('bf'), linked = {};
  document.getElementById('mf-d').value = new Date().toLocaleDateString('sv');
  const link = x => {
    Object.assign(linked, x ? { matchId: x.id, date: x.date } : { matchId: null, date: null });
    if (x) form.elements.label.value = `${x.home} - ${x.away}`;
    document.getElementById('mf-sel').innerHTML = x ? `<span class="pill v">rattaché : ${esc(x.home)} - ${esc(x.away)}</span> <button type="button" class="sm" id="mf-clr">Détacher</button>` : '';
    document.getElementById('mf-res').innerHTML = '';
    const c = document.getElementById('mf-clr'); if (c) c.onclick = () => link(null);
  };
  const search = async () => {
    try {
      const r = await j(`/api/matchfind?q=${enc(document.getElementById('mf-q').value)}&date=${enc(document.getElementById('mf-d').value)}`);
      const box = document.getElementById('mf-res');
      box.innerHTML = r.matches.map((x, i) => `<button type="button" class="sm" data-i="${i}">${dFr(x.date)} ${esc(x.time || '')} ${esc(x.home)} - ${esc(x.away)}</button>`).join('') || '<span class="muted">Aucun match trouvé.</span>';
      box.querySelectorAll('[data-i]').forEach(b => b.onclick = () => link(r.matches[+b.dataset.i]));
    } catch (e) { notify(e.message); }
  };
  document.getElementById('mf-go').onclick = search;
  document.getElementById('mf-q').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); search(); } };
  form.onsubmit = wrap(async e => { e.preventDefault(); const f = Object.fromEntries(new FormData(form)); await placeBet({ ...f, odd: +f.odd, stake: +f.stake, bankrollId: d.selected, ...(linked.matchId ? { matchId: linked.matchId, date: linked.date } : {}) }, form); });
  document.getElementById('lm-save').onclick = wrap(() => post('/api/bets/limits', { id: d.selected, day: document.getElementById('lm-day').value, week: document.getElementById('lm-week').value, maxStake: document.getElementById('lm-max').value }));
  $app.querySelectorAll('[data-per]').forEach(b => b.onclick = () => { lsSet('df.parisPeriod', b.dataset.per); route(); });
  document.getElementById('b0s').onclick = wrap(() => post('/api/bankroll', { id: d.selected, bankroll: +document.getElementById('b0').value }));
  $app.querySelectorAll('[data-act]').forEach(b => b.onclick = wrap(() => post('/api/bankrolls/active', { id: b.dataset.act })));
  // Création / renommage / suppression : formulaires dans la page (pas de prompt/confirm).
  const panel = document.getElementById('bk-panel');
  const open = (html, onOk) => {
    panel.innerHTML = `<div class="card row">${html}<button class="primary" id="pk-ok">OK</button><button id="pk-no">Annuler</button></div>`;
    document.getElementById('pk-no').onclick = () => { panel.innerHTML = ''; };
    document.getElementById('pk-ok').onclick = wrap(onOk);
    const i = panel.querySelector('input'); if (i) i.focus();
  };
  document.getElementById('bk-new').onclick = () => open('<input id="pk-name" placeholder="Nom" maxlength="40"><input id="pk-amt" type="number" min="0" step="1" value="100" style="width:100px" aria-label="Capital de départ">', () => post('/api/bankrolls', { name: document.getElementById('pk-name').value, bankroll0: +document.getElementById('pk-amt').value }));
  document.getElementById('bk-ren').onclick = () => open(`<input id="pk-name" maxlength="40" value="${esc(sel.name)}">`, () => post('/api/bankrolls/rename', { id: d.selected, name: document.getElementById('pk-name').value }));
  document.getElementById('bk-del').onclick = () => open(`<span>Supprimer la bankroll « ${esc(sel.name)} » et ses ${sel.count} pari(s) ? Action irréversible.</span>`, () => post('/api/bankrolls/delete', { id: d.selected }));
  $app.querySelectorAll('[data-st]').forEach(b => b.onclick = wrap(() => post('/api/bets/status', { id: b.dataset.id, status: b.dataset.st })));
  $app.querySelectorAll('[data-del]').forEach(b => b.onclick = wrap(async () => {
    // Double clic de confirmation (confirm() est bloqué dans certains navigateurs).
    if (!b.dataset.armed) { b.dataset.armed = '1'; b.dataset.txt = b.textContent; b.textContent = 'Confirmer ?'; setTimeout(() => { delete b.dataset.armed; b.textContent = b.dataset.txt; }, 3000); throw new Error('annulé'); }
    await post('/api/bets/delete', { id: b.dataset.del });
  }));
}

// ---------- Séries ----------
const VENUE_OPTS = [['all', 'Tous les matchs'], ['home', 'Domicile'], ['away', 'Extérieur']];
async function pageSeries(p) {
  const comp = p.get('comp') || '', min = Math.max(1, parseInt(p.get('min'), 10) || 3);
  const venue = VENUE_OPTS.some(v => v[0] === p.get('venue')) ? p.get('venue') : 'all';
  let d = await j(`/api/series?comp=${enc(comp)}&serie=${enc(p.get('serie') || '')}&venue=${venue}&min=${min}`);
  const group = (d.groups.some(g => g.id === p.get('group')) ? p.get('group') : d.group);
  if (group !== d.group && !(p.get('serie') && d.defs.find(x => x.id === p.get('serie') && x.group === group))) {
    const first = d.defs.find(x => x.group === group);
    d = await j(`/api/series?comp=${enc(comp)}&serie=${enc(first.id)}&venue=${venue}&min=${min}`);
  }
  const leagues = COMPS.filter(c => c.league).map(c => `<option value="${c.code}" ${comp === c.code ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const opt = (arr, cur) => arr.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const go = o => { const n = { comp, group, serie: d.serie, venue, min, ...o }; location.hash = '#/series?' + new URLSearchParams(Object.entries(n).filter(([, v]) => v)); };
  const baseTxt = d.base && d.base.pct != null ? `<b>${esc(d.label)}</b> : ${pc(d.base.pct)} des ${venue === 'all' ? 'matchs d\'équipe' : venue === 'home' ? 'matchs à domicile' : 'matchs à l\'extérieur'} en ${esc((COMPS.find(c => c.code === comp) || {}).name || comp)} (saison ${esc(d.base.season)}, ${d.base.n} cas).` : (comp ? 'Fréquence de base indisponible.' : 'Choisissez un championnat pour voir la fréquence de base du critère.');
  $app.innerHTML = `<h1>Séries</h1>
  <p class="muted small">Nombre de matchs de championnat consécutifs (les plus récents, saison en cours et précédente enchaînées) vérifiant le critère. ${d.current ? 'Séries « minutes » : saison en cours seulement, matchs dont les minutes de buts sont connues. ' : ''}Une série ne prédit pas la suite : une fin de série n'est pas plus probable qu'une continuation, elle décrit seulement le passé.</p>
  <div class="filters"><select id="fc"><option value="">Tous les championnats</option>${leagues}</select>
    <select id="fg" aria-label="Groupe">${opt(d.groups.map(g => [g.id, g.label]), group)}</select>
    <select id="fs" aria-label="Série">${opt(d.defs.filter(x => x.group === group).map(x => [x.id, x.label]), d.serie)}</select>
    <select id="fv" aria-label="Lieu">${opt(VENUE_OPTS, venue)}</select>
    <label class="small muted">Série minimale <select id="fm">${opt([1, 2, 3, 4, 5, 6, 8].map(x => [x, '≥ ' + x]), min)}</select></label>
    <span class="muted small">${d.total} équipe(s)</span></div>
  <div class="note">${baseTxt}</div>
  <div class="card scroll"><table><thead><tr><th>Équipe</th><th class="n">Série</th><th>Prochain match</th></tr></thead><tbody>
  ${d.rows.map(r => `<tr><td>${teamLink(r.team)}<div class="small muted">${esc((COMPS.find(c => c.code === r.comp) || {}).name || r.comp)} · ${r.n} matchs</div></td>
    <td class="n"><a href="#/equipe/${enc(r.team)}" style="color:${r.len >= 3 ? 'var(--acc)' : 'inherit'};font-weight:${r.len >= 3 ? 700 : 400}">${r.len}</a></td>
    <td class="small">${r.next ? `<a href="#/match/${enc(r.next.id)}">${r.next.home ? 'vs' : '@'} ${esc(r.next.opp)}</a> <span class="muted">${dFr(r.next.date)}</span>` : '<span class="muted">–</span>'}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Aucune équipe avec cette série.</td></tr>'}</tbody></table></div>`;
  document.getElementById('fc').onchange = e => go({ comp: e.target.value });
  document.getElementById('fg').onchange = e => go({ group: e.target.value, serie: (d.defs.find(x => x.group === e.target.value) || {}).id });
  document.getElementById('fs').onchange = e => go({ serie: e.target.value });
  document.getElementById('fv').onchange = e => go({ venue: e.target.value });
  document.getElementById('fm').onchange = e => go({ min: e.target.value });
}

// ---------- Minutes de buts ----------
const MIN_WINDOWS = { 15: ['for15', 'against15'], 10: ['for10', 'against10'] };
const MIN_COLS = [['for', 'Marqués'], ['against', 'Encaissés']];
async function pageMinutes(p) {
  const comp = p.get('comp') || 'E0', venue = VENUE_OPTS.some(v => v[0] === p.get('venue')) ? p.get('venue') : 'all';
  const win = p.get('win') === '10' ? '10' : '15', what = p.get('what') === 'against' ? 'against' : 'for';
  const d = await j(`/api/minutes?comp=${enc(comp)}&season=${enc(p.get('season') || '')}&venue=${venue}`);
  const leagues = COMPS.filter(c => c.league).map(c => `<option value="${c.code}" ${comp === c.code ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const opt = (arr, cur) => arr.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const labels = win === '10' ? d.labels10 : d.labels15, key = MIN_WINDOWS[win][what === 'for' ? 0 : 1];
  const sortIdx = p.get('sort') != null && p.get('sort') !== '' ? p.get('sort') : '';
  const val = (r, k) => (k === 'late' ? r.late : k === 'early' ? r.early15 : k === 'first' ? r.firstScored : k === 'avg' ? r.avgFirst : k === 'win' ? r.winFirst : r[key][+k]);
  let rows = d.rows.slice();
  if (sortIdx !== '') rows.sort((a, b) => (val(b, sortIdx) ?? -1) - (val(a, sortIdx) ?? -1));
  const go = o => { const n = { comp, season: d.season, venue, win, what, sort: sortIdx, ...o }; location.hash = '#/minutes?' + new URLSearchParams(Object.entries(n).filter(([, v]) => v !== '' && v != null)); };
  const L = d.league, cov = d.coverage;
  const lg = L ? (what === 'for' ? (venue === 'home' ? L['home' + win] : venue === 'away' ? L['away' + win] : L['all' + win]) : (venue === 'home' ? L['away' + win] : venue === 'away' ? L['home' + win] : L['all' + win])) : null;
  const th = (k, l) => `<th class="n"><a href="#" data-sort="${k}" style="color:${String(sortIdx) === String(k) ? 'var(--acc)' : 'inherit'}">${l}</a></th>`;
  const cell = (x, ref) => `<td class="n" ${x != null && ref != null && x - ref >= 0.05 ? 'style="color:var(--acc);font-weight:700"' : ''}>${pc(x)}</td>`;
  $app.innerHTML = `<h1>Minutes de buts</h1>
  <p class="muted small">Répartition des buts par tranche de temps (temps additionnel rattaché à la 45e ou à la 90e minute). Source : feuilles de match ESPN. Vert : au moins 5 points au-dessus de la moyenne du championnat (affichée sur la dernière ligne).</p>
  <div class="filters"><select id="mc">${leagues}</select>
    <select id="ms">${opt((d.seasonsAvailable.length ? d.seasonsAvailable : [d.season || '']).map(x => [x, x ? `20${x.slice(0, 2)}-${x.slice(2)}` : '–']), d.season)}</select>
    <select id="mv">${opt(VENUE_OPTS.map(([v, l]) => [v, v === 'all' ? 'Tous les matchs' : v === 'home' ? 'Équipe à domicile' : 'Équipe à l\'extérieur']), venue)}</select>
    <select id="mw">${opt([['15', 'Tranches de 15 min'], ['10', 'Tranches de 10 min']], win)}</select>
    <select id="mk">${opt(MIN_COLS.map(([v, l]) => [v, 'Buts ' + l.toLowerCase()]), what)}</select></div>
  <p class="small muted">${cov ? `Couverture : ${cov.linked} match(s) avec minutes sur ${cov.played} joués${cov.inconsistent ? `, ${cov.inconsistent} ignoré(s) pour incohérence avec le score` : ''}.` : ''}</p>
  <div class="card scroll"><table><thead><tr><th>Équipe</th><th class="n">Matchs</th>${labels.map((l, i) => th(i, l)).join('')}${th('late', 'But après 75e')}${th('early', 'But avant 15e')}${th('avg', '1er but (min)')}${th('first', 'Marque en 1er')}${th('win', 'Victoire si 1er')}</tr></thead><tbody>
  ${rows.map(r => `<tr><td>${teamLink(r.team)}</td><td class="n">${r.n}</td>${r[key].map(x => cell(x, null)).join('')}<td class="n">${pc(r.late)}</td><td class="n">${pc(r.early15)}</td><td class="n">${r.avgFirst == null ? '–' : f1(r.avgFirst, 0)}</td><td class="n">${pc(r.firstScored)}</td><td class="n">${pc(r.winFirst)}${r.nFirst ? `<span class="small muted"> (${r.nFirst})</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="12" class="muted">Aucune donnée de minutes pour cette saison.</td></tr>'}
  ${L && lg ? `<tr style="border-top:2px solid var(--line)"><td><b>Moyenne du championnat</b></td><td class="n">${L.n}</td>${lg.map(x => `<td class="n"><b>${pc(x)}</b></td>`).join('')}<td class="n"><b>${pc(L.late)}</b></td><td class="n"><b>${pc(L.early15)}</b></td><td class="n"><b>${L.avgFirst == null ? '–' : f1(L.avgFirst, 0)}</b></td><td class="n">–</td><td class="n">–</td></tr>` : ''}</tbody></table></div>`;
  document.getElementById('mc').onchange = e => go({ comp: e.target.value, season: '', sort: '' });
  document.getElementById('ms').onchange = e => go({ season: e.target.value });
  document.getElementById('mv').onchange = e => go({ venue: e.target.value });
  document.getElementById('mw').onchange = e => go({ win: e.target.value, sort: '' });
  document.getElementById('mk').onchange = e => go({ what: e.target.value });
  $app.querySelectorAll('[data-sort]').forEach(a => a.onclick = e => { e.preventDefault(); go({ sort: a.dataset.sort }); });
}

// Fiche match, onglet « Minutes » : barres par tranche pour chaque équipe (lieu du match, repli « tous matchs » si < 5 matchs).
function minutesPanel(mn, m) {
  if (!mn || !mn.home || !mn.away) return '<div class="note">Minutes de buts indisponibles pour ce match (championnat non suivi).</div>';
  const scope = lsGet('df.minScope') || 'cur', win = lsGet('df.minWin') === '10' ? '10' : '15';
  const labels = win === '10' ? mn.labels10 : mn.labels15, pcs = x => (x == null ? '–' : Math.round(x * 100) + '%');
  const bars = (arr, ref, color) => labels.map((l, i) => {
    const v = arr[i], r = ref ? ref[i] : null, w = v == null ? 0 : Math.min(100, v * 100 * (win === '10' ? 4 : 2.6));
    return `<div class="mb"><span class="small muted mbl">${l}</span><span class="mbt"><i style="width:${w}%;background:${color}"></i>${r != null ? `<u style="left:${Math.min(100, r * 100 * (win === '10' ? 4 : 2.6))}%" title="Moyenne du championnat : ${pcs(r)}"></u>` : ''}</span><span class="small mbv">${pcs(v)}</span></div>`;
  }).join('');
  const card = (team, role, t) => {
    const x = t[scope], u = x.used, ref = t.league[scope], isHome = role === 'home';
    const forRef = ref ? (x.fallback ? ref['all' + win] : ref[(isHome ? 'home' : 'away') + win]) : null, agRef = ref ? (x.fallback ? ref['all' + win] : ref[(isHome ? 'away' : 'home') + win]) : null;
    const note = u.n === 0 ? '<span class="pill warn">aucune donnée de minutes</span>' : `<span class="small muted">${u.n} match(s) ${x.fallback ? `(tous matchs : seulement ${x.nVenue} ${isHome ? 'à domicile' : 'à l\'extérieur'})` : isHome ? 'à domicile' : 'à l\'extérieur'}${u.n < 5 ? ' · échantillon faible' : ''}</span>`;
    const lgx = ref || {};
    return `<div class="card"><b>${tname(team, 'sm')}</b> ${note}
      <div class="grid g2" style="margin-top:8px"><div><div class="small" style="margin-bottom:4px">Buts marqués (${u.goalsFor})</div>${bars(u['for' + win], forRef, 'var(--acc)')}</div>
      <div><div class="small" style="margin-bottom:4px">Buts encaissés (${u.goalsAgainst})</div>${bars(u['against' + win], agRef, 'var(--bad)')}</div></div>
      <table style="margin-top:8px"><tbody>
        <tr><td>But après la 75e (match)</td><td class="n"><b>${pc(u.late)}</b></td><td class="n muted small">champ. ${pc(lgx.late)}</td></tr>
        <tr><td>But dans les 15 premières min</td><td class="n"><b>${pc(u.early15)}</b></td><td class="n muted small">champ. ${pc(lgx.early15)}</td></tr>
        <tr><td>Minute moyenne du 1er but</td><td class="n"><b>${u.avgFirst == null ? '–' : f1(u.avgFirst, 0) + 'e'}</b></td><td class="n muted small">champ. ${lgx.avgFirst == null ? '–' : f1(lgx.avgFirst, 0) + 'e'}</td></tr>
        <tr><td>Marque en premier</td><td class="n"><b>${pc(u.firstScored)}</b></td><td class="n muted small"></td></tr>
        <tr><td>Victoire quand elle marque en premier</td><td class="n"><b>${pc(u.winFirst)}</b></td><td class="n muted small">${u.nFirst ? 'sur ' + u.nFirst + ' match(s)' : ''}</td></tr></tbody></table></div>`;
  };
  const sc = [['cur', 'Saison ' + mn.seasons.cur], ['prev', 'Saison ' + mn.seasons.prev], ['both', 'Les deux']];
  return `<div class="row" style="margin-bottom:10px"><span class="tabs row">${sc.map(([k, l]) => `<button type="button" data-ms="${k}" class="${k === scope ? 'on' : ''}">${l}</button>`).join('')}</span>
    <span class="tabs row">${[['15', '15 min'], ['10', '10 min']].map(([k, l]) => `<button type="button" data-mw="${k}" class="${k === win ? 'on' : ''}">${l}</button>`).join('')}</span></div>
    <p class="small muted">Part des buts par tranche (temps additionnel rattaché à la 45e / 90e). Le trait fin sur chaque barre est la moyenne du championnat. Saison précédente : disponible après « Mettre à jour » (téléchargement unique).</p>
    <div class="grid g2">${card(m.home, 'home', mn.home)}${card(m.away, 'away', mn.away)}</div>`;
}

// ---------- Évènements ----------
const EVENT_OPTS = [['ht05', '+0,5 but à la mi-temps'], ['o15', '+1,5 but'], ['o25', '+2,5 buts'], ['btts', 'Les deux marquent']];
async function pageEvenements(p) {
  const ev = EVENT_OPTS.some(e => e[0] === p.get('event')) ? p.get('event') : 'ht05', comp = p.get('comp') || '', min = p.get('min') || '5';
  const d = await j(`/api/events?event=${ev}&comp=${enc(comp)}&min=${enc(min)}`);
  const opts = COMPS.map(c => `<option value="${c.code}" ${comp === c.code ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const go = o => { const n = { event: ev, comp, min, ...o }; location.hash = '#/evenements?' + new URLSearchParams(Object.entries(n).filter(([, v]) => v)); };
  $app.innerHTML = `<h1>Évènements</h1>
  <p class="muted small">Probabilité empirique = moyenne de la fréquence de l'évènement dans les matchs à domicile de l'équipe qui reçoit et dans les matchs à l'extérieur de l'autre équipe (saison en cours). La proba du modèle de Poisson est affichée à côté quand elle existe. Estimations, aucun gain garanti.</p>
  <div class="filters"><select id="fe">${EVENT_OPTS.map(e => `<option value="${e[0]}" ${e[0] === ev ? 'selected' : ''}>${e[1]}</option>`).join('')}</select>
    <select id="fc"><option value="">Toutes les compétitions</option>${opts}</select>
    <label class="small muted">Matchs min. par équipe <select id="fm">${['3', '5', '8', '10'].map(v => `<option ${v === min ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <span class="muted small">${d.total} match(s)</span></div>
  <div class="card scroll"><table><thead><tr><th>Date</th><th>Match</th><th class="n">Proba (${esc(d.label)})</th><th class="n">Matchs utilisés</th><th class="n">Modèle</th><th>Fiabilité</th></tr></thead><tbody>
  ${d.rows.map(r => `<tr><td class="small muted">${dFr(r.date)}${r.time ? '<br>' + esc(r.time) : ''}</td><td><a href="#/match/${enc(r.id)}">${esc(r.home)} - ${esc(r.away)}</a><div class="small muted">${esc(r.compName)}</div></td>
   <td class="n"><b>${pc(r.prob)}</b><div class="small muted">dom. ${pc(r.pHome)} · ext. ${pc(r.pAway)}</div></td><td class="n">${r.nHome} + ${r.nAway}</td><td class="n">${pc(r.model)}</td><td>${relBadge(r.rel)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Aucun match à venir avec assez de données.</td></tr>'}</tbody></table></div>`;
  document.getElementById('fe').onchange = e => go({ event: e.target.value });
  document.getElementById('fc').onchange = e => go({ comp: e.target.value });
  document.getElementById('fm').onchange = e => go({ min: e.target.value });
}

// ---------- Algorithmes ----------
const PCT_FIELDS = ['prob', 'edge', 'evprob', 'histroi'];
const OP_LABEL = { '>=': '≥', '<=': '≤', between: 'entre' };
let ALGO_META = null;
const algoMeta = async () => ALGO_META || (ALGO_META = await j('/api/algos/meta'));
const BET_MARKET = { '1': '1', N: 'N', '2': '2', 'O2.5': 'O2.5', 'U2.5': 'U2.5', BTTS: 'BTTS' };

function condText(c, meta) {
  const pct = PCT_FIELDS.includes(c.field), f = v => (pct ? pc(v) : String(v));
  const name = c.field === 'series' ? `Série ${c.side === 'away' ? 'extérieur' : 'domicile'}${c.venue === 'home' ? ' (à domicile)' : c.venue === 'away' ? ' (à l\'extérieur)' : ''} : ${meta.series[(meta.legacy || {})[c.serie] || c.serie]}` : meta.fields[c.field];
  return `${name} ${OP_LABEL[c.op]} ${c.op === 'between' ? f(c.a) + ' et ' + f(c.b) : f(c.a)}`;
}
function condValue(c) {
  if (c.value == null) return 'non calculable';
  if (PCT_FIELDS.includes(c.field)) return pc(c.value, 1);
  return f1(c.value, c.field === 'odd' || c.field === 'ppgGap' ? 2 : 0);
}
function curveSvg(curve) {
  if (curve.length < 2) return '<p class="muted small">Pas assez de paris pour tracer une courbe.</p>';
  const W = 640, H = 170, P = 8, vals = [0, ...curve.map(c => c.cum)], lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const x = i => P + (i / (curve.length - 1)) * (W - 2 * P), y = v => H - P - ((v - lo) / span) * (H - 2 * P);
  const pts = curve.map((c, i) => `${x(i).toFixed(1)},${y(c.cum).toFixed(1)}`).join(' ');
  const last = curve[curve.length - 1].cum;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Profit cumulé en unités" style="background:var(--card2);border-radius:8px">
    <line x1="${P}" x2="${W - P}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="var(--mut)" stroke-dasharray="4 4"/>
    <polyline fill="none" stroke="${last >= 0 ? 'var(--pos)' : 'var(--neg)'}" stroke-width="2" points="${pts}"/>
    <text x="${P + 4}" y="14" fill="var(--mut)" font-size="11">max ${hi.toFixed(1)} u</text><text x="${P + 4}" y="${H - 12}" fill="var(--mut)" font-size="11">min ${lo.toFixed(1)} u</text></svg>`;
}
const roiTxt = (r, d = 1) => (r == null ? '–' : `<span class="${r >= 0 ? 'pos' : 'neg'}">${r >= 0 ? '+' : ''}${pc(r, d)}</span>`);

async function pageAlgos() {
  const [d, meta] = await Promise.all([j('/api/algos'), algoMeta()]);
  $app.innerHTML = `<h1>Algorithmes</h1>
  ${savoir(`Le test sur le passé rejoue la règle avec les seules données antérieures à chaque match ; résultats passés ≠ résultats futurs. Aucun gain garanti.`)}
  <div class="row owner-only" style="margin-bottom:10px"><a href="#/algorithmes/new"><button class="primary">+ Nouvel algorithme</button></a></div>
  <div class="card scroll"><table><thead><tr><th>Nom</th><th>Marché</th><th>État</th><th class="n">Matchs à venir</th><th class="n">ROI backtest</th><th class="n">ROI suivi</th></tr></thead><tbody>
  ${d.algos.map(a => `<tr><td><a href="#/algorithmes/${a.id}">${esc(a.name)}</a>${a.example ? ' <span class="pill">exemple</span>' : ''}</td><td>${esc(meta.markets[a.market])}</td>
    <td><button class="sm owner-only ${a.active ? 'primary' : ''}" data-tg="${a.id}" data-on="${a.active ? 1 : 0}">${a.active ? 'Actif' : 'Inactif'}</button></td>
    <td class="n">${a.upcoming}</td><td class="n">${a.backtest.hasOdds ? roiTxt(a.backtest.roi) : '<span class="muted">n/a</span>'}<div class="small muted">${a.backtest.n} paris${a.backtest.hasOdds ? '' : ' · réussite ' + pc(a.backtest.hitRate)}</div></td>
    <td class="n">${roiTxt(a.tracking.roi)}<div class="small muted">${a.tracking.settled} réglés · ${a.tracking.pending} en cours</div></td></tr>`).join('') || '<tr><td colspan="6" class="muted">Aucun algorithme.</td></tr>'}</tbody></table></div>`;
  $app.querySelectorAll('[data-tg]').forEach(b => b.onclick = () => post(`/api/algos/${b.dataset.tg}/active`, { active: b.dataset.on !== '1' }).then(() => route()).catch(e => notify(e.message)));
}

async function pageAlgoForm(id) {
  const meta = await algoMeta();
  let a = { name: '', market: '1', comps: [], reliable: true, active: false, conditions: [] };
  if (id !== 'new') a = (await j(`/api/algos/${id}`)).algo;
  const st = { conds: a.conditions.map(c => ({ ...c, serie: c.serie ? (meta.legacy || {})[c.serie] || c.serie : c.serie, a: PCT_FIELDS.includes(c.field) ? c.a * 100 : c.a, b: c.b == null ? '' : PCT_FIELDS.includes(c.field) ? c.b * 100 : c.b })) };
  const sel = (cls, opts, cur) => `<select class="${cls}">${opts.map(o => `<option value="${esc(o[0])}" ${o[0] === cur ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select>`;
  $app.innerHTML = `<h1>${id === 'new' ? 'Nouvel algorithme' : 'Modifier : ' + esc(a.name)}</h1>
  <div class="card"><div class="row" style="margin-bottom:10px"><input id="af-name" placeholder="Nom" maxlength="60" value="${esc(a.name)}" style="flex:1;min-width:200px">
    <select id="af-market">${Object.entries(meta.markets).map(([k, v]) => `<option value="${esc(k)}" ${k === a.market ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div>
    <div class="small muted">Championnats (aucun coché = tous)</div><div class="row" style="margin:6px 0 10px">${meta.comps.map(c => `<label class="small"><input type="checkbox" class="af-comp" value="${c.code}" ${a.comps.includes(c.code) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}</div>
    <label class="small"><input type="checkbox" id="af-rel" ${a.reliable ? 'checked' : ''}> Fiabilité obligatoire (au moins 10 matchs analysés pour chaque équipe)</label>
    <label class="small" style="margin-left:14px"><input type="checkbox" id="af-act" ${a.active ? 'checked' : ''}> Actif (suivi des correspondances)</label>
    <h2>Conditions (toutes doivent être vraies)</h2><div id="af-conds"></div>
    <div class="row" style="margin-top:8px"><button class="sm" id="af-add">+ Condition</button></div>
    <p class="small muted">Les pourcentages se saisissent en % (ex. 55 pour 55 %). Une condition non calculable (pas de cote, pas assez de matchs) exclut le match.</p>
    <div class="row"><button class="primary" id="af-save">Enregistrer</button><a href="#/algorithmes${id === 'new' ? '' : '/' + id}"><button>Annuler</button></a></div></div>`;
  const draw = () => {
    document.getElementById('af-conds').innerHTML = st.conds.map((c, i) => `<div class="row" data-i="${i}" style="margin-bottom:6px">
      ${sel('cf', Object.entries(meta.fields), c.field)}
      ${c.field === 'series' ? sel('cs', [['home', 'domicile'], ['away', 'extérieur']], c.side || 'home') + sel('cr', Object.entries(meta.series), c.serie || 'o25') + sel('cv', [['all', 'tous matchs'], ['home', 'à domicile'], ['away', 'à l\'extérieur']], c.venue || 'all') : ''}
      ${sel('co', meta.ops.map(o => [o, OP_LABEL[o]]), c.op)}
      <input class="ca" type="number" step="any" value="${esc(c.a)}" style="width:90px" aria-label="Valeur">${c.op === 'between' ? `<span class="small muted">et</span><input class="cb" type="number" step="any" value="${esc(c.b)}" style="width:90px" aria-label="Valeur max">` : ''}
      <span class="small muted">${PCT_FIELDS.includes(c.field) ? '%' : ''}</span><button class="sm" data-rm="${i}">Retirer</button></div>`).join('') || '<span class="muted small">Aucune condition : toutes les rencontres du marché correspondraient.</span>';
    document.querySelectorAll('#af-conds [data-i]').forEach(row => {
      const c = st.conds[+row.dataset.i], g = k => row.querySelector(k);
      g('.cf').onchange = e => { c.field = e.target.value; if (c.field === 'series') { c.serie = c.serie || 'o25'; c.side = c.side || 'home'; c.venue = c.venue || 'all'; } draw(); };
      if (g('.cs')) g('.cs').onchange = e => { c.side = e.target.value; }; if (g('.cr')) g('.cr').onchange = e => { c.serie = e.target.value; }; if (g('.cv')) g('.cv').onchange = e => { c.venue = e.target.value; };
      g('.co').onchange = e => { c.op = e.target.value; draw(); };
      g('.ca').oninput = e => { c.a = e.target.value; }; if (g('.cb')) g('.cb').oninput = e => { c.b = e.target.value; };
      g('[data-rm]').onclick = () => { st.conds.splice(+row.dataset.i, 1); draw(); };
    });
  };
  draw();
  document.getElementById('af-add').onclick = () => { st.conds.push({ field: 'prob', op: '>=', a: 55, b: '' }); draw(); };
  document.getElementById('af-save').onclick = async () => {
    const conditions = st.conds.map(c => { const k = PCT_FIELDS.includes(c.field) ? 0.01 : 1, o = { field: c.field, op: c.op, a: +c.a * k }; if (c.op === 'between') o.b = +c.b * k; if (c.field === 'series') { o.serie = c.serie; o.side = c.side; o.venue = c.venue || 'all'; } return o; });
    const body = { id: id === 'new' ? undefined : id, name: document.getElementById('af-name').value, market: document.getElementById('af-market').value,
      comps: [...document.querySelectorAll('.af-comp:checked')].map(x => x.value), reliable: document.getElementById('af-rel').checked, active: document.getElementById('af-act').checked, conditions };
    try { const r = await post('/api/algos', body); location.hash = `#/algorithmes/${r.algo.id}`; } catch (e) { notify(e.message); }
  };
}

async function pageAlgo(id, p) {
  const tab = ['matches', 'backtest', 'tracking'].includes(p.get('tab')) ? p.get('tab') : 'matches';
  const meta = await algoMeta();
  const d = await j(`/api/algos/${id}/${tab}`), a = d.algo;
  const tabs = [['matches', 'Correspondances'], ['backtest', 'Backtest'], ['tracking', 'Suivi']];
  let body = '';
  if (tab === 'matches') {
    body = `<div class="card scroll"><table><thead><tr><th>Date</th><th>Match</th><th class="n">Cote</th><th class="n">Proba</th><th class="n">Cote juste</th><th class="n">Marge</th><th>Conditions</th><th></th></tr></thead><tbody>
    ${d.rows.map(r => `<tr><td class="small muted">${dFr(r.date)}${r.time ? '<br>' + esc(r.time) : ''}</td><td><a href="#/match/${enc(r.id)}">${esc(r.home)} - ${esc(r.away)}</a><div class="small muted">${esc(r.compName)} ${relBadge({ ok: r.reliable, nHome: r.reliableN, nAway: r.reliableN })}</div></td>
      <td class="n">${r.odd ? f1(r.odd) : '–'}</td><td class="n">${pc(r.prob, 1)}</td><td class="n">${f1(r.fair)}</td><td class="n">${r.edge == null ? '–' : (r.edge >= 0 ? '+' : '') + pc(r.edge, 1)}</td>
      <td class="small">${r.values.map(c => `${esc(condText(c, meta))} : <b>${esc(condValue(c))}</b>`).join('<br>') || '<span class="muted">aucune</span>'}</td>
      <td><button class="sm" data-bet="${esc(r.id)}">+ pari</button></td></tr>`).join('') || '<tr><td colspan="8" class="muted">Aucun match à venir ne correspond.</td></tr>'}</tbody></table></div>
    <p class="small muted">${a.active ? 'Algorithme actif : chaque correspondance est enregistrée dans l\'onglet Suivi.' : 'Algorithme inactif : activez-le pour enregistrer les correspondances dans le suivi.'}${a.market === 'O1.5' || a.market === 'BTTS' || a.market === 'HT05' ? ' Pas de cote bookmaker chargée pour ce marché : saisissez la cote en plaçant le pari.' : ''}</p>`;
  } else if (tab === 'backtest') {
    body = `${savoir(`Résultats passés ≠ résultats futurs. Chaque match passé est rejoué avec les seules données des jours précédents (au moins ${d.minPrior} matchs du championnat requis), cotes moyennes historiques, mise fixe de 1 unité.`)}
    <div class="grid g4"><div class="card kpi">${d.n}<small>Paris (sur ${d.considered} matchs examinés)</small></div><div class="card kpi">${d.won} · ${d.hitRate == null ? '–' : pc(d.hitRate, 1)}<small>Gagnés · taux de réussite</small></div>
    ${d.hasOdds ? `<div class="card kpi">${d.profit >= 0 ? '+' : ''}${f1(d.profit, 1)} u<small>Profit à mise fixe 1 u</small></div><div class="card kpi">${roiTxt(d.roi)}<small>ROI${d.roiCi ? ' · IC 95 % : ' + pc(d.roiCi[0]) + ' à ' + pc(d.roiCi[1]) : ''}</small></div>
    <div class="card kpi">${f1(d.maxDrawdown, 1)} u<small>Drawdown maximum</small></div>` : `<div class="card kpi">${pc(d.avgProb, 1)}<small>Proba moyenne du modèle (à comparer à la réussite)</small></div><div class="card" style="grid-column:span 2"><span class="small muted">Pas de cotes historiques pour ce marché : profit et ROI indisponibles.</span></div>`}</div>
    ${d.n < 30 ? '<div class="note">Moins de 30 paris : résultats très peu fiables.</div>' : ''}
    ${d.hasOdds ? '<h2>Profit cumulé (unités)</h2>' + curveSvg(d.curve) : ''}
    <h2>Par championnat</h2>${aggTable(d.byComp, d.hasOdds, k => esc((COMPS.find(c => c.code === k) || {}).name || k))}
    <h2>Par mois</h2>${aggTable(d.byMonth, d.hasOdds, esc)}
    <h2>Derniers paris${d.n > d.bets.length ? ` (${d.bets.length} sur ${d.n})` : ''}</h2><div class="card scroll"><table><thead><tr><th>Date</th><th>Match</th><th class="n">Cote</th><th class="n">Proba</th><th class="n">Score</th><th>Résultat</th></tr></thead><tbody>
    ${d.bets.map(b => `<tr><td class="small muted">${dFr(b.date)}</td><td>${esc(b.home)} - ${esc(b.away)} <span class="small muted">${esc(b.comp)}</span></td><td class="n">${b.odd ? f1(b.odd) : '–'}</td><td class="n">${pc(b.prob, 1)}</td><td class="n">${b.hg}-${b.ag}</td><td><span class="pill ${b.win ? 'v' : 'd'}">${b.win ? 'gagné' : 'perdu'}</span></td></tr>`).join('')}</tbody></table></div>`;
  } else {
    const s = d.stats;
    body = `${savoir(`Suivi réel : correspondances enregistrées au moment de leur détection (cote et proba figées), réglées à la mise à jour des données. Distinct du test sur le passé. Résultats passés ≠ résultats futurs.`)}
    <div class="grid g4"><div class="card kpi">${s.total}<small>Enregistrés (${s.pending} en cours, ${s.void} remboursés)</small></div><div class="card kpi">${s.won}/${s.settled}<small>Gagnés / réglés · ${s.hitRate == null ? '–' : pc(s.hitRate)}</small></div>
    <div class="card kpi">${s.profit == null ? '–' : (s.profit >= 0 ? '+' : '') + f1(s.profit, 1) + ' u'}<small>Profit à mise fixe 1 u (${s.nOdds} avec cote)</small></div><div class="card kpi">${roiTxt(s.roi)}<small>ROI${s.roiCi ? ' · IC 95 % : ' + pc(s.roiCi[0]) + ' à ' + pc(s.roiCi[1]) : ''}</small></div></div>
    <div class="card scroll"><table><thead><tr><th>Détecté</th><th>Match</th><th class="n">Cote</th><th class="n">Proba</th><th>Statut</th></tr></thead><tbody>
    ${d.entries.map(t => `<tr><td class="small muted">${new Date(t.detectedAt).toLocaleDateString('fr-FR')}</td><td><a href="#/match/${enc(t.matchId)}">${esc(t.home)} - ${esc(t.away)}</a> <span class="small muted">${dFr(t.date)}${t.score ? ' · ' + esc(t.score) : ''}</span></td><td class="n">${t.odd ? f1(t.odd) : '–'}</td><td class="n">${pc(t.prob, 1)}</td>
      <td><span class="pill ${t.status === 'won' ? 'v' : t.status === 'lost' ? 'd' : ''}">${{ pending: 'en cours', won: 'gagné', lost: 'perdu', void: 'remboursé' }[t.status]}</span></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Rien d\'enregistré pour le moment (activez l\'algorithme).</td></tr>'}</tbody></table></div>`;
  }
  $app.innerHTML = `<h1>${esc(a.name)} <span class="pill">${esc(meta.markets[a.market])}</span> <span class="pill ${a.active ? 'v' : ''}">${a.active ? 'actif' : 'inactif'}</span></h1>
  <p class="small muted">${a.conditions.map(c => esc(condText(c, meta))).join(' ET ') || 'Aucune condition'}${a.reliable ? ' ET fiabilité (≥10 matchs)' : ''} · ${a.comps.length ? a.comps.map(esc).join(', ') : 'tous les championnats'}</p>
  <div class="row" style="margin-bottom:12px"><span class="tabs row">${tabs.map(t => `<button data-tab="${t[0]}" class="${t[0] === tab ? 'on' : ''}">${t[1]}</button>`).join('')}</span>
    <button class="sm owner-only" id="al-act">${a.active ? 'Désactiver' : 'Activer'}</button><a class="owner-only" href="#/algorithmes/${id}/edit"><button class="sm">Modifier</button></a><button class="sm owner-only" id="al-del">Supprimer</button><span id="al-conf"></span></div>
  ${body}`;
  $app.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { location.hash = `#/algorithmes/${id}?tab=${b.dataset.tab}`; });
  document.getElementById('al-act').onclick = () => post(`/api/algos/${id}/active`, { active: !a.active }).then(() => route()).catch(e => notify(e.message));
  document.getElementById('al-del').onclick = () => { // confirmation dans la page
    document.getElementById('al-conf').innerHTML = ` <span class="small">Supprimer « ${esc(a.name)} » et son suivi ?</span> <button class="sm primary" id="al-yes">Oui, supprimer</button> <button class="sm" id="al-no">Non</button>`;
    document.getElementById('al-no').onclick = () => { document.getElementById('al-conf').innerHTML = ''; };
    document.getElementById('al-yes').onclick = () => post(`/api/algos/${id}/delete`).then(() => { location.hash = '#/algorithmes'; }).catch(e => notify(e.message));
  };
  $app.querySelectorAll('[data-bet]').forEach(b => b.onclick = () => {
    const r = d.rows.find(x => x.id === b.dataset.bet), box = document.createElement('span');
    box.className = 'row'; box.style.gap = '4px';
    box.innerHTML = `<input type="number" min="1.01" step="0.01" value="${r.odd ? r.odd : ''}" placeholder="cote" style="width:70px" aria-label="Cote"><input type="number" min="0.01" step="0.01" value="10" style="width:70px" aria-label="Mise en euros"> € <button type="button">OK</button><button type="button">✕</button>`;
    const [oi, si, okB, noB] = box.querySelectorAll('input,button');
    b.replaceWith(box); si.focus();
    noB.onclick = () => box.replaceWith(b);
    okB.onclick = () => {
      okB.disabled = true;
      const label = `${r.home} - ${r.away}` + (BET_MARKET[a.market] ? '' : ` (${meta.markets[a.market]})`);
      placeBet({ label, market: BET_MARKET[a.market] || 'Autre', odd: +oi.value, stake: +si.value, date: r.date, matchId: r.id }, box)
        .then(() => { box.textContent = 'ajouté à la bankroll active'; notify('Pari ajouté'); }).catch(e => { okB.disabled = false; if (e.message !== 'annulé') notify(e.message); });
    };
  });
}
function aggTable(rows, hasOdds, label) {
  return `<div class="card scroll"><table><thead><tr><th></th><th class="n">Paris</th><th class="n">Gagnés</th><th class="n">Réussite</th>${hasOdds ? '<th class="n">Profit (u)</th><th class="n">ROI</th>' : ''}</tr></thead><tbody>
  ${rows.map(r => `<tr><td>${label(r.key)}</td><td class="n">${r.n}</td><td class="n">${r.won}</td><td class="n">${pc(r.hitRate)}</td>${hasOdds ? `<td class="n">${r.profit >= 0 ? '+' : ''}${f1(r.profit, 1)}</td><td class="n">${roiTxt(r.roi)}</td>` : ''}</tr>`).join('') || '<tr><td class="muted">Aucun pari.</td></tr>'}</tbody></table></div>`;
}

let pollTimer = null;
async function pageDonnees() {
  const d = await j('/api/status');
  const m = d.meta;
  const rep = m ? m.report : [];
  $app.innerHTML = `<h1>Données</h1>
  <div class="card row"><button class="primary owner-only" id="upd" ${d.updating ? 'disabled' : ''}>${d.updating ? 'Mise à jour…' : 'Mettre à jour les données'}</button>
    <span class="muted small">${m ? 'Dernière mise à jour : ' + new Date(m.updatedAt).toLocaleString('fr-FR') : 'Jamais mis à jour'} · ${d.total} matchs · ${d.eloClubs} clubs Elo · clé football-data.org : ${d.hasKey ? 'présente' : 'absente (optionnelle)'}</span></div>
  <p class="small muted">Mise à jour automatique au démarrage si les données ont plus de 3 h, puis toutes les 3 h tant que l'appli tourne.</p>
  ${d.unknownNames && d.unknownNames.length ? `<div class="note"><b>Clubs non reconnus (${d.unknownNames.length})</b> : leurs matchs ESPN sont ignorés pour ne pas créer de doublon : ${esc(d.unknownNames.join(', '))}. À ajouter dans lib/aliases.js.</div>` : ''}
  ${d.log.length ? `<pre class="log">${esc(d.log.join('\n'))}</pre>` : ''}
  <h2>Compétitions</h2><div class="card scroll"><table><thead><tr><th>Compétition</th><th>Pays</th><th class="n">Joués</th><th class="n">À venir</th></tr></thead><tbody>
  ${d.comps.map(c => `<tr><td>${esc(c.name)}</td><td>${esc(c.country)}</td><td class="n">${c.finished}</td><td class="n">${c.upcoming}</td></tr>`).join('')}</tbody></table></div>
  <div class="note">Europa League, Conference League, calendrier de la Ligue des champions et calendrier des championnats au-delà d'une semaine : source ESPN (API publique non officielle, sans clé), susceptible de changer ou de disparaître. Estimations via Elo et stats nationales des clubs.</div>
  ${rep.length ? `<h2>Rapport de la dernière mise à jour</h2><div class="card scroll"><table><tbody>${rep.filter(r => r.state !== 'frais').map(r => `<tr><td>${esc(r.source)}</td><td>${esc(r.item)}</td><td><span class="pill ${r.state === 'echec' ? 'd' : 'warn'}">${esc(r.state)}</span></td><td class="small muted">${esc(r.error || '')}</td></tr>`).join('') || '<tr><td class="muted">Toutes les sources ont répondu.</td></tr>'}</tbody></table></div>` : ''}`;
  const btn = document.getElementById('upd');
  if (isOwner()) spacesSection();
  btn.onclick = async () => { btn.disabled = true; try { await post('/api/update'); } catch (e) { notify(e.message); } route(); };
  if (d.updating) pollTimer = setTimeout(() => { if (location.hash.startsWith('#/donnees')) pageDonnees(); }, 2000);
}

// Carte de match de l'accueil : heure / état, équipes, barre 1-N-2, favori du modèle, confiance (+ détails Expert).
function dayCard(m, showComp) {
  const fin = m.status === 'FINISHED', fav = m.pred ? favorite(m, m.pred) : null;
  const when = fin ? '<span class="when">Terminé</span>' : m.live ? '<span class="livebadge">EN DIRECT</span>' : `<span class="when">${m.time ? esc(m.time) : 'Heure à confirmer'}</span>`;
  const sc = v => (fin ? `<span class="mc-sc">${v}</span>` : '');
  const comp = showComp ? `<span class="tn">${compLogo(m.comp, m.compName, 'sm')}<span>${esc(m.compName)}</span></span>` : '';
  const x = m.pred ? `${m.hasOdds ? '<span>cotes disponibles</span>' : ''}<span>+2,5 buts : ${pc(m.pred.over25)}</span><span>Les deux marquent : ${pc(m.pred.btts)}</span>${m.bestEdge != null && m.bestEdge >= 0.05 ? `<span class="pill v" title="Écart modèle / cote, à prendre avec prudence">marge ${pc(m.bestEdge)}</span>` : ''}` : '';
  return `<a class="mc${m.live ? ' live' : ''}" href="#/match/${enc(m.id)}">
    <div class="mc-top">${when}<span data-live="${esc(m.id)}"></span>${comp}<span class="sp">${fin || (m.rel && m.rel.ok) ? '' : relBadge(m.rel)}</span></div>
    <div class="mc-teams"><div class="tl">${tname(m.home)}${favStar('team', m.home)}${sc(m.hg)}</div><div class="tl">${tname(m.away)}${favStar('team', m.away)}${sc(m.ag)}</div></div>
    ${m.pred && !fin ? `${bar(m.pred.p1, m.pred.pX, m.pred.p2)}<div class="mc-foot"><span class="verdict">${esc(fav.short)}</span>${starsHtml(m.conf)}</div><div class="mc-x xp">${x}${fxIcons(m.fx)}</div>` : (fin ? '' : '<div class="mc-foot muted">Pas assez de données pour une prédiction</div>')}
    <div class="small" data-live-ev="${esc(m.id)}"></div></a>`;
}
async function pageAujourdhui() {
  const d = await j('/api/today');
  const all = await j(`/api/matches?${new URLSearchParams({ when: 'all', from: d.today, to: d.today, limit: 300 })}`).catch(() => ({ matches: [] }));
  const only = favOnly();
  const fl = a => (only ? a.filter(favMatch) : a);
  const live = fl(d.live), value = fl(d.value), safe = fl(d.safe);
  const liveIds = new Set(d.live.map(m => m.id));
  const day = fl(all.matches).filter(m => !liveIds.has(m.id)).sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
  const groups = new Map();
  for (const m of day) { if (!groups.has(m.comp)) groups.set(m.comp, { name: m.compName, ms: [] }); groups.get(m.comp).ms.push(m); }
  const gl = [...groups.entries()].sort((a, b) => isFav('comp', b[0]) - isFav('comp', a[0]) || (a[1].ms[0].time || '99').localeCompare(b[1].ms[0].time || '99'));
  const group = (head, ms, showComp) => `<section class="cgroup">${head}<div class="mgrid">${ms.map(m => dayCard(m, showComp)).join('')}</div></section>`;
  const empty = t => `<p class="muted" style="padding:14px">${t}</p>`;
  const sub = x => `<a class="mrow" href="#/match/${enc(x.id)}">
    <div class="mtime">${x.time ? `<b>${esc(x.time)}</b>` : ''}<span data-live="${esc(x.id)}"></span></div>
    <div class="mteams"><div class="tl">${tname(x.home)}</div><div class="tl">${tname(x.away)}</div><div class="small muted">${compLogo(x.comp, x.compName, 'sm')} ${esc(x.compName)} ${relBadge(x.rel)}</div></div>`;
  const valueRow = x => sub(x) + `<div><b>${esc(x.label)}</b> <span class="pill v">marge +${pc(x.edge, 1)}</span> ${starsHtml(x.conf)}<div class="small muted">Proba ${pc(x.p, 1)} · cote ${f1(x.odd)} · cote juste ${f1(x.fair)}</div>${x.stake != null ? `<div class="small">Mise conseillée <b>${money(x.stake)}</b> <span class="muted">(Kelly 1/4)</span></div>` : ''}${comboBtn(x, x.market, `${x.home} - ${x.away} : ${x.label}`)}</div></a>`;
  const safeRow = x => sub(x) + `<div><b>${esc(x.label)}</b> <span class="pill v">${pc(x.p)}</span> ${starsHtml(x.conf)}${pbar(x.p, 'g')}<div class="small muted xp">Cote juste ${f1(x.fair)}</div></div></a>`;
  const bets = await j('/api/bets').catch(() => null);
  const fv = favs();
  const mor = await morningData(all.matches).catch(() => null);
  const fd = hasFavs() ? await j('/api/favorites?' + new URLSearchParams({ teams: fv.team.join('|'), comps: fv.comp.join(',') })).catch(() => null) : null;
  const favBlock = `<h2>Mes favoris</h2>` + (hasFavs()
    ? `<div class="card" style="padding:0">${fd && fd.upcoming.length ? fd.upcoming.slice(0, 3).map(matchRow).join('') : '<p class="muted small" style="padding:14px;margin:0">Aucun match à venir connu pour vos favoris.</p>'}</div>
       <p class="small"><a class="favlink" href="#/favoris">★ Voir tous mes favoris (${fv.comp.length + fv.team.length}) : prochains matchs et résultats</a></p>`
    : `<div class="card"><p class="small muted" style="margin:0">Cliquez sur l'étoile ☆ d'une équipe ou d'un championnat pour la suivre ici. <a href="#/favoris">Mes favoris</a></p></div>`);
  const cards = (live.length ? group(`<div class="ch"><span class="livebadge">EN DIRECT</span><span class="cnt">${live.length} match(s)</span></div>`, live, true) : '')
    + gl.map(([code, g]) => group(`<div class="ch">${favStar('comp', code)} ${compLogo(code, g.name)} <span>${esc(g.name)}</span><span class="cnt">${g.ms.length} match(s)</span></div>`, g.ms, false)).join('');
  $app.innerHTML = `<div class="dayhead"><h1>Accueil</h1><span class="muted small">${dFr(d.today)} · ${d.total} match(s) à jouer${only ? ' (filtre favoris actif)' : ''}</span></div>
  ${welcomeHtml()}${limitBanner(bets)}${mor ? morningCardHtml(mor) : ''}<a class="toplink" href="#/top"><b>Top du jour</b><span class="small muted">Paris les plus probables, meilleures cotes, buteurs et tendances</span><span aria-hidden="true">&rarr;</span></a><div class="filters">${favToggleBtn()}</div>
  ${savoir(`Les probabilités viennent d'un modèle simple qui ne bat pas le marché en moyenne. « Le plus sûr » veut dire « le plus probable », pas certain. Une marge positive peut être une erreur du modèle. Les étoiles mesurent la solidité des données, pas la chance de gagner. Aucun gain garanti.${help('etoiles')}`)}
    ${cards || empty(only ? 'Aucun match aujourd\'hui pour vos favoris (désactivez le filtre ou ajoutez des ★).' : 'Aucun match aujourd\'hui.')}
  ${favBlock}
  <div class="xp"><h2>Meilleurs value bets du jour ${help('value')}</h2><p class="muted small">Triés par étoiles puis par marge ; marges au-delà de 30 % écartées (grosses cotes peu crédibles).</p><div class="card" style="padding:0">${value.map(valueRow).join('') || empty('Aucun value bet crédible aujourd\'hui (marge entre 3 et 30 % ; cotes disponibles seulement pour les grands championnats sur la semaine à venir)')}</div></div>
  <h2>Matchs les plus sûrs</h2><div class="card" style="padding:0">${safe.map(safeRow).join('') || empty('Aucun match du jour avec assez de données')}</div>`;
  morningCardMount();
}

// ---------- Fiabilité du modèle ----------
// Graphique de calibration : points = fréquence réelle par tranche, diagonale = calibration parfaite, taille = nombre de matchs.
function calibSvg(bins) {
  const W = 300, H = 300, P = 30, x = v => P + v * (W - 2 * P), y = v => H - P - v * (H - 2 * P);
  const grid = [0, 0.2, 0.4, 0.6, 0.8, 1].map(v => `<line x1="${x(v)}" y1="${y(0)}" x2="${x(v)}" y2="${y(1)}" stroke="var(--line)"/><line x1="${x(0)}" y1="${y(v)}" x2="${x(1)}" y2="${y(v)}" stroke="var(--line)"/><text x="${x(v)}" y="${H - 12}" fill="var(--mut)" font-size="10" text-anchor="middle">${Math.round(v * 100)}</text><text x="${P - 6}" y="${y(v) + 3}" fill="var(--mut)" font-size="10" text-anchor="end">${Math.round(v * 100)}</text>`).join('');
  const maxN = Math.max(1, ...bins.map(b => b.n));
  const pts = bins.map(b => `<circle cx="${x(b.avgP)}" cy="${y(b.freq)}" r="${3 + 6 * Math.sqrt(b.n / maxN)}" fill="var(--pos)" fill-opacity=".75"><title>annoncé ${pc(b.avgP, 1)} · réel ${pc(b.freq, 1)} · ${b.n} matchs</title></circle>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:320px" role="img" aria-label="Probabilité annoncée (horizontal) contre fréquence réelle (vertical)">${grid}<line x1="${x(0)}" y1="${y(0)}" x2="${x(1)}" y2="${y(1)}" stroke="var(--warn)" stroke-dasharray="4 3"/>${pts}<text x="${W / 2}" y="${H - 1}" fill="var(--mut)" font-size="10" text-anchor="middle">probabilité annoncée (%)</text><text x="9" y="${H / 2}" fill="var(--mut)" font-size="10" text-anchor="middle" transform="rotate(-90 9 ${H / 2})">fréquence réelle (%)</text></svg>`;
}
const calibBlock = (title, bins) => `<div class="card"><b>${title}</b><div style="margin-top:8px;display:grid;gap:10px"><div style="text-align:center">${calibSvg(bins)}</div>
  <div class="scroll"><table><thead><tr><th>Tranche</th><th class="n">Annoncé</th><th class="n">Réel</th><th class="n">Matchs</th></tr></thead><tbody>${bins.map(b => `<tr><td>${Math.round(b.from * 100)}-${Math.round(b.to * 100)} %</td><td class="n">${pc(b.avgP, 1)}</td><td class="n ${Math.abs(b.freq - b.avgP) > 0.05 && b.n >= 100 ? 'neg' : ''}">${pc(b.freq, 1)}</td><td class="n muted">${b.n}</td></tr>`).join('')}</tbody></table></div></div></div>`;
async function pageFiabilite() {
  const d = await j('/api/calibration');
  const cmpRow = (label, c) => { const diff = c.model.logLoss != null && c.market.logLoss != null ? c.model.logLoss - c.market.logLoss : null;
    return `<tr><td>${esc(label)}</td><td class="n muted">${c.nOdds}</td><td class="n">${f1(c.model.logLoss, 3)}</td><td class="n">${f1(c.market.logLoss, 3)}</td><td class="n">${f1(c.model.brier, 3)}</td><td class="n">${f1(c.market.brier, 3)}</td><td class="n ${diff == null ? '' : diff > 0 ? 'neg' : 'pos'}">${diff == null ? '–' : (diff > 0 ? '+' : '') + diff.toFixed(3)}</td></tr>`; };
  const g = d.compare.global;
  $app.innerHTML = `<h1>Fiabilité du modèle</h1>
  <div class="note"><b>Conclusion.</b> ${esc(d.conclusion)}</div>
  <p class="small muted">${d.n} matchs de championnat terminés (saisons ${esc(d.seasons.join(', '))}), prédits en walk-forward : chaque match n'utilise que les matchs strictement antérieurs. Calculé le ${new Date(d.at).toLocaleString('fr-FR')}, recalculé à chaque mise à jour des données.</p>
  <h2>Calibration</h2>
  <p class="small muted">Si le modèle annonce 40 %, l'évènement doit arriver environ 4 fois sur 10. Les points proches de la diagonale (pointillés) indiquent une bonne calibration ; la taille des points reflète le nombre de matchs.</p>
  <div class="grid g2">${calibBlock('1 / N / 2 (toutes issues)', d.calibration.x12)}${calibBlock('Plus de 2,5 buts', d.calibration.over25)}</div>
  <details><summary class="small">Détail par issue (victoire dom., nul, victoire ext.)</summary><div class="grid g3">${calibBlock('Victoire domicile', d.calibration['1'])}${calibBlock('Match nul', d.calibration.N)}${calibBlock('Victoire extérieur', d.calibration['2'])}</div></details>
  <h2>Modèle contre cotes des bookmakers (1N2)</h2>
  <div class="card scroll"><table><thead><tr><th></th><th class="n">Matchs</th><th class="n">Log-loss modèle</th><th class="n">Log-loss cotes</th><th class="n">Brier modèle</th><th class="n">Brier cotes</th><th class="n" title="Positif = le modèle est moins précis que les cotes">Écart log-loss</th></tr></thead><tbody>
  ${cmpRow('Global', g)}${d.compare.byComp.map(c => cmpRow(c.name, c)).join('')}</tbody></table>
  <p class="small muted">Plus c'est bas, mieux c'est. Cotes moyennes du marché, marge du bookmaker retirée. ${g.ouModel ? `Plus/moins 2,5 buts (global, ${g.nOU} matchs) : log-loss ${f1(g.ouModel.logLoss, 3)} (modèle) contre ${f1(g.ouMarket.logLoss, 3)} (cotes) ; 0,693 = pile ou face.` : ''}</p></div>
  <h2>Value bets passés</h2>
  <div class="card scroll"><table><thead><tr><th>Marge minimale</th><th class="n">Paris</th><th class="n">Gagnés</th><th class="n">Profit (mise 1)</th><th class="n">ROI</th><th class="n" title="Cote du modèle / cote de clôture sans marge - 1, moyenne simple">CLV moy.</th></tr></thead><tbody>
  ${d.value.map(v => `<tr><td>${pc(v.min)}</td><td class="n">${v.n}</td><td class="n">${v.n ? pc(v.won / v.n, 1) : '–'}</td><td class="n">${f1(v.profit, 1)}</td><td class="n">${roiTxt(v.roi)}</td><td class="n">${v.clv == null ? '–' : clvTxt(v.clv)}</td></tr>`).join('')}</tbody></table>
  <p class="small muted">CLV = cote du modèle / cote de clôture sans marge - 1 : négative, le marché de clôture jugeait ces cotes moins bonnes que le modèle ne le croyait. Simulation : à chaque match passé, mise de 1 unité sur chaque marché (1, N, 2, +/-2,5) dont la marge du modèle dépassait le seuil, aux cotes moyennes. Rétrospectif, sans garantie pour l'avenir.</p></div>`;
}

// ---------- Constructeur de combiné ----------
async function pageCombine() {
  const sels = comboGet();
  $app.innerHTML = '<h1>Combiné</h1><div id="cb"></div>';
  const box = document.getElementById('cb');
  if (!sels.length) { box.innerHTML = '<div class="card muted">Aucune sélection. Utilisez le bouton « + combiné » dans une fiche match, les Value bets ou la page Aujourd\'hui.</div>'; return; }
  let d;
  try { d = await post('/api/combo', { sels: sels.map(x => ({ id: x.id, market: x.market })) }); } catch (e) { box.innerHTML = `<div class="note">${esc(e.message)}</div><div class="row"><button id="cb-clear">Vider le combiné</button></div>`; document.getElementById('cb-clear').onclick = () => { lsSet('df.combo', []); route(); }; return; }
  const t = d.total;
  box.innerHTML = `<div class="card scroll"><table><thead><tr><th>Match</th><th>Pari</th><th class="n">Proba modèle</th><th class="n">Cote</th><th class="n">Marge</th><th></th></tr></thead><tbody>
  ${d.legs.map(l => `<tr><td><a href="#/match/${enc(l.id)}">${esc(l.home)} - ${esc(l.away)}</a><div class="small muted">${esc(l.compName)} · ${dFr(l.date)}</div></td><td>${esc(l.label)}</td><td class="n">${pc(l.p, 1)}</td><td class="n">${f1(l.odd)}</td><td class="n ${l.edge >= 0 ? 'pos' : 'neg'}">${l.edge >= 0 ? '+' : ''}${pc(l.edge, 1)}</td><td><button class="sm" data-rm="${esc(l.id)}">Retirer</button></td></tr>`).join('')}
  ${d.missing.map(x => `<tr><td colspan="5" class="muted">Sélection indisponible (match terminé ou cotes retirées) : ${esc((sels.find(s => s.id === x.id) || {}).label || x.id)}</td><td><button class="sm" data-rm="${esc(x.id)}">Retirer</button></td></tr>`).join('')}
  </tbody></table></div>
  ${t ? `<div class="grid g4"><div class="card kpi">${f1(t.odd)}<small>Cote totale</small></div><div class="card kpi">${pc(t.p, 1)}<small>Proba totale (produit)</small></div><div class="card kpi">${f1(t.fair)}<small>Cote juste</small></div><div class="card kpi ${t.edge >= 0 ? 'pos' : 'neg'}">${t.edge >= 0 ? '+' : ''}${pc(t.edge, 1)}<small>Value du combiné</small></div></div>
  <div class="card"><b>Mise conseillée : ${t.advice ? money(t.advice.stake) : '–'}</b> <span class="small muted">Kelly 1/4${t.advice && t.advice.capped ? ', plafonné à 2 %' : ''} · bankroll « ${esc(d.bankroll.name)} » ${money(d.bankroll.amount)}</span>
    ${t.advice ? '' : '<div class="small muted">Pas de value positive (ou bankroll nulle) : aucune mise conseillée.</div>'}
    <div class="row" style="margin-top:8px"><input id="cb-stake" type="number" min="0.01" step="0.01" value="${t.advice ? t.advice.stake : 5}" style="width:90px" aria-label="Mise en euros"> €<button class="primary" id="cb-save">Enregistrer dans Mes paris</button><button id="cb-clear">Vider</button></div></div>
  ${savoir(`Probabilité et cote totales = produit des sélections, supposées indépendantes (un seul pari par match). Un combiné multiplie aussi les erreurs du modèle et la marge des bookmakers : la value affichée est très incertaine. Aucun gain garanti.`)}` : '<div class="row"><button id="cb-clear">Vider</button></div>'}`;
  box.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { lsSet('df.combo', comboGet().filter(x => x.id !== b.dataset.rm)); route(); });
  const clr = document.getElementById('cb-clear');
  if (clr) clr.onclick = () => {
    // Confirmation en deux clics (confirm() est bloqué dans certains navigateurs).
    if (!clr.dataset.armed) { clr.dataset.armed = '1'; clr.textContent = 'Confirmer ?'; setTimeout(() => { delete clr.dataset.armed; clr.textContent = 'Vider'; }, 3000); return; }
    lsSet('df.combo', []); route();
  };
  const sv = document.getElementById('cb-save');
  if (sv) sv.onclick = () => {
    const stake = +document.getElementById('cb-stake').value;
    if (!(stake > 0)) return notify('Mise invalide');
    const label = `Combiné ${d.legs.length} : ${d.legs.map(l => `${l.home}-${l.away} ${l.market}`).join(' + ')}`.slice(0, 120);
    sv.disabled = true;
    placeBet({ label, market: 'Autre', odd: +t.odd.toFixed(2), stake, date: new Date().toLocaleDateString('sv') }, sv)
      .then(() => notify('Combiné enregistré dans Mes paris')).catch(e => { sv.disabled = false; if (e.message !== 'annulé') notify(e.message); });
  };
}

// ---------- Routeur ----------
// ---------- Guide : comment lire une analyse ----------
function pageGuide() {
  const secs = [
    ['g-proba', 'Probabilités', `<p>La barre colorée d'un match donne les chances estimées par le modèle : <b style="color:var(--home)">1</b> victoire à domicile (bleu), <b>N</b> nul (gris), <b style="color:var(--away)">2</b> victoire à l'extérieur (orange). Les trois totalisent 100 %.</p>
      <p>Une probabilité de 41 % ne veut pas dire « ça va arriver » : sur 100 matchs semblables, le modèle s'attend à environ 41 victoires et donc 59 autres issues. Même un favori à 70 % perd presque un match sur trois.</p>`],
    ['g-cote', 'Cote juste', `<p>La cote juste est l'inverse de la probabilité : 1 / probabilité. Pour 41 %, elle vaut environ 2,44. Si un bookmaker propose une cote plus élevée, le modèle y voit de la valeur ; si elle est plus basse, le prix est moins intéressant que ce que le modèle estime.</p>`],
    ['g-value', 'Value bet et marge', `<p>Un <b>value bet</b> est un pari dont la cote dépasse la cote juste du modèle. La <b>marge</b> mesure cet écart (probabilité x cote - 1).</p>
      <p>Attention : une marge positive peut venir d'une vraie aubaine, mais aussi d'une erreur du modèle (blessures, compositions, motivation qu'il ne voit pas). Les marges très élevées (au-delà de 30 %) sont presque toujours des erreurs : elles sont écartées de l'accueil.</p>`],
    ['g-bookmaker', 'Marge du bookmaker', `<p>Les cotes contiennent une commission : si l'on additionne les probabilités déduites des cotes d'un match, on dépasse 100 %. Ce surplus est la marge du bookmaker. Data Foot la retire quand il compare le modèle au marché, pour ne pas fausser la comparaison. Elle explique aussi pourquoi, à long terme, parier au hasard fait perdre de l'argent.</p>`],
    ['g-clv', 'CLV (Closing Line Value)', `<p>La CLV compare la cote que vous avez prise à la cote de clôture, juste avant le match, une fois la marge retirée. Une CLV moyenne positive sur beaucoup de paris est un meilleur indicateur de qualité que le résultat à court terme, qui dépend surtout de la chance. Sur quelques paris, elle ne prouve rien.</p>`],
    ['g-etoiles', 'Étoiles de confiance', `<p>De 1 à 5 étoiles, elles mesurent la solidité des données (nombre de matchs analysés par équipe) et la cohérence avec les cotes. Ce n'est <b>pas</b> une probabilité de gagner : cinq étoiles ne garantissent rien. Survolez les étoiles pour voir le détail du calcul.</p>`],
    ['g-limites', 'Limites du modèle', `<ul>
      <li>Le modèle est simple : il ne connaît ni les blessures, ni les compositions, ni la météo, ni l'enjeu réel du match.</li>
      <li>Il ne bat pas le marché en moyenne : les cotes de clôture sont en général plus précises que lui. La page « Fiabilité du modèle » (dans Mes paris) le montre chiffres à l'appui.</li>
      <li>Un échantillon de paris trop petit (moins de 30) ne prouve rien : un bon ou un mauvais résultat s'explique surtout par la chance.</li>
      <li>Le passé ne garantit pas l'avenir. Les données viennent de sources gratuites et peuvent être incomplètes ou en retard.</li>
      <li>Data Foot est un outil d'analyse personnel : aucun gain garanti, aucun conseil financier.</li></ul>`],
    ['g-responsable', 'Jeu responsable', `<p><b>18+.</b> Les paris sportifs sont réservés aux adultes et comportent des risques : perte d'argent, endettement, isolement, dépendance.</p>
      <ul><li>Ne misez jamais d'argent dont vous avez besoin, et fixez vos limites avant de jouer (l'appli propose des limites de perte dans « Mes paris »).</li>
      <li>Ne cherchez pas à « vous refaire » après une perte.</li>
      <li>Si le jeu devient un problème pour vous ou un proche : <a href="https://www.joueurs-info-service.fr" target="_blank" rel="noopener noreferrer">joueurs-info-service.fr</a> ou le 09 74 75 13 13 (gratuit, anonyme).</li></ul>`],
  ];
  $app.innerHTML = `<div class="guide"><h1>Comment lire une analyse</h1>
    <p class="muted">Quelques repères pour comprendre ce que l'appli affiche, et surtout ce qu'elle ne peut pas promettre. Le mode <b>Simple</b> (par défaut) montre les probabilités, un verdict en une phrase et la confiance ; le mode <b>Expert</b> ajoute cotes, marges, cote juste, CLV, Poisson, Elo et calibration (interrupteur en haut de page).</p>
    <p class="small"><button type="button" class="sm" id="welcome-again">Revoir l'introduction de bienvenue</button></p>
    <div class="toc">${secs.map(([id, t]) => `<a href="#/guide" data-go="${id}">${t}</a>`).join('')}</div>
    ${secs.map(([id, t, h]) => `<section class="card" id="${id}" tabindex="-1"><h2 style="margin-top:0">${t}</h2>${h}</section>`).join('')}</div>`;
  $app.querySelectorAll('[data-go]').forEach(a => a.addEventListener('click', e => {
    e.preventDefault();
    const t = document.getElementById(a.dataset.go);
    if (t) { t.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); t.focus({ preventScroll: true }); }
  }));
}

// ---------- Navigation : 4 entrées (Accueil, Matchs, Analyses, Mes paris) ----------
// Plan : accueil | matchs, match/:id | analyses (hub) -> classements, comparer, equipes, equipe/:nom, buteurs, series, minutes, evenements,
//        value, combine, algorithmes[/:id|/new|/:id/edit], donnees | paris (suivi) -> fiabilite, historique | favoris (depuis l'accueil) | guide
const SUBTABS = { paris: [['paris', 'Suivi des paris'], ['fiabilite', 'Fiabilité du modèle'], ['historique', 'Historique du modèle']] };
const PARENT = { accueil: 'accueil', favoris: 'accueil', matchs: 'matchs', match: 'matchs', paris: 'paris', connexion: 'paris', fiabilite: 'paris', historique: 'paris', guide: 'guide',
  analyses: 'analyses', classements: 'analyses', comparer: 'analyses', equipes: 'analyses', equipe: 'analyses', buteurs: 'analyses', series: 'analyses', minutes: 'analyses',
  top: 'analyses', evenements: 'analyses', value: 'analyses', combine: 'analyses', algorithmes: 'analyses', donnees: 'analyses' };
// Anciennes adresses -> nouvelles (le reste de l'adresse et les paramètres sont conservés).
const REDIR = { aujourdhui: 'accueil', competitions: 'classements', outils: 'analyses' };
// Titre de page : une phrase « à quoi ça sert » + repli du bouton Retour (null = page de premier niveau).
const PAGEMETA = {
  accueil: ['Les matchs du jour, vos favoris et, en mode Expert, les écarts de cotes repérés par le modèle.', null],
  favoris: ['Les prochains matchs et derniers résultats des équipes et championnats que vous suivez.', '#/accueil'],
  matchs: ['Le calendrier et les résultats, par date et par championnat. Ouvrez un match pour voir son analyse.', null],
  match: ['Probabilités, verdict et statistiques de ce match.', '#/matchs'],
  top: ['Les paris les plus probables, les meilleures cotes, les buteurs et les tendances des matchs à venir.', '#/analyses'],
  analyses: ['Classements, comparaisons et outils pour étudier les équipes et les matchs.', null],
  classements: ['Le classement de chaque championnat, calculé à partir des résultats.', '#/analyses'],
  comparer: ['Deux équipes côte à côte : forme récente et confrontations.', '#/analyses'],
  equipes: ['Retrouvez une équipe pour ouvrir sa fiche.', '#/analyses'],
  equipe: ['Forme, résultats et statistiques de cette équipe.', '#/equipes'],
  buteurs: ['Les meilleurs buteurs et passeurs par championnat.', '#/analyses'],
  series: ['Les séries en cours : victoires, nuls, défaites, buts.', '#/analyses'],
  minutes: ['À quel moment du match les équipes marquent et encaissent.', '#/analyses'],
  evenements: ['Les matchs où un évènement (but en première mi-temps, plus de buts, les deux marquent) est le plus probable.', '#/analyses'],
  value: ['Les paris où la cote du marché dépasse la cote juste du modèle.', '#/analyses'],
  combine: ['Assemblez plusieurs sélections et voyez la probabilité et la cote totales.', '#/analyses'],
  algorithmes: ['Vos propres règles de sélection de matchs, testées sur le passé.', '#/analyses'],
  algorithme: ['Détail, test sur le passé et suivi réel de cette règle.', '#/algorithmes'],
  algoform: ['Définissez les conditions de votre règle.', '#/algorithmes'],
  donnees: ['État des données, sources et mise à jour.', '#/analyses'],
  paris: ['Notez vos paris, suivez votre ROI, vos limites et vos alertes.', null],
  fiabilite: ['Le modèle a-t-il raison ? Sa précision comparée à celle des cotes, sur les saisons passées.', '#/paris'],
  historique: ['Ce que le modèle disait avant chaque match, et ce qui s\'est passé : réussites et échecs.', '#/paris'],
};
const IC = p => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${p}</svg>`;
const TILES = [
  ['top', 'Top du jour', 'Paris probables, meilleures cotes, buteurs et tendances des prochains matchs.', '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3"/>', 0],
  ['classements', 'Classements', 'Points, différence de buts et forme de chaque championnat.', '<path d="M5 21V9M12 21V3M19 21v-8"/>', 0],
  ['comparer', 'Comparer deux équipes', 'Forme et confrontations côte à côte.', '<path d="M8 3L4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4"/>', 0],
  ['equipes', 'Équipes', 'Trouver une équipe et ouvrir sa fiche.', '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c0-3 2.5-5 6-5s6 2 6 5M15 15c3 0 6 1.5 6 4.5"/>', 0],
  ['buteurs', 'Buteurs', 'Meilleurs buteurs et passeurs par championnat.', '<circle cx="12" cy="12" r="9"/><path d="M12 8l3.5 2.5-1.3 4h-4.4l-1.3-4z"/>', 0],
  ['series', 'Séries', 'Victoires, nuls, défaites et buts d\'affilée.', '<path d="M3 17l5-6 4 3 8-9"/>', 1],
  ['minutes', 'Minutes de buts', 'Quand les buts tombent dans le match.', '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/>', 1],
  ['evenements', 'Évènements probables', 'Matchs où un but, un « plus de buts » ou « les deux marquent » est probable.', '<path d="M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17l-6.1 3.6 1.4-6.8L2.2 9.1l6.9-.8z"/>', 1],
  ['value', 'Value bets', 'Paris où le modèle voit un meilleur prix que le marché.', '<path d="M12 2v20M17 6H9.5a3 3 0 0 0 0 6h5a3 3 0 0 1 0 6H6"/>', 1],
  ['combine', 'Combiné', 'Assembler plusieurs sélections et voir la cote totale.', '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M17.5 14v7M14 17.5h7"/>', 1],
  ['algorithmes', 'Algorithmes', 'Vos règles de sélection, testées sur le passé.', '<path d="M8 6l-5 6 5 6M16 6l5 6-5 6"/>', 1],
  ['donnees', 'Données', 'Mise à jour et sources des données.', '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>', 0],
];
function pageAnalyses() {
  $app.innerHTML = `<h1>Analyses</h1><div class="tiles">${TILES.map(([k, t, d, ic, xp]) => `<a class="tile" href="#/${k}">${IC(ic)}<b>${t}${xp ? ' <span class="pill xb">Expert</span>' : ''}</b><span class="small muted">${d}</span></a>`).join('')}</div>
  <p class="small muted">Les pages marquées « Expert » sont lisibles en mode Simple, mais plus techniques (cotes, marges, séries). Vos paris, la fiabilité et l'historique du modèle sont dans <a href="#/paris">Mes paris</a>.</p>`;
}
// Première visite : 3 étapes, mémorisé dans localStorage (df.welcome), à revoir depuis le Guide.
const welcomeHtml = () => (lsGet('df.welcome', false) ? '' : `<div class="card welcome" id="welcome"><b>Bienvenue sur Data Foot</b>
  <ol><li>Regarde les matchs du jour</li><li>Ouvre une fiche match</li><li>Note ton pari dans <a href="#/paris">Mes paris</a></li></ol>
  <p class="small muted" style="margin:0 0 8px"><b>Simple</b> montre probabilités et verdict ; <b>Expert</b> ajoute cotes, marges et outils avancés (interrupteur en haut de page).</p>
  <button type="button" class="primary sm" id="welcome-ok">Compris</button></div>`);
document.addEventListener('click', e => {
  if (e.target.closest && e.target.closest('#welcome-ok')) { lsSet('df.welcome', true); const w = document.getElementById('welcome'); if (w) w.remove(); }
  if (e.target.closest && e.target.closest('#welcome-again')) { lsSet('df.welcome', false); location.hash = '#/accueil'; route(); }
  const bk = e.target.closest && e.target.closest('a.back');
  if (bk) { e.preventDefault(); if (NAV > 1 && history.length > 1) history.back(); else location.hash = bk.getAttribute('href'); }
});
let NAV = 0;
const subBar = cur => `<div class="subtabs">${SUBTABS.paris.map(([k, l]) => `<a href="#/${k}" class="${k === cur ? 'on' : ''}">${l}</a>`).join('')}</div>`;
// En-tête uniforme : bouton Retour, titre, phrase d'usage.
function decorate(key) {
  const m = PAGEMETA[key];
  if (!m) return;
  const h = $app.querySelector('h1');
  const anchor = h ? (h.closest('.dayhead') || h) : null;
  if (m[1]) {
    const back = `<a class="back" href="${m[1]}">&larr; Retour</a>`;
    if (anchor) anchor.insertAdjacentHTML('beforebegin', back); else $app.insertAdjacentHTML('afterbegin', back);
  }
  if (anchor) anchor.insertAdjacentHTML('afterend', `<p class="ph-d muted">${m[0]}</p>`);
}
async function route() {
  clearTimeout(pollTimer);
  const raw = (location.hash.slice(1) || '/accueil').split('?');
  const qs = raw[1];
  const seg = raw[0].split('/').filter(Boolean);
  if (REDIR[seg[0]]) { seg[0] = REDIR[seg[0]]; history.replaceState(null, '', '#/' + seg.join('/') + (qs ? '?' + qs : '')); }
  const p = new URLSearchParams(qs || '');
  const key = seg[0] === 'algorithmes' && seg[1] ? (seg[1] === 'new' || seg[2] === 'edit' ? 'algoform' : 'algorithme') : (PARENT[seg[0]] ? seg[0] : 'accueil');
  if (CUR && CUR !== seg[0]) lsSet('df.seen.' + CUR, true); // l'encadré « À savoir » est fermé aux visites suivantes
  CUR = seg[0] || 'accueil';
  NAV++;
  document.querySelectorAll('[data-r]').forEach(a => a.classList.toggle('on', a.dataset.r === PARENT[key.startsWith('algo') ? 'algorithmes' : key]));
  try {
    if (!COMPS.length) COMPS = (await j('/api/status')).comps;
    if (seg[0] === 'donnees') LOGOS = null; // rechargé après une éventuelle mise à jour
    await loadLogos();
    if (seg[0] === 'equipe' && seg[1]) await pageEquipe(decodeURIComponent(seg[1]), p);
    else if (seg[0] === 'match' && seg[1]) await pageMatch(decodeURIComponent(seg[1]));
    else if (seg[0] === 'equipes') await pageEquipes(p);
    else if (seg[0] === 'classements') await pageClassements(p);
    else if (seg[0] === 'buteurs') await pageButeurs(p);
    else if (seg[0] === 'top') await pageTop(p);
    else if (seg[0] === 'value') await pageValue(p);
    else if (seg[0] === 'fiabilite') await pageFiabilite();
    else if (seg[0] === 'combine') await pageCombine();
    else if (seg[0] === 'paris') await pageParis();
    else if (seg[0] === 'connexion') pageConnexion();
    else if (seg[0] === 'algorithmes' && seg[1] && seg[2] === 'edit') await pageAlgoForm(seg[1]);
    else if (seg[0] === 'algorithmes' && seg[1] === 'new') await pageAlgoForm('new');
    else if (seg[0] === 'algorithmes' && seg[1]) await pageAlgo(seg[1], p);
    else if (seg[0] === 'algorithmes') await pageAlgos();
    else if (seg[0] === 'series') await pageSeries(p);
    else if (seg[0] === 'minutes') await pageMinutes(p);
    else if (seg[0] === 'evenements') await pageEvenements(p);
    else if (seg[0] === 'donnees') await pageDonnees();
    else if (seg[0] === 'guide') pageGuide();
    else if (seg[0] === 'analyses') pageAnalyses();
    else if (seg[0] === 'matchs') await pageMatchs(p);
    else if (seg[0] === 'favoris') await pageFavoris();
    else if (seg[0] === 'comparer') await pageComparer(p);
    else if (seg[0] === 'historique') await pageHistorique(p);
    else await pageAujourdhui();
    if (seg[0] === 'paris' && ME.role !== 'anon') alertsMount();
    decorate(key);
    if (SUBTABS.paris.some(([k]) => k === seg[0])) { const d0 = $app.querySelector('.ph-d'); const bar = subBar(seg[0]); if (d0) d0.insertAdjacentHTML('afterend', bar); else $app.insertAdjacentHTML('afterbegin', bar); }
  } catch (e) { $app.innerHTML = `<div class="note">Erreur : ${esc(e.message)}</div>`; }
  window.scrollTo(0, 0);
  startLive();
}

// ---------- Scores en direct ----------
// Rafraîchit toutes les 30 s les emplacements [data-live] de la page (le serveur met en cache 30 s).
let liveTimer = null;

// ---------- Stats du match (en direct / après match) ----------
function statsCard(d) {
  if (!d.stats || d.state === 'pre') return '';
  const hn = (d.home && d.home.team) || 'Domicile', an = (d.away && d.away.team) || 'Extérieur';
  const row = s => {
    const tot = s.home + s.away, hw = tot ? (s.home / tot) * 100 : 50;
    const f = v => (s.pct ? v + ' %' : v);
    const hb = s.home > s.away ? 'font-weight:700' : '', ab = s.away > s.home ? 'font-weight:700' : '';
    return `<div style="margin:7px 0"><div class="small" style="display:flex;justify-content:space-between"><span style="${hb}">${f(s.home)}</span><span class="muted">${esc(s.label)}</span><span style="${ab}">${f(s.away)}</span></div>
      <div class="bar" style="margin-top:3px"><i class="b1" style="width:${hw}%"></i><i class="b2" style="width:${100 - hw}%"></i></div></div>`;
  };
  return `<h2>Stats du match ${d.state === 'in' ? '<span style="color:var(--live);font-size:13px">● en direct</span>' : ''}</h2>
    <div class="card"><div class="small" style="display:flex;justify-content:space-between;margin-bottom:4px"><b>${tname(hn)}</b><b>${tname(an)}</b></div>${d.stats.map(row).join('')}</div>`;
}

// ---------- Compositions ----------
// Avertissement « meilleur buteur pas titulaire » : le modèle ne connaît pas les compositions, on prévient seulement.
function impactWarn(d) {
  const out = [];
  for (const s of ['home', 'away']) for (const x of (d.impact && d.impact[s]) || []) {
    if (!x.status || x.status === 'starter') continue;
    const who = `${esc(x.name)} (${x.goals} but${x.goals > 1 ? 's' : ''}${x.share != null ? `, ${pc(x.share)} des buts de ${esc(d[s].team)}` : ''})`;
    out.push(`<div class="note">⚠ ${who} ${x.status === 'bench' ? 'est remplaçant, pas titulaire' : 'ne figure pas dans le groupe du jour (blessure, suspension ou choix : ESPN ne le précise pas)'} : le modèle ne le sait pas.</div>`);
  }
  return out.join('');
}
const hhmm = ms => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
function lineupSide(t, imp) {
  const pl = p => `<span class="lu-p${p.out ? ' out' : ''}" title="${esc(p.pos)}"><b>${esc(p.n)}</b> ${esc(p.name)}${p.in ? ' <span style="color:var(--pos)">▲</span>' : ''}${p.out ? ' <span style="color:var(--live)">▼</span>' : ''}</span>`;
  if (!t.published) return `<div><b>${tname(t.team)}</b><p class="small muted">Composition pas encore connue.</p></div>`;
  const hors = (imp || []).filter(x => x.status === 'absent');
  return `<div><b>${tname(t.team)}</b> ${t.formation ? `<span class="muted small">(${esc(t.formation)})</span>` : ''}
    <div class="lu-pitch" aria-label="Titulaires de ${esc(t.team)}">${t.lines.slice().reverse().map(l => `<div class="lu-row">${l.map(pl).join('')}</div>`).join('')}</div>
    <div class="small muted" style="margin:8px 0 2px">Remplaçants</div><div class="lu-bench">${t.bench.map(pl).join('') || '<span class="small muted">–</span>'}</div>
    <div class="small muted" style="margin:8px 0 2px">Absents</div>
    ${t.absent.length ? t.absent.map(a => `<div class="small">${esc(a.name)} <span class="muted">${esc(a.reason || 'motif non communiqué')}</span></div>`).join('') : ''}
    ${hors.map(x => `<div class="small">${esc(x.name)} <span class="muted">(${x.goals} but${x.goals > 1 ? 's' : ''}) : pas dans le groupe du jour, motif inconnu</span></div>`).join('')}
    ${t.absent.length || hors.length ? '' : '<div class="small muted">Aucune absence communiquée.</div>'}</div>`;
}
async function loadLineups(id) {
  const box = document.getElementById('lineups'), sbox = document.getElementById('lstats'), wbox = document.getElementById('lu-warn');
  if (!box || box.dataset.id !== id) return;
  box.dataset.loaded = '1';
  if (!box.innerHTML) box.innerHTML = '<div class="card small muted">Compositions : chargement…</div>';
  try {
    const d = await j('/api/lineups?id=' + enc(id));
    if (document.getElementById('lineups') !== box) return; // page changée entre-temps
    if (sbox) sbox.innerHTML = statsCard(d) || '<div class="card small muted">Stats du match : disponibles une fois le match commencé.</div>';
    if (wbox) wbox.innerHTML = impactWarn(d);
    const src = '<p class="small muted" style="margin-top:8px">Source : ESPN (non officielle). ESPN ne publie ni blessures ni suspensions pour le football : seuls les joueurs absents de la feuille de match sont signalés, sans motif.</p>';
    if (d.status === 'indisponibles') {
      const when = d.kickoff ? ` (vers ${hhmm(d.kickoff - 3600 * 1000)}, coup d'envoi à ${hhmm(d.kickoff)})` : '';
      box.innerHTML = `<h2>Compositions</h2><div class="card"><p>Compositions publiées environ 1 h avant le match${when}.</p>${d.note ? `<p class="small muted">${esc(d.note)}</p>` : ''}${src}</div>`;
      return;
    }
    box.innerHTML = `<h2>Compositions</h2>${impactWarn(d)}<div class="card"><div class="grid g2">${lineupSide(d.home, d.impact && d.impact.home)}${lineupSide(d.away, d.impact && d.impact.away)}</div>${d.stale ? '<p class="small muted">Dernière version connue (ESPN injoignable).</p>' : ''}${src}</div>`;
  } catch (e) {
    box.innerHTML = `<div class="card small muted">Compositions indisponibles (${esc(e.message)}).</div>`;
    if (sbox) sbox.innerHTML = '<div class="card small muted">Stats du match indisponibles.</div>';
  }
}
const EV_ICON = { goal: '⚽', pen: '⚽ (pen.)', og: '⚽ (csc)', yellow: '🟨', red: '🟥' };
const evText = e => `${EV_ICON[e.kind] || ''} ${esc(e.player)} ${esc(e.min)}`;
// Liste des matchs : une ligne compacte, buts en premier.
const evLine = evs => {
  const goals = evs.filter(e => /goal|pen|og/.test(e.kind)), cards = evs.filter(e => !/goal|pen|og/.test(e.kind));
  return `<span class="muted">${[...goals, ...cards].map(evText).join(' · ')}</span>`;
};
// Page match : deux colonnes domicile / extérieur.
const evBlock = (evs, home, away) => {
  const col = (side, name) => `<div><b>${esc(name)}</b>${evs.filter(e => e.side === side).map(e => `<div class="small">${evText(e)}</div>`).join('') || '<div class="small muted">–</div>'}</div>`;
  return `<div class="card"><div class="small muted" style="margin-bottom:6px">En direct : buteurs et cartons</div><div class="grid g2">${col('home', home)}${col('away', away)}</div></div>`;
};
async function startLive() {
  clearTimeout(liveTimer);
  const slots = [...document.querySelectorAll('[data-live]')];
  if (!slots.length) return;
  try {
    const { live } = await j('/api/live');
    const lu = document.getElementById('lineups');
    if (lu && lu.dataset.loaded && live[lu.dataset.id] && live[lu.dataset.id].state === 'in') loadLineups(lu.dataset.id); // remplacements en cours de match
    for (const el of document.querySelectorAll('[data-live-ev]')) {
      const lv = live[el.dataset.liveEv];
      el.innerHTML = lv && lv.events && lv.events.length ? (el.dataset.big ? evBlock(lv.events, el.dataset.home, el.dataset.away) : evLine(lv.events)) : '';
    }
    for (const el of slots) {
      const lv = live[el.dataset.live];
      if (!lv) { el.innerHTML = ''; continue; }
      const color = lv.state === 'in' ? 'var(--live)' : 'inherit';
      el.innerHTML = el.dataset.big
        ? ` · <b class="score" style="color:${color}">${lv.state === 'in' ? '● ' : ''}${lv.hg} - ${lv.ag}</b> <span class="muted">(${esc(lv.clock)})</span>`
        : `<b class="score" style="color:${color};font-size:15px">${lv.hg} - ${lv.ag}</b> <span>${esc(lv.clock)}</span>`;
    }
  } catch { /* direct indisponible : on réessaie au prochain tour */ }
  liveTimer = setTimeout(startLive, 30000);
}
window.addEventListener('hashchange', route);
// Identité d'abord (propriétaire / invité / non connecté), puis l'appli : les clés localStorage dépendent de l'espace.
j('/api/me').catch(() => ME).then(me => { ME = me; whoRender(); applyMode(); route(); alertsStart(); });
// Installable (PWA) : service worker minimal, fichiers statiques uniquement (voir sw.js).
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { /* non bloquant (ex. navigateur sans service worker) */ });
