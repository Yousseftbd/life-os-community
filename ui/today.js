// Page « Aujourd'hui » : activité en cours, sommeil, temps libre, changements rapides, planning.
import { S, reg } from './store.js';
import { itemActions } from './actions.js';
import { CAT, ICON, MODES, DAYS, dur, fmtD, goalBar, hm, html, longDate, mins, note, empty, numField, selectField, textField, timeField } from './lib.js';

/** Première utilisation : quelques réglages essentiels ; tout reste modifiable dans Paramètres. */
const setupCard = s => html`<form class="card" data-form="setup"><h2>Bienvenue — configure ta journée</h2>
  <p class="small dim">Quelques réglages pour adapter le planning à ta vie. Tout est modifiable plus tard dans Paramètres ; rien ne quitte cet ordinateur.</p>
  <div class="grid g3">${selectField('lang', [['en', 'English'], ['fr', 'Français']], navigator.language?.startsWith('fr') ? 'fr' : 'en', 'Langue / Language')}${textField('timezone', s.timezone, 'Fuseau horaire', 'required')}${timeField('wake', s.wake, 'Réveil (jours à horaires fixes)')}${timeField('depart', s.depart, 'Départ du domicile')}${numField('transit_out_min', s.transit_out_min, 'Trajet aller (min)', 'required')}${numField('transit_back_min', s.transit_back_min, 'Trajet retour (min)', 'required')}${timeField('school_end_default', s.school_end_default, 'Fin de journée fixe supposée')}${timeField('bed_target', s.bed_target, 'Coucher')}${numField('sleep_hours', s.sleep_hours, 'Sommeil visé (heures)', 'required')}</div>
  <fieldset class="row"><legend class="dim small">Jours à horaires fixes (cours, travail)</legend>${DAYS.map((d, n) => html`<label class="row small chk"><input type="checkbox" name="sd${n}" ${s.school_days.includes(n) ? 'checked' : ''}> ${d.slice(0, 3)}.</label>`)}</fieldset>
  <div class="row" style="margin-top:10px"><button class="primary">Enregistrer et commencer</button><button type="button" class="ghost" data-act="skipsetup">Plus tard (garder les valeurs par défaut)</button></div></form>`;
const demoBanner = html`<div class="note info"><b>Mode démonstration</b> — toutes les données affichées sont synthétiques (fictives). Rien n’est lié à une vraie personne.</div>`;

function row(i) {
  reg(i);
  const cross = i.end.slice(0, 10) !== i.start.slice(0, 10) ? html` <span class="pill">→ ${fmtD(i.end.slice(0, 10))}</span>` : '';
  const quiet = ['sleep', 'transit', 'prep'].includes(i.cat);
  return html`<div class="it ${i.cat} ${i.status} ${quiet ? 'quiet' : ''}"><span class="tm">${hm(i.start)}–${hm(i.end)}</span>
    <span class="body"><span class="t"><span aria-hidden="true">${ICON[i.cat] ?? ''}</span> ${i.title}</span>${cross}${i.status === 'skipped' ? html` <span class="pill">ignoré</span>` : ''}${i.pin ? html` <span class="pill">fixé</span>` : ''}${i.overlay ? html` <span class="pill">bonus</span>` : ''}
      ${i.why && !quiet && i.status !== 'past' ? html`<div class="why">${i.why}</div>` : ''}</span><span class="acts">${itemActions(i)}</span></div>`;
}

