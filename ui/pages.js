// Pages secondaires : Objectifs, Business Lab, Études, Physique, Sommeil, Finances, Historique, Paramètres.
import { S } from './store.js';
import { sleepDialog } from './actions.js';
import { CAT, DAYS, ICON, addDays, api, dateField, dur, empty, euroField, fmtD, fmtDT, goalBar, hm, html, longDate, mins, money, monthLabel, nf, note, numField,
  openDialog, selectField, textField, timeField, toast } from './lib.js';

const st = () => S.st, set = () => S.st.settings;
const del = (t, id) => html`<button class="sm ghost" data-act="del" data-t="${t}" data-id="${id}" aria-label="Supprimer">Supprimer</button>`;
const jp = s => { try { return JSON.parse(s ?? '{}') ?? {}; } catch { return {}; } };
const nowDT = () => st().now;
const subMin = (iso, m) => new Date(Date.parse(iso + ':00Z') - m * 60000).toISOString().slice(0, 16);

// ---------- Objectifs
export async function goals() {
  const w = await api('GET', `/week?date=${st().date}`), g = w.goals, s = set(), b = await api('GET', `/bilan?date=${st().date}`);
  const saved = b.saved.filter(x => x.kind === 'weekly').map(x => jp(x.data))[0] ?? {};
  return html`<h1>Objectifs</h1><p class="sub">Des propositions, pas des contraintes. Si le temps manque, le moteur réduit les objectifs et l’explique ; le sommeil n’est jamais sacrifié. Loisirs : ${dur(s.leisure_daily_min)} par jour protégés, sans culpabilisation.</p>
  ${w.calibration ? note('Calibration : ces objectifs sont informatifs, aucun retard ni échec n’est compté avant le lancement.') : ''}
  <div class="grid g2"><div class="card"><h2>Cette semaine</h2>${goalBar('study', g.study, true)}${goalBar('business', g.business, true)}${goalBar('finance', g.finance, true)}${goalBar('sport', g.sport, false)}${w.notes.map(n => note(n))}
    <div class="small dim">Réalisé = ce que tu as marqué « Terminé » ou saisi. Planifié = créneaux réalisables restants. Rien n’est compté automatiquement.</div></div>
  <div class="card"><h2>Modifier les objectifs</h2><form data-form="goals" class="grid g2">${numField('goal_study_min', s.goal_study_min, 'Études (min/sem.)')}${numField('goal_business_min', s.goal_business_min, 'Business (min/sem.)')}${numField('goal_finance_min', s.goal_finance_min, 'Finances & démarches (min/sem.)')}${numField('sport_weekly', s.sport_weekly, 'Séances de sport/sem.')}${numField('leisure_daily_min', s.leisure_daily_min, 'Détente (min/jour)')}${numField('study_daily_min', s.study_daily_min, 'Études minimum / jour (min)')}<div><button class="primary">Enregistrer</button></div></form></div></div>
  <div class="card"><h2>Bilan hebdomadaire</h2><p class="small dim">Enregistré cette semaine : études ${dur(b.week_minutes.study)}, business ${dur(b.week_minutes.business)}, finances ${dur(b.week_minutes.finance)}, sport ${b.week_minutes.sport_sessions} séance(s).</p>
    <form data-form="weekly" class="grid g3">${[['finances', 'Finances'], ['business', 'Business'], ['etudes', 'Études'], ['physique', 'Physique'], ['bienetre', 'Bien-être']].map(([k, l]) => html`<label class="f">${l}<textarea name="${k}" data-k="text">${saved[k] ?? ''}</textarea></label>`)}<div><button class="primary">Enregistrer le bilan</button></div></form></div>`;
}

