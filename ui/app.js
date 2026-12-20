// Life OS — routeur, rendu, délégation d'événements, gestionnaires de formulaires.
import { S } from './store.js';
import { tr } from './i18n.js';
import { $, addDays, api, setLang, getLang, dayLabel, dateField, dur, fmtD, html, MODES, numField, openDialog, selectField, textField, timeField, toast, euroField, money } from './lib.js';
import { act, ask, QUICK, say, sleepDialog } from './actions.js';
import { today } from './today.js';
import { afterWeek, selectBlock, week } from './week.js';
import * as P from './pages.js';

const PAGES = [['today', 'Aujourd’hui', '◉'], ['week', 'Semaine', '▦'], ['goals', 'Objectifs', '◎'], ['biz', 'Business Lab', '✦'], ['study', 'Études', '⌘'], ['sport', 'Physique', '♥'], ['sleep', 'Sommeil', '☾'], ['finance', 'Finances', '€'], ['history', 'Historique', '↺'], ['settings', 'Paramètres', '⚙']];
const VIEWS = { today: () => today(), week, goals: P.goals, biz: P.biz, study: P.study, sport: P.sport, sleep: P.sleep, finance: P.finance, history: P.history, settings: P.settings };
const page = () => (VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'today');
let busy = false, again = false;

async function refresh() {
  if (busy) { again = true; return; }
  busy = true;
  const keep = document.getElementById('calscroll')?.scrollTop;
  try {
    S.st = await api('GET', '/state');
    setLang(S.st.settings.lang); document.documentElement.lang = S.st.settings.lang; document.title = 'Life OS';
    S.items.clear();
    $('#nav').innerHTML = html`<div class="brand">LIFE OS</div>${PAGES.map(([k, l, i]) => html`<a href="#${k}" class="${page() === k ? 'on' : ''}" ${page() === k ? 'aria-current="page"' : ''}><span class="ni" aria-hidden="true">${i}</span>${l}</a>`)}
      <div class="navfoot dim small">${S.st.day.calibration ? html`Calibration<br>lancement ${fmtD(S.st.launch)}` : 'Local · hors ligne'}</div>`.s;
    $('#main').innerHTML = (await VIEWS[page()]()).toString();
    $('#main').dataset.page = page();
    localize($('#nav'));
    if (page() === 'week') { afterWeek(); if (keep !== undefined && S.weekKeep) document.getElementById('calscroll').scrollTop = keep; }
  } catch (e) { $('#main').innerHTML = html`<h1>Erreur</h1><div class="note bad">${e.message}</div>`.s; }
  finally { busy = false; if (again) { again = false; refresh(); } }
}
S.refresh = refresh;

const confirmDel = (t, id) => openDialog('Supprimer cet élément ?', html`<p class="dim">Cette action est définitive${['tasks', 'done', 'shifts', 'events', 'pins'].includes(t) ? ' (mais tu pourras l’annuler juste après)' : ''}.</p>`,
  async () => { await api('DELETE', `/${t}/${id}`); toast('Supprimé.', { undo: ['tasks', 'done', 'shifts', 'events', 'pins'].includes(t) }); await refresh(); }, 'Supprimer');
const nowMinus = m => new Date(Date.parse(S.st.now + ':00Z') - m * 60000).toISOString().slice(0, 16);
const find = async (tbl, id) => (await api('GET', `/${tbl}?limit=2000`)).find(r => String(r.id) === String(id));