const sleepCard = d => {
  const s = d.sleep, goal = S.st.settings.sleep_hours * 60, l = s.last;
  return html`<div class="card"><h2>Sommeil</h2>
    <div class="dim small">Nuit passée</div>
    ${l ? html`<div><b>${hm(l.start)} → ${hm(l.end)}</b> · prévu ${dur(l.planned_min)}${l.real_min !== null ? html` · <b>réel ${dur(l.real_min)}</b>` : html` · <span class="dim">réel non saisi</span> <button class="sm ghost" data-act="quick" data-q="sleep">Saisir</button>`}</div>
      ${(l.real_min ?? l.planned_min) < goal ? html`<div class="small warn">Déficit ${dur(goal - (l.real_min ?? l.planned_min))} (objectif ${S.st.settings.sleep_hours} h)</div>` : ''}` : html`<div class="dim">Aucune nuit précédente dans cette journée.</div>`}
    <div class="dim small" style="margin-top:10px">Nuit à venir</div>
    ${s.bed ? html`<div><b>${hm(s.bed)} → ${hm(s.wake)}</b> · ${dur(s.planned_min)} prévues</div>
      ${s.deficit_min >= S.st.settings.sleep_deficit_warn_min ? html`<div class="small warn">Déficit ${dur(s.deficit_min)} : objectif ${S.st.settings.sleep_hours} h${s.bed_for_goal ? `, coucher à ${hm(s.bed_for_goal)}` : ''}</div>` : html`<div class="small ok">Objectif de sommeil respecté.</div>`}
      <button class="sm" data-act="quick" data-q="bed">Choisir mon coucher</button>` : html`<div>Mission cette nuit : le sommeil de récupération suit la mission.</div>`}</div>`;
};
const freeCard = d => html`<div class="card"><h2>Temps libre</h2><div class="big">${dur(d.free_min)}</div><div class="dim small">Marge visée : ${dur(d.margin_target_min)} — conservée volontairement, jamais remplie d’office.</div>
  ${d.free_blocks.length ? html`<ul class="plain">${d.free_blocks.slice(0, 4).map(b => html`<li>${hm(b.start)}–${hm(b.end)} <span class="dim">(${dur(mins(b.start, b.end))})</span></li>`)}</ul>` : empty('Aucun créneau libre continu.', 'Journée chargée : les repas, trajets et la détente occupent le reste.')}</div>`;

