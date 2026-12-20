import type { DatabaseSync } from 'node:sqlite';
import { addDays } from '../engine/time.ts';
import { DEMO_SETTINGS } from '../engine/fixtures.ts';
import { all, get, loadSettings, run, saveSettings, tx } from './db.ts';

import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';

const real = (p: string): string => { let cur = resolve(p); const tail: string[] = []; while (!existsSync(cur) && dirname(cur) !== cur) { tail.unshift(cur.slice(dirname(cur).length + 1)); cur = dirname(cur); } return join(realpathSync(cur), ...tail); };
const within = (a: string, b: string): boolean => a === b || a.startsWith(b + sep);
/** The folder a NON-demo run would use by default. */
export const realDataDir = (env: Record<string, string | undefined> = process.env): string => join(env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'life-os-community');

/** Why this folder must not hold a demo database (null = fine): it is, contains, or sits inside the real data folder. */
export function demoPathProblem(dir: string, env: Record<string, string | undefined> = process.env): string | null {
  const d = real(dir), r = real(realDataDir(env));
  return within(d, r) || within(r, d) ? `le dossier de démonstration (${d}) chevauche le dossier de données réel (${r})` : null;
}

/** True when every table of the database is empty (settings included): nothing a person could have entered or customised. */
export function isPristine(db: DatabaseSync): boolean {
  return all<{ name: string }>(db, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").every(t => (get<{ n: number }>(db, `SELECT COUNT(*) n FROM ${t.name}`)?.n ?? 0) === 0);
}

/** Startup guard. demo: seed an empty DB, keep an existing demo DB as is, refuse anything else. real: refuse a demo DB. */
export function prepareDatabase(db: DatabaseSync, demo: boolean, today: string): 'seeded' | 'unchanged' {
  const isDemo = loadSettings(db).demo_mode === true;
  if (!demo) { if (isDemo) throw new Error('cette base est une base de démonstration : lance « life-os demo » ou choisis un autre LIFEOS_DATA'); return 'unchanged'; }
  if (isDemo) return 'unchanged'; // an existing demo keeps the user's tweaks
  if (!seedDemo(db, today)) throw new Error('cette base contient déjà des données ou des réglages : la démonstration refuse de s\'y initialiser (utilise un dossier vide)');
  return 'seeded';
}

/** Fills an EMPTY database (all tables, settings included) with clearly synthetic data, in one transaction. Never touches anything else. */
export function seedDemo(db: DatabaseSync, today: string): boolean {
  if (!isPristine(db)) return false;
  tx(db, () => seed(db, today));
  return true;
}
function seed(db: DatabaseSync, today: string): void {
  const s = DEMO_SETTINGS;
  saveSettings(db, {
    wake: s.wake, depart: s.depart, transit_out_min: s.transit_out_min, transit_back_min: s.transit_back_min, bed_current: s.bed_current, bed_target: s.bed_target,
    study_topics: s.study_topics, profile: s.profile, launch_date: addDays(today, -30), timezone: s.timezone,
    setup_done: true, demo_mode: true, lang: 'en',
  });
  const task = (title: string, cat: string, est: number, due: string | null) => run(db, 'INSERT INTO tasks(title,cat,est_min,due,created) VALUES(?,?,?,?,?)', title, cat, est, due, today);
  task('Demo: read a chapter', 'study', 60, addDays(today, 3));
  task('Demo: sketch a side-project idea', 'business', 45, null);
  task('Demo: pay a (fictional) bill', 'finance', 20, addDays(today, 5));
  task('Demo: tidy the desk', 'task', 20, null);
  run(db, "INSERT INTO events(title,start,end,kind) VALUES(?,?,?,'fixed')", 'Demo: dentist (fictional)', `${addDays(today, 2)}T17:30`, `${addDays(today, 2)}T18:15`);
  run(db, "INSERT INTO events(title,start,kind) VALUES(?,?,'deadline')", 'Demo: project deadline', `${addDays(today, 6)}T00:00`);
  run(db, "INSERT INTO shifts(start,end,travel_min) VALUES(?,?,?)", `${addDays(today, 4)}T21:00`, `${addDays(today, 5)}T06:00`, 30);
  run(db, 'INSERT INTO done(date,start,end,cat,title,minutes) VALUES(?,?,?,?,?,?)', addDays(today, -1), `${addDays(today, -1)}T18:00`, `${addDays(today, -1)}T19:00`, 'study', 'Demo: algorithms practice', 60);
  run(db, 'INSERT INTO finance(date,label,amount_cents,kind) VALUES(?,?,?,?)', addDays(today, -2), 'Demo: part-time pay (fictional)', 42000, 'income');
  run(db, 'INSERT INTO finance(date,label,amount_cents,kind) VALUES(?,?,?,?)', addDays(today, -1), 'Demo: groceries (fictional)', 3150, 'expense');
}