const ACT = {
  async wk(d) { S.weekOffset = d.n === '0' ? 0 : S.weekOffset + Number(d.n); await refresh(); },
  async biztab(d) { S.bizTab = d.k; await refresh(); },
  async studytab(d) { S.studyTab = d.k; await refresh(); },
  async finm(d) { const ym = S.finMonth ?? S.st.date.slice(0, 7), dt = new Date(`${ym}-15T12:00Z`); dt.setUTCMonth(dt.getUTCMonth() + Number(d.n)); S.finMonth = dt.toISOString().slice(0, 7); await refresh(); },
  async del(d) { confirmDel(d.t, d.id); },
  async bizstatus(d) { await api('PATCH', `/biz/${d.id}`, { status: d.s }); await refresh(); },
  async bizmain(d) { const m = await api('GET', '/biz-main'); await api('PUT', '/biz-main', { ...m, biz_id: d.id }); await api('PATCH', `/biz/${d.id}`, { status: 'selected' }); toast('Projet principal défini.'); await refresh(); },
  async planbiz(d) { await api('POST', '/tasks', { title: d.t, cat: 'business', est_min: Number(d.min), priority: 1 }); toast('Action ajoutée : elle apparaîtra dans le planning.', { undo: true }); await refresh(); },
  async taskdone(d) {
    const t = S.st.tasks.find(x => String(x.id) === d.id); if (!t) return;
    await api('POST', '/done', { date: S.st.date, start: nowMinus(t.est_min), end: S.st.now, cat: t.cat, title: t.title, task_key: `t${t.id}`, track: t.track ?? null });
    toast('Tâche terminée.', { undo: true }); await refresh();
  },
  async taskedit(d) {
    const t = S.st.tasks.find(x => String(x.id) === d.id); if (!t) return;
    openDialog('Modifier la tâche', html`${textField('title', t.title, 'Intitulé', 'required')}${dateField('due', t.due ?? '', 'Échéance', false)}${selectField('priority', [[1, 'Haute'], [2, 'Normale'], [3, 'Basse']], t.priority ?? 2, 'Priorité')}${numField('est_min', t.est_min, 'Durée estimée (min)', 'required')}${t.cat === 'study' ? selectField('track', [['revision', 'Révisions'], ['projet', 'Projets'], ['cyber', 'Autoformation'], ['stage', 'Recherche d’emploi ou de stage']], t.track ?? 'revision', 'Piste') : ''}`,
      async v => { await api('PATCH', `/tasks/${t.id}`, { title: v.title, due: v.due, priority: v.priority, est_min: Math.round(v.est_min), ...(v.track ? { track: v.track } : {}) }); toast('Tâche modifiée.', { undo: true }); await refresh(); });
  },
  async doneedit(d) {
    const r = await api('GET', `/done/${d.id}`);
    openDialog('Modifier la session', html`${textField('title', r.title, 'Détail', 'required')}${dateField('date', r.date, 'Date')}${timeField('start', r.start.slice(11), 'Début (24 h)')}${numField('minutes', r.minutes, 'Durée (min)', 'required')}${r.cat === 'study' ? selectField('source', [['', 'Non précisé'], ['autonome', 'Apprentissage autonome'], ['assiste_ia', 'Assisté par IA']], r.source ?? '', 'Mode') : ''}`,
      async v => { const s = `${v.date}T${v.start}`, e = new Date(Date.parse(s + ':00Z') + Math.round(v.minutes) * 60000).toISOString().slice(0, 16); await api('PATCH', `/done/${r.id}`, { title: v.title, start: s, end: e, minutes: Math.round(v.minutes), ...(r.cat === 'study' ? { source: v.source } : {}) }); toast('Modifié.', { undo: true }); await refresh(); });
  },
  async weightedit(d) { const r = await find('weights', d.id); openDialog('Modifier la mesure', html`${dateField('date', r.date, 'Date')}${numField('kg', r.kg, 'Poids (kg)', 'required')}`, async v => { await api('PATCH', `/weights/${r.id}`, { date: v.date, kg: v.kg }); toast('Mesure modifiée.'); await refresh(); }); },
  async finedit(d) {
    const r = await find('finance', d.id);
    openDialog('Modifier l’opération', html`${dateField('date', r.date, 'Date')}${textField('label', r.label, 'Libellé', 'required')}${euroField('amount', r.amount_cents, 'Montant (€)')}${selectField('kind', [['income', 'Revenu'], ['expense', 'Dépense'], ['debt', 'Dette contractée'], ['debt_payment', 'Remboursement de dette'], ['saving', 'Épargne (versement)'], ['saving_out', 'Épargne (retrait)']], r.kind, 'Type')}`,
      async v => { await api('PATCH', `/finance/${r.id}`, { date: v.date, label: v.label, amount_cents: v.amount, kind: v.kind }); toast('Opération modifiée.'); await refresh(); });
  },
  async recpay(d) {
    const r = await find('fin_recurring', d.id), ym = S.finMonth ?? S.st.date.slice(0, 7), last = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5), 0)).getUTCDate();
    await api('POST', '/finance', { date: `${ym}-${String(Math.min(r.day, last)).padStart(2, '0')}`, label: r.label, amount_cents: r.amount_cents, kind: r.kind }); toast('Opération enregistrée pour ce mois.'); await refresh();
  },
  async sleepedit(d) { sleepDialog(await find('sleep_log', d.id)); },
  async shiftcancel(d) { await api('PATCH', `/shifts/${d.id}`, { status: 'cancelled' }); toast('Mission annulée.', { undo: true }); await refresh(); },
  async shifttravel(d) { const r = await find('shifts', d.id); openDialog('Trajet professionnel', html`${numField('travel_min', r.travel_min ?? '', 'Durée du trajet aller/retour (min) — vide = inconnu')}`, async v => { await api('PATCH', `/shifts/${r.id}`, { travel_min: v.travel_min === null ? null : Math.round(v.travel_min) }); toast('Mission mise à jour.', { undo: true }); await refresh(); }); },
  async period(d) { S.histTo = S.st.date; S.histFrom = addDays(S.st.date, -Number(d.d)); await refresh(); },
  async backup() { const r = await api('POST', '/backup', {}); toast(r.file ? 'Sauvegarde créée.' : 'La sauvegarde du jour existe déjà.'); },
  async skipsetup() { await api('PUT', '/settings', { setup_done: true }); await refresh(); },
  async sel(d) { selectBlock(d.key); },
  async closedrawer() { document.getElementById('drawer').hidden = true; },
};