// ---------- Business Lab
const KINDS = { problem: 'Problèmes réels', person: 'Personnes concernées', interview: 'Échanges', signal: 'Signaux commerciaux', idea: 'Idées (parking)', commitment: 'Engagements' };
const HINT = { problem: 'Décris une situation vécue où quelqu’un perd du temps ou de l’argent — pas une solution.', person: 'Qui exactement vit ce problème, et comment le joindre ?', interview: 'Avec qui as-tu parlé, et qu’a-t-il réellement dit ou fait ?', signal: 'Ce qui prouve un besoin : utilise déjà un outil, paie déjà, perd du temps chiffré, s’engage…', idea: 'Aucune idée validée pour l’instant : c’est normal. Reviens ici quand des problèmes et des signaux existent.', commitment: 'Ce que tu t’es engagé à faire (et pour quand) — distinct d’une simple idée.' };
const CRIT = [['problem', 'Problème réel'], ['demand', 'Demande observée'], ['feasibility', 'Faisabilité'], ['fit', 'Adéquation avec moi']];
const SIGNALS = [['', 'Type de signal'], ['interet', 'Intérêt exprimé'], ['deja', 'Utilise déjà une solution'], ['paie', 'Paie déjà'], ['perd', 'Perd temps/argent (chiffré)'], ['engage', 'Engagement concret']];
export async function biz() {
  const [rows, main] = await Promise.all([api('GET', '/biz?limit=500'), api('GET', '/biz-main')]);
  const g = st().guide, tab = S.bizTab ?? 'problem', ideas = rows.filter(r => r.kind === 'idea'), cur = g.stages.find(x => x.id === g.current), sel = ideas.find(i => String(i.id) === main.biz_id);
  const score = i => { const sc = jp(i.data).scores ?? {}, r = CRIT.filter(([k]) => sc[k]); return r.length ? `${r.length}/4 critères notés — ${CRIT.map(([k, l]) => `${l} ${sc[k] ?? '—'}`).join(', ')}` : 'Aucun critère noté (pas de preuve)'; };
  const form = tab === 'idea' ? html`${textField('title', '', 'Idée', 'required')}<label class="f">Description<textarea name="body" data-k="text"></textarea></label><fieldset class="crit"><legend class="small dim">Critères : note seulement avec une preuve, sinon laisse « Non noté »</legend>${CRIT.map(([k, l]) => html`<div class="row">${selectField('s_' + k, [['', 'Non noté'], ...[1, 2, 3, 4, 5].map(n => [n, String(n)])], '', l)}${textField('p_' + k, '', 'Preuve')}</div>`)}</fieldset>`
    : html`${textField('title', '', tab === 'problem' ? 'Situation' : tab === 'person' ? 'Personne / profil' : tab === 'interview' ? 'Échange avec' : 'Intitulé', 'required')}<label class="f">Détails, citations, faits<textarea name="body" data-k="text"></textarea></label>${tab === 'signal' ? selectField('sigtype', SIGNALS, '', 'Type') : ''}`;
  return html`<h1>Business Lab</h1><p class="sub">Aucune idée validée aujourd’hui : on commence par des problèmes réels, pas par une solution. Aucune dépense, aucun développement, aucun revenu promis avant une demande prouvée.</p>
  <div class="card guide"><h2>Parcours de découverte</h2><ol class="steps">${g.stages.map(x => html`<li class="${x.done ? 'done' : x.id === g.current ? 'cur' : ''}"><b>${x.label}</b><span class="small dim">${x.progress}</span></li>`)}</ol>
    <div class="note info"><div class="dim small">Prochaine action (${g.next.min} min)</div><div class="big">${g.next.title}</div><div class="small">${g.next.detail}</div>
      <div class="row" style="margin-top:8px"><button class="primary" data-act="planbiz" data-t="${g.next.title}" data-min="${g.next.min}">Planifier cette action</button>${cur.actions.filter(a => a.title !== g.next.title).map(a => html`<button class="sm ghost" data-act="planbiz" data-t="${a.title}" data-min="${a.min}">Autre : ${a.title} (${a.min} min)</button>`)}</div></div></div>
  <div class="grid g2"><div><div class="tabs">${Object.entries(KINDS).map(([k, l]) => html`<button class="${tab === k ? 'on' : ''}" data-act="biztab" data-k="${k}">${l} (${rows.filter(r => r.kind === k).length})</button>`)}</div>
    <details class="card" ${rows.filter(r => r.kind === tab).length ? '' : 'open'}><summary><b>Ajouter — ${KINDS[tab]}</b></summary><form class="grid" data-form="biz" style="margin-top:10px">${form}<button class="primary">Ajouter</button></form></details>
    ${rows.filter(r => r.kind === tab).length ? rows.filter(r => r.kind === tab).map(r => html`<div class="card ${r.status === 'parked' ? 'dimmed' : ''}"><div class="row between"><b>${r.title}</b><span class="row"><span class="pill">${{ open: 'ouvert', done: 'clos', parked: 'parking', selected: 'retenu' }[r.status] ?? r.status}</span>
      ${tab === 'idea' ? html`<button class="sm" data-act="bizmain" data-id="${r.id}">Projet principal</button><button class="sm ghost" data-act="bizstatus" data-id="${r.id}" data-s="${r.status === 'parked' ? 'open' : 'parked'}">${r.status === 'parked' ? 'Sortir du parking' : 'Parking'}</button>` : html`<button class="sm ghost" data-act="bizstatus" data-id="${r.id}" data-s="${r.status === 'done' ? 'open' : 'done'}">${r.status === 'done' ? 'Rouvrir' : 'Clore'}</button>`}${del('biz', r.id)}</span></div>
      ${r.body ? html`<div class="small" style="white-space:pre-wrap">${r.body}</div>` : ''}${jp(r.data).type ? html`<div class="small dim">Signal : ${SIGNALS.find(x => x[0] === jp(r.data).type)?.[1]}</div>` : ''}${tab === 'idea' ? html`<div class="small dim">${score(r)}</div>` : ''}<div class="small dim">${fmtD(r.created.slice(0, 10))}</div></div>`) : empty(`Aucun élément « ${KINDS[tab].toLowerCase()} ».`, HINT[tab])}
  </div><div><div class="card"><h2>Projet principal (un seul)</h2>${sel ? html`<div class="big">${sel.title}</div>` : empty('Aucun projet retenu.', 'Choisis-en un parmi tes idées seulement quand des signaux le soutiennent.')}
    <form data-form="bizmain" class="grid" style="margin-top:10px"><input type="hidden" name="biz_id" value="${main.biz_id ?? ''}" data-k="text">${textField('next_action', main.next_action ?? '', 'Prochaine action concrète (15–60 min)')}
      <label class="f">Je continue si…<textarea name="continue_if" data-k="text">${main.continue_if ?? ''}</textarea></label><label class="f">Je m’arrête si…<textarea name="stop_if" data-k="text">${main.stop_if ?? ''}</textarea></label><button class="primary">Enregistrer</button></form></div>
    <div class="card"><h2>Comparer les idées</h2>${ideas.length ? html`<table><tr><th>Idée</th><th>Critères (preuves seulement)</th></tr>${ideas.map(i => html`<tr><td>${i.title}</td><td class="small">${score(i)}</td></tr>`)}</table>` : empty('Rien à comparer pour l’instant.')}</div></div></div>`;
}

