// Smoke / integration test: real server process, isolated temp data, demo seed, persistence, security headers, backup + restore.
// Usage: node tests/smoke.mjs   (no browser needed)
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, existsSync, statSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const PORT = 47931, dir = mkdtempSync(join(tmpdir(), 'lifeos-smoke-')), base = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, LIFEOS_DATA: dir, LIFEOS_PORT: String(PORT), LIFEOS_DEMO: '1' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const api = async (m, p, b) => { const r = await fetch(`${base}/api${p}`, { method: m, headers: { 'content-type': 'application/json', 'x-lifeos': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const rawStatus = (headers, method = 'GET', path = '/api/state') => new Promise((res, rej) => { const q = request({ host: '127.0.0.1', port: PORT, path, method, headers }, r => { r.resume(); res(r.statusCode); }); q.on('error', rej); q.end(); });
let srv = null;
const start = async () => { srv = spawn('node', ['src/server/main.ts'], { env, stdio: 'ignore' }); for (let i = 0; i < 40; i++) { try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* retry */ } await sleep(150); } throw new Error('server did not start'); };
const stop = async () => { const s = srv; srv = null; s.kill('SIGTERM'); await new Promise(r => s.on('exit', r)); };
let n = 0; const ok = (name) => console.log(`OK   ${++n}. ${name}`);

try {
  await start();
  let st = (await api('GET', '/state')).body;
  assert.equal(st.settings.demo_mode, true); assert.ok(st.tasks.length > 0); assert.ok(st.tasks.every(t => t.title.startsWith('Demo:'))); ok('demo mode seeds synthetic data only');
  assert.equal(await rawStatus({ host: 'evil.example' }), 403); ok('foreign Host header refused (DNS-rebinding guard)');
  assert.equal(await rawStatus({ host: `127.0.0.1:${PORT}` }, 'POST', '/api/tasks'), 403); ok('state-changing request without x-lifeos header refused');
  assert.equal((await api('PUT', '/settings', { wake: '25:99' })).status, 400); ok('invalid setting rejected');
  assert.equal((await api('PUT', '/settings', { wake: '06:45' })).status, 200);
  const created = await api('POST', '/tasks', { title: 'Smoke task', cat: 'task', est_min: 15 }); assert.equal(created.status, 201);
  const bk = (await api('POST', '/backup', {})).body.file; assert.ok(bk && existsSync(bk)); assert.equal(statSync(bk).mode & 0o777, 0o600); ok('backup created with mode 0600');
  await stop(); await start();
  st = (await api('GET', '/state')).body;
  assert.equal(st.settings.wake, '06:45'); assert.ok(st.tasks.some(t => t.title === 'Smoke task')); ok('SQLite persistence across restart');
  assert.equal((await api('DELETE', `/tasks/${created.body.id}`)).status, 200); await stop();
  const r = spawnSync(join(process.cwd(), 'bin/life-os'), ['restore', bk], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.ok(readdirSync(dir).some(f => f.startsWith('before-restore-'))); ok('restore from backup (previous DB moved aside)');
  await start(); st = (await api('GET', '/state')).body;
  assert.ok(st.tasks.some(t => t.title === 'Smoke task')); ok('restored data is back');
  assert.equal(statSync(dir).mode & 0o777, 0o700); ok('data folder is 0700');
  console.log(`\n${n} checks passed`);
} catch (e) { console.error('FAIL', e); process.exitCode = 1; }
finally { if (srv) await stop(); rmSync(dir, { recursive: true, force: true }); }
