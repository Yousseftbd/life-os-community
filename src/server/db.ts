import { isDate } from './validate.ts';
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_SETTINGS, type Settings } from '../engine/types.ts';

/** Data folder: LIFEOS_DATA, else $XDG_DATA_HOME/life-os-community (or ~/.local/share/...); demo mode uses a separate folder so it never touches real data. */
export const dataDir = (): string => process.env.LIFEOS_DATA ?? join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), process.env.LIFEOS_DEMO === '1' ? 'life-os-community-demo' : 'life-os-community');

export const MIGRATIONS: string[] = [
  `CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE day_state(date TEXT PRIMARY KEY, data TEXT NOT NULL);
   CREATE TABLE shifts(id INTEGER PRIMARY KEY, start TEXT NOT NULL, end TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'planned', note TEXT);
   CREATE TABLE events(id INTEGER PRIMARY KEY, title TEXT NOT NULL, start TEXT NOT NULL, end TEXT, kind TEXT NOT NULL DEFAULT 'fixed', cat TEXT);
   CREATE TABLE tasks(id INTEGER PRIMARY KEY, title TEXT NOT NULL, cat TEXT NOT NULL DEFAULT 'task', est_min INTEGER NOT NULL DEFAULT 30,
     due TEXT, status TEXT NOT NULL DEFAULT 'todo', not_before TEXT, postponed INTEGER NOT NULL DEFAULT 0, recur TEXT, notes TEXT, created TEXT, done_at TEXT);
   CREATE TABLE done(id INTEGER PRIMARY KEY, date TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, cat TEXT NOT NULL, title TEXT NOT NULL,
     task_key TEXT, minutes INTEGER NOT NULL, done_at TEXT);
   CREATE INDEX done_date ON done(date);
   CREATE TABLE biz(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT, status TEXT NOT NULL DEFAULT 'open', score TEXT, data TEXT, created TEXT, updated TEXT);
   CREATE TABLE sleep_log(id INTEGER PRIMARY KEY, date TEXT NOT NULL, bed TEXT, wake TEXT, quality INTEGER, note TEXT);
   CREATE TABLE workouts(id INTEGER PRIMARY KEY, date TEXT NOT NULL, kind TEXT, minutes INTEGER, note TEXT);
   CREATE TABLE weights(id INTEGER PRIMARY KEY, date TEXT NOT NULL, kg REAL NOT NULL);
   CREATE TABLE finance(id INTEGER PRIMARY KEY, date TEXT NOT NULL, label TEXT NOT NULL, amount_cents INTEGER NOT NULL, kind TEXT NOT NULL, note TEXT);
   CREATE TABLE checkins(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, date TEXT NOT NULL, data TEXT NOT NULL);
   CREATE TABLE transit_log(id INTEGER PRIMARY KEY, date TEXT NOT NULL, leg TEXT NOT NULL, depart TEXT, arrive TEXT, minutes INTEGER NOT NULL);
   CREATE TABLE changes(id INTEGER PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, summary TEXT);
   CREATE TABLE notified(key TEXT PRIMARY KEY, at TEXT NOT NULL);`,
  // v1.1 : trajet pro par mission, pistes d'étude, priorités, ignorés, créneaux fixés, annulation, historique du prévu, récurrents financiers
  `ALTER TABLE shifts ADD COLUMN travel_min INTEGER;
   ALTER TABLE tasks ADD COLUMN track TEXT;
   ALTER TABLE tasks ADD COLUMN priority INTEGER;
   ALTER TABLE done ADD COLUMN status TEXT NOT NULL DEFAULT 'done';
   ALTER TABLE done ADD COLUMN track TEXT;
   ALTER TABLE done ADD COLUMN source TEXT;
   ALTER TABLE done ADD COLUMN note TEXT;
   CREATE TABLE pins(id INTEGER PRIMARY KEY, date TEXT NOT NULL, title TEXT NOT NULL, cat TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, task_key TEXT);
   CREATE TABLE undo(id INTEGER PRIMARY KEY, at TEXT NOT NULL, label TEXT NOT NULL, data TEXT NOT NULL);
   CREATE TABLE plan_snapshot(date TEXT NOT NULL, key TEXT NOT NULL, title TEXT NOT NULL, cat TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, fixed INTEGER NOT NULL, PRIMARY KEY(date,key));
   CREATE TABLE fin_recurring(id INTEGER PRIMARY KEY, label TEXT NOT NULL, amount_cents INTEGER NOT NULL, kind TEXT NOT NULL, day INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE snoozes(key TEXT PRIMARY KEY, until TEXT NOT NULL, title TEXT NOT NULL);`,
];

