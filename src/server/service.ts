// Logique applicative : assemble l'entrée du moteur, applique les actions, journalise.
import type { DatabaseSync } from 'node:sqlite';
import { addDays, dateOf, nowIso, setTimezone, toMin } from '../engine/time.ts';
import { diffPlans, nextAction, planDay, planWeek } from '../engine/plan.ts';
import { interpret, type Action, type Clarify } from '../engine/interpret.ts';
import { MODE_LABEL, type Cat, type DayState, type PlanInput, type Task } from '../engine/types.ts';
import { all, get, loadSettings, run, withUndo } from './db.ts';
import { isDate, isDT } from './validate.ts';

export const CATS: Cat[] = ['study', 'business', 'sport', 'finance', 'leisure', 'task'];
export const localNow = (): string => nowIso();
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

export function buildInput(db: DatabaseSync, now: string): PlanInput {
  const settings = loadSettings(db);
  setTimezone(settings.timezone);
  const today = dateOf(toMin(now));
  for (const leg of ['out', 'back'] as const) {
    const xs = all<{ minutes: number }>(db, 'SELECT minutes FROM transit_log WHERE leg=? ORDER BY id DESC LIMIT 5', leg).map(r => r.minutes);
    if (xs.length >= 3) { settings[leg === 'out' ? 'transit_out_min' : 'transit_back_min'] = median(xs); settings.transit_source = 'learned'; }
  }
  const days: Record<string, DayState> = {};
  for (const r of all<{ date: string; data: string }>(db, 'SELECT * FROM day_state WHERE date>=?', addDays(today, -14))) days[r.date] = JSON.parse(r.data);
  const sleep_real: Record<string, number> = {};
  for (const r of all<{ bed: string; wake: string }>(db, "SELECT bed,wake FROM sleep_log WHERE bed IS NOT NULL AND wake IS NOT NULL AND date>=?", addDays(today, -35))) {
    const m = toMin(r.wake) - toMin(r.bed);
    if (m > 0 && m < 20 * 60) sleep_real[r.wake.slice(0, 10)] = m;
  }
  return {
    now, settings, days, sleep_real, biz_next_action: bizGuide(db, settings).next_action,
    shifts: all(db, 'SELECT id,start,end,status,travel_min FROM shifts WHERE end>=?', addDays(today, -14)),
    events: all(db, 'SELECT id,title,start,end,kind,cat FROM events WHERE start>=?', addDays(today, -14)),
    tasks: all<Task>(db, "SELECT id,title,cat,est_min,due,status,not_before,postponed,recur,priority,track FROM tasks WHERE status='todo'"),
    done: all(db, 'SELECT id,date,start,end,cat,title,task_key,minutes,status FROM done WHERE date>=?', addDays(today, -14)),
    pins: all(db, 'SELECT id,date,title,cat,start,end,task_key FROM pins WHERE date>=?', addDays(today, -14)),
  };
}

