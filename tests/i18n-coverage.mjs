// Lists French text still visible in English mode (demo data, isolated server, headless Chromium). Dev tool: node tests/i18n-coverage.mjs [fr]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tr } from '../ui/i18n.js';
import { cleanupAlways, requireBrowser } from './support.mjs';

const BROWSER = requireBrowser();

const PORT = 47941, DBG = 47942, dir = mkdtempSync(join(tmpdir(), 'lifeos-i18n-')), base = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, LIFEOS_DATA: dir, LIFEOS_PORT: String(PORT), LIFEOS_DEMO: '1' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const srv = spawn('node', ['src/server/main.ts'], { env, stdio: 'ignore' });
const chrome = spawn(BROWSER, ['--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${DBG}`, `--user-data-dir=${dir}/chrome`, 'about:blank'], { stdio: 'ignore' });
cleanupAlways(() => { chrome.kill(); srv.kill(); rmSync(dir, { recursive: true, force: true }); });
const until = async (f, ms = 8000) => { const t = Date.now(); for (;;) { try { const r = await f(); if (r) return r; } catch { /* retry */ } if (Date.now() - t > ms) return null; await sleep(100); } };
const FR = /[éèêàâçùôîïûœ]|\b(le|la|les|des|une|pas|est|aucun|aucune|pour|sur|dans|avec|ton|tes|ta|tu|je|ce|cette|du|au|aux|et|ou|que|qui|mais|plus|jamais|déjà)\b/i;
try {
  await until(() => fetch(base + '/api/health').then(r => r.ok));
  await fetch(base + '/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-lifeos': '1' }, body: JSON.stringify({ lang: process.argv[2] === 'fr' ? 'fr' : 'en' }) });
  const t = await until(() => fetch(`http://127.0.0.1:${DBG}/json`).then(r => r.json()).then(j => j.find(x => x.type === 'page')));
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const pend = new Map();
  ws.addEventListener('message', m => { const d = JSON.parse(m.data); if (d.id) { pend.get(d.id)?.(d); pend.delete(d.id); } });
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => (await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true })).result.result?.value;
  await send('Runtime.enable'); await send('Page.enable'); await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const setLang = l => fetch(base + '/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-lifeos': '1' }, body: JSON.stringify({ lang: l }) });
  const post = async (path, body) => (await fetch(base + '/api' + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-lifeos': '1' }, body: JSON.stringify(body) })).json();
  const SAY = ["je suis fatigué", "j'ai mal dormi", "je travaille ce soir de 21h à 6h", "mission annulée ce soir", "journée libre", "mode urgence scolaire", "mode récupération", "mode travail de nuit", "j'ai un imprévu de 60 minutes", "mon transport a 20 minutes de retard", "je finis les cours à 15h", "je finis les cours à 9h", "je me couche à 03:00", "soutenance demain", "reporte la tâche read", "j'ai la voiture", "n'importe quoi", "je me couche", "mon transport est en retard", "je travaille demain"];
  const msgs = (o, acc = []) => { if (typeof o === 'string') acc.push(o); else if (o && typeof o === 'object') Object.values(o).forEach(v => msgs(v, acc)); return acc; };
  // Collect every visible line (text + placeholder/title/aria-label) for one language over the same scripted session.
  const collect = async lang => {
    await setLang(lang); const lines = new Set();
    const scan = async () => { const txt = await ev('return [document.body.innerText, ...[...document.querySelectorAll("[placeholder],[title],[aria-label]")].map(e=>e.getAttribute("placeholder")||e.title||e.getAttribute("aria-label"))].join("\\n")'); for (const l of String(txt).split('\n')) if (l.trim()) lines.add(l.trim()); };
    await send('Page.navigate', { url: base + '/#today' }); await sleep(1200);
    for (const p of ['today', 'week', 'goals', 'biz', 'study', 'sport', 'sleep', 'finance', 'history', 'settings']) { await ev(`location.hash='${p}'; return 1`); await sleep(600); await scan(); }
    await ev("location.hash='today'; return 1"); await sleep(600);
    for (const q of ['fatigue', 'baddsleep', 'car', 'school', 'delay', 'shift', 'shiftcancel', 'bed', 'trip', 'sleep', 'free']) { await ev(`document.querySelector('[data-act="quick"][data-q="${q}"]')?.click(); return 1`); await sleep(300); await scan(); await ev("document.querySelector('dialog[open] [data-close]')?.click(); return 1"); await sleep(120); }
    for (const text of SAY) {
      const r = await post('/declare', { text });
      for (const m of msgs([r.msg, r.summary, r.message, r.reply, r.clarify, r.results, r.notes])) lines.add((lang === 'en' ? tr(m, 'en') : m).trim());
      for (const p of ['today', 'week']) { await ev(`location.hash='${p}'; return 1`); await sleep(400); await scan(); }
    }
    return lines;
  };
  const fr = await collect('fr'), en = await collect('en');
  // Untranslated = still identical to the French line, or French-looking. Pure numbers/times/demo data are ignored.
  const SKIP = /^(Demo|[\d\s:.,/→–·€%()+hmin✓✔•\t-]+$|[^A-Za-zÀ-ÿ]*(Demo:|Business Lab|Normal|Minutes|Situation|English|Français)|LIFE OS$|Business Lab$|Mode\b|Business$|Date$|Type$|Notifications$|Planning$|Demo)/;
  const frLow = new Set([...fr].map(x => x.toLowerCase()));
  const bad = [...en].filter(l => !SKIP.test(l) && !/Demo:/.test(l) && /[A-Za-zÀ-ÿ]{3,}/.test(l) && (frLow.has(l.toLowerCase()) || FR.test(l)));
  for (const l of bad) console.log(l.slice(0, 170));
  console.log(`\n${bad.length} suspicious line(s) (${en.size} English lines checked)`);
  if (bad.length && process.argv[2] !== 'list') process.exitCode = 1;
} finally { chrome.kill(); srv.kill(); await sleep(300); rmSync(dir, { recursive: true, force: true }); }
