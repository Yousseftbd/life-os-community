// Moteur de planning déterministe : aucune I/O, aucune horloge implicite (now est fourni).
import {
  type Iv, type Min, addDays, at, atMin, ceilTo, dateOf, dayDiff, dayEnd, dayStart, dow, fmtDur, hhmm, hm, iso, roundTo, setTimezone, subtract, toMin, total, weekStart,
} from './time.ts';
import type { Cat, Conflict, DayPlan, DayState, Item, Mode, PItem, PlanInput, Settings, SleepInfo, WeekPlan } from './types.ts';
import { MODE_LABEL } from './types.ts';

interface ModeCfg { study: number; business: number; finance: number; sport: boolean; leisure: number; taskCap: number; cap: { study: number; business: number; finance: number } }
const MODE: Record<Mode, ModeCfg> = {
  normal:    { study: 1, business: 1, finance: 1, sport: true, leisure: 1, taskCap: 90, cap: { study: 150, business: 120, finance: 45 } },
  lightened: { study: .5, business: .5, finance: .5, sport: false, leisure: 1, taskCap: 45, cap: { study: 90, business: 60, finance: 30 } },
  recovery:  { study: .5, business: 0, finance: 0, sport: false, leisure: 1, taskCap: 30, cap: { study: 45, business: 0, finance: 0 } },
  emergency: { study: 2, business: 0, finance: .5, sport: false, leisure: 0, taskCap: 90, cap: { study: 240, business: 0, finance: 30 } },
  free:      { study: 1, business: 1.5, finance: 1, sport: true, leisure: 1.2, taskCap: 120, cap: { study: 180, business: 180, finance: 60 } },
  night:     { study: .5, business: .5, finance: .5, sport: false, leisure: .4, taskCap: 45, cap: { study: 60, business: 60, finance: 30 } },
};
const QUOTA_CATS = ['study', 'business', 'finance'] as const;
type QCat = (typeof QUOTA_CATS)[number];
const OBLIG: Cat[] = ['school', 'transit', 'work', 'event', 'prep'];
const MARGIN_CATS: Cat[] = ['school', 'transit', 'work', 'event'];
const goalLabel = (k: string) => ({ study: 'études', business: 'business', finance: 'finances', sport: 'sport' } as Record<string, string>)[k] ?? k;

interface C { inp: PlanInput; s: Settings; now: Min; today: string }
const st = (c: C, d: string): DayState => c.inp.days[d] ?? {};
const activeShifts = (c: C) => c.inp.shifts.filter(x => x.status !== 'cancelled');
const shiftsStarting = (c: C, d: string) => activeShifts(c).filter(x => dateOf(toMin(x.start)) === d);
const isSchool = (c: C, d: string) => c.s.school_days.includes(dow(d)) && !st(c, d).no_school && st(c, d).mode !== 'free';
const shiftTravel = (c: C, x: { travel_min?: number | null }) => x.travel_min ?? c.s.shift_travel_min ?? 0;
const postSleepEnd = (c: C, x: { end: string; travel_min?: number | null }) => toMin(x.end) + shiftTravel(c, x) + c.s.post_shift_wind_min + c.s.sleep_hours * 60;
const isRecoveryDay = (c: C, d: string) => activeShifts(c).some(x => dateOf(postSleepEnd(c, x)) === d || (dateOf(toMin(x.end)) === d && dateOf(toMin(x.start)) !== d));
const calibrating = (c: C, d: string) => d < c.s.launch_date;

function modeOf(c: C, d: string): Mode {
  const s = st(c, d);
  if (s.mode) return s.mode;
  if (s.fatigue || s.bad_sleep) return 'lightened';
  if (isRecoveryDay(c, d)) return 'recovery';
  return shiftsStarting(c, d).length ? 'night' : 'normal';
}
function modeReason(c: C, d: string, m: Mode): string {
  const s = st(c, d);
  if (s.mode) return `Mode choisi par toi : ${MODE_LABEL[m]}.`;
  if (m === 'lightened') return s.bad_sleep ? 'Tu as déclaré avoir mal dormi.' : 'Tu as déclaré de la fatigue.';
  if (m === 'recovery') return 'Une mission de nuit vient de se terminer : récupération protégée, pas de sport.';
  if (m === 'night') return 'Mission ce soir : charge allégée avant le départ.';
  return 'Journée ordinaire : aucune contrainte particulière déclarée.';
}

/** Heure de coucher de la nuit commençant le soir de X : choix explicite, sinon recul progressif depuis le lancement vers la cible. */
function bedAbs(c: C, X: string): Min {
  const s = c.s, night = (m: number) => (m < 720 ? m + 1440 : m), over = st(c, X).bed;
  if (over) return atMin(X, night(hhmm(over)));
  const cur = night(hhmm(s.bed_current)), tgt = night(hhmm(s.bed_target));
  const weeks = Math.max(0, Math.floor(dayDiff(s.launch_date, X) / 7));
  let v = cur > tgt ? Math.max(tgt, cur - weeks * s.bed_step_min) : cur;
  if (st(c, X).fatigue || st(c, X).bad_sleep) v = Math.max(tgt, v - 60);
  return atMin(X, v);
}
const nightShiftTonight = (c: C, X: string) => shiftsStarting(c, X).some(x => toMin(x.start) >= at(X, '12:00'));

