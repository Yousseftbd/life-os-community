// Regression tests for the pre-publication audit (P0-01 … P1-07). Only synthetic data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { all, backup, get, loadSettings, MIGRATIONS, openDb, referenceSchema, run, saveSettings, SCHEMA_VERSION } from './db.ts';
import { makeHandler } from './main.ts';
import { demoPathProblem, isPristine, prepareDatabase, seedDemo } from './demo.ts';
import { resolvePort } from './config.ts';
import { acquireLock } from './lock.ts';
import { renderUnit, restoreBackup, RestoreError, schemaProblem, writePrivate } from './cli.ts';

const NOW = '2026-12-14T07:00';
const dir = () => mkdtempSync(join(tmpdir(), 'lifeos-r-'));
const dbFile = () => join(dir(), 'd', 'life-os.db');

async function api(db: DatabaseSync) {
  const server: Server = createServer();
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  server.on('request', makeHandler(db, () => NOW, port));
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${port}/api${path}`, { method, headers: { 'x-lifeos': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  };
  return { call, close: () => server.close() };
}
const undoCount = (db: DatabaseSync) => (get<{ n: number }>(db, 'SELECT COUNT(*) n FROM undo')!).n;
const dump = (db: DatabaseSync) => JSON.stringify(['day_state', 'tasks', 'shifts', 'events', 'done', 'pins'].map(t => all(db, `SELECT * FROM ${t}`)));

test('P0-01 day_state : validation stricte, aucune mutation si un champ est invalide', async () => {
  const db = openDb(dbFile()); const { call, close } = await api(db);
  assert.equal((await call('PUT', '/day', { date: '2026-12-14', car: true, school_end: '15:30' })).status, 200);
  const before = dump(db);
  for (const bad of [{ wake: 'nonsense', mode: 'nonsense' }, { mode: 'nonsense' }, { school_end: '25:99' }, { car: 'yes' }, { delay_out: -5 }, { delay_out: 1.5 }, { surprise: 1 }, { car: false, school_end: 'x' }])
    assert.equal((await call('PUT', '/day', { date: '2026-12-14', ...bad })).status, 400, JSON.stringify(bad));
  assert.equal((await call('PUT', '/day', { date: '2026-02-30', car: true })).status, 400);
  assert.equal((await call('PUT', '/day', { car: true })).status, 400);
  assert.equal(dump(db), before, 'rien n\'a changé');
  assert.equal((await call('GET', '/state?date=2026-12-14')).status, 200, 'l\'état reste lisible');
  assert.equal((await call('PUT', '/day', { date: '2026-12-14', school_end: null })).status, 200); // null efface la clé
  assert.deepEqual(JSON.parse((get<{ data: string }>(db, "SELECT data FROM day_state WHERE date='2026-12-14'")!).data), { car: true });
  close();
});

test('P1-05 validation métier : dates réelles, durées, fin > début, PATCH validé sur la ligne fusionnée', async () => {
  const db = openDb(dbFile()); const { call, close } = await api(db);
  assert.equal((await call('POST', '/tasks', { title: 'x', cat: 'study', due: '2026-99-99' })).status, 400);
  assert.equal((await call('POST', '/tasks', { title: 'x', cat: 'study', est_min: -10 })).status, 400);
  assert.equal((await call('POST', '/tasks', { title: '  ', cat: 'study' })).status, 400);
  assert.equal((await call('POST', '/tasks', { title: 'ok', cat: 'study', est_min: 30, due: '2026-12-31' })).status, 201);
  assert.equal((await call('POST', '/shifts', { start: '2026-12-15T21:00', end: '2026-12-15T20:00' })).status, 400);
  assert.equal((await call('POST', '/shifts', { start: '2026-12-15T21:00', end: '2026-12-17T21:00' })).status, 400, 'plus de 24 h');
  const s = await call('POST', '/shifts', { start: '2026-12-15T21:00', end: '2026-12-16T06:00' }); assert.equal(s.status, 201);
  assert.equal((await call('PATCH', `/shifts/${s.json.id}`, { end: '2026-12-15T10:00' })).status, 400, 'fin avant début après fusion');
  assert.equal((await call('PATCH', '/shifts/999', { note: 'a' })).status, 404);
  assert.equal((await call('POST', '/weights', { date: '2026-12-14', kg: 5 })).status, 400);
  assert.equal((await call('POST', '/weights', { date: '2026-12-14', kg: 70.5 })).status, 201);
  assert.equal((await call('POST', '/finance', { date: '2026-12-14', label: 'a', amount_cents: -100, kind: 'expense' })).status, 400);
  assert.equal((await call('POST', '/checkins', { kind: 'daily', date: '2026-12-14', data: 'pas du json' })).status, 400);
  assert.equal((await call('POST', '/sleep_log', { date: '2026-12-14', bed: '2026-12-13T23:00', wake: '2026-12-13T22:00' })).status, 400);
  assert.equal((await call('POST', '/events', { title: 'e', start: '2026-12-14T10:00', end: '2026-12-14T09:00' })).status, 400);
  const d = await call('POST', '/done', { date: '2026-12-14', start: '2026-12-14T10:00', end: '2026-12-14T11:00', cat: 'study', title: 't' }); assert.equal(d.status, 200);
  assert.equal((await call('PATCH', `/done/${d.json.id}`, { status: 'weird' })).status, 400);
  assert.equal((await call('PATCH', `/done/${d.json.id}`, { end: '2026-12-14T09:00' })).status, 400);
  assert.equal((await call('PATCH', `/done/${d.json.id}`, { bogus: 1 })).status, 400);
  assert.equal((await call('PATCH', `/done/${d.json.id}`, { status: 'skipped' })).status, 200);
  close();
});

test('P1-06 un seul point d\'annulation par modification réussie, aucun pour un rejet / clarification / action sans effet', async () => {
  const db = openDb(dbFile()); const { call, close } = await api(db);
  assert.equal((await call('POST', '/tasks', { title: 'x', cat: 'study', due: '2026-99-99' })).status, 400);
  assert.equal(undoCount(db), 0, 'requête rejetée');
  assert.equal((await call('POST', '/declare', { text: 'mon transport a du retard' })).json.ok, false);
  assert.equal(undoCount(db), 0, 'clarification');
  assert.equal((await call('POST', '/act', { actions: [{ type: 'shift_cancel', date: '2026-12-20' }] })).status, 200);
  assert.equal(undoCount(db), 0, 'action sans effet');
  const base = dump(db);
  assert.equal((await call('POST', '/tasks', { title: 'a', cat: 'study' })).status, 201);
  assert.equal(undoCount(db), 1, 'une création = un point');
  const mid = dump(db);
  assert.equal((await call('POST', '/declare', { text: 'je finis à 15h' })).json.ok, true);
  assert.equal(undoCount(db), 2, 'une déclaration = un point');
  assert.equal((await call('POST', '/undo')).status, 200); assert.equal(dump(db), mid, 'une annulation restaure exactement l\'état précédent');
  assert.equal((await call('POST', '/undo')).status, 200); assert.equal(dump(db), base);
  assert.equal((await call('POST', '/undo')).status, 409);
  assert.equal(get<{ n: number }>(db, 'SELECT COUNT(*) n FROM sqlite_master')!.n > 0, true);
  assert.doesNotThrow(() => db.exec('BEGIN; COMMIT')); // aucune transaction restée ouverte
  close();
});

test('P0-03 démo : jamais sur une base personnelle, transactionnelle, personnalisations conservées', () => {
  const profileOnly = openDb(dbFile()); saveSettings(profileOnly, { profile: { name: 'Alex Réel', school: '', home: '', gym: '' } });
  assert.equal(isPristine(profileOnly), false);
  assert.equal(seedDemo(profileOnly, '2026-12-14'), false);
  assert.equal(loadSettings(profileOnly).profile.name, 'Alex Réel', 'le profil n\'est pas écrasé');
  assert.throws(() => prepareDatabase(profileOnly, true, '2026-12-14'), /déjà des données/);
  const demo = openDb(dbFile());
  assert.equal(prepareDatabase(demo, true, '2026-12-14'), 'seeded');
  saveSettings(demo, { goal_study_min: 123 });
  assert.equal(prepareDatabase(demo, true, '2026-12-14'), 'unchanged');
  assert.equal(loadSettings(demo).goal_study_min, 123, 'une démo existante garde ses réglages');
  assert.throws(() => prepareDatabase(demo, false, '2026-12-14'), /démonstration/, 'une base démo ne sert pas au mode réel');
  const failing = openDb(dbFile()); run(failing, 'CREATE TRIGGER boom BEFORE INSERT ON finance BEGIN SELECT RAISE(ABORT,\'x\'); END');
  assert.throws(() => seedDemo(failing, '2026-12-14'));
  assert.equal(all(failing, 'SELECT * FROM tasks').length + all(failing, 'SELECT * FROM settings').length, 0, 'tout ou rien');
  const home = dir(), env = { XDG_DATA_HOME: home };
  assert.match(demoPathProblem(join(home, 'life-os-community'), env) ?? '', /chevauche/);
  assert.match(demoPathProblem(join(home, 'life-os-community', 'sub'), env) ?? '', /chevauche/);
  assert.match(demoPathProblem(home, env) ?? '', /chevauche/, 'dossier parent');
  assert.equal(demoPathProblem(join(home, 'life-os-community-demo'), env), null);
  mkdirSync(join(home, 'life-os-community')); const link = join(dir(), 'lien'); symlinkSync(join(home, 'life-os-community'), link);
  assert.match(demoPathProblem(link, env) ?? '', /chevauche/, 'lien symbolique vers le dossier réel');
});

test('P1-04 ports : 47851 / 47852, surcharge validée', () => {
  assert.equal(resolvePort({}), 47851);
  assert.equal(resolvePort({ LIFEOS_DEMO: '1' }), 47852);
  assert.equal(resolvePort({ LIFEOS_PORT: '5000' }), 5000);
  assert.equal(resolvePort({ LIFEOS_PORT: '5000', LIFEOS_DEMO: '1' }), 5000);
  for (const bad of ['abc', '80', '70000', '12.5', '-1', '0x50']) assert.throws(() => resolvePort({ LIFEOS_PORT: bad }), /invalide/, bad);
});

// ---------- restore ----------
const makeBackup = () => { const d = dir(), f = join(d, 'b.db'); const db = openDb(join(d, 'src', 'life-os.db')); saveSettings(db, { goal_study_min: 222 }); run(db, "INSERT INTO tasks(title,cat) VALUES('from backup','study')"); db.exec(`VACUUM INTO '${f}'`); db.close(); return f; };
const userDir = () => { const d = join(dir(), 'data'); const db = openDb(join(d, 'life-os.db')); run(db, "INSERT INTO tasks(title,cat) VALUES('current','study')"); db.close(); return d; };
const titles = (f: string) => { const x = new DatabaseSync(f, { readOnly: true }); try { return all<{ title: string }>(x, 'SELECT title FROM tasks').map(t => t.title); } finally { x.close(); } };

test('P0-02 restauration : cas normal, ancienne base conservée, WAL/SHM gérés', () => {
  const d = userDir(), aside = restoreBackup(makeBackup(), d, 'T1');
  assert.deepEqual(titles(join(d, 'life-os.db')), ['from backup']);
  assert.ok(aside && existsSync(join(aside, 'life-os.db')) && titles(join(aside, 'life-os.db')).includes('current'));
  assert.equal(statSync(join(d, 'life-os.db')).mode & 0o777, 0o600);
  assert.ok(!readdirSync(d).some(f => f.startsWith('.restore-')), 'dossier de travail supprimé');
  assert.ok(!existsSync(join(d, 'life-os.db-wal')) || statSync(join(d, 'life-os.db-wal')).size === 0);
  const app = openDb(join(d, 'life-os.db')); assert.equal(loadSettings(app).goal_study_min, 222); app.close(); // l'application l'ouvre
});

test('P0-02 restauration : base étrangère, corrompue, version future, chemins invalides, base active', () => {
  const d = userDir(), live = join(d, 'life-os.db'), before = readFileSync(live);
  const expectRefused = (f: string, re: RegExp) => { assert.throws(() => restoreBackup(f, d, 'T2'), (e: unknown) => e instanceof RestoreError && re.test(e.message)); assert.deepEqual(readFileSync(live), before, 'base actuelle intacte'); assert.ok(!readdirSync(d).some(x => x.startsWith('before-restore') || x.startsWith('.restore')), 'aucun résidu'); };
  const foreign = join(dir(), 'foreign.db'); { const x = new DatabaseSync(foreign); x.exec('CREATE TABLE autre(a); PRAGMA user_version=9'); x.close(); }
  expectRefused(foreign, /plus récente/);
  const foreign2 = join(dir(), 'foreign2.db'); { const x = new DatabaseSync(foreign2); x.exec(`CREATE TABLE autre(a); PRAGMA user_version=${SCHEMA_VERSION}`); x.close(); }
  expectRefused(foreign2, /table manquante : /);
  const zero = join(dir(), 'zero.db'); { const x = new DatabaseSync(zero); x.exec('CREATE TABLE autre(a)'); x.close(); }
  expectRefused(zero, /user_version 0/);
  const future = makeBackup(); { const x = new DatabaseSync(future); x.exec('PRAGMA user_version=99'); x.close(); }
  expectRefused(future, /plus récente/);
  const corrupt = makeBackup(); { const b = readFileSync(corrupt); for (let i = 4096; i < b.length; i += 7) b[i] = 0xff; writeFileSync(corrupt, b); }
  assert.throws(() => restoreBackup(corrupt, d, 'T3'), RestoreError); assert.deepEqual(readFileSync(live), before);
  const text = join(dir(), 'a.db'); writeFileSync(text, 'pas une base'); expectRefused(text, /pas une base SQLite/);
  expectRefused(join(dir(), 'absent.db'), /introuvable/);
  expectRefused(dir(), /pas un fichier/);
  expectRefused(live, /base active/);
  const ln = join(dir(), 'ln.db'); symlinkSync(live, ln); expectRefused(ln, /base active/);
  const colmiss = join(dir(), 'c.db'); { const x = new DatabaseSync(colmiss); x.exec('PRAGMA user_version=1; CREATE TABLE settings(key TEXT PRIMARY KEY)'); x.close(); }
  expectRefused(colmiss, /manquante/);
});

test('P0-02 restauration : une vraie base ancienne (schéma v1) est migrée avant le remplacement', () => {
  assert.ok(MIGRATIONS.length >= 2, 'ce test suppose au moins deux migrations');
  const f = join(dir(), 'old.db'), x = new DatabaseSync(f);
  x.exec(MIGRATIONS[0]); x.exec('PRAGMA user_version=1'); // exactement ce que produisait la première version
  x.exec("INSERT INTO tasks(title,cat) VALUES('ancienne tâche','study')"); x.close();
  const before = new DatabaseSync(f, { readOnly: true });
  assert.equal((before.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 1);
  const old = [...referenceSchema(SCHEMA_VERSION)].filter(([t, c]) => { const o = referenceSchema(1).get(t); return !o || [...c].some(k => !o.has(k)); });
  assert.ok(old.length > 0, 'la base v1 doit vraiment différer du schéma courant'); before.close();
  const d = userDir(); restoreBackup(f, d, 'T4');
  const live = new DatabaseSync(join(d, 'life-os.db'), { readOnly: true });
  try {
    assert.equal((live.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);
    assert.equal(schemaProblem(live), null);
    assert.deepEqual(all<{ title: string }>(live, 'SELECT title FROM tasks').map(t => t.title), ['ancienne tâche']);
  } finally { live.close(); }
});

test('settings : dates réelles uniquement (launch_date)', async () => {
  const db = openDb(dbFile());
  for (const bad of ['2026-99-99', '2026-02-30', '2026-13-01', '26-01-01', '', 5]) assert.throws(() => saveSettings(db, { launch_date: bad }), /launch_date/, String(bad));
  assert.throws(() => saveSettings(db, { launch_date: '2026-12-14', wake: 'nope' }));
  assert.equal(loadSettings(db).launch_date, '1970-01-01', 'rien n\'a été écrit');
  const { call, close } = await api(db);
  assert.equal((await call('PUT', '/settings', { launch_date: '2026-99-99' })).status, 400);
  assert.equal((await call('PUT', '/settings', { launch_date: '2026-12-14' })).status, 200);
  assert.equal(loadSettings(db).launch_date, '2026-12-14'); close();
});

test('P0-02 verrou (SQLite BEGIN IMMEDIATE) : un seul propriétaire parmi 10 processus simultanés, reprise après SIGKILL', async () => {
  const d = dir(), lockUrl = new URL('./lock.ts', import.meta.url).href;
  // Child: waits for a common start instant, tries the lock, prints OWNER/BUSY, an owner then holds it until stdin closes.
  const code = `import(${JSON.stringify(lockUrl)}).then(m=>{const at=Number(process.env.AT);while(Date.now()<at);try{m.acquireLock(process.env.D);console.log('OWNER');process.stdin.resume();process.stdin.on('end',()=>process.exit(0));setTimeout(()=>process.exit(0),20000)}catch(e){console.log(e instanceof m.LockedError?'BUSY':'ERR '+e.message);process.exit(0)}})`;
  const child = (at: number) => { const c = spawn('node', ['-e', code], { env: { PATH: process.env.PATH ?? '', D: d, AT: String(at) }, stdio: ['pipe', 'pipe', 'inherit'] }); let out = ''; c.stdout.on('data', x => { out += x; }); const done = new Promise<void>(r => c.once('exit', () => r())); return { c, out: () => out, done }; };
  const round = async (n: number) => { const kids = Array.from({ length: n }, () => child(Date.now() + 1500)); await new Promise(r => setTimeout(r, 2500)); const res = kids.map(k => k.out().trim()); return { kids, res }; };
  for (let i = 0; i < 3; i++) { // repeated: the race is probabilistic
    const { kids, res } = await round(10);
    assert.equal(res.filter(x => x === 'OWNER').length, 1, `un seul propriétaire (tour ${i}) : ${res.join(',')}`);
    assert.equal(res.filter(x => x === 'BUSY').length, 9, res.join(','));
    const owner = kids[res.indexOf('OWNER')];
    owner.c.kill('SIGKILL'); await owner.done; // mort brutale : le noyau libère le verrou, le fichier reste
    assert.ok(existsSync(join(d, 'data.lock')));
    for (const k of kids) k.c.kill();
    const after = await round(10); // reprise : toujours exactement un propriétaire, sans nettoyage préalable
    assert.equal(after.res.filter(x => x === 'OWNER').length, 1, `reprise après SIGKILL (tour ${i}) : ${after.res.join(',')}`);
    const o2 = after.kids[after.res.indexOf('OWNER')]; o2.c.kill('SIGKILL'); await o2.done; for (const k of after.kids) k.c.kill();
  }
  const rel = acquireLock(d); assert.throws(() => acquireLock(d), /déjà utilisé/); rel(); acquireLock(d)(); // même processus : refusé, puis libéré
});

test('P0-02 verrou du dossier de données : restauration refusée tant qu\'un serveur l\'utilise, quel que soit le port', async () => {
  const home = dir(), data = join(home, 'données'), root = join(import.meta.dirname, '..', '..');
  const free = async () => { const s = createServer(); await new Promise<void>(r => s.listen(0, '127.0.0.1', r)); const p = (s.address() as { port: number }).port; await new Promise(r => s.close(r)); return p; };
  const p1 = await free(), p2 = await free();
  const env = { PATH: process.env.PATH ?? '', HOME: home, LIFEOS_DATA: data };
  const srv = spawn('npm', ['start', '--silent'], { cwd: root, env: { ...env, LIFEOS_PORT: String(p1) }, stdio: 'ignore', detached: true });
  const killTree = (sig: NodeJS.Signals) => { try { process.kill(-srv.pid!, sig); } catch { /* gone */ } };
  const up = async (p: number) => { for (let i = 0; i < 80; i++) { if (await fetch(`http://127.0.0.1:${p}/api/health`).then(r => r.ok, () => false)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  const bk = makeBackup();
  try {
    assert.ok(await up(p1), 'npm start démarre');
    for (const port of [undefined, String(p2), String(p1)]) { // port par défaut, autre port, même port
      const r = sh(['restore', bk], { ...env, ...(port ? { LIFEOS_PORT: port } : {}) });
      assert.equal(r.status, 1, `port ${port ?? 'défaut'} : ${r.stdout}${r.stderr}`); assert.match(r.stderr, /déjà utilisé/);
    }
    assert.throws(() => restoreBackup(bk, data), /déjà utilisé/);
    const second = spawnSync('node', ['src/server/main.ts'], { cwd: root, env: { ...env, LIFEOS_PORT: String(p2) }, encoding: 'utf8', timeout: 10000 });
    assert.equal(second.status, 2, 'un 2e serveur sur le même dossier (autre port) refuse de démarrer'); assert.match(second.stderr, /déjà utilisé/);
    assert.equal(await up(p1), true, 'le premier serveur n\'est pas perturbé');
    assert.ok(existsSync(join(data, 'data.lock')), 'le fichier de verrou n\'est jamais supprimé pendant l\'usage');
  } finally { killTree('SIGTERM'); }
  await new Promise(r => setTimeout(r, 800));
  assert.ok(existsSync(join(data, 'data.lock')), 'le fichier reste, le verrou est libéré');
  const ok = sh(['restore', bk], env); assert.equal(ok.status, 0, ok.stderr);
  // verrou périmé (serveur tué brutalement) : repris, pas bloquant
  const srv2 = spawn('node', ['src/server/main.ts'], { cwd: root, env: { ...env, LIFEOS_PORT: String(p1) }, stdio: 'ignore' });
  assert.ok(await up(p1)); srv2.kill('SIGKILL'); await new Promise(r => srv2.once('exit', r));
  assert.ok(existsSync(join(data, 'data.lock')));
  const again = sh(['restore', bk], env); assert.equal(again.status, 0, again.stderr);
});

