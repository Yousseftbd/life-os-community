// Actions utilisateur : déclarations rapides (formulaires), terminer / ignorer / reporter / modifier une activité.
import { S } from './store.js';
import { api, dateField, DAYS, hm, html, mins, numField, openDialog, readForm, selectField, textField, timeField, toast, addDays, fmtDT, fmtD, MODES, dur } from './lib.js';

const DONE_CATS = ['study', 'business', 'sport', 'finance', 'leisure', 'task'];
export const canAct = i => DONE_CATS.includes(i.cat) && !i.overlay && (!i.fixed || i.pin) && i.status !== 'past';

/** Envoie des actions structurées, affiche l'explication et propose d'annuler. */
export async function runActs(actions, label) {
  try {
    S.reply = await api('POST', '/act', { actions, label });
    if (S.reply.ok) toast(S.reply.reply, { undo: true });
  } catch (e) { S.reply = { ok: false, reply: e.message }; toast(e.message, { kind: 'error' }); }
  await S.refresh();
}
/** Phrase libre : l'IA propose, l'utilisateur confirme (rien n'est modifié avant). Sans IA : interpréteur local. */
export async function ask(text) {
  try {
    // l'IA est sans état : on lui rejoue la conversation en cours (réinitialisée par Appliquer / Ignorer / Nouvelle conversation)
    const r = await api('POST', '/interpret', { text, history: S.chat ?? [] });
    if (!r.ai) { if (r.error) toast(r.error, { kind: 'error' }); return say(text); }
    S.chat = [...(S.chat ?? []), { role: 'user', text }, { role: 'assistant', text: r.reply }].slice(-6);
    S.pending = r.actions.length ? { actions: r.actions, label: text } : null;
    S.reply = { ok: false, reply: r.reply, proposal: !!S.pending };
  } catch (e) { S.reply = { ok: false, reply: e.message }; toast(e.message, { kind: 'error' }); }
  await S.refresh();
}
export async function say(text) {
  try { S.reply = await api('POST', '/declare', { text }); if (S.reply.ok) toast(S.reply.reply, { undo: true }); }
  catch (e) { S.reply = { ok: false, reply: e.message }; toast(e.message, { kind: 'error' }); }
  await S.refresh();
}
const today = () => S.st.date;
const dayChoice = (name = 'when') => selectField(name, [['0', 'Aujourd’hui'], ['1', 'Demain'], ['2', 'Après-demain']], '0', 'Jour');
const when = v => addDays(today(), Number(v.when ?? 0));
const nowHM = () => S.st.now.slice(11, 16);