/** Parcours de découverte Business : l'étape courante découle des données réellement saisies. */
export function bizGuide(db: DatabaseSync, s = loadSettings(db)) {
  const n = (k: string) => get<{ n: number }>(db, "SELECT COUNT(*) n FROM biz WHERE kind=? AND status!='parked'", k)?.n ?? 0;
  const mainRow = get<{ value: string }>(db, "SELECT value FROM settings WHERE key='biz_main'");
  const main = mainRow ? (JSON.parse(mainRow.value) as { biz_id?: string; next_action?: string }) : {};
  const c = { problem: n('problem'), person: n('person'), interview: n('interview'), signal: n('signal') };
  const A = (title: string, detail: string, min: number) => ({ title, detail, min });
  const stages = [
    { id: 1, label: 'Identifier des problèmes réels', done: c.problem >= 3, progress: `${c.problem}/3 problèmes notés`, actions: [
      A('Noter 3 situations où quelqu’un perd du temps ou de l’argent', 'Pense aux dernières semaines : toi, tes proches, tes études, ton travail. Écris la situation, pas la solution.', 20),
      A('Relever 3 plaintes répétées dans une communauté en ligne', 'Un forum ou un groupe de ton domaine : note ce qui revient et copie une phrase exacte.', 45),
      A('Demander à 2 proches quelle tâche les agace le plus chaque semaine', 'Pose la question, écoute, note leurs mots.', 15)] },
    { id: 2, label: 'Identifier les personnes concernées', done: c.person >= 3, progress: `${c.person}/3 personnes identifiées`, actions: [
      A('Nommer 3 personnes réelles qui vivent le problème le plus fréquent', 'Qui exactement (métier, contexte) ? Que tu peux contacter cette semaine.', 30)] },
    { id: 3, label: 'Échanger avec des utilisateurs potentiels', done: c.interview >= 3, progress: `${c.interview}/3 échanges`, actions: [
      A('Préparer 3 questions ouvertes sur le passé', '« Raconte-moi la dernière fois où… », « Qu’as-tu essayé ? », « Combien ça t’a coûté ? » — sans présenter ton idée.', 15),
      A('Mener un échange de 20 minutes avec une personne concernée', 'Écoute plus que tu ne parles ; note les faits, pas les politesses.', 45)] },
    { id: 4, label: 'Recueillir des preuves et signaux', done: c.signal >= 2, progress: `${c.signal}/2 signaux notés`, actions: [
      A('Relire tes échanges et noter ce que les gens font déjà', 'Outils utilisés, temps passé, argent dépensé : ce sont des preuves ; les compliments n’en sont pas.', 30)] },
    { id: 5, label: 'Sélectionner une idée', done: !!main.biz_id, progress: main.biz_id ? 'idée retenue' : 'aucune idée retenue', actions: [
      A('Formuler 1 à 2 idées à partir des problèmes les mieux documentés', 'Note chaque critère seulement si tu as une preuve ; laisse vide sinon.', 45)] },
    { id: 6, label: 'Tester la demande', done: false, progress: 'à faire', actions: [
      A('Décrire l’offre en 3 lignes et la proposer à 3 personnes', 'Demande un petit engagement réel : rendez-vous, introduction, précommande. Aucune dépense avant.', 45)] },
  ];
  const current = stages.find(x => !x.done) ?? stages[5];
  const next = main.next_action?.trim() ? { title: main.next_action.trim(), detail: 'Prochaine action de ton projet principal.', min: 30 } : current.actions[0];
  void s;
  return { stages, current: current.id, next_action: next.title, next };
}
export function dayState(db: DatabaseSync, date: string): DayState {
  const r = get<{ data: string }>(db, 'SELECT data FROM day_state WHERE date=?', date);
  return r ? JSON.parse(r.data) : {};
}
export function patchDay(db: DatabaseSync, date: string, patch: DayState & Record<string, unknown>): void {
  const next = { ...dayState(db, date), ...patch };
  for (const k of Object.keys(next)) if ((next as Record<string, unknown>)[k] === undefined || (next as Record<string, unknown>)[k] === null) delete (next as Record<string, unknown>)[k]; // undefined/null = clear the key
  run(db, 'INSERT INTO day_state(date,data) VALUES(?,?) ON CONFLICT(date) DO UPDATE SET data=excluded.data', date, JSON.stringify(next));
}
const fmtD = (d: string) => new Date(d + 'T12:00Z').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const log = (db: DatabaseSync, now: string, kind: string, text: string, summary: string) => run(db, 'INSERT INTO changes(at,kind,text,summary) VALUES(?,?,?,?)', now, kind, text, summary);