/** Blocs fixes dont le début tombe le jour X (peuvent traverser minuit). */
function gen(c: C, X: string, warn: string[]): Item[] {
  const s = c.s, d = st(c, X), out: Item[] = [];
  const add = (cat: Cat, tag: string, title: string, start: Min, end: Min, extra: Partial<Item> = {}) => {
    if (end > start) out.push({ key: `${cat}:${X}:${tag}`, title, cat, start, end, fixed: true, ...extra });
  };
  if (isSchool(c, X)) {
    const dep = at(X, s.depart), arr = dep + s.transit_out_min + (d.delay_out ?? 0);
    const end = at(X, d.school_end ?? s.school_end_default), back = end + s.transit_back_min + (d.delay_back ?? 0);
    add('prep', 'wake', 'Réveil & départ', at(X, s.wake), dep, { notify: true });
    add('transit', 'out', `Trajet → ${s.profile.school || 'lieu fixe'}`, dep, arr, { notify: true, why: `Départ ${hm(dep)} + ${s.transit_out_min} min (${s.transit_source === 'learned' ? 'durée apprise de tes trajets' : 'durée configurée'})${d.delay_out ? ` + ${d.delay_out} min de retard` : ''}.` });
    if (end > arr) add('school', 'class', 'Cours', arr, end, { why: `Fin de cours ${d.school_end ? 'déclarée' : 'supposée'} à ${hm(end)}.` });
    else warn.push(`Fin de cours (${hm(end)}) avant l'arrivée prévue (${hm(arr)}) : vérifie l'heure déclarée.`);
    add('transit', 'back', 'Trajet retour', end, back, { notify: true, why: `${s.transit_back_min} min${d.delay_back ? ` + ${d.delay_back} min de retard` : ''}.` });
    if (s.transit_activity) {
      add('study', 'ov-out', 'Lecture légère (transport, seulement si pratique et sûr)', dep + 10, dep + 40, { overlay: true });
      add('study', 'ov-back', 'Lecture légère (transport, seulement si pratique et sûr)', end + 10, end + 40, { overlay: true });
    }
  }
  for (const sh of shiftsStarting(c, X)) {
    const a = toMin(sh.start), b = toMin(sh.end), unknown = sh.travel_min == null && s.shift_travel_min == null, tr = shiftTravel(c, sh);
    if (unknown) warn.push(`Trajet professionnel inconnu pour la mission du ${sh.start.slice(0, 10)} : aucun trajet n'est planifié. Renseigne sa durée dans la mission.`);
    add('prep', `shp${sh.id}`, 'Préparation mission', a - tr - 30, a - tr, { notify: true });
    add('transit', `sht${sh.id}`, 'Trajet → mission', a - tr, a, { notify: true });
    add('work', `sh${sh.id}`, 'Mission', a, b, { notify: true });
    add('transit', `shb${sh.id}`, 'Trajet retour mission', b, b + tr);
    const ss = b + tr + s.post_shift_wind_min;
    add('sleep', `post${sh.id}`, 'Sommeil (après mission)', ss, ss + s.sleep_hours * 60, { why: `Récupération protégée : ${fmtDur(s.sleep_hours * 60)} après la mission.` });
  }
  for (const e of c.inp.events) {
    if (e.kind === 'fixed' && dateOf(toMin(e.start)) === X)
      add('event', `e${e.id}`, e.title, toMin(e.start), e.end ? toMin(e.end) : toMin(e.start) + 60, { notify: true });
  }
  if (!nightShiftTonight(c, X)) {
    const nx = addDays(X, 1), bed = bedAbs(c, X), wake = st(c, nx).wake ? at(nx, st(c, nx).wake!) : isSchool(c, nx) ? at(nx, s.wake) : at(nx, s.weekend_wake);
    add('sleep', 'night', 'Sommeil', bed, wake, { why: d.bed ? `Coucher ${hm(bed)} choisi par toi.` : `Coucher ${hm(bed)} (cible ${s.bed_target}, recul progressif de ${s.bed_step_min} min/semaine).` });
    add('prep', 'bed', 'Préparer le coucher', bed - s.wind_down_min, bed, { notify: true });
  }
  return out;
}
const overlaps = (a: { start: Min; end: Min }, b: { start: Min; end: Min }) => a.start < b.end && b.start < a.end;
/** Minutes de `iv` recouvertes par les obligations `obs`. */
const cut = (iv: Iv, obs: { start: Min; end: Min }[]): number => iv[1] - iv[0] - total(obs.reduce((g, o) => subtract(g, [o.start, o.end]), [iv]));

interface Base {
  d: string; mode: Mode; past: boolean; fixed: Item[]; gaps: Iv[]; placed: Item[]; dayStart: Min; winEnd: Min;
  conflicts: Conflict[]; notes: string[]; deferred: DayPlan['deferred_tasks']; sleep: SleepInfo; suggestions: DayPlan['suggestions'];
}