test('P1-07 export 0600 même si le fichier existe ; unité systemd échappée ; rétention manuelle', () => {
  const f = join(dir(), 'e.json'); writeFileSync(f, 'ancien', { mode: 0o644 }); writePrivate(f, '{}');
  assert.equal(statSync(f).mode & 0o777, 0o600);
  const t = 'ExecStart="@NODE@" "@ROOT@/x"\nEnvironment="LIFEOS_DATA=@DATA@"\nReadWritePaths="@DATA@"\nPORT=@PORT@';
  const out = renderUnit(t, { NODE: '/usr/bin/node', ROOT: '/home/u/a b/it\'s "q" 100% $HOME', DATA: '/d/x y', PORT: '47851' });
  assert.ok(out.includes('"/home/u/a b/it\'s \\"q\\" 100%% $$HOME/x"'));
  assert.throws(() => renderUnit(t, { NODE: 'a', ROOT: 'a\nExecStart=evil', DATA: 'd', PORT: '1' }));
  const db = openDb(dbFile()), b = dir();
  for (let i = 1; i <= 6; i++) { backup(db, `2026-12-0${i}`, b, 3, 2); backup(db, `2026-12-0${i}-100${i}`, b, 3, 2); }
  const names = readdirSync(b).sort();
  assert.equal(names.filter(n => /-\d{4}\.db$/.test(n)).length, 2, 'manuelles : 2 gardées');
  assert.equal(names.filter(n => /^life-os-\d{4}-\d{2}-\d{2}\.db$/.test(n)).length, 3, 'quotidiennes : 3 gardées');
});

