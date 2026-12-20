// Community E2E (headless Chromium, isolated server): first-run setup, English UI, demo banner, mobile layout, console errors.
// Usage: node tests/e2e-community.mjs [screenshot-dir]
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { cleanupAlways, OVERFLOW_PROBE, requireBrowser } from './support.mjs';

const BROWSER = requireBrowser();

const SHOTS = process.argv[2];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 8000) => { const t = Date.now(); for (;;) { try { const r = await f(); if (r) return r; } catch { /* retry */ } if (Date.now() - t > ms) return null; await sleep(100); } };
let n = 0; const ok = name => console.log(`OK   ${++n}. ${name}`);

async function session(port, dbg, demo, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'lifeos-e2ec-')), base = `http://127.0.0.1:${port}`;
  const srv = spawn('node', ['src/server/main.ts'], { env: { ...process.env, LIFEOS_DATA: dir, LIFEOS_PORT: String(port), ...(demo ? { LIFEOS_DEMO: '1' } : {}) }, stdio: 'ignore' });
  const chrome = spawn(BROWSER, ['--headless=new', '--no-sandbox', '--disable-gpu', '--lang=en-US', `--remote-debugging-port=${dbg}`, `--user-data-dir=${dir}/chrome`, 'about:blank'], { stdio: 'ignore' });
  try {
    await until(() => fetch(base + '/api/health').then(r => r.ok));
    const t = await until(() => fetch(`http://127.0.0.1:${dbg}/json`).then(r => r.json()).then(j => j.find(x => x.type === 'page')));
    const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r));
    let id = 0; const pend = new Map(), errors = [];
    ws.addEventListener('message', m => { const d = JSON.parse(m.data); if (d.id) { pend.get(d.id)?.(d); pend.delete(d.id); } else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description ?? 'exception'); else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push('console.error'); });
    const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async expr => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result?.value; };
    await send('Runtime.enable'); await send('Page.enable');
    const api = async (m, p, b) => (await fetch(`${base}/api${p}`, { method: m, headers: { 'content-type': 'application/json', 'x-lifeos': '1' }, body: b ? JSON.stringify(b) : undefined })).json();
    const view = async (w, h, hash = 'today') => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 }); await send('Page.navigate', { url: `${base}/#${hash}` }); await ev('location.reload()').catch(() => {}); await sleep(300); await until(() => ev("return document.querySelector('#main h1, #main .head h1')?.textContent")); await sleep(300); };
    const shot = async name => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); writeFileSync(join(SHOTS, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); };
    await fn({ base, api, ev, view, shot, errors, sleep, until, send });
    assert.deepEqual(errors, [], 'console errors: ' + errors.join(' | '));
  } finally { chrome.kill(); srv.kill(); await sleep(300); rmSync(dir, { recursive: true, force: true }); }
}