// ---------- Études
const TRACKS = { revision: 'Révisions', projet: 'Projets', cyber: 'Autoformation', stage: 'Recherche d’emploi ou de stage' };
const PRIO = { 1: 'Haute', 2: 'Normale', 3: 'Basse' };
export async function study() {
  const [tasks, done] = await Promise.all([api('GET', '/tasks?limit=500'), api('GET', `/history?date=${addDays(st().date, -60)}&to=${st().date}`)]);
  const tab = S.studyTab ?? 'revision', mine = tasks.filter(t => t.status === 'todo' && t.cat === 'study' && (t.track ?? 'revision') === tab).sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || (a.priority ?? 2) - (b.priority ?? 2));
  const sess = done.days.flatMap(d => d.done).filter(x => x.cat === 'study');
  const shown = sess.filter(x => (x.track ?? '') === tab || (tab === 'revision' && !x.track));
  const g = st().week.goals.study;
  return html`<h1>Études</h1><p class="sub">Au moins ${dur(set().study_daily_min)} par jour souhaité ; ${dur(g.goal)} par semaine. Distingue ce que tu fais seul de ce qui est assisté par IA, si tu veux le suivre.</p>
  <div class="grid g2"><div class="card">${goalBar('study', g, true)}</div><div class="card"><h2>Enregistrer du travail déjà fait</h2><form class="grid g2" data-form="retro">${dateField('date', st().date, 'Date')}${timeField('start', '', 'Début (24 h)')}${numField('minutes', '60', 'Durée (min)', 'required')}${selectField('track', Object.entries(TRACKS), tab, 'Piste')}${textField('title', '', 'Ce que tu as fait', 'required')}${selectField('source', [['', 'Non précisé'], ['autonome', 'Apprentissage autonome'], ['assiste_ia', 'Production assistée par IA']], '', 'Mode')}<div><button class="primary">Enregistrer</button></div></form></div></div>
  <div class="tabs">${Object.entries(TRACKS).map(([k, l]) => html`<button class="${tab === k ? 'on' : ''}" data-act="studytab" data-k="${k}">${l}</button>`)}</div>
  <div class="grid g2"><div class="card"><h2>Échéances et tâches — ${TRACKS[tab]}</h2>
    ${mine.length ? html`<div class="note info"><div class="dim small">Prochaine action concrète</div><b>${mine[0].title}</b> <span class="dim small">${mine[0].est_min} min${mine[0].due ? ` · avant le ${fmtD(mine[0].due)}` : ''}</span></div>` : ''}
    ${mine.length ? html`<table><tr><th>Tâche</th><th>Échéance</th><th>Priorité</th><th>Durée</th><th></th></tr>${mine.map(t => html`<tr><td>${t.title}</td><td>${fmtD(t.due) || '—'}</td><td>${PRIO[t.priority ?? 2]}</td><td>${t.est_min} min</td><td class="row"><button class="sm ok" data-act="taskdone" data-id="${t.id}">Terminé</button><button class="sm ghost" data-act="taskedit" data-id="${t.id}">Modifier</button>${del('tasks', t.id)}</td></tr>`)}</table>` : empty('Aucune échéance pour cette piste.', 'Ajoute un rendu, un examen ou une action concrète.')}
    <form class="grid g2" data-form="studytask" style="margin-top:12px">${textField('title', '', 'Nouvelle échéance / action', 'required')}${dateField('due', '', 'Échéance', false)}${selectField('priority', Object.entries(PRIO), '2', 'Priorité')}${numField('est_min', '60', 'Durée estimée (min)')}<input type="hidden" name="track" value="${tab}" data-k="text"><div><button class="primary">Ajouter</button></div></form></div>
  <div class="card"><h2>Sessions effectuées</h2>${shown.length ? html`<table><tr><th>Date</th><th>Durée</th><th>Détail</th><th></th></tr>${shown.slice(-15).reverse().map(x => html`<tr><td>${fmtD(x.date)} ${hm(x.start)}</td><td>${dur(x.minutes)}</td><td>${x.title}${x.source ? html` <span class="pill">${x.source === 'assiste_ia' ? 'assisté IA' : 'autonome'}</span>` : ''}</td><td class="row"><button class="sm ghost" data-act="doneedit" data-id="${x.id}">Modifier</button>${del('done', x.id)}</td></tr>`)}</table>` : empty('Aucune session enregistrée sur 60 jours.', 'Marque « Terminé » dans Aujourd’hui ou saisis du travail réalisé hors planning.')}</div></div>`;
}

