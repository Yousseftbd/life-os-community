// Mutual exclusion on a data folder, shared by the server and the restore command (independent of the HTTP port).
// The lock is a dedicated SQLite file held by an open `BEGIN IMMEDIATE` transaction for as long as the owner lives.
// SQLite takes an OS-level file lock for it, so the kernel guarantees a single owner and releases the lock when the process dies
// (even by SIGKILL). The file is never deleted or rewritten: there is no stale state to detect and no takeover race.
// shortcut: relies on OS file locks, which are unreliable on some network filesystems; keep the data folder on a local disk.
import { chmodSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export class LockedError extends Error {}
export const LOCK_NAME = 'data.lock';
const held = new Set<DatabaseSync>(); // keeps connections referenced for the whole life of the process

/** Takes the lock for `dir` or throws LockedError immediately. Returns a release function (idempotent). */
export function acquireLock(dir: string): () => void {
  const file = join(dir, LOCK_NAME);
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout=0');
    db.exec('BEGIN IMMEDIATE');
  } catch (e) {
    try { db.close(); } catch { /* nothing to release */ }
    if (/locked|busy/i.test(e instanceof Error ? e.message : '')) throw new LockedError('le dossier de données est déjà utilisé par un autre processus (serveur ou restauration en cours)');
    throw e;
  }
  try { chmodSync(file, 0o600); } catch { /* best effort */ }
  held.add(db);
  let released = false;
  return () => { if (released) return; released = true; held.delete(db); try { db.exec('ROLLBACK'); } catch { /* connection already closed */ } try { db.close(); } catch { /* idem */ } };
}