try {
  await session(47951, 47952, false, async ({ api, ev, view, shot, until, sleep, send }) => {
    await view(1280, 900); await shot('setup-desktop');
    assert.match(await ev('return document.body.innerText'), /Welcome — set up your day/); ok('fresh install shows the first-run setup (English)');
    assert.doesNotMatch(await ev('return document.body.innerText'), /Demo mode/); ok('no demo banner on real (empty) data');
    await ev("const f=document.querySelector('form[data-form=setup]'); f.elements.wake.value='06:30'; f.elements.transit_out_min.value='25'; f.requestSubmit(); return 1");
    assert.ok(await until(async () => (await api('GET', '/settings')).setup_done === true)); const s = await api('GET', '/settings');
    assert.equal(s.wake, '06:30'); assert.equal(s.transit_out_min, 25); ok('setup saves settings and does not come back');
    await until(() => ev("return !document.querySelector('form[data-form=setup]')")); ok('setup card disappears');
    // Keyboard only: Tab reaches every nav link, each stop shows a focus ring, Enter opens a dialog, Escape closes it.
    await view(1280, 900, 'today');
    assert.equal(await ev('return document.documentElement.lang'), 'en'); ok('document language follows the UI language');
    const press = async (key, code, vk, text) => { for (const type of [text ? 'keyDown' : 'rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(text && type === 'keyDown' ? { text } : {}) }); await sleep(30); };
    await ev('document.activeElement?.blur(); window.scrollTo(0, 0); return 1');
    const stops = [];
    for (let i = 0; i < 60; i++) { await press('Tab', 'Tab', 9); stops.push(await ev("const e=document.activeElement,c=getComputedStyle(e);return {tag:e.tagName,nav:!!e.closest('#nav'),href:e.getAttribute('href'),ring:c.outlineStyle!=='none'&&parseFloat(c.outlineWidth)>0,visible:e.offsetParent!==null}")); }
    const navTotal = await ev("return document.querySelectorAll('#nav a').length");
    assert.equal(new Set(stops.filter(x => x.nav).map(x => x.href)).size, navTotal, 'every nav link is reachable with Tab');
    const noRing = stops.filter(x => !x.ring && x.tag !== 'BODY'); assert.equal(noRing.length, 0, 'focus ring missing on: ' + JSON.stringify(noRing.slice(0, 3)));
    assert.ok(stops.every(x => x.visible || x.tag === 'BODY'), 'Tab never lands on a hidden element'); ok('keyboard: nav reachable, visible focus ring on every stop');
    await ev("const b=document.querySelector('button[data-act=quick][data-q=delay]')||document.querySelector('main button[data-act=quick]'); b.focus(); return 1");
    await press('Enter', 'Enter', 13, '\r');
    assert.ok(await until(() => ev("return !!document.querySelector('dialog[open]')")), 'Enter opens the dialog');
    assert.ok(await ev("const d=document.querySelector('dialog[open]');return d.contains(document.activeElement)"), 'focus moves into the dialog');
    await press('Escape', 'Escape', 27);
    assert.ok(await until(() => ev("return !document.querySelector('dialog[open]')")), 'Escape closes the dialog'); ok('keyboard: Enter opens a dialog, focus enters it, Escape closes it');
    for (const p of ['today', 'week', 'goals', 'biz', 'study', 'sport', 'sleep', 'finance', 'history', 'settings']) { await view(375, 800, p); const o = await ev(`return ${OVERFLOW_PROBE}`); assert.ok(o.page <= 1 && o.count === 0, `${p} overflows at 375px: ${JSON.stringify(o)}`); if (p === 'today' || p === 'week') await shot(`mobile-${p}`); }
    ok('all 10 pages fit a 375 px phone viewport without horizontal scroll');
    await view(1280, 900, 'settings'); await shot('desktop-settings');
    assert.match(await ev("return document.querySelector('#nav').innerText"), /Today/);
    await ev("const f=document.querySelector('form[data-form=\"set:profile\"]'); f.elements.lang.value='fr'; f.requestSubmit(); return 1");
    assert.ok(await until(() => ev("return /Aujourd.hui/.test(document.querySelector('#nav').innerText)"))); ok('language switch (Settings → Profile) re-renders in French');
    await ev("const f=document.querySelector('form[data-form=\"set:profile\"]'); f.elements.lang.value='en'; f.requestSubmit(); return 1");
    assert.ok(await until(() => ev("return /Today/.test(document.querySelector('#nav').innerText)"))); ok('…and back to English');
  });
  await session(47953, 47954, true, async ({ ev, view, shot }) => {
    await view(1280, 900); await shot('demo-today'); const t = await ev('return document.body.innerText');
    assert.match(t, /Demo mode/); assert.match(t, /Demo: /); ok('demo mode: banner + synthetic items'); assert.doesNotMatch(t, /Welcome — set up/); ok('demo skips the setup card');
    await view(1280, 900, 'week'); await shot('demo-week');
  });
  console.log(`\n${n} checks passed`);
} catch (e) { console.error('FAIL', e); process.exitCode = 1; }