const FORMS = {
  say: v => ask(v.text),
  task: async v => { await api('POST', '/tasks', { title: v.title, cat: 'task', est_min: Math.max(5, Math.round(v.est_min ?? 30)) }); toast('Tâche ajoutée.', { undo: true }); },
  bilan: async v => { await api('POST', '/checkins', { kind: 'daily', date: S.st.date, data: JSON.stringify(v) }); toast('Bilan enregistré.'); },
  weekly: async v => { await api('POST', '/checkins', { kind: 'weekly', date: S.st.date, data: JSON.stringify(v) }); toast('Bilan hebdomadaire enregistré.'); },
  goals: async v => { await api('PUT', '/settings', Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Math.round(x)]))); toast('Objectifs enregistrés.'); },
  biz: async v => {
    const kind = S.bizTab ?? 'problem', data = kind === 'idea' ? { scores: Object.fromEntries(['problem', 'demand', 'feasibility', 'fit'].filter(k => v['s_' + k]).map(k => [k, Number(v['s_' + k])])), proofs: Object.fromEntries(['problem', 'demand', 'feasibility', 'fit'].filter(k => v['p_' + k]).map(k => [k, v['p_' + k]])) } : kind === 'signal' && v.sigtype ? { type: v.sigtype } : {};
    await api('POST', '/biz', { kind, title: v.title, body: v.body, data: JSON.stringify(data) }); toast('Ajouté.');
  },
  bizmain: async v => { await api('PUT', '/biz-main', v); toast('Projet principal enregistré.'); },
  retro: async v => {
    const s = `${v.date}T${v.start}`, m = Math.round(v.minutes), e = new Date(Date.parse(s + ':00Z') + m * 60000).toISOString().slice(0, 16);
    await api('POST', '/done', { date: v.date, start: s, end: e, minutes: m, cat: 'study', title: v.title, track: v.track, source: v.source }); toast('Travail enregistré.', { undo: true });
  },
  studytask: async v => { await api('POST', '/tasks', { title: v.title, cat: 'study', est_min: Math.round(v.est_min ?? 60), due: v.due, priority: v.priority, track: v.track }); toast('Ajouté.', { undo: true }); },
  workout: async v => {
    const s = `${v.date}T${v.start}`, m = Math.round(v.minutes), e = new Date(Date.parse(s + ':00Z') + m * 60000).toISOString().slice(0, 16);
    await api('POST', '/done', { date: v.date, start: s, end: e, minutes: m, cat: 'sport', title: v.title || 'Séance' }); toast('Séance enregistrée.', { undo: true });
  },
  weight: async v => { if (v.kg < 20 || v.kg > 400) throw new Error('Poids : valeur improbable'); await api('POST', '/weights', { date: v.date, kg: v.kg }); toast('Mesure enregistrée.'); },
  bedcfg: async v => { await api('PUT', '/settings', { bed_current: v.bed_current, bed_target: v.bed_target, bed_step_min: Math.round(v.bed_step_min) }); toast('Coucher progressif enregistré.'); },
  fin: async v => { await api('POST', '/finance', { date: v.date, label: v.label, amount_cents: v.amount, kind: v.kind }); toast('Opération enregistrée.'); },
  rec: async v => { if (v.day < 1 || v.day > 31) throw new Error('Jour du mois : 1 à 31'); await api('POST', '/fin_recurring', { label: v.label, amount_cents: v.amount, kind: v.kind, day: Math.round(v.day), active: 1 }); toast('Récurrent ajouté.'); },
  findemarche: async v => { await api('POST', '/tasks', { title: v.title, cat: 'finance', est_min: 30, due: v.due }); toast('Démarche ajoutée.', { undo: true }); },
  setup: async v => {
    const f = document.querySelector('form[data-form="setup"]');
    await api('PUT', '/settings', { lang: v.lang, timezone: v.timezone, wake: v.wake, depart: v.depart, transit_out_min: Math.round(v.transit_out_min), transit_back_min: Math.round(v.transit_back_min), school_end_default: v.school_end_default, bed_target: v.bed_target, bed_current: v.bed_target, sleep_hours: v.sleep_hours, school_days: [0, 1, 2, 3, 4, 5, 6].filter(n => f.elements['sd' + n].checked), setup_done: true });
    toast('Réglages enregistrés.');
  },
  period: v => { S.histFrom = v.from; S.histTo = v.to; },
  goto: v => { const mon = d => addDays(d, -((new Date(d + 'T12:00Z').getUTCDay() + 6) % 7)); S.weekOffset = Math.round((Date.parse(mon(v.date)) - Date.parse(mon(S.st.date))) / (7 * 864e5)); },
  event: async v => {
    if (v.kind === 'vacation') {
      if (!v.date_end || v.date_end < v.date) throw new Error('Dernier jour requis (après le premier)');
      for (let d = v.date; d <= v.date_end; d = addDays(d, 1)) await api('PUT', '/day', { date: d, no_school: true });
      toast('Vacances enregistrées : aucun cours ces jours-là.'); return;
    }
    if (v.kind === 'deadline') await api('POST', '/events', { title: v.title, start: `${v.date}T00:00`, kind: 'deadline' });
    else {
      if (!v.start) throw new Error('Début requis pour un événement fixe');
      const n = Math.min(52, Math.max(1, Math.round(v.weeks || 1)));
      for (let i = 0; i < n; i++) { const d = addDays(v.date, 7 * i); await api('POST', '/events', { title: v.title, start: `${d}T${v.start}`, end: v.end ? `${d}T${v.end}` : null, kind: 'fixed' }); }
    }
    toast('Ajouté.', { undo: true });
  },
};