export const QUICK = {
  fatigue: () => say('je suis fatigué'),
  baddsleep: () => say("j'ai mal dormi"),
  car: () => openDialog('J’ai la voiture', html`${dayChoice()}${selectField('value', [['1', 'Disponible'], ['0', 'Indisponible']], '1', 'Voiture')}`,
    v => runActs([{ type: 'car', date: when(v), value: v.value === '1' }], 'voiture')),
  school: () => openDialog('Fin des cours', html`${dayChoice()}${timeField('time', S.st.day_state.school_end ?? '15:00', 'Heure de fin (24 h)')}<p class="small dim">Entre l’heure réelle : 15:00, 15:45, 16:30…</p>`,
    v => runActs([{ type: 'school_end', date: when(v), time: v.time }], 'fin des cours')),
  delay: () => openDialog('Retard de transport', html`${selectField('leg', [[S.st.now.slice(11, 13) < '12' ? 'out' : 'back', 'Trajet en cours / prochain'], ['out', 'Aller'], ['back', 'Retour']], '', 'Trajet')}${numField('minutes', '20', 'Retard (minutes)', 'required')}<div class="row">${[10, 20, 30, 45].map(n => html`<button type="button" class="sm" data-fill="minutes" data-val="${n}">${n} min</button>`)}</div>`,
    v => runActs([{ type: 'transit_delay', minutes: Math.round(v.minutes), leg: v.leg }], 'retard transport')),
  shift: () => openDialog('Mission', html`${dayChoice('when')}${timeField('start', '21:00', 'Début (24 h)')}${timeField('end', '06:00', 'Fin (24 h)')}${numField('travel', '', 'Trajet pro aller/retour (minutes) — laisse vide si inconnu')}<p class="small dim">Une fin avant le début signifie le lendemain. Si le trajet est inconnu, aucun trajet n’est inventé.</p>`,
    v => { const d = when(v), e = v.end <= v.start ? addDays(d, 1) : d; return runActs([{ type: 'shift_add', start: `${d}T${v.start}`, end: `${e}T${v.end}`, travel_min: v.travel == null ? null : Math.round(v.travel) }], 'mission'); }),
  shiftcancel: () => openDialog('Je ne travaille finalement pas', html`${dayChoice()}<p class="small dim">Annule les missions qui commencent ce jour-là.</p>`, v => runActs([{ type: 'shift_cancel', date: when(v) }], 'annulation mission')),
  incident: () => openDialog('Imprévu', html`${textField('title', 'Imprévu', 'Intitulé')}${timeField('start', nowHM(), 'Début (24 h)')}${numField('minutes', '45', 'Durée (minutes)', 'required')}`,
    v => { const s = `${today()}T${v.start}`, e = new Date(Date.parse(s + ':00Z') + Math.round(v.minutes) * 60000).toISOString().slice(0, 16); return runActs([{ type: 'event_add', title: v.title || 'Imprévu', start: s, end: e }], 'imprévu'); }),
  bed: () => openDialog('Me coucher plus tôt', html`${dayChoice()}${timeField('time', S.st.day.sleep.bed_for_goal?.slice(11) ?? '23:30', 'Heure de coucher (24 h)')}<p class="small dim">Pour la nuit qui commence ce soir-là.</p>`,
    v => runActs([{ type: 'bed', date: when(v), time: v.time }], 'coucher')),
  mode: m => runActs([{ type: 'mode', date: today(), mode: m }], `mode ${MODES[m]}`),
  trip: () => openDialog('Enregistrer un trajet réel', html`${selectField('leg', [['out', 'Aller'], ['back', 'Retour']], S.st.now.slice(11, 13) < '12' ? 'out' : 'back', 'Trajet')}${dateField('date', today(), 'Date')}${timeField('depart', '', 'Heure de départ réelle')}${timeField('arrive', '', 'Heure d’arrivée réelle')}`,
    async v => { const m = (Number(v.arrive.slice(0, 2)) * 60 + Number(v.arrive.slice(3))) - (Number(v.depart.slice(0, 2)) * 60 + Number(v.depart.slice(3))); if (m <= 0 || m > 300) throw new Error('arrivée après le départ, trajet de 5 h maximum'); await api('POST', '/transit_log', { date: v.date, leg: v.leg, depart: v.depart, arrive: v.arrive, minutes: m }); toast(`Trajet de ${dur(m)} enregistré.`); await S.refresh(); }),
  sleep: () => sleepDialog(),
};

/** Saisie d'une nuit : le passage de minuit est déduit (modifiable) ; rien n'est considéré réel avant validation. */
export function sleepDialog(row = null) {
  const wd = row?.wake?.slice(0, 10) ?? today();
  const dlg = openDialog(row ? 'Corriger une nuit' : 'Enregistrer ma nuit', html`${dateField('date', wd, 'Date du réveil')}${timeField('bed', row?.bed?.slice(11) ?? '', 'Heure de coucher (24 h)')}${timeField('wake', row?.wake?.slice(11) ?? '', 'Heure de réveil (24 h)')}
    <label class="f">Qualité ressentie<select name="quality" data-k="text"><option value="">—</option>${[1, 2, 3, 4, 5].map(n => html`<option ${row?.quality === n ? 'selected' : ''}>${n}</option>`)}</select></label><div class="small dim" id="sleeppv">Aperçu : saisis les deux heures.</div>`,
  async v => {
    const bedDay = v.bed > v.wake ? addDays(v.date, -1) : v.date; // coucher « 01:30 » avec réveil « 07:37 » = même jour ; « 23:30 » = veille
    const body = { date: v.date, bed: `${bedDay}T${v.bed}`, wake: `${v.date}T${v.wake}`, quality: v.quality ? Number(v.quality) : null };
    if (row) await api('PATCH', `/sleep_log/${row.id}`, body); else await api('POST', '/sleep_log', body);
    toast('Nuit enregistrée.'); await S.refresh();
  });
  const pv = () => { const f = dlg.querySelector('form'); try { const { v, errors } = readForm(f); if (errors.length) throw 0; const bd = v.bed > v.wake ? addDays(v.date, -1) : v.date; const m = mins(`${bd}T${v.bed}`, `${v.date}T${v.wake}`); dlg.querySelector('#sleeppv').textContent = `Aperçu : coucher le ${fmtD(bd)} à ${v.bed}, réveil le ${fmtD(v.date)} à ${v.wake} → ${dur(m)}`; } catch { /* aperçu seulement */ } };
  dlg.addEventListener('input', pv);
}