function base(c: C, d: string, past: boolean): Base {
  const s = c.s, notes: string[] = [], conflicts: Conflict[] = [], suggestions: DayPlan['suggestions'] = [];
  const lo = dayStart(d), hi = dayEnd(d), goalMin = s.sleep_hours * 60;
  const all = [-1, 0, 1].flatMap(k => gen(c, addDays(d, k), notes)).filter(i => i.end > lo && i.start < hi);
  for (const p of c.inp.pins ?? []) {
    if (p.date === d) all.push({ key: `pin:${p.id}`, title: p.title, cat: p.cat, start: toMin(p.start), end: toMin(p.end), fixed: true, pin: p.id, task_key: p.task_key ?? undefined, why: 'Créneau fixé par toi.' });
  }
  // sommeil réduit par les obligations (jamais l'inverse : les obligations ne bougent pas)
  const obl = all.filter(i => OBLIG.includes(i.cat) && !i.overlay);
  const fixed: Item[] = [];
  for (const i of all) {
    if (i.cat !== 'sleep') { fixed.push(i); continue; }
    let pieces: Iv[] = [[i.start, i.end]];
    for (const o of obl) pieces = subtract(pieces, [o.start, o.end]);
    const lost = i.end - i.start - total(pieces);
    pieces.filter(([a, b]) => b > a).forEach(([a, b], n) => fixed.push({ ...i, key: `${i.key}#${n}`, start: a, end: b, title: lost ? 'Sommeil (réduit)' : i.title }));
    if (lost > 0) conflicts.push({ kind: 'sleep-cut', keys: [i.key], text: `Sommeil réduit de ${fmtDur(i.end - i.start)} à ${fmtDur(i.end - i.start - lost)} par une obligation fixe. Rien n'a été déplacé : à toi de trancher.` });
  }
  const fx = fixed.filter(i => i.fixed && i.cat !== 'sleep' && !i.overlay).sort((a, b) => a.start - b.start);
  for (let i = 0; i < fx.length; i++) for (let j = i + 1; j < fx.length; j++)
    if (overlaps(fx[i], fx[j])) conflicts.push({ kind: 'fixed-overlap', keys: [fx[i].key, fx[j].key], text: `Conflit insoluble : « ${fx[i].title} » (${hm(fx[i].start)}–${hm(fx[i].end)}) chevauche « ${fx[j].title} » (${hm(fx[j].start)}–${hm(fx[j].end)}). Aucun des deux n'est déplacé.` });

  const sleeps = fixed.filter(i => i.cat === 'sleep');
  const lastP = sleeps.filter(i => i.end > lo && i.end <= hi);
  let dayStartM = lastP.length ? Math.max(...lastP.map(i => i.end)) : lo;
  const mode = modeOf(c, d);
  if (!isSchool(c, d) && !fixed.some(i => i.key === `prep:${d}:wake`)) {
    fixed.push({ key: `prep:${d}:wake2`, title: 'Réveil & petit-déjeuner', cat: 'prep', start: dayStartM, end: dayStartM + 30, fixed: true });
    dayStartM += 30;
  }
  // nuit passée / nuit à venir : deux objets distincts
  const lastPlanned = lastP.reduce((n, i) => n + i.end - i.start, 0), real = c.inp.sleep_real?.[d] ?? null;
  const last = lastP.length ? { start: iso(Math.min(...lastP.map(i => i.start))), end: iso(Math.max(...lastP.map(i => i.end))), planned_min: lastPlanned, real_min: real, deficit_min: Math.max(0, goalMin - (real ?? lastPlanned)) } : null;
  const bedTonight = nightShiftTonight(c, d) ? null : bedAbs(c, d);
  const night = bedTonight === null ? undefined : gen(c, d, []).find(i => i.key === `sleep:${d}:night`);
  const nextObl = [...gen(c, addDays(d, 1), []), ...gen(c, d, [])].filter(i => OBLIG.includes(i.cat) && !i.overlay && i.key !== `prep:${d}:bed`);
  const plannedTonight = night ? night.end - night.start - cut([night.start, night.end], nextObl) : null;
  const tonightDef = plannedTonight === null ? null : Math.max(0, goalMin - plannedTonight);
  const bedForGoal = night && tonightDef && tonightDef >= s.sleep_deficit_warn_min ? iso(night.end - goalMin) : null;
  const sleep: SleepInfo = { bed: night ? iso(night.start) : null, wake: night ? iso(night.end) : null, planned_min: plannedTonight, deficit_min: tonightDef, bed_for_goal: bedForGoal, last };
  if (!past) {
    if (last && last.deficit_min >= s.sleep_deficit_warn_min && mode === 'normal')
      suggestions.push({ label: 'Passer en journée allégée', say: 'mode allégé', text: `Nuit passée : ${fmtDur(real ?? lastPlanned)} ${real === null ? 'prévues (réel non saisi)' : 'enregistrées'} pour un objectif de ${s.sleep_hours} h, soit ${fmtDur(last.deficit_min)} de déficit. Je ne connais pas ta fatigue réelle : si tu te sens entamé, une charge allégée est possible.` });
    if (bedForGoal && !st(c, d).bed)
      suggestions.push({ label: `Me coucher à ${bedForGoal.slice(11)}`, say: `je me couche à ${bedForGoal.slice(11)}`, text: `Coucher prévu ${hm(night!.start)} : ${fmtDur(plannedTonight!)} de sommeil. Pour atteindre ${s.sleep_hours} h, il faudrait se coucher à ${bedForGoal.slice(11)}.` });
  }
  const winEnd = bedTonight !== null && bedTonight - s.wind_down_min < hi ? bedTonight - s.wind_down_min : hi;
  let gaps: Iv[] = [[dayStartM, winEnd]];
  if (!past) {
    for (const i of fixed) {
      if (i.cat === 'sleep') { gaps = subtract(gaps, [i.start, i.end]); continue; }
      if (i.overlay) continue;
      const m = MARGIN_CATS.includes(i.cat) ? s.margin_min : 0;
      gaps = subtract(gaps, [i.start - m, i.end + m]);
    }
    for (const x of c.inp.done) if (x.date === d) gaps = subtract(gaps, [toMin(x.start), toMin(x.end)]);
    if (d === c.today) gaps = subtract(gaps, [lo, ceilTo(c.now)]);
    gaps = gaps.filter(([a, b]) => b - a >= 5);
  }
  return { d, mode, past, fixed, gaps, placed: [], dayStart: dayStartM, winEnd, conflicts, notes, deferred: [], sleep, suggestions };
}

