// Interpréteur local de formulations simples (FR, et EN pour les intentions principales ; heures en 24 h). Aucune valeur n'est inventée : l'ambiguïté déclenche une clarification.
import { addDays, dateOf, dow, toMin } from './time.ts';
import type { Mode } from './types.ts';

export type Action =
  | { type: 'school_end'; date: string; time: string }
  | { type: 'shift_add'; start: string; end: string; travel_min?: number | null }
  | { type: 'shift_cancel'; date: string }
  | { type: 'car'; date: string; value: boolean }
  | { type: 'fatigue'; date: string }
  | { type: 'bad_sleep'; date: string }
  | { type: 'transit_delay'; minutes: number; leg?: 'out' | 'back' }
  | { type: 'deadline'; date: string; title: string }
  | { type: 'postpone'; ref: string | null }
  | { type: 'mode'; date: string; mode: Mode }
  | { type: 'bed'; date: string; time: string }
  | { type: 'event_add'; title: string; start: string; end: string };
export interface Clarify { question: string; options: { label: string; text: string }[] }
export interface Interpreted { actions: Action[]; clarify?: Clarify; unknown?: boolean }

const norm = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’`]/g, ' ').replace(/\s+/g, ' ').trim();
const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const DAYS_EN = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const MODES: [RegExp, Mode][] = [
  [/mode (normal)|retour (au )?normal|normal mode/, 'normal'], [/mode (allege|leger)|journee legere|lightened mode|light day/, 'lightened'],
  [/mode recuperation|recuperation apres|recovery mode/, 'recovery'], [/urgence scolaire|mode urgence|emergency mode/, 'emergency'],
  [/journee libre|mode libre|free day/, 'free'], [/mode travail de nuit|mode nuit|night mode/, 'night'],
];

/** Jour visé : null = non précisé. */
function dayRef(t: string, today: string): string | null {
  if (/apres demain|day after tomorrow/.test(t)) return addDays(today, 2);
  if (/\bdemain\b|\btomorrow\b/.test(t)) return addDays(today, 1);
  if (/ce soir|aujourd ?hui|cette nuit|\bce jour\b|\btonight\b|\btoday\b|\bthis evening\b/.test(t)) return today;
  const i = DAYS.findIndex((d, n) => new RegExp(`\\b(${d}|${DAYS_EN[n]})\\b`).test(t));
  return i < 0 ? null : addDays(today, (i - dow(today) + 7) % 7);
}
function times(t: string): string[] {
  const out: string[] = [];
  for (const m of t.matchAll(/\b(\d{1,2})\s*(?:h|:)\s*(\d{2})?(?!\d)/g)) {
    const h = +m[1], mi = +(m[2] ?? 0);
    if (h <= 24 && mi < 60) out.push(`${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`);
  }
  return out;
}

export function interpret(text: string, now: string): Interpreted {
  const t = norm(text), today = dateOf(toMin(now)), hour = toMin(now) % 1440 / 60;
  if (!t) return { actions: [], unknown: true };
  const day = dayRef(t, today), tm = times(t), out: Action[] = [];

  for (const [re, mode] of MODES) if (re.test(t)) return { actions: [{ type: 'mode', date: day ?? today, mode }] };

  if (/me couche|coucher a|dormir a|go to bed|bed at|bedtime|sleep at/.test(t)) {
    if (tm.length === 1) return { actions: [{ type: 'bed', date: day ?? today, time: tm[0] }] };
    return { actions: [], clarify: { question: 'À quelle heure te couches-tu ?', options: ['23h00', '23h30', '00h00', '00h30'].map(h => ({ label: h, text: `je me couche à ${h}` })) } };
  }
  if (/imprevu|something came up|unexpected/.test(t)) {
    const d = day ?? today, nowT = now.slice(11, 16);
    if (tm.length >= 2) return { actions: [{ type: 'event_add', title: 'Imprévu', start: `${d}T${tm[0]}`, end: `${tm[1] <= tm[0] ? addDays(d, 1) : d}T${tm[1]}` }] };
    if (tm.length === 1 && /jusqu|until|till/.test(t)) return { actions: [{ type: 'event_add', title: 'Imprévu', start: `${d}T${nowT}`, end: `${d}T${tm[0]}` }] };
    const m = /(\d{1,3})\s*(min|minutes|h|heures?|hours?|hrs?)\b/.exec(t);
    if (m) {
      const mins = /^h/.test(m[2]) ? +m[1] * 60 : +m[1], end = new Date(Date.parse(`${today}T${nowT}:00Z`) + mins * 60000).toISOString().slice(0, 16);
      return { actions: [{ type: 'event_add', title: 'Imprévu', start: `${today}T${nowT}`, end }] };
    }
    return { actions: [], clarify: { question: 'Combien de temps dure cet imprévu ?', options: [30, 60, 120].map(n => ({ label: `${n} min`, text: `j'ai un imprévu de ${n} minutes` })) } };
  }
  if ((/(finis|fini|termine|fin des cours|sors|libere)/.test(t) && /cours|ecole|finis|termine/.test(t) || /(class|classes|school|lessons?|work) (ends?|finish(es|ed)?|is over)|(finish|finished|done with|out of) (class|classes|school|lessons?)/.test(t)) && !/retard|late|delay/.test(t)) {
    if (tm.length === 1) return { actions: [{ type: 'school_end', date: day ?? today, time: tm[0] }] };
    return { actions: [], clarify: { question: 'À quelle heure finissent les cours ?', options: ['15h00', '16h00', '17h00'].map(h => ({ label: h, text: `je finis les cours à ${h.replace(':', 'h')}` })) } };
  }
  if (/ne travaille (finalement )?pas|mission annulee|annule (la |ma )?mission|pas de mission|plus de mission|not working|cancel(l?ed)? (the |my )?shift|no shift/.test(t))
    return { actions: [{ type: 'shift_cancel', date: day ?? today }] };
  if (/(je )?travaille|mission|\bshift\b|i work|i am working|working/.test(t) && !/ne travaille/.test(t)) {
    if (!day) return { actions: [], clarify: { question: 'Quel jour est la mission ?', options: [{ label: 'Ce soir', text: `${text} ce soir` }, { label: 'Demain', text: `${text} demain` }] } };
    if (tm.length < 2) return { actions: [], clarify: { question: 'Quels horaires pour cette mission ?', options: [{ label: '21h → 6h', text: `${text} de 21h à 6h` }] } };
    const [a, b] = tm, start = `${day}T${a}`, endDay = b <= a ? addDays(day, 1) : day;
    return { actions: [{ type: 'shift_add', start, end: `${endDay}T${b}` }] };
  }
  if (/(j ai|ai) la voiture|voiture dispo|(j ai|ai) pas la voiture|pas de voiture|(have|got) the car|no car|car is (free|available)/.test(t))
    return { actions: [{ type: 'car', date: day ?? today, value: !/pas (la |de )voiture|no car|don t have the car|do not have the car/.test(t) }] };
  if (/mal dormi|nuit courte|peu dormi|slept (badly|poorly)|bad night|barely slept/.test(t)) out.push({ type: 'bad_sleep', date: day ?? today });
  else if (/fatigue|creve|epuise|naze|tired|exhausted/.test(t)) out.push({ type: 'fatigue', date: day ?? today });
  if (out.length) return { actions: out };
  if (/retard|late|delay/.test(t) && /transport|train|rer|metro|bus|trajet|commute/.test(t)) {
    const m = /(\d{1,3})\s*(min|minutes)?/.exec(t);
    if (m) return { actions: [{ type: 'transit_delay', minutes: +m[1] }] };
    return { actions: [], clarify: { question: 'Combien de minutes de retard ?', options: [10, 20, 30, 45].map(n => ({ label: `${n} min`, text: `mon transport a ${n} minutes de retard` })) } };
  }
  if (/soutenance|examen|partiel|rendu|deadline|echeance|\bexam\b|\bdue\b/.test(t)) {
    if (!day) return { actions: [], clarify: { question: 'Pour quel jour ?', options: [{ label: 'Demain', text: `${text} demain` }, { label: 'Après-demain', text: `${text} après-demain` }] } };
    const title = /soutenance/.test(t) ? 'Soutenance' : /examen|partiel|exam/.test(t) ? 'Examen' : 'Rendu';
    return { actions: [{ type: 'deadline', date: day, title }, { type: 'mode', date: addDays(day, -1) < today ? today : addDays(day, -1), mode: 'emergency' }] };
  }
  const rep = /(?:reporte|postpone) (.*)/.exec(t);
  if (rep) return { actions: [{ type: 'postpone', ref: /^(cette |la |ma |the |this )?(tache|prochaine|task|next)/.test(rep[1]) ? null : rep[1] }] };
  if (/disponible plus tot|libre plus tot|dispo plus tot|free earlier/.test(t))
    return { actions: [], clarify: { question: 'Disponible plus tôt, c\'est quoi ?', options: [{ label: 'Cours finis plus tôt', text: 'je finis les cours à 15h' }, { label: 'Journée libre', text: 'journée libre' }] } };
  void hour;
  return { actions: [], unknown: true };
}
