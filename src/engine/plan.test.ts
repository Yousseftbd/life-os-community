import test from 'node:test';
import assert from 'node:assert/strict';
import { diffPlans, findOverlaps, nextAction, planDay, planWeek } from './plan.ts';
import { type PlanInput } from './types.ts';
import { DEMO_SETTINGS as DEFAULT_SETTINGS } from './fixtures.ts';

const mk = (o: Partial<PlanInput> = {}): PlanInput => ({ now: '2026-12-14T07:00', settings: { ...DEFAULT_SETTINGS, shift_travel_min: 30 }, days: {}, shifts: [], events: [], tasks: [], done: [], ...o });
const SHIFT = (id: number, d: string, n: string) => ({ id, start: `${d}T21:00`, end: `${n}T06:00` });
const titles = (p: ReturnType<typeof planDay>, cat?: string) => p.items.filter(i => !cat || i.cat === cat);
const mins = (p: ReturnType<typeof planDay>, cat: string) => titles(p, cat).reduce((n, i) => n + (Date.parse(i.end + 'Z') - Date.parse(i.start + 'Z')) / 60000, 0);

test('semaine type : aucun chevauchement, sommeil et trajets présents', () => {
  const w = planWeek(mk(), '2026-12-14');
  for (const d of w.days) {
    assert.equal(findOverlaps(d.items).filter(([a, b]) => a.fixed !== b.fixed || !a.fixed).length, 0, `chevauchement le ${d.date}`);
    assert.equal(d.conflicts.length, 0, d.date);
  }
  const mon = w.days[0];
  assert.ok(titles(mon, 'transit').length >= 2 && titles(mon, 'school').length === 1 && titles(mon, 'sleep').length >= 1);
  assert.equal(titles(mon, 'transit')[0].start, '2026-12-14T08:30');
});
test('fin de cours anticipée libère du temps le soir', () => {
  const late = planDay(mk(), '2026-12-14'), early = planDay(mk({ days: { '2026-12-14': { school_end: '15:00' } } }), '2026-12-14');
  assert.equal(early.items.find(i => i.cat === 'transit' && i.title === 'Trajet retour')!.start, '2026-12-14T15:00');
  assert.ok(early.free_min + mins(early, 'study') + mins(early, 'business') > late.free_min + mins(late, 'study') + mins(late, 'business'));
});
test('retard de transport décale le retour sans toucher aux cours', () => {
  const p = planDay(mk({ days: { '2026-12-14': { delay_back: 30 } } }), '2026-12-14');
  const back = p.items.find(i => i.title === 'Trajet retour')!;
  assert.equal(back.end, '2026-12-14T18:30'.replace('18:30', '19:00'));
  assert.equal(p.items.find(i => i.cat === 'school')!.end, '2026-12-14T17:00');
  assert.equal(findOverlaps(p.items).length, 0);
});
test('voiture : trajet salle 10 min au lieu de 30', () => {
  const sat = '2026-12-19', trip = (days: object) => planDay(mk({ days }), sat).items.find(i => i.cat === 'transit' && i.title.startsWith('Trajet salle'))!;
  const bus = trip({}), car = trip({ [sat]: { car: true } });
  assert.match(bus.title, /bus/); assert.match(car.title, /voiture/);
  assert.equal((Date.parse(car.end + 'Z') - Date.parse(car.start + 'Z')) / 60000, 10);
  assert.equal((Date.parse(bus.end + 'Z') - Date.parse(bus.start + 'Z')) / 60000, 30);
});
test('sommeil insuffisant : jamais de sport, coucher avancé, et on le dit', () => {
  const base = planDay(mk(), '2026-12-14'), bad = planDay(mk({ days: { '2026-12-14': { bad_sleep: true } } }), '2026-12-14');
  assert.equal(bad.mode, 'lightened');
  assert.equal(titles(bad, 'sport').length, 0);
  assert.ok(bad.sleep.bed! < base.sleep.bed!, 'coucher plus tôt');
  assert.ok(bad.notes.some(n => /Allégé/.test(n)));
});
test('mission traversant minuit : sommeil de récupération, pas de sport le lendemain', () => {
  const inp = mk({ shifts: [SHIFT(1, '2026-12-18', '2026-12-19')] });
  const fri = planDay(inp, '2026-12-18'), sat = planDay(inp, '2026-12-19');
  assert.ok(fri.items.some(i => i.cat === 'work' && i.start === '2026-12-18T21:00' && i.end === '2026-12-19T06:00'));
  assert.ok(sat.items.some(i => i.cat === 'work'), 'la mission apparaît aussi le lendemain');
  const sleep = sat.items.find(i => i.title.startsWith('Sommeil (après'))!;
  assert.equal(sleep.start, '2026-12-19T07:00'); assert.equal(sleep.end, '2026-12-19T15:00');
  assert.equal(sat.mode, 'recovery'); assert.equal(titles(sat, 'sport').length, 0);
  assert.equal(findOverlaps(sat.items).length, 0);
  assert.equal(titles(fri, 'sport').length, 0, 'pas de sport avant une mission');
});
test('deux missions consécutives : pas de chevauchement, récupération entre les deux', () => {
  const inp = mk({ shifts: [SHIFT(1, '2026-12-18', '2026-12-19'), SHIFT(2, '2026-12-19', '2026-12-20')] });
  const w = planWeek(inp, '2026-12-14');
  for (const d of w.days) { assert.equal(findOverlaps(d.items).length, 0, d.date); assert.equal(d.conflicts.length, 0, d.date); }
  assert.equal(titles(w.days[5], 'sport').length + titles(w.days[6], 'sport').length, 0, 'aucun sport le week-end de missions');
});
test('annulation d\'une mission : le planning retrouve un sommeil normal', () => {
  const on = planDay(mk({ shifts: [SHIFT(1, '2026-12-18', '2026-12-19')] }), '2026-12-18');
  const off = planDay(mk({ shifts: [{ ...SHIFT(1, '2026-12-18', '2026-12-19'), status: 'cancelled' }] }), '2026-12-18');
  assert.ok(on.items.some(i => i.cat === 'work')); assert.ok(!off.items.some(i => i.cat === 'work'));
  assert.ok(off.items.some(i => i.title === 'Sommeil') && off.mode === 'normal');
  assert.ok(diffPlans(on.items, off.items).length > 0);
});
test('conflit insoluble signalé, rien déplacé', () => {
  const inp = mk({ events: [{ id: 1, title: 'Soutenance', start: '2026-12-15T10:00', end: '2026-12-15T11:00', kind: 'fixed' }, { id: 2, title: 'Rdv', start: '2026-12-15T10:30', end: '2026-12-15T11:30', kind: 'fixed' }] });
  const d = planDay(inp, '2026-12-15');
  assert.ok(d.conflicts.some(c => c.kind === 'fixed-overlap' && /insoluble/.test(c.text)));
  assert.equal(d.items.find(i => i.title === 'Rdv')!.start, '2026-12-15T10:30');
});
test('mission la nuit avant un cours : sommeil réduit signalé, cours intact', () => {
  const inp = mk({ shifts: [SHIFT(1, '2026-12-17', '2026-12-18')] });
  const fri = planDay(inp, '2026-12-18');
  assert.ok(fri.conflicts.some(c => c.kind === 'sleep-cut'));
  assert.ok(fri.items.some(i => i.cat === 'school' && i.start === '2026-12-18T09:30'));
});
test('tâches : plafond quotidien, report conservé sans accumulation infinie', () => {
  const tasks = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, title: `T${i + 1}`, cat: 'task' as const, est_min: 20, status: 'todo', postponed: i === 0 ? 3 : 0 }));
  const d = planDay(mk({ tasks }), '2026-12-15');
  assert.ok(titles(d, 'task').length <= DEFAULT_SETTINGS.max_tasks_per_day);
  assert.ok(d.deferred_tasks.length >= 3);
  assert.ok(d.notes.some(n => /reportée 3 fois/.test(n)));
  const postponed = planDay(mk({ tasks: [{ ...tasks[1], not_before: '2026-12-16' }] }), '2026-12-15');
  assert.equal(titles(postponed, 'task').length, 0);
});
test('terminé = préservé ; compte dans l\'objectif', () => {
  const done = [{ date: '2026-12-14', start: '2026-12-14T18:40', end: '2026-12-14T19:40', cat: 'study' as const, title: 'Cyber', minutes: 60 }];
  const w = planWeek(mk({ now: '2026-12-14T20:00', done }), '2026-12-14');
  assert.equal(w.goals.study.done, 60);
  assert.ok(w.days[0].items.some(i => i.status === 'done' && i.title === 'Cyber'));
  assert.equal(findOverlaps(w.days[0].items).length, 0);
});
test('temps insuffisant : objectifs réduits et expliqués, jamais le sommeil', () => {
  const s = { ...DEFAULT_SETTINGS, shift_travel_min: 30, goal_study_min: 2400, goal_business_min: 1200 };
  const w = planWeek(mk({ settings: s }), '2026-12-14');
  assert.ok(w.goals.study.reduced && /réduit/.test(w.goals.study.note!));
  assert.ok(w.days.every(d => d.items.some(i => i.cat === 'sleep')));
  for (const d of w.days) assert.equal(findOverlaps(d.items).length, 0);
});
test('urgence scolaire : plus d\'étude, ni business ni sport, détente gardée', () => {
  const d = planDay(mk({ days: { '2026-12-16': { mode: 'emergency' } } }), '2026-12-16');
  assert.ok(mins(d, 'study') > 60 && mins(d, 'business') === 0 && mins(d, 'sport') === 0 && mins(d, 'leisure') >= 60);
});
test('prochaine action', () => {
  const p = planDay(mk({ now: '2026-12-14T10:00' }), '2026-12-14');
  const n = nextAction(p, '2026-12-14T10:00');
  assert.equal(n.current!.cat, 'school'); assert.equal(n.next!.title, 'Trajet retour');
});