export function editItem(key) {
  const i = S.items.get(key); if (!i) return;
  openDialog(i.pin ? 'Modifier le créneau' : 'Déplacer / modifier', html`${textField('title', i.title, 'Intitulé', 'required')}${dateField('date', i.start.slice(0, 10), 'Date')}${timeField('start', hm(i.start), 'Début (24 h)')}${timeField('end', hm(i.end), 'Fin (24 h)')}<p class="small dim">Ce créneau devient fixe : le moteur replanifie le reste autour, sans le déplacer.</p>`,
    async v => {
      const end = v.end <= v.start ? `${addDays(v.date, 1)}T${v.end}` : `${v.date}T${v.end}`, body = { date: v.date, title: v.title, cat: i.cat, start: `${v.date}T${v.start}`, end };
      if (i.pin) await api('PATCH', `/pins/${i.pin}`, body); else await api('POST', '/pins', { ...body, task_key: i.task_key ?? null });
      toast('Créneau enregistré.', { undo: true }); await S.refresh();
    });
}

export async function act(d) {
  const i = d.key ? S.items.get(d.key) : null;
  try {
    switch (d.act) {
      case 'say': await say(d.text); break;
      case 'apply': { const p = S.pending; S.pending = null; S.chat = []; if (p) await runActs(p.actions, p.label); break; }
      case 'dismiss': S.pending = null; S.reply = null; S.chat = []; await S.refresh(); break;
      case 'quick': { const f = QUICK[d.q]; await f(d.arg); break; }
      case 'done': case 'skip': {
        const task = i.task_id ? S.st.tasks.find(t => t.id === i.task_id) : null;
        await api('POST', '/done', { date: i.start.slice(0, 10), start: i.start, end: i.end, cat: i.cat, title: i.title, task_key: i.task_key ?? null, status: d.act === 'skip' ? 'skipped' : 'done', pin: i.pin ?? null, track: task?.track ?? null });
        toast(d.act === 'skip' ? 'Activité ignorée : le créneau reste libéré, aucun retard compté.' : 'Marquée comme réalisée.', { undo: true }); await S.refresh(); break;
      }
      case 'undodone': await api('DELETE', `/done/${i.key.split(':')[1]}`); toast(i.status === 'skipped' ? 'Activité rétablie.' : 'Réalisation annulée.'); await S.refresh(); break;
      case 'postpone': await api('POST', `/tasks/${d.id}/postpone`, {}); toast('Tâche reportée à demain.', { undo: true }); await S.refresh(); break;
      case 'edit': editItem(d.key); break;
      case 'unpin': await api('DELETE', `/pins/${i.pin}`); toast('Créneau libéré : le moteur le replanifie.', { undo: true }); await S.refresh(); break;
      case 'undo': { const r = await api('POST', '/undo', {}); S.reply = null; toast(`Annulé : ${r.undone}`); await S.refresh(); break; }
      default: return false;
    }
  } catch (e) { toast(e.message, { kind: 'error' }); }
  return true;
}

/** Boutons d'action d'une activité selon son état. */
export function itemActions(i) {
  if (i.status === 'done' || i.status === 'skipped') return html`<button class="sm ghost" data-act="undodone" data-key="${i.key}">${i.status === 'done' ? 'Annuler' : 'Rétablir'}</button>`;
  if (!canAct(i)) return '';
  return html`<button class="sm ok" data-act="done" data-key="${i.key}">Terminé</button>
    ${i.task_id ? html`<button class="sm ghost" data-act="postpone" data-id="${i.task_id}">Reporter</button>` : ''}
    <button class="sm ghost" data-act="skip" data-key="${i.key}">Ignorer</button><button class="sm ghost" data-act="edit" data-key="${i.key}">Modifier</button>
    ${i.pin ? html`<button class="sm ghost" data-act="unpin" data-key="${i.key}">Libérer</button>` : ''}`;
}
export { DAYS };