function placeIn(gaps: Iv[], dur: number, win: Iv, pref: Min): { start: Min; gaps: Iv[] } | null {
  let best: { start: Min; diff: number } | null = null;
  for (const [a, b] of gaps) {
    const gs = Math.max(a, win[0]), ge = Math.min(b, win[1]);
    if (ge - gs < dur) continue;
    const start = Math.min(Math.max(pref, gs), ge - dur), diff = Math.abs(start - pref);
    if (!best || diff < best.diff) best = { start, diff };
  }
  return best && { start: best.start, gaps: subtract(gaps, [best.start, best.start + dur]) };
}

interface FillOpt { min: number; max: number; pad?: number; pref?: Min; limit?: Min; strict?: boolean }
function fill(gaps: Iv[], want: number, o: FillOpt): { placed: Iv[]; gaps: Iv[] } {
  const placed: Iv[] = []; let left = want, g = gaps;
  while (left > 0) {
    let chunk = Math.min(left, o.max);
    if (left > o.max && left - o.max < o.min) chunk = roundTo(left / 2);
    let best: { start: Min; len: number; diff: number } | null = null;
    for (const [a, hi] of g) {
      const b = Math.min(hi, o.limit ?? Infinity);
      if (b <= a) continue;
      const len = Math.min(chunk, b - a);
      if (len < o.min && !(!o.strict && len === left && left >= 15)) continue;
      const start = o.pref === undefined ? a : Math.min(Math.max(o.pref, a), b - len);
      const diff = o.pref === undefined ? a : Math.abs(start - o.pref);
      if (!best || diff < best.diff) best = { start, len, diff };
    }
    if (!best) break;
    placed.push([best.start, best.start + best.len]);
    g = subtract(g, [best.start, best.start + best.len + (o.pad ?? 0)]);
    left -= best.len;
  }
  return { placed, gaps: g };
}

function dayTasks(c: C, d: string) {
  const doneKeys = new Set(c.inp.done.filter(x => x.status !== 'skipped').map(x => x.task_key));
  const out: { t: PlanInput['tasks'][number]; key: string }[] = [];
  for (const t of c.inp.tasks) {
    if (t.status !== 'todo' || (t.not_before && t.not_before > d)) continue;
    if (t.recur) {
      const r = t.recur, ok = r === 'daily' || (r === 'weekdays' && dow(d) < 5) || (r.startsWith('weekly:') && dow(d) === +r.slice(7));
      const key = `t${t.id}@${d}`;
      if (ok && !doneKeys.has(key)) out.push({ t, key });
    } else out.push({ t, key: `t${t.id}` });
  }
  return out.sort((x, y) => (x.t.due ?? '9999').localeCompare(y.t.due ?? '9999') || (x.t.priority ?? 2) - (y.t.priority ?? 2) || y.t.postponed - x.t.postponed || x.t.id - y.t.id);
}

function businessTitle(c: C, d: string): string {
  if (c.inp.biz_next_action) return `Business — ${c.inp.biz_next_action}`;
  const w = Math.floor(dayDiff(weekStart(c.s.launch_date), weekStart(d)) / 7);
  return w < 0 ? 'Business — explorer des problèmes'
    : ['Business — identifier des problèmes réels', 'Business — examiner les opportunités', 'Business — choisir une idée selon les retours', 'Business — tester la demande'][w] ?? 'Business — avancer la prochaine action';
}