type Result = { msg: string; clarify?: Clarify };
function apply(db: DatabaseSync, a: Action, now: string): Result {
  const today = dateOf(toMin(now));
  switch (a.type) {
    case 'school_end': {
      if (a.time < '10:00' || a.time > '22:00') return { msg: `Heure de fin de cours « ${a.time} » improbable : non appliquée.` };
      patchDay(db, a.date, { school_end: a.time, no_school: undefined });
      return { msg: `Fin de cours ${fmtD(a.date)} : ${a.time}.` };
    }
    case 'shift_add': {
      if (toMin(a.end) <= toMin(a.start) || toMin(a.end) - toMin(a.start) > 16 * 60) return { msg: 'Mission non créée : horaires incohérents (durée ≤ 0 ou > 16 h).' };
      if (get(db, "SELECT id FROM shifts WHERE start=? AND end=? AND status!='cancelled'", a.start, a.end)) return { msg: 'Cette mission existe déjà.' };
      run(db, 'INSERT INTO shifts(start,end,travel_min) VALUES(?,?,?)', a.start, a.end, a.travel_min ?? null);
      return { msg: `Mission ajoutée : ${a.start.replace('T', ' ')} → ${a.end.replace('T', ' ')}.` };
    }
    case 'shift_cancel': {
      const rows = all<{ id: number }>(db, "SELECT id FROM shifts WHERE substr(start,1,10)=? AND status!='cancelled'", a.date);
      if (!rows.length) return { msg: `Aucune mission trouvée le ${fmtD(a.date)} : rien à annuler.` };
      for (const r of rows) run(db, "UPDATE shifts SET status='cancelled' WHERE id=?", r.id);
      return { msg: `${rows.length} mission(s) annulée(s) le ${fmtD(a.date)}.` };
    }
    case 'car': patchDay(db, a.date, { car: a.value }); return { msg: `Voiture ${a.value ? 'disponible' : 'indisponible'} ${fmtD(a.date)}.` };
    case 'fatigue': patchDay(db, a.date, { fatigue: true }); return { msg: `Fatigue notée : journée allégée, coucher avancé d'une heure (dans la limite de la cible).` };
    case 'bad_sleep': patchDay(db, a.date, { bad_sleep: true }); return { msg: 'Mauvaise nuit notée : journée allégée, pas de sport, coucher avancé.' };
    case 'transit_delay': {
      const out = (a.leg ?? (now.slice(11, 13) < '12' ? 'out' : 'back')) === 'out', key = out ? 'delay_out' : 'delay_back', cur = dayState(db, today)[key] ?? 0;
      patchDay(db, today, { [key]: cur + a.minutes });
      return { msg: `Retard de ${a.minutes} min enregistré sur le trajet ${out ? 'aller' : 'retour'} : les créneaux suivants sont recalculés. Les cours ne sont pas déplacés.` };
    }
    case 'deadline':
      if (!get(db, "SELECT id FROM events WHERE kind='deadline' AND title=? AND start=?", a.title, `${a.date}T00:00`)) run(db, "INSERT INTO events(title,start,kind) VALUES(?,?,'deadline')", a.title, `${a.date}T00:00`);
      return { msg: `${a.title} notée pour ${fmtD(a.date)}.` };
    case 'bed':
      patchDay(db, a.date, { bed: a.time });
      return { msg: `Coucher fixé à ${a.time} pour la nuit du ${fmtD(a.date)}.` };
    case 'event_add':
      if (toMin(a.end) <= toMin(a.start) || toMin(a.end) - toMin(a.start) > 16 * 60) return { msg: 'Imprévu non créé : horaires incohérents.' };
      run(db, "INSERT INTO events(title,start,end,kind) VALUES(?,?,?,'fixed')", a.title, a.start, a.end);
      return { msg: `${a.title} ajouté de ${a.start.slice(11)} à ${a.end.slice(11)} ; le reste du planning est recalculé.` };
    case 'mode':
      if (a.mode === 'normal') patchDay(db, a.date, { mode: undefined, fatigue: undefined, bad_sleep: undefined });
      else patchDay(db, a.date, { mode: a.mode, ...(a.mode === 'free' ? { no_school: true } : {}) });
      return { msg: `Mode ${MODE_LABEL[a.mode]} pour ${fmtD(a.date)}.` };
    case 'postpone': {
      const tasks = all<Task>(db, "SELECT * FROM tasks WHERE status='todo'");
      let pick: Task[];
      if (a.ref) { const n = a.ref.toLowerCase(); pick = tasks.filter(t => t.title.toLowerCase().includes(n)); }
      else {
        const d = planDay(buildInput(db, now), today), na = nextAction(d, now), cur = [na.current, na.next].find(i => i?.task_id);
        pick = cur ? tasks.filter(t => t.id === cur.task_id) : [];
      }
      if (pick.length !== 1) {
        const opts = (pick.length ? pick : tasks).slice(0, 6).map(t => ({ label: t.title, text: `je reporte ${t.title}` }));
        return { msg: '', clarify: { question: pick.length ? 'Plusieurs tâches correspondent, laquelle reporter ?' : 'Quelle tâche reporter ?', options: opts } };
      }
      postponeTask(db, pick[0].id, now);
      return { msg: `« ${pick[0].title} » reportée à demain (${pick[0].postponed + 1}× au total).` };
    }
  }
}
export function postponeTask(db: DatabaseSync, id: number, now: string): void {
  const today = dateOf(toMin(now)), calibration = today < loadSettings(db).launch_date; // pas d'échec artificiel avant le lancement
  run(db, `UPDATE tasks SET not_before=?, postponed=postponed+${calibration ? 0 : 1} WHERE id=?`, addDays(today, 1), id);
  const t = get<{ title: string }>(db, 'SELECT title FROM tasks WHERE id=?', id);
  log(db, now, 'postpone', t?.title ?? String(id), '');
}