test('dîner tardif : repas avant détente, marge libre respectée en raccourcissant la détente', () => {
  const p = planDay(mk({ now: '2026-12-10T21:27' }), '2026-12-10');
  assert.equal(p.conflicts.filter(c => c.kind === 'unplaced').length, 0);
  const dinner = titles(p, 'meal')[0], leisure = titles(p, 'leisure')[0];
  assert.ok(dinner && leisure && dinner.end <= leisure.start);
  assert.ok(p.free_min >= p.margin_target_min, `marge ${p.free_min}`);
  assert.equal(findOverlaps(p.items).length, 0);
});
test('semaine du 14/12 : réaliste (marge ≥ cible, repas tous placés, pas de chevauchement)', () => {
  for (const d of planWeek(mk(), '2026-12-14').days) {
    assert.ok(d.free_min >= d.margin_target_min, `${d.date} marge ${d.free_min}`);
    assert.equal(d.conflicts.length, 0, d.date);
    assert.equal(findOverlaps(d.items).length, 0, d.date);
  }
});
test('recalcul : fatigue allège, mission de nuit change le jour', () => {
  const day = '2026-12-15', plain = planDay(mk(), day);
  const tired = planDay(mk({ days: { [day]: { fatigue: true } } }), day);
  assert.equal(tired.mode, 'lightened');
  assert.ok(mins(tired, 'study') + mins(tired, 'business') < mins(plain, 'study') + mins(plain, 'business') || mins(plain, 'study') === 0);
  const night = planDay(mk({ shifts: [SHIFT(1, day, '2026-12-16')] }), day);
  assert.equal(night.mode, 'night'); assert.equal(titles(night, 'work').length, 1);
});