export function planWeek(inp: PlanInput, anyDate: string): WeekPlan {
  setTimezone(inp.settings.timezone);
  const s = inp.settings, now = toMin(inp.now), c: C = { inp, s, now, today: dateOf(now) };
  const ws = weekStart(anyDate), dates = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  const acc: Record<QCat | 'sport', number> = { study: 0, business: 0, finance: 0, sport: 0 };
  const goal: Record<QCat | 'sport', number> = { study: s.goal_study_min, business: s.goal_business_min, finance: s.goal_finance_min, sport: s.sport_weekly };
  const sportDays = new Set<string>();
  const plannedTasks = new Set<string>();
  for (const x of inp.done) if (dates.includes(x.date) && x.status !== 'skipped') {
    if (x.cat === 'sport') { acc.sport++; sportDays.add(x.date); } else if (x.cat in acc) acc[x.cat as QCat] += x.minutes;
  }
  const doneAcc = { ...acc }, weekNotes: string[] = [];
  const B = dates.map(d => base(c, d, d < c.today));
  // créneaux fixés par l'utilisateur : comptent dans les objectifs, remplacent la tâche qu'ils portent
  for (const b of B.filter(x => !x.past)) for (const p of (inp.pins ?? []).filter(x => x.date === b.d)) {
    if (p.task_key) plannedTasks.add(p.task_key);
    if (p.cat === 'sport') { acc.sport++; sportDays.add(b.d); } else if (p.cat in acc) acc[p.cat as QCat] += Math.round(toMin(p.end) - toMin(p.start));
  }

  // --- retour/douche puis repas
  for (const b of B.filter(x => !x.past)) {
    const d = b.d, back = b.fixed.find(i => i.key === `transit:${d}:back`);
    if (back) {
      const r = placeIn(b.gaps, s.decompress_min, [back.end, back.end + 120], back.end);
      if (r) { b.gaps = r.gaps; b.placed.push({ key: `prep:${d}:decomp`, title: 'Retour, douche & transition', cat: 'prep', start: r.start, end: r.start + s.decompress_min, fixed: false, why: 'Temps de décompression protégé après les trajets.' }); }
    }
    const meals: { title: string; dur: number; win: Iv; pref: Min }[] = [];
    // un créneau épinglé nommé repas/déjeuner/dîner tient lieu du repas correspondant (pas de doublon automatique)
    const pinned = (re: RegExp) => (c.inp.pins ?? []).some(p => p.date === d && re.test(p.title));
    if (pinned(/repas|d[ée]jeuner/i)) { /* repas du midi déjà épinglé */ }
    else if (b.dayStart >= at(d, '11:00') && !isSchool(c, d)) meals.push({ title: 'Premier repas', dur: s.lunch_min, win: [b.dayStart, b.dayStart + 180], pref: b.dayStart + 45 });
    else if (!isSchool(c, d)) meals.push({ title: 'Déjeuner', dur: s.lunch_min, win: [at(d, '12:00'), at(d, '14:30')], pref: at(d, '13:00') });
    const shp = b.fixed.find(i => i.cat === 'prep' && i.key.includes(':shp'));
    if (!pinned(/d[iî]ner/i)) meals.push(shp ? { title: 'Dîner (avant mission)', dur: s.dinner_min, win: [at(d, '16:30'), shp.start - 5], pref: shp.start - s.dinner_min - 30 }
      : { title: 'Dîner', dur: s.dinner_min, win: [at(d, '18:30'), at(d, '22:00')], pref: at(d, '19:45') });
    meals.forEach((m, i) => {
      if (d === c.today && now > m.win[1]) return;
      // repli : un repas passe avant les loisirs, donc sa fenêtre s'étend jusqu'à l'heure du coucher si besoin
      const r = placeIn(b.gaps, m.dur, m.win, m.pref) ?? placeIn(b.gaps, m.dur, [m.win[0], Math.max(m.win[1], b.winEnd)], m.pref);
      if (r) { b.gaps = r.gaps; b.placed.push({ key: `meal:${d}:${i}`, title: m.title, cat: 'meal', start: r.start, end: r.start + m.dur, fixed: false }); }
      else b.conflicts.push({ kind: 'unplaced', keys: [], text: `« ${m.title} » n'a pas trouvé de créneau (${hm(m.win[0])}–${hm(m.win[1])}).` });
    });
  }

  // --- sport : jours choisis avant les loisirs pour réserver un créneau contigu
  const weeksSport = Math.max(0, Math.floor(dayDiff(weekStart(s.launch_date), ws) / 7));
  const sportDur = Math.min(s.sport_max_min, s.sport_start_min + 5 * Math.floor(weeksSport / 2));
  const tripFor = (d: string) => (st(c, d).car ? s.gym_trip_car_min : s.gym_trip_bus_min);
  const needFor = (d: string) => 2 * tripFor(d) + sportDur + s.shower_min;
  const slotFor = (b: Base) => placeIn(b.gaps, needFor(b.d), [Math.max(at(b.d, '10:00'), b.dayStart), b.winEnd - 60], at(b.d, '10:00'));
  const cand = B.filter(b => !b.past && MODE[b.mode].sport && !isRecoveryDay(c, b.d) && !shiftsStarting(c, b.d).length && !sportDays.has(b.d) && slotFor(b))
    .map(b => {
      const ds = st(c, b.d), early = isSchool(c, b.d) && ds.school_end && ds.school_end <= '16:30' ? 1.5 : 0;
      return { b, score: (ds.car ? 3 : 0) + early + (dow(b.d) >= 5 || b.mode === 'free' ? 2 : 0) - dates.indexOf(b.d) * 0.01 };
    }).sort((x, y) => y.score - x.score);
  let need = s.sport_weekly - acc.sport;
  const chosen: Base[] = [];
  for (const { b } of cand) {
    if (need <= 0) break;
    if ([-1, 0, 1].some(k => sportDays.has(addDays(b.d, k)))) continue;
    sportDays.add(b.d); need--; acc.sport++; chosen.push(b);
  }
  const doneSessions = doneAcc.sport;
  chosen.sort((x, y) => x.d.localeCompare(y.d)).forEach((b, n) => {
    const slot = slotFor(b)!, trip = tripFor(b.d), mode = st(c, b.d).car ? 'voiture' : 'bus', t0 = slot.start;
    b.gaps = slot.gaps;
    b.placed.push(
      { key: `transit:${b.d}:gym1`, title: `Trajet salle (${mode})`, cat: 'transit', start: t0, end: t0 + trip, fixed: false, notify: true },
      { key: `sport:${b.d}:0`, title: `Séance progressive${s.profile.gym ? ` — ${s.profile.gym}` : ''}`, cat: 'sport', start: t0 + trip, end: t0 + trip + sportDur, fixed: false, notify: true,
        why: `Séance ${doneSessions + n + 1}/${s.sport_weekly} de la semaine, ${sportDur} min (progression douce, à adapter à ton ressenti). Trajet ${mode} ${trip} min.` },
      { key: `prep:${b.d}:shower`, title: 'Douche', cat: 'prep', start: t0 + trip + sportDur, end: t0 + trip + sportDur + s.shower_min, fixed: false },
      { key: `transit:${b.d}:gym2`, title: `Retour de la salle (${mode})`, cat: 'transit', start: t0 + trip + sportDur + s.shower_min, end: t0 + 2 * trip + sportDur + s.shower_min, fixed: false });
  });
  if (need > 0) weekNotes.push(`Sport : ${s.sport_weekly - need}/${s.sport_weekly} séance(s) planifiée(s) — pas de créneau compatible (récupération, mission, jours consécutifs ou fatigue) pour les autres.`);

  // --- loisirs protégés : créneaux continus, raccourcis (jamais sous le plancher) pour garder la marge libre
  const reserveOf = (b: Base) => (isSchool(c, b.d) ? s.free_margin_min : s.free_margin_off_min);
  for (const b of B.filter(x => !x.past)) {
    const f = MODE[b.mode].leisure, full = roundTo(Math.max(b.mode === 'emergency' ? s.leisure_floor_min : 0, s.leisure_daily_min * f));
    const want = f > 0 ? Math.min(full, Math.max(s.leisure_floor_min, 5 * Math.floor((total(b.gaps) - reserveOf(b)) / 5))) : full;
    const r = fill(b.gaps, want, { min: Math.min(s.leisure_min_chunk, want), max: 180, pref: at(b.d, isSchool(c, b.d) ? '22:00' : '21:00'), strict: true });
    b.gaps = r.gaps;
    r.placed.forEach(([a, e], i) => b.placed.push({ key: `leisure:${b.d}:${i}`, title: 'Détente / amis (protégé)', cat: 'leisure', start: a, end: e, fixed: false,
      why: want < s.leisure_daily_min ? `Réduit à ${fmtDur(want)} (mode ${MODE_LABEL[b.mode]} ou marge libre à garder), jamais supprimé.` : 'Temps personnel protégé, sans objectif de performance.' }));
  }

  // --- tâches puis quotas, jour après jour ; une marge libre est conservée
  const W = B.map(b => (b.past ? 0 : Math.max(0, total(b.gaps) - reserveOf(b))));
  B.forEach((b, i) => {
    if (b.past) return;
    const m = MODE[b.mode], d = b.d, cal = calibrating(c, d);
    let taskMin = 0, count = 0, budget = W[i];
    const limit = Math.min(b.winEnd, dayEnd(d)) - 60; // pas de travail dans l'heure avant le coucher
    for (const { t, key } of dayTasks(c, d)) {
      if (plannedTasks.has(key)) continue;
      const dueTxt = t.due ? (t.due < d ? 'échéance dépassée' : t.due === d ? 'échéance aujourd\'hui' : `échéance ${t.due.split('-').reverse().join('/')}`) : 'sans échéance';
      const urgent = !!t.due && t.due <= d;
      if (count >= s.max_tasks_per_day) { b.deferred.push({ id: t.id, title: t.title, reason: `limite de ${s.max_tasks_per_day} tâches/jour (pas de surcharge)` }); continue; }
      if (taskMin + t.est_min > m.taskCap) { b.deferred.push({ id: t.id, title: t.title, reason: `plafond de ${m.taskCap} min de tâches en mode ${MODE_LABEL[b.mode]}` }); continue; }
      if (!urgent && t.est_min > budget) { b.deferred.push({ id: t.id, title: t.title, reason: 'la marge libre de la journée est conservée' }); continue; }
      const r = fill(b.gaps, t.est_min, { min: t.est_min, max: t.est_min, pad: 5, limit });
      if (!r.placed.length) { b.deferred.push({ id: t.id, title: t.title, reason: 'pas de créneau libre aujourd\'hui' }); continue; }
      b.gaps = r.gaps; count++; taskMin += t.est_min; budget = Math.max(0, budget - t.est_min - 5); plannedTasks.add(key);
      b.placed.push({ key: `task:${d}:${key}`, title: t.title, cat: t.cat, start: r.placed[0][0], end: r.placed[0][1], fixed: false, task_id: t.id, task_key: key, notify: true,
        why: `Tâche (${dueTxt})${t.postponed ? `, reportée ${t.postponed}×` : ''}.` });
      if (t.cat in acc && t.cat !== 'sport') acc[t.cat as QCat] += t.est_min;
      if (t.postponed >= 3 && !cal) b.notes.push(`« ${t.title} » a été reportée ${t.postponed} fois : la découper, fixer une vraie échéance ou l'abandonner ?`);
    }
    for (const cat of QUOTA_CATS) {
      const factor = m[cat], remaining = Math.max(0, goal[cat] - acc[cat]);
      if (!factor || !remaining || !W[i]) continue;
      const sumW = B.reduce((n, o, j) => (j >= i && !o.past && MODE[o.mode][cat] > 0 ? n + W[j] : n), 0);
      let q = (remaining * W[i]) / sumW * factor;
      if (cat === 'study' && factor >= 1) q = Math.max(q, Math.min(s.study_daily_min, remaining));
      q = Math.min(ceilTo(q), m.cap[cat], remaining, Math.floor(budget / 5) * 5);
      if (q < 15) continue;
      const r = fill(b.gaps, q, { min: s.min_block_min, max: 90, pad: 10, limit });
      b.gaps = r.gaps;
      r.placed.forEach(([a, e], n) => {
        const title = cat === 'study' ? s.study_topics[(i + n) % s.study_topics.length] : cat === 'business' ? businessTitle(c, d) : 'Finances & démarches';
        b.placed.push({ key: `${cat}:${d}:${n}`, title, cat, start: a, end: e, fixed: false,
          why: `Objectif ${goalLabel(cat)} : ${fmtDur(goal[cat])}/sem., ${fmtDur(doneAcc[cat])} fait, reste ${fmtDur(remaining)} réparti selon le temps libre (${MODE_LABEL[b.mode]}).` });
        acc[cat] += e - a; budget = Math.max(0, budget - (e - a) - 10);
      });
    }
    if (b.sleep.deficit_min && b.sleep.deficit_min >= s.sleep_deficit_warn_min && !b.conflicts.some(x => x.kind === 'sleep-cut') && b.sleep.planned_min !== null)
      b.notes.push(`Sommeil prévu cette nuit : ${fmtDur(b.sleep.planned_min)} (objectif ${s.sleep_hours} h). Le coucher recule de ${s.bed_step_min} min/semaine vers ${s.bed_target}.`);
    if (total(b.gaps) < reserveOf(b)) b.notes.push(`Marge libre réduite (${fmtDur(total(b.gaps))} pour ${fmtDur(reserveOf(b))} visés) : obligations, repas et détente occupent la journée.`);
  });

  const calWeek = addDays(ws, 6) < s.launch_date;
  const goals: WeekPlan['goals'] = {};
  for (const k of ['study', 'business', 'finance', 'sport'] as const) {
    const reduced = !calWeek && acc[k] < goal[k];
    goals[k] = { goal: goal[k], done: doneAcc[k], planned: acc[k], planned_open: acc[k] - doneAcc[k], remaining: Math.max(0, goal[k] - doneAcc[k]), reduced,
      note: reduced ? `Objectif ${goalLabel(k)} réduit : ${k === 'sport' ? `${acc[k]}/${goal[k]} séances` : `${fmtDur(acc[k])} réalisables sur ${fmtDur(goal[k])}`} — le temps disponible ne le permet pas et le sommeil reste protégé.` : undefined };
  }
  if (calWeek) weekNotes.push(`Calibration jusqu'au ${addDays(s.launch_date, -1).split('-').reverse().join('/')} : objectifs informatifs, aucun retard ni échec compté. Lancement le ${s.launch_date.split('-').reverse().join('/')}.`);
  const days = B.map(b => toDayPlan(c, b));
  return { week_start: ws, days, goals, calibration: calWeek, notes: [...weekNotes, ...Object.values(goals).flatMap(g => (g.note ? [g.note] : []))] };
}