// ---------- Physique
function chart(points, unit) {
  const W = 520, H = 160, P = 28, xs = points.map(p => Date.parse(p.date)), ys = points.map(p => p.v), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const X = x => (x1 === x0 ? W / 2 : P + ((x - x0) / (x1 - x0)) * (W - 2 * P)), Y = y => (y1 === y0 ? H / 2 : H - P - ((y - y0) / (y1 - y0)) * (H - 2 * P));
  return html`<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Évolution mesurée"><polyline fill="none" stroke="var(--accent)" stroke-width="2" points="${points.map(p => `${X(Date.parse(p.date))},${Y(p.v)}`).join(' ')}"/>
    ${points.map(p => html`<circle cx="${X(Date.parse(p.date))}" cy="${Y(p.v)}" r="3.5" fill="var(--accent)"><title>${fmtD(p.date)} : ${nf(p.v)} ${unit}</title></circle>`)}
    <text x="4" y="${Y(y1) + 4}" class="ax">${nf(y1)}</text><text x="4" y="${Y(y0) + 4}" class="ax">${nf(y0)}</text><text x="${P}" y="${H - 6}" class="ax">${fmtD(points[0].date)}</text><text x="${W - P}" y="${H - 6}" class="ax" text-anchor="end">${fmtD(points.at(-1).date)}</text></svg>`;
}
export async function sport() {
  const [h, ws, w] = await Promise.all([api('GET', `/history?date=${addDays(st().date, -120)}&to=${st().date}`), api('GET', '/weights?limit=500'), api('GET', `/week?date=${st().date}`)]);
  const sessions = h.days.flatMap(d => d.done).filter(x => x.cat === 'sport'), planned = w.days.flatMap(d => d.items.filter(i => i.cat === 'sport' && !['done', 'skipped'].includes(i.status)));
  const pts = [...ws].reverse().map(r => ({ date: r.date, v: r.kg }));
  return html`<h1>Physique</h1><p class="sub">Progression douce et ajustable ; aucun régime, aucune cible de poids, aucun programme intensif. En cas de doute (poids, douleur, reprise), consulte un médecin.</p>
  <div class="grid g2"><div class="card"><h2>Séances</h2>${goalBar('sport', w.goals.sport, false)}<h3>Prochaines séances</h3>${planned.length ? planned.map(i => html`<div class="prio"><b>${fmtD(i.start.slice(0, 10))} ${hm(i.start)}</b> — ${i.title}<div class="small dim">${i.why}</div></div>`) : empty('Aucune séance planifiée.', 'Fatigue, mission, récupération ou jours consécutifs peuvent l’expliquer.')}
    <h3>Enregistrer une séance</h3><form class="row" data-form="workout">${dateField('date', st().date, 'Date')}${timeField('start', '18:00', 'Début')}${numField('minutes', '45', 'Durée (min)', 'required')}${textField('title', '', 'Détail (optionnel)')}<button class="primary">Ajouter</button></form>
    <h3>Historique</h3>${sessions.length ? html`<table>${sessions.slice().reverse().slice(0, 15).map(x => html`<tr><td>${fmtD(x.date)} ${hm(x.start)}</td><td>${dur(x.minutes)}</td><td>${x.title}</td><td class="row"><button class="sm ghost" data-act="doneedit" data-id="${x.id}">Modifier</button>${del('done', x.id)}</td></tr>`)}</table>` : empty('Aucune séance enregistrée.')}</div>
  <div class="card"><h2>Poids</h2><div class="small dim">Aucun objectif imposé : tu notes tes mesures si tu le souhaites.</div>
    <form class="row" data-form="weight" style="margin:10px 0">${dateField('date', st().date, 'Date')}${numField('kg', '', 'Poids (kg)', 'required')}<button class="primary">Ajouter</button></form>
    ${pts.length >= 3 ? chart(pts, 'kg') : empty('Graphique disponible dès 3 mesures.', `${pts.length} mesure(s) enregistrée(s).`)}
    ${ws.length ? html`<table>${ws.slice(0, 12).map(r => html`<tr><td>${fmtD(r.date)}</td><td>${nf(r.kg)} kg</td><td class="row"><button class="sm ghost" data-act="weightedit" data-id="${r.id}">Modifier</button>${del('weights', r.id)}</td></tr>`)}</table>` : ''}</div></div>`;
}