export function declare(db: DatabaseSync, text: string, now: string) {
  const r = interpret(text, now);
  if (r.clarify) return { ok: false, reply: r.clarify.question, clarify: r.clarify, changes: [] as string[] };
  if (r.unknown) return { ok: false, reply: 'Je n\'ai pas compris. Exemples : « je finis à 15h », « je travaille ce soir de 21h à 6h », « j\'ai la voiture », « je suis fatigué ».', changes: [] as string[] };
  return runActions(db, r.actions, now, text);
}

type Clarified = { ok: false; reply: string; clarify: Clarify; changes: string[] };
class Clarification extends Error { result: Clarified; constructor(result: Clarified) { super('clarification'); this.result = result; } } // no parameter properties: Node strips types only

/** Applique des actions (issues de l'interpréteur ou des formulaires), explique les changements, journalise ; annulable.
 *  Tout est atomique : une clarification ou une erreur ne modifie rien et ne crée aucun point d'annulation ; une action sans effet non plus. */
export function runActions(db: DatabaseSync, actions: Action[], now: string, label: string) {
  const today = dateOf(toMin(now));
  try {
    return withUndo(db, label, now, () => {
      const before = planDay(buildInput(db, now), today).items, msgs: string[] = [];
      for (const a of actions) {
        const res = apply(db, a, now);
        if (res.clarify) throw new Clarification({ ok: false, reply: res.clarify.question, clarify: res.clarify, changes: [] });
        msgs.push(res.msg);
      }
      const after = planDay(buildInput(db, now), today);
      const changes = diffPlans(before, after.items).slice(0, 8);
      log(db, now, 'declare', label, [...msgs, ...changes].join(' | '));
      return { ok: true, reply: msgs.join(' '), changes, notes: after.conflicts.map(c => c.text) };
    });
  } catch (e) { if (e instanceof Clarification) return e.result; throw e; }
}