// ---------- real Bash launcher ----------
const BIN = join(import.meta.dirname, '..', '..', 'bin', 'life-os');
const sh = (args: string[], env: Record<string, string>) => spawnSync('bash', [BIN, ...args], { env: { PATH: process.env.PATH ?? '', HOME: env.HOME ?? '/nonexistent', ...env }, encoding: 'utf8' });
const portOf = (cmdEnv: Record<string, string>) => { const r = sh(['help'], cmdEnv); return r; };

test('P1-04/P1-07 lanceur Bash : ports, fichiers à noms difficiles, restauration, codes de sortie', async () => {
  const home = dir(), data = join(home, 'données d\'essai "x"'), base = { HOME: home, LIFEOS_DATA: data };
  // invalid port
  assert.equal(sh(['status'], { ...base, LIFEOS_PORT: 'abc' }).status, 2);
  assert.equal(sh(['status'], { ...base, LIFEOS_PORT: '80' }).status, 2);
  void portOf;
  // real server started by the launcher itself (demo, port inherited from a previous normal export must not leak)
  const demoData = join(home, 'demo data'), port = 47852 + 40 + (process.pid % 50);
  const srv = (await import('node:child_process')).spawn('bash', [BIN, 'demo'], { env: { PATH: process.env.PATH ?? '', HOME: home, LIFEOS_DATA: demoData, LIFEOS_PORT: String(port) }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 60 && !(await fetch(`http://127.0.0.1:${port}/api/health`).then(r => r.ok, () => false)); i++) await new Promise(r => setTimeout(r, 100));
    const env = { HOME: home, LIFEOS_DATA: demoData, LIFEOS_PORT: String(port), LIFEOS_DEMO: '1' };
    const exp = join(home, "export d'été.json"); writeFileSync(exp, 'x', { mode: 0o644 });
    const e = sh(['export', exp], env); assert.equal(e.status, 0, e.stderr);
    assert.equal(statSync(exp).mode & 0o777, 0o600); assert.ok(JSON.parse(readFileSync(exp, 'utf8')).tasks);
    const bk = sh(['backup'], env); assert.equal(bk.status, 0, bk.stderr); assert.ok(existsSync(bk.stdout.trim()));
    const bad = sh(['backup'], { ...env, LIFEOS_PORT: String(port + 1) }); assert.notEqual(bad.status, 0);
    const exp2 = join(home, 'jamais.json'); const bad2 = sh(['export', exp2], { ...env, LIFEOS_PORT: String(port + 1) });
    assert.notEqual(bad2.status, 0); assert.ok(!existsSync(exp2), 'aucun export écrit si le serveur ne répond pas');
    assert.equal(sh(['restore', bk.stdout.trim()], env).status, 1, 'refusé tant que l\'application tourne');
  } finally { srv.kill(); }
  await new Promise(r => setTimeout(r, 300));
  const stopped = { HOME: home, LIFEOS_DATA: demoData, LIFEOS_PORT: String(port), LIFEOS_DEMO: '1' };
  const odd = join(home, "sauvegarde d'été (1).db"); const src = openDb(join(dir(), 's', 'life-os.db')); run(src, "INSERT INTO tasks(title,cat) VALUES('depuis sauvegarde','study')"); src.exec(`VACUUM INTO '${odd.replace(/'/g, "''")}'`); src.close();
  const r = sh(['restore', odd], stopped); assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(titles(join(demoData, 'life-os.db')), ['depuis sauvegarde']);
  const r2 = sh(['restore', join(home, 'absent.db')], stopped); assert.equal(r2.status, 1);
  assert.equal(sh(['restore'], stopped).status, 2);
  assert.ok(execFileSync('bash', ['-n', BIN]) !== null);
  void mkdirSync; void chmodSync;
});