document.addEventListener('click', async e => {
  const f = e.target.closest('[data-fill]');
  if (f) { f.closest('form').elements[f.dataset.fill].value = f.dataset.val; return; }
  const b = e.target.closest('[data-act]'); if (!b) return;
  const d = { ...b.dataset };
  if (d.act === 'quick' || await act(d)) { if (d.act === 'quick') { try { await QUICK[d.q](d.arg); } catch (x) { toast(x.message, { kind: 'error' }); } } return; }
  try { await ACT[d.act]?.(d); } catch (x) { toast(x.message, { kind: 'error' }); }
});
document.addEventListener('change', e => { if (e.target.id === 'modesel' && e.target.value) QUICK.mode(e.target.value); });
document.addEventListener('submit', async e => {
  const f = e.target.closest('form[data-form]'); if (!f || f.closest('dialog')) return;
  e.preventDefault();
  const { readForm } = await import('./lib.js'), { v, errors } = readForm(f);
  if (errors.length) { toast(errors.join(' · '), { kind: 'error', ms: 9000 }); return; }
  const name = f.dataset.form;
  try {
    if (name.startsWith('set:')) { await api('PUT', '/settings', P.settingsPatch(name.slice(4), v, f)); toast('Paramètres enregistrés.'); }
    else await FORMS[name]?.(v, f);
    await refresh();
  } catch (x) { toast(`${x.message} — rien n’a été modifié.`, { kind: 'error', ms: 9000 }); await refresh(); }
});
window.addEventListener('hashchange', () => { S.reply = null; refresh(); });
setInterval(() => { const c = $('#clk'); if (c) c.textContent = new Date().toLocaleTimeString(getLang() === 'en' ? 'en-GB' : 'fr-FR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }, 10000);
setInterval(() => { if (!document.hidden && !busy && !document.querySelector('dialog[open]') && page() === 'today' && !document.activeElement?.matches('input,textarea,select')) refresh(); }, 30000);
refresh();

// English layer: translate everything the app adds to the page (render, dialogs, toasts) when the language is English.
const seen = new WeakSet(), ATTRS = ['placeholder', 'title', 'aria-label'];
function localize(root) {
  if (getLang() !== 'en') return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = root; n; n = w.nextNode()) {
    if (n.nodeType === 3) { if (!seen.has(n) && n.parentElement && !n.parentElement.closest('textarea,script,style')) { seen.add(n); n.nodeValue = tr(n.nodeValue, 'en'); } }
    else for (const a of ATTRS) if (n.hasAttribute?.(a)) n.setAttribute(a, tr(n.getAttribute(a), 'en'));
  }
}
new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 || n.nodeType === 3) localize(n); }).observe(document.body, { childList: true, subtree: true });