function toDayPlan(c: C, b: Base): DayPlan {
  const { now, inp } = c, d = b.d, s = c.s, ds = st(c, d);
  const doneRows = inp.done.filter(x => x.date === d);
  const doneItems: Item[] = doneRows.map((x, i) => ({ key: `done:${x.id ?? i}`, title: x.title, cat: x.cat, start: toMin(x.start), end: toMin(x.end), fixed: false, task_key: x.task_key ?? undefined }));
  const skipped = new Set(doneRows.map((x, i) => (x.status === 'skipped' ? `done:${x.id ?? i}` : '')).filter(Boolean));
  const doneSet = new Set(doneItems.map(i => i.key));
  const raw = [...b.fixed, ...b.placed, ...doneItems].sort((x, y) => x.start - y.start || x.end - y.end);
  const items: PItem[] = raw.map(i => {
    const status: PItem['status'] = skipped.has(i.key) ? 'skipped' : doneSet.has(i.key) ? 'done' : b.past || i.end <= now ? 'past' : i.start <= now ? 'active' : 'planned';
    return { ...i, start: iso(i.start), end: iso(i.end), status };
  });
  const notes = [...new Set(b.notes)];
  const mode = b.mode;
  if (mode !== 'normal') notes.unshift(`Mode ${MODE_LABEL[mode]} : ${modeWhy(mode)}`);
  if (isSchool(c, d) && !ds.school_end && !b.past) notes.push(`Fin de cours supposée à ${s.school_end_default} (15h, 16h ou 17h) : indique l'heure réelle pour affiner.`);
  if (isSchool(c, d) && s.transit_source === 'declared' && !b.past)
    notes.push(`Trajets : je planifie ${s.transit_out_min} min à l'aller et ${s.transit_back_min} min au retour (durées configurées) ; enregistre tes trajets réels pour que j'apprenne.`);
  return {
    date: d, mode, mode_reason: modeReason(c, d, mode), calibration: calibrating(c, d), items, conflicts: b.conflicts, notes,
    free_min: total(b.gaps), free_blocks: b.gaps.filter(([x, y]) => y - x >= 15).map(([x, y]) => ({ start: iso(x), end: iso(y) })), margin_target_min: isSchool(c, d) ? s.free_margin_min : s.free_margin_off_min,
    sleep: b.sleep, suggestions: b.suggestions, deadlines: inp.events.filter(e => e.kind === 'deadline' && dateOf(toMin(e.start)) === d).map(e => ({ title: e.title })), deferred_tasks: b.deferred,
  };
}
const modeWhy = (m: Mode) => ({
  lightened: 'objectifs réduits de moitié, pas de sport, détente conservée.',
  recovery: 'récupération après mission : pas de sport, étude légère uniquement.',
  emergency: 'priorité aux études, business et sport suspendus, détente réduite (jamais supprimée).',
  free: 'aucune obligation scolaire, plus de place pour business, sport et projets.',
  night: 'mission ce soir : charge allégée avant le départ, pas de sport.', normal: '',
} as Record<Mode, string>)[m];