interface DoneIn { date: string; start: string; end: string; cat: string; title: string; task_key?: string | null; minutes?: number; status?: string; track?: string | null; source?: string | null; note?: string | null; pin?: number | null }
const TRACKS = ['revision', 'projet', 'cyber', 'stage'], SOURCES = ['autonome', 'assiste_ia'];
const DONE_KEYS = ['date', 'start', 'end', 'cat', 'title', 'task_key', 'minutes', 'status', 'track', 'source', 'note', 'pin'];
/** Shape checks shared by create and update (update runs them on the merged row). */
function checkDone(d: Partial<DoneIn>): void {
  for (const k of Object.keys(d)) if (!DONE_KEYS.includes(k)) throw new Error(`propriété inconnue : ${k}`);
  if (d.date !== undefined && !isDate(d.date)) throw new Error('date invalide');
  for (const k of ['start', 'end'] as const) if (d[k] !== undefined && !isDT(d[k])) throw new Error(`${k} : date-heure AAAA-MM-JJTHH:MM valide attendue`);
  if (d.start && d.end && !(toMin(d.end) > toMin(d.start))) throw new Error('la fin doit suivre le début');
  if (d.status != null && !['done', 'skipped'].includes(d.status)) throw new Error('statut invalide');
  if (d.note != null && (typeof d.note !== 'string' || d.note.length > 1000)) throw new Error('note invalide');
  if (d.minutes != null && !(Number.isInteger(d.minutes) && d.minutes > 0 && d.minutes <= 720)) throw new Error('durée invalide (1 à 720 min)');
}
export function markDone(db: DatabaseSync, d: DoneIn, now: string): number {
  checkDone(d);
  if (!CATS.includes(d.cat as Cat)) throw new Error('catégorie invalide');
  if (d.status && !['done', 'skipped'].includes(d.status)) throw new Error('statut invalide');
  if (d.track && !TRACKS.includes(d.track)) throw new Error('piste invalide');
  if (d.source && !SOURCES.includes(d.source)) throw new Error('source invalide');
  if (typeof d.title !== 'string' || !d.title.trim() || d.title.length > 200) throw new Error('titre invalide');
  const minutes = d.minutes ?? Math.round(toMin(d.end) - toMin(d.start));
  if (!(minutes > 0 && minutes <= 720)) throw new Error('durée invalide (1 à 720 min)');
  if (dateOf(toMin(d.start)) !== d.date && dateOf(toMin(d.end)) !== d.date) throw new Error('date incohérente avec les horaires');
  const dup = get<{ id: number }>(db, 'SELECT id FROM done WHERE date=? AND start=? AND title=?', d.date, d.start, d.title);
  if (dup) return dup.id;
  const status = d.status ?? 'done';
  const id = Number(run(db, 'INSERT INTO done(date,start,end,cat,title,task_key,minutes,done_at,status,track,source,note) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    d.date, d.start, d.end, d.cat, d.title.trim(), d.task_key ?? null, minutes, now, status, d.track ?? null, d.source ?? null, d.note ?? null).lastInsertRowid);
  if (d.pin) run(db, 'DELETE FROM pins WHERE id=?', d.pin);
  if (status === 'done' && d.task_key && /^t\d+$/.test(d.task_key)) run(db, "UPDATE tasks SET status='done', done_at=? WHERE id=?", now, +d.task_key.slice(1));
  return id;
}
export function updateDone(db: DatabaseSync, id: number, p: Partial<DoneIn>): void {
  const cur = get<DoneIn & { id: number }>(db, 'SELECT * FROM done WHERE id=?', id);
  if (!cur) throw new Error('entrée introuvable');
  checkDone(p);
  const n = { ...cur, ...p };
  checkDone({ start: n.start, end: n.end, status: n.status, date: n.date });
  if (typeof n.title !== 'string' || !n.title.trim() || n.title.length > 200) throw new Error('titre invalide');
  const minutes = p.minutes ?? (p.start || p.end ? Math.round(toMin(n.end) - toMin(n.start)) : cur.minutes ?? 0);
  if (!(minutes > 0 && minutes <= 720)) throw new Error('durée invalide (1 à 720 min)');
  if (!CATS.includes(n.cat as Cat)) throw new Error('catégorie invalide');
  if (n.track && !TRACKS.includes(n.track)) throw new Error('piste invalide');
  if (n.source && !SOURCES.includes(n.source)) throw new Error('source invalide');
  run(db, 'UPDATE done SET date=?,start=?,end=?,cat=?,title=?,minutes=?,track=?,source=?,note=?,status=? WHERE id=?', dateOf(toMin(n.start)), n.start, n.end, n.cat, String(n.title).trim() || cur.title, minutes, n.track ?? null, n.source ?? null, n.note ?? null, n.status ?? 'done', id);
}
export function undoDone(db: DatabaseSync, id: number): void {
  const r = get<{ task_key: string | null; status: string }>(db, 'SELECT task_key,status FROM done WHERE id=?', id);
  if (r?.status === 'done' && r.task_key && /^t\d+$/.test(r.task_key)) run(db, "UPDATE tasks SET status='todo', done_at=NULL WHERE id=?", +r.task_key.slice(1));
  run(db, 'DELETE FROM done WHERE id=?', id);
}

/** Le « prévu » du jour est figé à la première consultation, pour distinguer prévu / réalisé / reporté / ignoré dans l'historique. */
export function ensurePlanSnapshot(db: DatabaseSync, day: { date: string; items: { key: string; title: string; cat: string; start: string; end: string; fixed: boolean; overlay?: boolean; status: string }[] }): void {
  if (get(db, 'SELECT 1 FROM plan_snapshot WHERE date=? LIMIT 1', day.date)) return;
  for (const i of day.items) if (!i.overlay && i.status !== 'done' && i.status !== 'skipped' && i.cat !== 'sleep' && !i.key.startsWith('done:'))
    run(db, 'INSERT OR IGNORE INTO plan_snapshot(date,key,title,cat,start,end,fixed) VALUES(?,?,?,?,?,?,?)', day.date, i.key, i.title, i.cat, i.start, i.end, i.fixed ? 1 : 0);
}

export function history(db: DatabaseSync, from: string, to: string) {
  const days: Record<string, { date: string; planned: unknown[]; done: unknown[]; skipped: unknown[]; postponed: unknown[] }> = {};
  const day = (d: string) => (days[d] ??= { date: d, planned: [], done: [], skipped: [], postponed: [] });
  for (const r of all<{ date: string }>(db, 'SELECT * FROM plan_snapshot WHERE date BETWEEN ? AND ? ORDER BY start', from, to)) day(r.date).planned.push(r);
  for (const r of all<{ date: string; status: string }>(db, 'SELECT * FROM done WHERE date BETWEEN ? AND ? ORDER BY start', from, to)) (r.status === 'skipped' ? day(r.date).skipped : day(r.date).done).push(r);
  for (const r of all<{ at: string }>(db, "SELECT * FROM changes WHERE kind='postpone' AND substr(at,1,10) BETWEEN ? AND ?", from, to)) day(r.at.slice(0, 10)).postponed.push(r);
  const changes = all(db, "SELECT * FROM changes WHERE kind='declare' AND substr(at,1,10) BETWEEN ? AND ? ORDER BY id DESC LIMIT 200", from, to);
  return { days: Object.values(days).sort((a, b) => b.date.localeCompare(a.date)), changes };
}

export function state(db: DatabaseSync, date: string | undefined, now: string) {
  const inp = buildInput(db, now), d = date ?? dateOf(toMin(now)), week = planWeek(inp, d), day = week.days.find(x => x.date === d)!;
  if (d === dateOf(toMin(now))) ensurePlanSnapshot(db, day);
  const upcoming = (t: string) => all(db, `SELECT * FROM ${t} WHERE ${t === 'shifts' ? 'end' : 'start'}>=? ORDER BY start LIMIT 30`, `${dateOf(toMin(now))}T00:00`);
  return {
    now, date: d, day, week: { week_start: week.week_start, goals: week.goals, notes: week.notes, calibration: week.calibration }, guide: bizGuide(db, inp.settings), launch: inp.settings.launch_date,
    can_undo: !!get(db, 'SELECT 1 FROM undo LIMIT 1'), pins: all(db, 'SELECT * FROM pins WHERE date=?', d), next: nextAction(day, now),
    tasks: all(db, "SELECT * FROM tasks WHERE status='todo' ORDER BY due IS NULL, due, id"), shifts: upcoming('shifts'), events: upcoming('events'),
    settings: inp.settings, day_state: dayState(db, d),
  };
}
