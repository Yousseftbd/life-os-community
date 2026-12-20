import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEMO_SETTINGS } from '../engine/fixtures.ts';
import { all, backup, loadSettings, openDb, saveSettings } from './db.ts';
import { declare, markDone, state, undoDone } from './service.ts';
import { tick, type Sender } from './notify.ts';

const tmp = () => join(mkdtempSync(join(tmpdir(), 'lifeos-')), 'd', 'life-os.db');
const NOW = '2026-12-14T07:00';

const { wake, depart, transit_out_min, transit_back_min, bed_current, bed_target, launch_date, profile } = DEMO_SETTINGS;
const DEMO_PATCH = { wake, depart, transit_out_min, transit_back_min, bed_current, bed_target, launch_date, profile };

test('persistance après redémarrage (réouverture SQLite) + permissions', () => {
  const f = tmp(); let db = openDb(f);
  declare(db, 'je finis à 15h', NOW);
  declare(db, 'je travaille vendredi de 21h à 6h', NOW);
  saveSettings(db, { goal_study_min: 300 });
  const id = markDone(db, { date: '2026-12-14', start: '2026-12-14T18:40', end: '2026-12-14T19:40', cat: 'study', title: 'Cyber' }, NOW);
  db.close(); db = openDb(f);
  assert.equal(loadSettings(db).goal_study_min, 300);
  const s = state(db, '2026-12-14', '2026-12-14T20:00');
  assert.equal(s.day_state.school_end, '15:00');
  assert.equal(s.shifts.length, 1);
  assert.ok(s.day.items.some(i => i.status === 'done' && i.title === 'Cyber'));
  assert.equal(statSync(f).mode & 0o777, 0o600);
  undoDone(db, id);
  assert.equal(all(db, 'SELECT * FROM done').length, 0);
});

test('déclarations : clarification sans rien modifier, annulation de mission, journal', () => {
  const db = openDb(tmp());
  const c = declare(db, 'mon transport a du retard', NOW);
  assert.equal(c.ok, false);
  assert.ok(c.clarify);
  assert.equal(all(db, 'SELECT * FROM day_state').length, 0);
  declare(db, 'je travaille ce soir de 21h à 6h', NOW);
  assert.equal(all(db, 'SELECT * FROM shifts').length, 1);
  const r = declare(db, 'je ne travaille finalement pas', NOW);
  assert.ok(r.ok);
  assert.equal(all<{ status: string }>(db, 'SELECT status FROM shifts')[0].status, 'cancelled');
  assert.ok(all(db, 'SELECT * FROM changes').length >= 2);
  assert.equal(declare(db, 'mission annulée demain', NOW).ok, true); // « rien à annuler », sans erreur
});

test('réglages invalides refusés', () => {
  const db = openDb(tmp());
  assert.throws(() => saveSettings(db, { wake: '25:99' }));
  assert.throws(() => saveSettings(db, { inconnu: 1 }));
  assert.throws(() => saveSettings(db, { goal_study_min: -5 }));
});

test('notifications : dédupliquées, persistantes au redémarrage, manquées regroupées', async () => {
  const f = tmp(); let db = openDb(f); saveSettings(db, DEMO_PATCH);
  const got: string[] = [];
  const send: Sender = async t => { got.push(t); return true; };
  assert.deepEqual(await tick(db, '2026-12-14T07:30', send), ['Réveil & départ']);
  assert.deepEqual(await tick(db, '2026-12-14T08:15', send), ['Trajet → Demo Campus']);
  assert.deepEqual(await tick(db, '2026-12-14T08:15', send), [], 'pas de doublon');
  db.close(); db = openDb(f);
  assert.deepEqual(await tick(db, '2026-12-14T08:16', send), [], 'pas de doublon après redémarrage');
  const sent = await tick(db, '2026-12-14T17:40', send); // reprise après veille
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^missed:/);
  assert.deepEqual(await tick(db, '2026-12-14T17:41', send), []);
  const fail: Sender = async () => false; // échec d'envoi : non marqué, nouvelle tentative
  assert.deepEqual(await tick(db, '2026-12-15T00:05', fail), []);
  assert.ok((await tick(db, '2026-12-15T00:06', send)).length >= 1);
});

test('sauvegarde cohérente et rotation', () => {
  const db = openDb(tmp()), dir = join(mkdtempSync(join(tmpdir(), 'lifeos-b-')), 'b');
  for (let i = 1; i <= 5; i++) backup(db, `2026-12-0${i}`, dir, 3);
  assert.equal(backup(db, '2026-12-05', dir, 3), null);
  assert.equal(statSync(join(dir, 'life-os-2026-12-05.db')).mode & 0o777, 0o600);
});

test('mode démo : données synthétiques, refus si la base contient déjà des données', async () => {
  const { seedDemo } = await import('./demo.ts');
  const db = openDb(tmp());
  assert.equal(seedDemo(db, '2026-12-14'), true);
  assert.equal(loadSettings(db).demo_mode, true);
  assert.ok(all<{ title: string }>(db, 'SELECT title FROM tasks').every(t => t.title.startsWith('Demo:')));
  assert.equal(seedDemo(db, '2026-12-14'), false, 'jamais de mélange avec des données existantes');
  const real = openDb(tmp()); real.prepare("INSERT INTO tasks(title) VALUES('ma vraie tâche')").run();
  assert.equal(seedDemo(real, '2026-12-14'), false);
  assert.equal(loadSettings(real).demo_mode, false);
});