export function planDay(inp: PlanInput, date: string): DayPlan {
  return planWeek(inp, date).days.find(x => x.date === date)!;
}

/** Chevauchements entre éléments non superposables (doit toujours être vide hors conflits fixes). */
export function findOverlaps(items: PItem[]): [PItem, PItem][] {
  const xs = items.filter(i => !i.overlay && i.status !== 'done' && i.status !== 'skipped'), out: [PItem, PItem][] = [];
  for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++)
    if (xs[i].start < xs[j].end && xs[j].start < xs[i].end) out.push([xs[i], xs[j]]);
  return out;
}

export function nextAction(day: DayPlan, nowIso: string) {
  const live = day.items.filter(i => !i.overlay && i.status !== 'done' && i.status !== 'skipped');
  const current = live.find(i => i.start <= nowIso && i.end > nowIso && i.cat !== 'prep') ?? null;
  const next = live.find(i => i.start > nowIso && i.cat !== 'sleep') ?? null;
  return { current, next };
}

/** Résumé lisible de ce qui a changé entre deux plans (même jour). */
export function diffPlans(before: PItem[], after: PItem[]): string[] {
  const keyOf = (i: PItem) => `${i.cat}|${i.title}`;
  const idx = (xs: PItem[]) => { const m = new Map<string, PItem>(); const n = new Map<string, number>(); for (const i of xs.filter(x => !x.overlay && x.cat !== 'sleep')) { const k = keyOf(i), c = n.get(k) ?? 0; n.set(k, c + 1); m.set(`${k}#${c}`, i); } return m; };
  const A = idx(before), Z = idx(after), out: string[] = [];
  for (const [k, i] of A) if (!Z.has(k)) out.push(`Retiré : ${i.title} (${i.start.slice(11)}–${i.end.slice(11)})`);
  for (const [k, i] of Z) {
    const o = A.get(k);
    if (!o) out.push(`Ajouté : ${i.title} (${i.start.slice(11)}–${i.end.slice(11)})`);
    else if (o.start !== i.start || o.end !== i.end) out.push(`Déplacé : ${i.title} ${o.start.slice(11)} → ${i.start.slice(11)}`);
  }
  return out;
}