// ---------- Sommeil
const avg = (rows, from) => { const v = rows.filter(r => r.bed && r.wake && r.wake.slice(0, 10) >= from).map(r => mins(r.bed, r.wake)).filter(m => m > 0); return v.length ? { n: v.length, m: v.reduce((a, b) => a + b, 0) / v.length } : null; };
export async function sleep() {
  const rows = await api('GET', '/sleep_log?limit=400'), d = st().day, s = set(), a7 = avg(rows, addDays(st().date, -7)), a30 = avg(rows, addDays(st().date, -30));
  return html`<h1>Sommeil</h1><p class="sub">Objectif ${s.sleep_hours} h · coucher ${s.bed_current} → cible ${s.bed_target}, recul de ${s.bed_step_min} min par semaine dès le lancement. Le prévu n’est jamais pris pour du réel.</p>
  <div class="grid g3"><div class="card"><h2>Prévu</h2>${d.sleep.last ? html`<div class="dim small">Nuit passée</div><b>${dur(d.sleep.last.planned_min)}</b> ${d.sleep.last.real_min !== null ? html`<span class="dim">· réel ${dur(d.sleep.last.real_min)}</span>` : ''}` : ''}
    <div class="dim small" style="margin-top:8px">Nuit à venir</div>${d.sleep.bed ? html`<b>${hm(d.sleep.bed)} → ${hm(d.sleep.wake)}</b> · ${dur(d.sleep.planned_min)}` : 'après la mission'}<div style="margin-top:8px"><button class="sm" data-act="quick" data-q="bed">Choisir mon coucher</button></div></div>
    <div class="card"><h2>Moyennes réelles</h2>${a7 ? html`<div>7 jours : <b>${dur(a7.m)}</b> <span class="dim small">(${a7.n} nuits)</span></div>` : html`<div class="dim">7 jours : pas de données</div>`}${a30 ? html`<div>30 jours : <b>${dur(a30.m)}</b> <span class="dim small">(${a30.n} nuits)</span></div>` : html`<div class="dim">30 jours : pas de données</div>`}</div>
    <div class="card"><h2>Coucher progressif</h2><form data-form="bedcfg" class="grid">${timeField('bed_current', s.bed_current, 'Coucher actuel')}${timeField('bed_target', s.bed_target, 'Coucher cible')}${numField('bed_step_min', s.bed_step_min, 'Recul par semaine (min)')}<button>Enregistrer</button></form></div></div>
  <div class="card"><div class="row between"><h2>Nuits enregistrées</h2><button class="primary" data-act="quick" data-q="sleep">Enregistrer une nuit</button></div>
    ${rows.length ? html`<table><tr><th>Réveil</th><th>Coucher</th><th>Durée</th><th>Qualité</th><th></th></tr>${rows.filter(r => r.bed && r.wake).slice(0, 20).map(r => html`<tr><td>${fmtDT(r.wake)}</td><td>${fmtDT(r.bed)}</td><td>${dur(mins(r.bed, r.wake))}</td><td>${r.quality ?? '—'}</td><td class="row"><button class="sm ghost" data-act="sleepedit" data-id="${r.id}">Corriger</button>${del('sleep_log', r.id)}</td></tr>`)}</table>` : empty('Aucune nuit enregistrée.', 'Saisis coucher et réveil : le passage de minuit est géré, tu peux le corriger.')}</div>`;
}

