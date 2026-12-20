import test from 'node:test';
import assert from 'node:assert/strict';
import { interpret } from './interpret.ts';

const NOW = '2026-12-14T12:00'; // lundi
test('fin de cours', () => {
  assert.deepEqual(interpret('Je finis à 15h', NOW).actions, [{ type: 'school_end', date: '2026-12-14', time: '15:00' }]);
  assert.deepEqual(interpret('je finis les cours à 16h30 demain', NOW).actions, [{ type: 'school_end', date: '2026-12-15', time: '16:30' }]);
  assert.ok(interpret('je finis les cours', NOW).clarify);
});
test('mission ce soir 21h-6h traverse minuit', () => {
  assert.deepEqual(interpret('Je travaille ce soir de 21h à 6h', NOW).actions, [{ type: 'shift_add', start: '2026-12-14T21:00', end: '2026-12-15T06:00' }]);
  assert.ok(interpret('je travaille ce soir', NOW).clarify, 'horaires manquants -> clarification');
  assert.ok(interpret('je travaille de 21h à 6h', NOW).clarify, 'jour manquant -> clarification');
  assert.deepEqual(interpret('je travaille vendredi de 21h à 6h', NOW).actions, [{ type: 'shift_add', start: '2026-12-18T21:00', end: '2026-12-19T06:00' }]);
});
test('annulation, voiture, fatigue, sommeil, retard', () => {
  assert.equal(interpret('Je ne travaille finalement pas', NOW).actions[0].type, 'shift_cancel');
  assert.deepEqual(interpret("j'ai la voiture", NOW).actions, [{ type: 'car', date: '2026-12-14', value: true }]);
  assert.equal(interpret('je suis fatigué', NOW).actions[0].type, 'fatigue');
  assert.equal(interpret("j'ai mal dormi", NOW).actions[0].type, 'bad_sleep');
  assert.deepEqual(interpret('mon transport a 20 minutes de retard', NOW).actions, [{ type: 'transit_delay', minutes: 20 }]);
  assert.ok(interpret('mon transport a du retard', NOW).clarify);
});
test('soutenance, report, modes, inconnu', () => {
  const a = interpret("J'ai une soutenance demain", NOW).actions;
  assert.deepEqual(a[0], { type: 'deadline', date: '2026-12-15', title: 'Soutenance' });
  assert.deepEqual(a[1], { type: 'mode', date: '2026-12-14', mode: 'emergency' });
  assert.deepEqual(interpret('je reporte cette tâche', NOW).actions, [{ type: 'postpone', ref: null }]);
  assert.deepEqual(interpret('mode allégé', NOW).actions, [{ type: 'mode', date: '2026-12-14', mode: 'lightened' }]);
  assert.ok(interpret('blabla', NOW).unknown);
});

test('English phrasing for the main intents (24 h times)', () => {
  const now = '2026-12-14T10:00'; // Monday
  assert.deepEqual(interpret("I'm tired", now).actions, [{ type: 'fatigue', date: '2026-12-14' }]);
  assert.deepEqual(interpret('I have the car tomorrow', now).actions, [{ type: 'car', date: '2026-12-15', value: true }]);
  assert.deepEqual(interpret('go to bed at 23:30 tonight', now).actions, [{ type: 'bed', date: '2026-12-14', time: '23:30' }]);
  assert.deepEqual(interpret('classes end at 15:00', now).actions, [{ type: 'school_end', date: '2026-12-14', time: '15:00' }]);
  assert.deepEqual(interpret('I work tomorrow from 21:00 to 06:00', now).actions, [{ type: 'shift_add', start: '2026-12-15T21:00', end: '2026-12-16T06:00' }]);
  assert.equal(interpret('train delay 20 minutes', now).actions[0]?.type, 'transit_delay');
  assert.equal(interpret('blah blah', now).unknown, true);
});