test('réveil exceptionnel : le sommeil se prolonge, aucune activité avant le réveil', () => {
  const p = planDay(mk({ now: '2026-12-11T00:30', days: { '2026-12-10': { bed: '03:00' }, '2026-12-11': { no_school: true, wake: '12:00' } } }), '2026-12-11');
  const sl = p.items.find(i => i.cat === 'sleep' && i.end === '2026-12-11T12:00');
  assert.ok(sl && sl.start === '2026-12-11T03:00', 'sommeil 03:00 -> 12:00');
  assert.equal(p.items.filter(i => i.cat !== 'sleep' && i.cat !== 'prep' && i.start < '2026-12-11T12:00' && i.end > '2026-12-11T03:00').length, 0);
  assert.equal(p.conflicts.length, 0);
});
test('repas épinglé : pas de repas automatique en doublon', () => {
  const pins = [{ id: 1, date: '2026-12-11', title: 'Repas et préparation', cat: 'task' as const, start: '2026-12-11T12:30', end: '2026-12-11T14:00' }];
  const p = planDay(mk({ now: '2026-12-11T00:30', days: { '2026-12-11': { no_school: true, wake: '12:00' } }, pins }), '2026-12-11');
  assert.equal(p.items.filter(i => i.cat === 'meal' && /déjeuner|premier/i.test(i.title)).length, 0);
  assert.equal(p.items.filter(i => i.cat === 'meal').length, 1, 'dîner conservé');
});