// ---------- Finances
export async function finance() {
  const [rows, rec, tasks] = await Promise.all([api('GET', '/finance?limit=2000'), api('GET', '/fin_recurring'), api('GET', '/tasks?limit=500')]);
  const ym = S.finMonth ?? st().date.slice(0, 7), mo = rows.filter(r => r.date.startsWith(ym)), sum = (xs, ks) => xs.filter(r => ks.includes(r.kind)).reduce((a, r) => a + r.amount_cents, 0);
  const inc = sum(mo, ['income']), exp = sum(mo, ['expense']), debt = sum(rows, ['debt']) - sum(rows, ['debt_payment']), sav = sum(rows, ['saving']) - sum(rows, ['saving_out']);
  const KIND = { income: 'Revenu', expense: 'Dépense', debt: 'Dette contractée', debt_payment: 'Remboursement de dette', saving: 'Épargne (versement)', saving_out: 'Épargne (retrait)' };
  const paid = r => mo.some(x => x.label === r.label && x.kind === r.kind);
  const adm = tasks.filter(t => t.status === 'todo' && t.cat === 'finance');
  return html`<h1>Finances</h1><p class="sub">Uniquement ce que tu enregistres.  Aucune projection ni estimation n’est faite ici.</p>
  <div class="row bar2"><button data-act="finm" data-n="-1" aria-label="Mois précédent">←</button><b class="mlabel">${monthLabel(ym)}</b><button data-act="finm" data-n="1" aria-label="Mois suivant">→</button></div>
  <div class="grid g4"><div class="card"><div class="dim small">Revenus du mois</div><div class="big">${money(inc)}</div></div><div class="card"><div class="dim small">Dépenses du mois</div><div class="big">${money(exp)}</div></div>
    <div class="card"><div class="dim small">Dettes restantes (cumul)</div><div class="big">${money(debt)}</div></div><div class="card"><div class="dim small">Épargne réelle (cumul)</div><div class="big">${money(sav)}</div></div></div>
  <div class="grid g2"><div class="card"><h2>Ajouter une opération</h2><form class="grid g2" data-form="fin">${dateField('date', st().date, 'Date')}${textField('label', '', 'Libellé', 'required')}${euroField('amount', null, 'Montant (€)')}${selectField('kind', Object.entries(KIND), 'expense', 'Type')}<div><button class="primary">Ajouter</button></div></form></div>
    <div class="card"><h2>Charges et revenus récurrents</h2>${rec.length ? html`<table>${rec.map(r => html`<tr><td>${r.label}</td><td>le ${r.day}</td><td>${money(r.amount_cents)}</td><td>${paid(r) ? html`<span class="pill">enregistré</span>` : html`<button class="sm" data-act="recpay" data-id="${r.id}">Enregistrer ce mois</button>`}</td><td>${del('fin_recurring', r.id)}</td></tr>`)}</table>` : empty('Aucune charge récurrente.', 'Loyer, abonnement, remboursement… saisis-les une fois.')}
      <form class="row" data-form="rec" style="margin-top:10px">${textField('label', '', 'Libellé', 'required')}${euroField('amount', null, 'Montant (€)')}${numField('day', '1', 'Jour du mois', 'required')}${selectField('kind', [['expense', 'Dépense'], ['income', 'Revenu'], ['saving', 'Épargne'], ['debt_payment', 'Remboursement']], 'expense', 'Type')}<button>Ajouter</button></form></div></div>
  <div class="grid g2"><div class="card"><h2>Opérations de ${monthLabel(ym)}</h2>${mo.length ? html`<table>${mo.sort((a, b) => b.date.localeCompare(a.date)).map(r => html`<tr><td>${fmtD(r.date)}</td><td>${r.label}</td><td>${KIND[r.kind]}</td><td>${money(r.amount_cents)}</td><td class="row"><button class="sm ghost" data-act="finedit" data-id="${r.id}">Modifier</button>${del('finance', r.id)}</td></tr>`)}</table>` : empty('Aucune opération ce mois-ci.')}</div>
    <div class="card"><h2>Démarches administratives</h2>${goalBar('finance', st().week.goals.finance, true)}${adm.length ? adm.map(t => html`<div class="row between"><span>${t.title} <span class="dim small">${t.due ? `avant le ${fmtD(t.due)}` : ''}</span></span><span class="row"><button class="sm ok" data-act="taskdone" data-id="${t.id}">Terminé</button>${del('tasks', t.id)}</span></div>`) : empty('Aucune démarche en attente.')}
      <form class="row" data-form="findemarche" style="margin-top:10px">${textField('title', '', 'Démarche', 'required')}${dateField('due', '', 'Échéance', false)}<button>Ajouter</button></form></div></div>`;
}

// ---------- Historique
export async function history() {
  const to = S.histTo ?? st().date, from = S.histFrom ?? addDays(to, -6), h = await api('GET', `/history?date=${from}&to=${to}`);
  const statusOf = (p, day) => {
    if (p.fixed) return ['obligation', 'dim'];
    if (day.done.some(x => x.cat === p.cat && x.title === p.title)) return ['réalisé', 'ok'];
    if (day.skipped.some(x => x.cat === p.cat && x.title === p.title)) return ['ignoré', 'warn'];
    if (day.postponed.some(x => x.text === p.title)) return ['reporté', 'warn'];
    return day.date < st().date ? ['non réalisé', 'bad'] : ['prévu', 'dim'];
  };
  return html`<h1>Historique</h1>
  <div class="row bar2"><form class="row" data-form="period">${dateField('from', from, 'Du')}${dateField('to', to, 'Au')}<button>Afficher</button></form><button class="sm" data-act="period" data-d="0">Aujourd’hui</button><button class="sm" data-act="period" data-d="7">7 jours</button><button class="sm" data-act="period" data-d="30">30 jours</button>
    <span class="grow"></span><a class="btn" href="/api/export" download>Exporter (JSON)</a><button data-act="backup">Sauvegarde locale</button></div>
  <div class="grid g2"><div>${h.days.length ? h.days.map(day => html`<div class="card"><h2>${longDate(day.date)}</h2>
    ${day.planned.length ? html`<div class="dim small">Prévu au premier plan du jour</div><table>${day.planned.map(p => { const [t, k] = statusOf(p, day); return html`<tr><td class="tm">${hm(p.start)}–${hm(p.end)}</td><td>${ICON[p.cat]} ${p.title}</td><td><span class="pill ${k}">${t}</span></td></tr>`; })}</table>` : html`<div class="dim small">Pas de plan figé pour ce jour (l’application n’était pas ouverte).</div>`}
    ${day.done.length ? html`<div class="dim small" style="margin-top:8px">Réalisé</div>${day.done.map(x => html`<div>✓ ${hm(x.start)} ${x.title} <span class="dim small">${dur(x.minutes)}</span></div>`)}` : ''}
    ${day.skipped.length ? html`<div class="dim small" style="margin-top:8px">Ignoré</div>${day.skipped.map(x => html`<div>⊘ ${hm(x.start)} ${x.title}</div>`)}` : ''}
    ${day.postponed.length ? html`<div class="dim small" style="margin-top:8px">Reporté</div>${day.postponed.map(x => html`<div>↷ ${x.text}</div>`)}` : ''}</div>`) : empty('Rien sur cette période.', 'Le prévu est figé à la première ouverture de chaque jour.')}</div>
  <div class="card"><h2>Adaptations du planning</h2>${h.changes.length ? h.changes.map(x => html`<div class="adapt"><div class="dim small">${fmtDT(x.at)}</div><b>« ${x.text} »</b><div class="small">${x.summary}</div></div>`) : empty('Aucune adaptation sur la période.')}</div></div>`;
}