export function today() {
  const s = S.st, d = s.day, { current, next } = s.next, cur = current && current.cat !== 'sleep' ? current : null, focus = cur ?? next;
  const nowT = hm(s.now), idx = d.items.findIndex(i => i.start > s.now && i.status !== 'done');
  const list = [];
  d.items.forEach((i, n) => { if (n === idx) list.push(html`<div class="nowline" data-t="${nowT}"></div>`); list.push(row(i)); });
  const g = s.week.goals, QB = (q, label, ic, arg = '') => html`<button data-act="quick" data-q="${q}" ${arg ? html`data-arg="${arg}"` : ''}><span aria-hidden="true">${ic}</span> ${label}</button>`;
  const sleeping = current?.cat === 'sleep';
  return html`
  <header class="head"><div><h1 class="cap">${longDate(s.date)}</h1><div class="sub"><span class="clock" id="clk">${nowT}</span> · Mode <span class="pill mode-${d.mode}">${MODES[d.mode]}</span> <span class="dim">${d.mode_reason}</span></div></div></header>
  ${s.settings.demo_mode ? demoBanner : ''}${s.settings.setup_done ? '' : setupCard(s.settings)}
  ${d.calibration ? note(html`<b>Calibration</b> jusqu’au ${fmtD(addDay(s.launch, -1))} : teste librement toutes les fonctions, aucun retard ni échec n’est compté. Lancement officiel le ${fmtD(s.launch)}. Les vraies échéances restent actives.`, 'info') : ''}
  ${d.deadlines.map(x => note(html`Échéance aujourd’hui : <b>${x.title}</b>`, 'bad'))}${d.conflicts.map(c => note(c.text, 'bad'))}
  ${d.suggestions.map(x => html`<div class="note info row between"><span>${x.text}</span><button class="sm" data-act="say" data-text="${x.say}">${x.label}</button></div>`)}
  <section class="top3"><div class="card hero ${focus ? focus.cat : ''}"><div class="dim small">${cur ? 'En cours' : sleeping ? 'En cours : sommeil' : 'Prochaine action'}</div>
    ${focus ? html`<div class="big">${ICON[focus.cat]} ${focus.title}</div><div class="dim">${hm(focus.start)} → ${hm(focus.end)}${!cur ? ` · dans ${dur(mins(s.now, focus.start))}` : ` · se termine dans ${dur(mins(s.now, focus.end))}`}</div>${focus.why ? html`<div class="small dim">${focus.why}</div>` : ''}<div class="acts">${itemActions(reg(focus))}</div>` : empty('Rien de prévu pour la suite de la journée.')}
    ${cur && next && next !== cur ? html`<div class="small dim" style="margin-top:8px">Ensuite : <b>${next.title}</b> à ${hm(next.start)}</div>` : ''}</div>${sleepCard(d)}${freeCard(d)}</section>
  <section class="cols"><div>
    <div class="card"><h2>Changement rapide</h2><div class="quick">
      ${QB('fatigue', 'Fatigué', '😴')}${QB('baddsleep', 'Mal dormi', '🥱')}${QB('car', 'J’ai la voiture', '🚗')}${QB('shift', 'Mission de nuit', '🌃')}${QB('delay', 'Retard transport', '🚆')}${QB('school', 'Fin des cours', '🎓')}${QB('incident', 'Imprévu', '⚡')}${QB('trip', 'Trajet réel', '🕘')}${QB('shiftcancel', 'Pas de mission', '↩')}
      <select id="modesel" aria-label="Changer de mode"><option value="">Mode…</option>${Object.entries(MODES).map(([k, v]) => html`<option value="${k}" ${k === d.mode ? 'disabled' : ''}>${v}</option>`)}</select></div>
      <form class="row" data-form="say"><input type="text" name="text" placeholder="Dis-moi ce qui t’arrive, comme tu veux : « bus raté, j’arrive à 11h, je suis claqué »…" autocomplete="off" aria-label="Déclaration libre"><button class="primary">Appliquer</button></form>
      ${S.reply ? html`<div class="note ${S.reply.ok ? 'ok' : 'info'}"><div class="row between"><b>${S.reply.reply}</b>${S.reply.ok ? html`<button class="sm" data-act="undo">Annuler</button>` : ''}</div>
        ${S.reply.proposal && S.pending ? html`<ul class="small">${S.pending.actions.map(a => html`<li>${describe(a)}</li>`)}</ul><div class="quick"><button class="sm primary" data-act="apply">Appliquer</button><button class="sm ghost" data-act="dismiss">Ignorer</button></div>` : ''}
        ${S.chat?.length ? html`<div class="quick"><button class="sm ghost" data-act="dismiss">Nouvelle conversation</button></div>` : ''}
        ${S.reply.clarify ? html`<div class="quick">${S.reply.clarify.options.map(o => html`<button class="sm" data-act="say" data-text="${o.text}">${o.label}</button>`)}</div>` : ''}
        ${(S.reply.changes ?? []).length ? html`<div class="small dim">Ce qui a changé :</div><ul class="small">${S.reply.changes.map(c => html`<li>${c}</li>`)}</ul>` : S.reply.ok ? html`<div class="small dim">Aucune activité déplacée aujourd’hui.</div>` : ''}</div>` : ''}</div>
    <h2 class="sec">Planning du jour</h2><div class="tl">${list}</div>
  </div><div>
    <div class="card"><h2>Priorités</h2>${d.items.filter(i => i.task_id && i.status !== 'done').map(i => html`<div class="prio">• <b>${i.title}</b> <span class="dim small">${hm(i.start)}</span></div>`)}
      ${d.deferred_tasks.map(t => html`<div class="dim small">↷ ${t.title} — ${t.reason}</div>`)}
      ${!d.items.some(i => i.task_id && i.status !== 'done') && !d.deferred_tasks.length ? empty('Aucune tâche en attente.', 'Ajoute-en une ci-dessous : elle sera placée dans le planning.') : ''}
      <form class="row" data-form="task" style="margin-top:10px"><input type="text" name="title" placeholder="Nouvelle tâche" required aria-label="Titre"><input type="text" inputmode="numeric" name="est_min" value="30" style="width:64px" aria-label="Minutes" data-k="num"><button>Ajouter</button></form>
      <div class="small dim" style="margin-top:8px">Business — prochaine étape : <b>${s.guide.next_action}</b></div></div>
    <div class="card"><h2>Cette semaine</h2>${goalBar('study', g.study, true)}${goalBar('business', g.business, true)}${goalBar('finance', g.finance, true)}${goalBar('sport', g.sport, false)}</div>
    ${d.notes.length ? html`<div class="card"><h2>Explications</h2>${d.notes.map(n => note(n, 'info'))}</div>` : ''}
    <details class="card"><summary><b>Bilan du jour</b></summary><form data-form="bilan" class="grid" style="margin-top:10px"><label class="f">Fatigue ressentie (1–5)<select name="fatigue" data-k="text"><option value="">—</option>${[1, 2, 3, 4, 5].map(n => html`<option>${n}</option>`)}</select></label>
      <label class="f">Ajustements nécessaires<textarea name="adjust" data-k="text"></textarea></label><button>Enregistrer</button></form>
      <div class="small dim" style="margin-top:8px">Réalisé : ${d.items.filter(i => i.status === 'done').length} · Ignoré : ${d.items.filter(i => i.status === 'skipped').length}. Sommeil réel : bouton « Saisir » dans la carte Sommeil.</div></details>
  </div></section>`;
}
const describe = a => Object.entries(a).filter(([k]) => k !== 'type').map(([k, v]) => `${k} ${v}`).join(', ').replace(/^/, `${a.type} : `);
const addDay = (d, n) => new Date(Date.parse(d + 'T12:00Z') + n * 864e5).toISOString().slice(0, 10);
export { CAT };
