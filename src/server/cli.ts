// Helper behind bin/life-os: every user-supplied value arrives through argv or the environment, never interpolated into code.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, openSync, readSync, closeSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { all, openDb, referenceSchema, SCHEMA_VERSION } from './db.ts';
import { acquireLock, LockedError } from './lock.ts';

const SQLITE_MAGIC = 'SQLite format 3\0';
export class RestoreError extends Error {}
const fail = (m: string): never => { throw new RestoreError(m); };

/** Returns why `db` is not a usable Life OS database at its own schema version (null = fine). */
export function schemaProblem(db: DatabaseSync): string | null {
  const v = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  if (v < 1) return 'ce n\'est pas une base Life OS (user_version 0)';
  if (v > SCHEMA_VERSION) return `version ${v} plus récente que celle gérée (${SCHEMA_VERSION}) : mets l'application à jour`;
  const have = new Map<string, Set<string>>();
  for (const t of all<{ name: string }>(db, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"))
    have.set(t.name, new Set(all<{ name: string }>(db, `PRAGMA table_info("${t.name.replace(/"/g, '""')}")`).map(c => c.name)));
  for (const [t, cols] of referenceSchema(v)) {
    const h = have.get(t);
    if (!h) return `table manquante : ${t}`;
    for (const c of cols) if (!h.has(c)) return `colonne manquante : ${t}.${c}`;
  }
  return null;
}

const sameFile = (a: string, b: string): boolean => { try { const x = statSync(a), y = statSync(b); return x.ino === y.ino && x.dev === y.dev; } catch { return false; } };

/**
 * Restores `candidate` as <dataDir>/life-os.db. Order of work: validate a private copy first (format, integrity, schema, migrations),
 * only then swap files (previous DB + WAL/SHM moved to an `before-restore-*` folder, new file renamed into place), and roll back if anything fails.
 * Returns the folder holding the previous database (null if there was none). The server must be stopped by the caller.
 */
export function restoreBackup(candidate: string, dir: string, stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14)): string | null {
  if (!existsSync(candidate)) return fail(`fichier introuvable : ${candidate}`);
  if (!statSync(candidate).isFile()) return fail(`ce n'est pas un fichier : ${candidate}`);
  const live = join(dir, 'life-os.db');
  if (sameFile(candidate, live) || sameFile(candidate, `${live}-wal`)) return fail('refus : la sauvegarde indiquée est la base active elle-même');
  const fd = openSync(candidate, 'r'); const head = Buffer.alloc(16);
  try { readSync(fd, head, 0, 16, 0); } finally { closeSync(fd); }
  if (head.toString('latin1') !== SQLITE_MAGIC) return fail('ce fichier n\'est pas une base SQLite');

  mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
  let release: () => void;
  try { release = acquireLock(dir); } catch (e) { return fail(e instanceof LockedError ? `${e.message} : arrête-le d'abord` : String(e)); }
  const work = join(dir, `.restore-${stamp}`), copy = join(work, 'in.db'), clean = join(work, 'life-os.db');
  mkdirSync(work, { mode: 0o700 });
  const cleanup = () => rmSync(work, { recursive: true, force: true });
  try {
    copyFileSync(candidate, copy);
    if (existsSync(`${candidate}-wal`)) copyFileSync(`${candidate}-wal`, `${copy}-wal`); // a WAL next to the backup holds committed pages
    const src = new DatabaseSync(copy);
    try {
      const ic = (src.prepare('PRAGMA integrity_check').all() as Record<string, string>[]).map(r => Object.values(r)[0]);
      if (ic.length !== 1 || ic[0] !== 'ok') return fail(`contrôle d'intégrité échoué : ${ic.slice(0, 3).join('; ')}`);
      const sp = schemaProblem(src); if (sp) return fail(sp);
      src.exec(`VACUUM INTO '${clean.replace(/'/g, "''")}'`); // one self-contained file, no WAL dependency
    } finally { src.close(); }
    chmodSync(clean, 0o600);
    const mig = openDb(clean); // migrates an older schema inside the private copy
    try {
      const sp = schemaProblem(mig); if (sp) return fail(`après migration : ${sp}`);
      if ((mig.prepare('PRAGMA foreign_key_check').all()).length) return fail('contrôle des clés étrangères échoué');
      mig.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally { mig.close(); }
    for (const x of [`${clean}-wal`, `${clean}-shm`]) rmSync(x, { force: true });

    // Swap. Previous files go aside first; any failure puts them back.
    let aside = join(dir, `before-restore-${stamp}`); for (let n = 2; existsSync(aside); n++) aside = join(dir, `before-restore-${stamp}-${n}`); // two restores in one second must not collide
    const moved: string[] = [];
    const names = ['life-os.db', 'life-os.db-wal', 'life-os.db-shm'].filter(n => existsSync(join(dir, n)));
    if (names.length) { mkdirSync(aside, { mode: 0o700 }); chmodSync(aside, 0o700); }
    try {
      for (const n of names) { renameSync(join(dir, n), join(aside, n)); moved.push(n); }
      renameSync(clean, live);
      const chk = new DatabaseSync(live, { readOnly: true });
      try { const sp = schemaProblem(chk); if (sp) return fail(`vérification finale : ${sp}`); } finally { chk.close(); }
    } catch (e) {
      if (moved.includes('life-os.db')) rmSync(live, { force: true }); // never delete the original unless it was safely moved aside
      for (const n of moved) renameSync(join(aside, n), join(dir, n));
      throw e;
    }
    return names.length ? aside : null;
  } finally { cleanup(); release(); }
}

/** Renders the systemd unit template. Values are escaped for systemd (quotes, backslash, % and $), so odd paths cannot change the unit. */
export function renderUnit(template: string, v: { NODE: string; ROOT: string; DATA: string; PORT: string }): string {
  const esc = (x: string): string => { if (/[\n\r\0]/.test(x)) throw new Error('chemin invalide (retour à la ligne)'); return x.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%').replace(/\$/g, '$$$$'); };
  return template.replace(/@(NODE|ROOT|DATA|PORT)@/g, (_m, k: 'NODE' | 'ROOT' | 'DATA' | 'PORT') => esc(v[k]));
}

async function http(method: string, url: string): Promise<{ status: number; body: string }> {
  const r = await fetch(url, { method, headers: { 'x-lifeos': '1', 'content-type': 'application/json' }, body: method === 'POST' ? '{}' : undefined });
  return { status: r.status, body: await r.text() };
}

/** Writes `body` to `file` with mode 0600 even if the file already exists (the mode of an existing file is not applied by writeFileSync). */
export function writePrivate(file: string, body: string): void {
  writeFileSync(file, body, { mode: 0o600 });
  chmodSync(file, 0o600);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, arg] = process.argv.slice(2), url = process.env.LIFEOS_URL ?? '', dir = process.env.LIFEOS_DATA ?? '';
  try {
    if (cmd === 'health') { const r = await http('GET', `${url}/api/health`); process.exit(r.status === 200 ? 0 : 1); }
    else if (cmd === 'unit') {
      const e = process.env; process.stdout.write(renderUnit(readFileSync(arg ?? '', 'utf8'), { NODE: e.LIFEOS_NODE ?? '', ROOT: e.LIFEOS_ROOT ?? '', DATA: dir, PORT: e.LIFEOS_PORT ?? '' }));
    } else if (cmd === 'backup') {
      const r = await http('POST', `${url}/api/backup`);
      if (r.status !== 200) { console.error(`sauvegarde refusée (HTTP ${r.status}) : ${r.body.slice(0, 200)}`); process.exit(1); }
      console.log((JSON.parse(r.body) as { file: string }).file);
    } else if (cmd === 'export') {
      if (!arg) { console.error('usage: export FICHIER'); process.exit(2); }
      const r = await http('GET', `${url}/api/export`);
      if (r.status !== 200) { console.error(`export refusé (HTTP ${r.status}) : ${r.body.slice(0, 200)}`); process.exit(1); }
      JSON.parse(r.body); // never write something that is not the expected JSON
      writePrivate(arg, r.body); console.log(arg);
    } else if (cmd === 'restore') {
      if (!arg || !dir) { console.error('usage: restore SAUVEGARDE.db'); process.exit(2); }
      const aside = restoreBackup(realpathSafe(arg), dir);
      console.log(`Restored. ${aside ? `Previous database kept in ${aside}` : 'No previous database.'}`);
    } else { console.error('commande inconnue'); process.exit(2); }
  } catch (e) { console.error(e instanceof RestoreError ? `Restore refused: ${e.message}` : `Error: ${e instanceof Error ? e.message : e}`); process.exit(1); }
}
function realpathSafe(p: string): string { try { return realpathSync(p); } catch { return p; } }