export const SCHEMA_VERSION = MIGRATIONS.length;
/** Tables and columns that a database at schema `version` must contain (built from the migrations themselves, in memory). */
export function referenceSchema(version: number): Map<string, Set<string>> {
  const ref = new DatabaseSync(':memory:');
  try {
    for (let i = 0; i < version; i++) ref.exec(MIGRATIONS[i]);
    const out = new Map<string, Set<string>>();
    for (const t of all<{ name: string }>(ref, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")) out.set(t.name, new Set(all<{ name: string }>(ref, `PRAGMA table_info(${t.name})`).map(c => c.name)));
    return out;
  } finally { ref.close(); }
}

let txDepth = 0;
/** Runs fn in a transaction. Nested calls become savepoints, so an inner failure never leaves a half-open transaction. */
export function tx<T>(db: DatabaseSync, fn: () => T): T {
  const sp = `lo_sp${txDepth++}`;
  db.exec(`SAVEPOINT ${sp}`);
  try { const v = fn(); db.exec(`RELEASE ${sp}`); return v; }
  catch (e) { db.exec(`ROLLBACK TO ${sp}`); db.exec(`RELEASE ${sp}`); throw e; }
  finally { txDepth--; }
}

export function openDb(file = join(dataDir(), 'life-os.db')): DatabaseSync {
  const dir = join(file, '..');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;');
  const v = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  if (v > MIGRATIONS.length) { db.close(); throw new Error(`base de données de version ${v} : cette application ne gère que jusqu'à la version ${MIGRATIONS.length} (mets l'application à jour)`); }
  for (let i = v; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN');
    try { db.exec(MIGRATIONS[i]); db.exec(`PRAGMA user_version=${i + 1}`); db.exec('COMMIT'); }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  for (const f of [file, `${file}-wal`, `${file}-shm`]) if (existsSync(f)) chmodSync(f, 0o600);
  return db;
}

type P = (string | number | null)[];
export const all = <T = Record<string, unknown>>(db: DatabaseSync, sql: string, ...p: P): T[] => db.prepare(sql).all(...p) as T[];
export const get = <T = Record<string, unknown>>(db: DatabaseSync, sql: string, ...p: P): T | undefined => db.prepare(sql).get(...p) as T | undefined;
export const run = (db: DatabaseSync, sql: string, ...p: P) => db.prepare(sql).run(...p);

export function loadSettings(db: DatabaseSync): Settings {
  const rows = all<{ key: string; value: string }>(db, 'SELECT key,value FROM settings');
  const s: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) if (r.key in DEFAULT_SETTINGS) s[r.key] = JSON.parse(r.value);
  return s as unknown as Settings;
}
const TIME_KEYS = new Set(['wake', 'depart', 'school_end_default', 'bed_current', 'bed_target', 'weekend_wake', 'shift_default_start', 'shift_default_end']);
const DATE_KEYS = new Set(['launch_date']);
/** Valide une valeur de paramètre contre le type par défaut ; lève si invalide. */
export function validateSetting(key: string, v: unknown): void {
  if (!(key in DEFAULT_SETTINGS)) throw new Error(`paramètre inconnu: ${key}`);
  const ref = (DEFAULT_SETTINGS as unknown as Record<string, unknown>)[key];
  if (Array.isArray(ref)) {
    if (!Array.isArray(v) || v.length > 50 || !v.every(x => typeof x === typeof ref[0])) throw new Error(`${key}: liste invalide`);
    if (key === 'school_days' && !(v as number[]).every(n => Number.isInteger(n) && n >= 0 && n <= 6)) throw new Error('school_days: 0–6');
    if (key === 'study_topics' && (!v.length || (v as string[]).some(x => !x.trim() || x.length > 80))) throw new Error('study_topics: au moins un sujet');
  } else if (ref !== null && typeof ref === 'object') {
    if (typeof v !== 'object' || v === null) throw new Error(`${key}: objet attendu`);
    for (const [k, x] of Object.entries(v)) if (typeof x !== typeof (ref as Record<string, unknown>)[k]) throw new Error(`${key}.${k}: type invalide`);
  } else if (ref === null) {
    if (v !== null && (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1000)) throw new Error(`${key}: nombre ou vide attendu`);
  } else if (typeof v !== typeof ref) throw new Error(`${key}: type invalide`);
  else if (typeof v === 'number' && (!Number.isFinite(v) || v < 0 || v > 100000)) throw new Error(`${key}: nombre hors limites`);
  if (TIME_KEYS.has(key) && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v as string)) throw new Error(`${key}: format HH:MM`);
  if (key === 'lang' && v !== 'en' && v !== 'fr') throw new Error('lang: en ou fr');
  if (key === 'timezone') { try { new Intl.DateTimeFormat('en', { timeZone: v as string }); } catch { throw new Error('timezone: fuseau inconnu'); } }
  if (DATE_KEYS.has(key) && !isDate(v)) throw new Error(`${key}: date AAAA-MM-JJ existante attendue`);
}
export function saveSettings(db: DatabaseSync, patch: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(patch)) validateSetting(k, v);
  tx(db, () => { for (const [k, v] of Object.entries(patch)) run(db, 'INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, JSON.stringify(v)); });
}

export const TABLES = ['settings', 'day_state', 'shifts', 'events', 'tasks', 'done', 'pins', 'biz', 'sleep_log', 'workouts', 'weights', 'finance', 'fin_recurring', 'checkins', 'transit_log', 'changes', 'plan_snapshot'] as const;
/** Tables restaurées par « Annuler » (tout ce qui influence le planning). */
export const UNDO_TABLES = ['day_state', 'shifts', 'events', 'tasks', 'done', 'pins'] as const;
export const exportAll = (db: DatabaseSync) => ({ exported_at: new Date().toISOString(), schema: 1, ...Object.fromEntries(TABLES.map(t => [t, all(db, `SELECT * FROM ${t}`)])) });

/** Sauvegarde cohérente (VACUUM INTO), 0600, rotation sur `keep` fichiers. */
export function backup(db: DatabaseSync, day: string, dir = join(dataDir(), 'backups'), keep = 14, keepManual = 20): string | null {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `life-os-${day}.db`);
  if (existsSync(file)) return null;
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  chmodSync(file, 0o600);
  // Two independent retention pools: daily snapshots (life-os-YYYY-MM-DD.db) and manual ones (life-os-YYYY-MM-DD-HHMM.db).
  for (const [re, n] of [[/^life-os-\d{4}-\d{2}-\d{2}\.db$/, keep], [/^life-os-\d{4}-\d{2}-\d{2}-\d{4}\.db$/, keepManual]] as const) {
    const olds = readdirSync(dir).filter(f => re.test(f)).sort();
    for (const f of olds.slice(0, Math.max(0, olds.length - n))) rmSync(join(dir, f));
  }
  return file;
}

const dumpPlanning = (db: DatabaseSync): string => JSON.stringify(Object.fromEntries(UNDO_TABLES.map(tb => [tb, all(db, `SELECT * FROM ${tb} ORDER BY rowid`)])));
/** Applies fn and, only if it really changed the planning tables, records ONE undo entry holding the previous state. All in one transaction. */
export function withUndo<T>(db: DatabaseSync, label: string, now: string, fn: () => T): T {
  return tx(db, () => {
    const before = dumpPlanning(db), v = fn();
    if (dumpPlanning(db) !== before) {
      run(db, 'INSERT INTO undo(at,label,data) VALUES(?,?,?)', now, label, before);
      run(db, 'DELETE FROM undo WHERE id NOT IN (SELECT id FROM undo ORDER BY id DESC LIMIT 30)');
    }
    return v;
  });
}
export function restoreLast(db: DatabaseSync): string | null {
  const r = get<{ id: number; label: string; data: string }>(db, 'SELECT * FROM undo ORDER BY id DESC LIMIT 1');
  if (!r) return null;
  const data = JSON.parse(r.data) as Record<string, Record<string, string | number | null>[]>;
  tx(db, () => {
    for (const tb of UNDO_TABLES) {
      db.exec(`DELETE FROM ${tb}`);
      for (const row of data[tb] ?? []) {
        const ks = Object.keys(row);
        run(db, `INSERT INTO ${tb}(${ks.join(',')}) VALUES(${ks.map(() => '?').join(',')})`, ...ks.map(k => row[k]));
      }
    }
    run(db, 'DELETE FROM undo WHERE id=?', r.id);
  });
  return r.label;
}
