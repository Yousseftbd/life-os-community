// Outils communs : échappement, formats (JJ/MM/AAAA, 24 h, €), langue, champs de formulaire, dialogues, toasts.
import { dayName, tr } from './i18n.js';
let LANG = 'fr';
export const setLang = l => { LANG = l === 'en' ? 'en' : 'fr'; if (typeof document !== 'undefined') document.documentElement.lang = LANG; };
export const getLang = () => LANG;
const LOC = () => (LANG === 'en' ? 'en-GB' : 'fr-FR');
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC[c]);
export class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = s => new Safe(String(s));
const part = v => (v instanceof Safe ? v.s : Array.isArray(v) ? v.map(part).join('') : esc(v));
export const html = (parts, ...vals) => new Safe(parts.reduce((o, p, i) => o + p + (i < vals.length ? part(vals[i]) : ''), ''));

export async function api(method, path, body) {
  const r = await fetch('/api' + path, { method, headers: { 'content-type': 'application/json', 'x-lifeos': '1' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(tr(j.error || `Erreur ${r.status}`, LANG));
  return j;
}
export const $ = (s, r = document) => r.querySelector(s);

// ---------- formats français
export const hm = iso => iso.slice(11, 16);
export const mins = (a, b) => Math.round((Date.parse(a + 'Z') - Date.parse(b + 'Z')) / -60000);
export const dur = m => (m >= 60 ? `${Math.floor(m / 60)} h${String(Math.round(m % 60)).padStart(2, '0')}` : `${Math.round(m)} min`);
export const fmtD = d => (d ? d.split('-').reverse().join('/') : '');
export const fmtDT = s => (s ? `${fmtD(s.slice(0, 10))} ${s.slice(11, 16)}` : '');
export const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche']; // clés françaises ; affichées via dayName()
export const dayLabel = n => dayName(DAYS[n], LANG);
export const longDate = d => new Date(d + 'T12:00Z').toLocaleDateString(LOC(), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
export const monthLabel = ym => new Date(ym + '-15T12:00Z').toLocaleDateString(LOC(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const addDays = (d, n) => new Date(Date.parse(d + 'T12:00Z') + n * 864e5).toISOString().slice(0, 10);
export const nf = (n, digits = 1) => Number(n).toLocaleString(LOC(), { maximumFractionDigits: digits });
export const money = c => (c / 100).toLocaleString(LOC(), { style: 'currency', currency: 'EUR' });
export const MODES = { normal: 'Normal', lightened: 'Allégé', recovery: 'Récupération', emergency: 'Urgence scolaire', free: 'Journée libre', night: 'Travail de nuit' };
export const CAT = { study: 'Études', business: 'Business', sport: 'Physique', finance: 'Finances', leisure: 'Détente', task: 'Tâche', meal: 'Repas', sleep: 'Sommeil', transit: 'Transport', school: 'Cours', work: 'Mission', prep: 'Préparation', event: 'Événement' };
export const ICON = { study: '📚', business: '💡', sport: '🏋️', finance: '💶', leisure: '🎮', task: '✔', meal: '🍽', sleep: '🌙', transit: '🚆', school: '🎓', work: '🌃', prep: '⏱', event: '📌' };

// ---------- saisie : la date/l'heure sont des champs texte français (le navigateur n'impose ni MM/JJ ni AM/PM)
export function parseDate(s) {
  const t = String(s ?? '').trim();
  let m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/.exec(t);
  if (m) { const [d, mo, y] = [+m[1], +m[2], +m[3]], dt = new Date(Date.UTC(y, mo - 1, d)); if (dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d) return dt.toISOString().slice(0, 10); throw new Error('date inexistante'); }
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t); if (m) return t;
  throw new Error('format attendu JJ/MM/AAAA');
}
export function parseTime(s) {
  const m = /^(\d{1,2})\s*(?:[:hH]\s*(\d{2})?)?$/.exec(String(s ?? '').trim()) ?? /^(\d{2})(\d{2})$/.exec(String(s ?? '').trim());
  if (!m || +m[1] > 23 || +(m[2] ?? 0) > 59) throw new Error('heure attendue HH:MM (24 h)');
  return `${String(+m[1]).padStart(2, '0')}:${String(+(m[2] ?? 0)).padStart(2, '0')}`;
}
export function parseNum(s) {
  const t = String(s ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(t)) throw new Error('nombre attendu');
  return Number(t);
}
/** Montant en euros → centimes exacts, sans passer par un flottant. */
export function parseEuro(s) {
  const m = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(String(s ?? '').trim().replace(/\s/g, '').replace('€', ''));
  if (!m) throw new Error('montant attendu, ex. 12,50');
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0);
}
const euroTxt = c => (c / 100).toFixed(2).replace('.', ',');
const attr = (name, v, extra = '') => `name="${esc(name)}" value="${esc(v ?? '')}" ${extra}`;
export const dateField = (name, iso = '', label = '', req = true) => html`<label class="f">${label}<input type="text" inputmode="numeric" data-k="date" ${raw(attr(name, iso ? fmtD(iso) : '', `placeholder="JJ/MM/AAAA" autocomplete="off" ${req ? 'required' : ''}`))}></label>`;
export const timeField = (name, v = '', label = '', req = true) => html`<label class="f">${label}<input type="text" inputmode="numeric" data-k="time" ${raw(attr(name, v, `placeholder="HH:MM" maxlength="5" autocomplete="off" ${req ? 'required' : ''}`))}></label>`;
export const numField = (name, v = '', label = '', extra = '') => html`<label class="f">${label}<input type="text" inputmode="decimal" data-k="num" ${raw(attr(name, v === null ? '' : String(v).replace('.', ','), `autocomplete="off" ${extra}`))}></label>`;
export const euroField = (name, cents = null, label = '') => html`<label class="f">${label}<input type="text" inputmode="decimal" data-k="euro" ${raw(attr(name, cents === null ? '' : euroTxt(cents), 'placeholder="0,00" autocomplete="off" required'))}></label>`;
export const textField = (name, v = '', label = '', extra = '') => html`<label class="f">${label}<input type="text" data-k="text" ${raw(attr(name, v, `autocomplete="off" ${extra}`))}></label>`;
export const selectField = (name, opts, v = '', label = '') => html`<label class="f">${label}<select name="${name}" data-k="text">${opts.map(([val, l]) => html`<option value="${val}" ${String(val) === String(v) ? 'selected' : ''}>${l}</option>`)}</select></label>`;

/** Lit un formulaire : renvoie { v, errors } ; les champs invalides sont marqués aria-invalid et nommés. */
export function readForm(form) {
  const v = {}, errors = [];
  for (const el of form.elements) {
    if (!el.name || el.type === 'submit' || el.type === 'button') continue;
    el.removeAttribute('aria-invalid');
    const k = el.dataset.k || 'text', raw = el.type === 'checkbox' ? el.checked : el.value;
    if (el.type === 'checkbox') { v[el.name] = raw; continue; }
    if (raw === '' || raw == null) { v[el.name] = el.required ? undefined : null; if (el.required) { errors.push(`${label(el)} : requis`); el.setAttribute('aria-invalid', 'true'); } continue; }
    try { v[el.name] = k === 'date' ? parseDate(raw) : k === 'time' ? parseTime(raw) : k === 'num' ? parseNum(raw) : k === 'euro' ? parseEuro(raw) : String(raw).trim(); }
    catch (e) { errors.push(`${label(el)} : ${e.message}`); el.setAttribute('aria-invalid', 'true'); }
  }
  return { v, errors };
}
const label = el => el.closest('label')?.firstChild?.textContent?.trim() || el.name;

// ---------- retours visuels
let toastT = null;
export function toast(msg, { undo = false, kind = 'info', ms = 7000 } = {}) {
  document.querySelector('.toast')?.remove();
  const d = document.createElement('div');
  d.className = `toast ${kind}`; d.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  const s = document.createElement('span'); s.textContent = tr(msg, LANG); d.append(s);
  if (undo) { const b = document.createElement('button'); b.textContent = 'Annuler'; b.dataset.act = 'undo'; b.className = 'sm'; d.append(b); }
  document.body.append(d); clearTimeout(toastT); toastT = setTimeout(() => d.remove(), ms);
}
/** Dialogue modal accessible (<dialog>) ; onSubmit reçoit { v, form } et peut lever pour afficher une erreur. */
export function openDialog(title, body, onSubmit, submitLabel = 'Valider') {
  const dlg = document.createElement('dialog');
  dlg.innerHTML = html`<form method="dialog" novalidate><h2>${title}</h2><div class="grid dlg">${body}</div><div class="err" role="alert"></div>
    <div class="row end"><button type="button" class="ghost" data-close>Annuler</button><button class="primary">${submitLabel}</button></div></form>`.s;
  document.body.append(dlg);
  const form = dlg.querySelector('form'), err = dlg.querySelector('.err');
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const { v, errors } = readForm(form);
    if (errors.length) { err.textContent = errors.join(' · '); return; }
    try { await onSubmit(v, form); dlg.close(); } catch (x) { err.textContent = x.message; }
  });
  dlg.showModal();
  form.querySelector('input,select')?.focus();
  return dlg;
}
export const goalBar = (k, g, isMin) => {
  const label = { study: 'Études', business: 'Business', finance: 'Finances & démarches', sport: 'Sport (séances)' }[k];
  const f = v => (isMin ? dur(v) : nf(v, 0)), pct = g.goal ? Math.min(100, (g.done / g.goal) * 100) : 0;
  const open = g.goal ? Math.min(100 - pct, (g.planned_open / g.goal) * 100) : 0;
  return html`<div class="goal ${k}"><div class="row between"><b>${label}</b><span class="dim small">${f(g.done)} réalisé · ${f(g.planned_open)} planifié · ${f(g.remaining)} restant sur ${f(g.goal)}</span></div>
    <div class="bar" role="img" aria-label="${label} : ${f(g.done)} réalisés sur ${f(g.goal)}"><i class="done" style="width:${pct}%"></i><i class="plan" style="width:${open}%"></i></div>${g.note ? html`<div class="small dim">${g.note}</div>` : ''}</div>`;
};
export const note = (t, k = 'info') => html`<div class="note ${k}">${t}</div>`;
export const empty = (t, hint = '') => html`<div class="empty">${t}${hint ? html`<div class="small">${hint}</div>` : ''}</div>`;