// ---------- Paramètres
const SECTIONS = [
  ['rhythm', 'Rythme et sommeil', [['wake', 'Réveil (jours d’école)', 'time'], ['depart', 'Départ du domicile', 'time'], ['weekend_wake', 'Réveil week-end', 'time'], ['bed_current', 'Coucher actuel', 'time'], ['bed_target', 'Coucher cible', 'time'], ['bed_step_min', 'Recul du coucher (min/semaine)', 'num'], ['sleep_hours', 'Sommeil visé (heures)', 'num'], ['sleep_deficit_warn_min', 'Seuil d’alerte de déficit (min)', 'num'], ['wind_down_min', 'Préparation du coucher (min)', 'num']]],
  ['transport', 'Transport et école', [['transit_out_min', 'Trajet aller (min)', 'num'], ['transit_back_min', 'Trajet retour (min)', 'num'], ['school_end_default', 'Fin de cours supposée', 'time'], ['margin_min', 'Marge autour des trajets (min)', 'num'], ['decompress_min', 'Retour & douche après les cours (min)', 'num'], ['transit_activity', 'Suggérer une lecture légère en transport (si sûr)', 'bool']]],
  ['gym', 'Salle et sport', [['gym_trip_car_min', 'Trajet salle en voiture (min)', 'num'], ['gym_trip_bus_min', 'Trajet salle en bus (min)', 'num'], ['sport_start_min', 'Durée de séance au départ (min)', 'num'], ['sport_max_min', 'Durée maximale (min)', 'num'], ['shower_min', 'Douche après séance (min)', 'num']]],
  ['shifts', 'Missions / gardes / shifts', [['shift_travel_min', 'Trajet pro par défaut (min) — vide = inconnu, rien n’est inventé', 'numnull'], ['post_shift_wind_min', 'Délai avant le sommeil après mission (min)', 'num']]],
  ['planning', 'Planning', [['free_margin_min', 'Marge libre — jour d’école (min)', 'num'], ['free_margin_off_min', 'Marge libre — autres jours (min)', 'num'], ['leisure_floor_min', 'Détente minimale en urgence (min)', 'num'], ['leisure_min_chunk', 'Bloc de détente minimal (min)', 'num'], ['min_block_min', 'Bloc de travail minimal (min)', 'num'], ['max_tasks_per_day', 'Tâches maximum par jour', 'num'], ['dinner_min', 'Durée du dîner (min)', 'num'], ['lunch_min', 'Durée du déjeuner (min)', 'num'], ['launch_date', 'Date de début (avant : période de calibration)', 'date'], ['timezone', 'Fuseau horaire', 'text']]],
  ['notif', 'Notifications', [['notify_enabled', 'Notifications actives', 'bool'], ['notify_lead_min', 'Préavis (min)', 'num'], ['notify_transit_lead_min', 'Préavis transport (min)', 'num'], ['notify_all', 'Notifier aussi les blocs flexibles', 'bool']]],
  ['profile', 'Profil', [['lang', 'Langue / Language', 'lang'], ['profile.name', 'Prénom', 'text'], ['profile.school', 'École', 'text'], ['profile.home', 'Domicile', 'text'], ['profile.gym', 'Salle', 'text']]],
];
const gp = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
export async function settings() {
  const s = set(), [sh, ev] = [st().shifts, st().events];
  return html`<h1>Paramètres</h1><p class="sub">Tout est modifiable. Chaque section est validée avant enregistrement ; en cas d’erreur, rien n’est modifié. Données locales uniquement, aucune télémétrie.</p>
  <div class="grid g3">${SECTIONS.map(([id, title, fs]) => html`<form class="card" data-form="set:${id}"><h2>${title}</h2><div class="grid">${fs.map(([k, l, ty]) => ty === 'bool' ? html`<label class="row chk"><input type="checkbox" name="${k}" ${gp(s, k) ? 'checked' : ''}> ${l}</label>`
      : ty === 'lang' ? selectField(k, [['en', 'English'], ['fr', 'Français']], gp(s, k), l) : ty === 'time' ? timeField(k, gp(s, k), l) : ty === 'date' ? dateField(k, gp(s, k), l) : ty === 'text' ? textField(k, gp(s, k), l) : numField(k, gp(s, k), l, ty === 'numnull' ? '' : 'required'))}
    ${id === 'rhythm' ? html`<fieldset class="row"><legend class="dim small">Jours d’école</legend>${DAYS.map((d, n) => html`<label class="row small chk"><input type="checkbox" name="sd${n}" ${s.school_days.includes(n) ? 'checked' : ''}> ${d.slice(0, 3)}.</label>`)}</fieldset><label class="f">Sujets d’étude (un par ligne)<textarea name="study_topics" data-k="text">${s.study_topics.join('\n')}</textarea></label>` : ''}</div><button class="primary" style="margin-top:10px">Enregistrer</button></form>`)}</div>
  <div class="grid g2"><div class="card"><h2>Missions</h2>${sh.length ? sh.map(x => html`<div class="row between"><span>${fmtDT(x.start)} → ${fmtDT(x.end)} <span class="dim small">· trajet ${x.travel_min == null ? 'inconnu' : x.travel_min + ' min'}</span></span><span class="row"><span class="pill">${x.status === 'cancelled' ? 'annulée' : 'prévue'}</span>${x.status !== 'cancelled' ? html`<button class="sm ghost" data-act="shiftcancel" data-id="${x.id}">Annuler</button>` : ''}<button class="sm ghost" data-act="shifttravel" data-id="${x.id}">Trajet…</button>${del('shifts', x.id)}</span></div>`) : empty('Aucune mission annoncée.')}<div style="margin-top:10px"><button data-act="quick" data-q="shift">Ajouter une mission</button></div></div>
  <div class="card"><h2>Événements fixes et échéances</h2>${ev.length ? ev.map(x => html`<div class="row between"><span>${fmtDT(x.start)} ${x.title} <span class="pill">${x.kind === 'deadline' ? 'échéance' : 'fixe'}</span></span>${del('events', x.id)}</div>`) : empty('Aucun événement à venir.')}
    <form class="grid g2" data-form="event" style="margin-top:10px">${textField('title', '', 'Titre', 'required')}${selectField('kind', [['fixed', 'Événement / rendez-vous'], ['deadline', 'Échéance (jour)'], ['vacation', 'Vacances scolaires (plage de jours)']], 'fixed', 'Type')}${dateField('date', st().date, 'Date (ou premier jour)')}${dateField('date_end', '', 'Dernier jour (vacances)', false)}${timeField('start', '', 'Début (24 h)', false)}${timeField('end', '', 'Fin (24 h)', false)}${numField('weeks', '', 'Répéter chaque semaine, nb de fois (option)')}<div><button class="primary">Ajouter</button></div></form></div></div>
  <div class="card"><h2>Trajets réels (le moteur apprend)</h2><div class="small dim">Durées utilisées : aller ${s.transit_out_min} min, retour ${s.transit_back_min} min (${s.transit_source === 'learned' ? 'apprises sur tes trajets' : 'configurées — dès 3 trajets par sens, la médiane des 5 derniers les remplace'}).</div><div style="margin-top:10px"><button data-act="quick" data-q="trip">Enregistrer un trajet réel</button></div></div>`;
}

/** Enregistre une section de paramètres : les valeurs viennent déjà validées par readForm. */
export function settingsPatch(id, v, form) {
  const fs = SECTIONS.find(x => x[0] === id)[2], patch = {};
  for (const [k, , ty] of fs) {
    const val = ty === 'bool' ? form.elements[k].checked : ty === 'text' ? (v[k] ?? '') : v[k], root = k.split('.')[0]; // an empty optional text field is '', not null
    if (ty === 'numnull' && (val === null || val === undefined)) { patch[k] = null; continue; }
    if (k.includes('.')) { patch[root] ??= { ...set()[root] }; patch[root][k.split('.')[1]] = val; } else patch[k] = val;
  }
  if (id === 'rhythm') { patch.school_days = DAYS.map((_, n) => n).filter(n => form.elements['sd' + n].checked); patch.study_topics = String(v.study_topics ?? '').split('\n').map(x => x.trim()).filter(Boolean); }
  return patch;
}
export { openDialog, toast, subMin, nowDT };
