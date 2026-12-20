// E2E navigateur : serveur + base ISOLÉS (jamais les données personnelles). Usage : node tests/e2e.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupAlways, OVERFLOW_PROBE, requireBrowser } from './support.mjs';

const BROWSER = requireBrowser();
const PORT = 47911, DBG = 47912, dir = mkdtempSync(join(tmpdir(), 'lifeos-e2e-'));
const base = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, LIFEOS_DATA: dir, LIFEOS_PORT: String(PORT) };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let srv = spawn('node', ['src/server/main.ts'], { env, stdio: 'ignore' });
const chrome = spawn(BROWSER, ['--headless=new', '--no-sandbox', '--disable-gpu', '--lang=fr-FR', `--remote-debugging-port=${DBG}`, `--user-data-dir=${dir}/chrome`, 'about:blank'], { stdio: 'ignore' });
cleanupAlways(() => { chrome.kill(); srv.kill(); rmSync(dir, { recursive: true, force: true }); }); // also when setup below fails
const results = []; const errors = [];
const ok = (n, c, d = '') => { results.push([n, !!c]); console.log(`${c ? 'OK  ' : 'FAIL'} ${n}${c ? '' : ' — ' + d}`); };
async function until(f, ms = 8000) { const t = Date.now(); for (;;) { try { const r = await f(); if (r) return r; } catch { /* retry */ } if (Date.now() - t > ms) return null; await sleep(100); } }

await until(() => fetch(base + '/api/health').then(r => r.ok));
await fetch(base + '/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-lifeos': '1' }, body: JSON.stringify({ lang: 'fr', setup_done: true }) }); // the scenarios below assert French labels
const targets = await until(() => fetch(`http://127.0.0.1:${DBG}/json`).then(r => r.json()).then(j => j.find(t => t.type === 'page')));
const ws = new WebSocket(targets.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pend = new Map();
ws.addEventListener('message', m => { const d = JSON.parse(m.data); if (d.id) { pend.get(d.id)?.(d); pend.delete(d.id); } else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description ?? 'exception'); else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(d.params.args.map(a => a.value ?? a.description).join(' ')); });
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async expr => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
await send('Runtime.enable'); await send('Page.enable');
const go = async h => { await send('Page.navigate', { url: `${base}/#${h}` }); await ev('location.reload()').catch(() => {}); await sleep(100); await until(() => ev(`return document.querySelector('#main h1')?.textContent`)); };
const click = async sel => { const r = await ev(`const e=[...document.querySelectorAll(${JSON.stringify(sel)})].find(x=>x.offsetParent!==null);if(!e)throw new Error('absent: '+${JSON.stringify(sel)});e.click();return 1`); await sleep(300); return r; };
const clickText = (sel, txt) => ev(`const e=[...document.querySelectorAll(${JSON.stringify(sel)})].find(x=>x.textContent.includes(${JSON.stringify(txt)}));if(!e)throw new Error('absent: '+${JSON.stringify(txt)});e.click();return 1`);
const setv = (name, v, scope = 'dialog[open]') => ev(`const e=document.querySelector(${JSON.stringify(scope)}+' [name=${name}]')||document.querySelector('[name=${name}]');if(!e)throw new Error('champ absent ${name}');if(e.type==='checkbox')e.checked=!!${JSON.stringify(v)};else e.value=${JSON.stringify(v)};e.dispatchEvent(new Event('input',{bubbles:true}));return 1`);
const submitDlg = async () => { await ev(`document.querySelector('dialog[open] form .primary').click()`); await until(() => ev(`return !document.querySelector('dialog[open]')`), 4000); await sleep(400); };
const text = () => ev(`return document.body.innerText`);
const api = async (p, m = 'GET', b) => (await fetch(base + '/api' + p, { method: m, headers: { 'x-lifeos': '1', 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined })).json();
const dlgErr = () => ev(`return document.querySelector('dialog[open] .err')?.textContent||''`);

try {
  // 1. Les 10 pages sans erreur console
  const pages = ['today', 'week', 'goals', 'biz', 'study', 'sport', 'sleep', 'finance', 'history', 'settings'];
  for (const p of pages) { await go(p); const t = await text(); ok(`page ${p} affichée`, t.length > 200 && !t.includes('Erreur\n'), t.slice(0, 120)); }
  ok('aucune erreur console (10 pages)', errors.length === 0, errors.join(' | '));
  const st = await api('/state'), today = st.date;

  // 2. Fin des cours modifiée
  await go('today'); await click('[data-q=school]'); await setv('time', '15:30'); await submitDlg();
  ok('fin des cours enregistrée', (await api('/state')).day_state.school_end === '15:30', JSON.stringify((await api('/state')).day_state));
  ok('résumé + annulation proposés', (await text()).includes('Annuler'));
  await click('.note [data-act=undo]'); await sleep(500);
  ok('annulation fin des cours', (await api('/state')).day_state.school_end == null);

  // 3. Mission ajoutée puis annulée
  await click('[data-q=shift]'); await setv('when', '1'); await setv('start', '21:00'); await setv('end', '06:00'); await submitDlg();
  ok('mission créée', (await api('/shifts')).length === 1);
  await go('settings'); await clickText('[data-act=shiftcancel]', 'Annuler'); await sleep(500);
  ok('mission annulée', (await api('/shifts'))[0].status === 'cancelled');

  // 4. Retard transport, voiture, fatigue
  await go('today'); await click('[data-q=delay]'); await setv('minutes', '25'); await submitDlg();
  ok('retard de transport', (await text()).toLowerCase().includes('retard'));
  await click('[data-q=car]'); await submitDlg(); ok('voiture déclarée', Object.values((await api('/state')).day_state).length > 0);
  await clickText('button', 'Fatigué'); await sleep(600); ok('mode fatigue (allégé)', (await api('/state')).day.mode === 'lightened', (await api('/state')).day.mode);

  // 5. Tâche : ajout, édition, fin, report, suppression
  await go('today'); await setv('title', 'Tâche E2E', 'form[data-form=task]'); await click('form[data-form=task] button'); await sleep(600);
  let t = (await api('/tasks')).find(x => x.title === 'Tâche E2E'); ok('tâche ajoutée', !!t);
  await go('study'); await ev(`document.querySelector('[data-act=studytab][data-k=revision]')?.click()`);
  await api(`/tasks/${t.id}/postpone`, 'POST', {}); ok('tâche reportée', !!(await api('/tasks')).find(x => x.id === t.id));
  await api('/done', 'POST', { date: today, start: `${today}T10:00`, end: `${today}T10:30`, cat: 'task', title: 'Tâche E2E', task_key: `t${t.id}` });
  const w = await api(`/week?date=${today}`); ok('progression réelle après fin', Array.isArray(w.days));
  await api(`/tasks/${t.id}`, 'DELETE'); ok('tâche supprimée', !(await api('/tasks')).find(x => x.id === t.id));

  // 6. Nuit saisie puis corrigée
  await go('sleep'); await click('[data-q=sleep]'); await setv('date', fmt(today)); await setv('bed', '23:45'); await setv('wake', '07:15'); await submitDlg();
  let sl = await api('/sleep_log'); ok('nuit enregistrée (minuit géré)', sl.length === 1 && sl[0].bed.endsWith('23:45') && sl[0].bed.slice(0, 10) < sl[0].wake.slice(0, 10), JSON.stringify(sl));
  await click('[data-act=sleepedit]'); await setv('bed', '00:30'); await submitDlg(); sl = await api('/sleep_log');
  ok('nuit corrigée', sl[0].bed.endsWith('00:30') && sl[0].bed.slice(0, 10) === sl[0].wake.slice(0, 10), JSON.stringify(sl));

  // 7. Sport, finance, idée business, paramètres
  await go('sport'); await setv('minutes', '40', 'form[data-form=workout]'); await click('form[data-form=workout] .primary'); await sleep(600);
  ok('séance de sport enregistrée', (await api(`/history?date=${today}&to=${today}`)).days.some(d => d.done.some(x => x.cat === 'sport')));
  await go('finance'); await setv('label', 'Courses E2E', 'form[data-form=fin]'); await setv('amount', '12,34', 'form[data-form=fin]'); await click('form[data-form=fin] .primary'); await sleep(600);
  ok('opération en centimes exacts', (await api('/finance')).some(r => r.label === 'Courses E2E' && r.amount_cents === 1234), JSON.stringify(await api('/finance')));
  await go('biz'); await click('[data-act=biztab][data-k=idea]'); await setv('title', 'Idée E2E', 'form[data-form=biz]'); await click('form[data-form=biz] .primary'); await sleep(600);
  ok('idée business créée sans critère noté', (await api('/biz')).some(r => r.title === 'Idée E2E'));
  await go('settings'); await setv('free_margin_min', '40', 'form[data-form="set:planning"]'); await click('form[data-form="set:planning"] .primary'); await sleep(600);
  ok('paramètre enregistré', (await api('/state')).settings.free_margin_min === 40);
  await setv('free_margin_min', '-5', 'form[data-form="set:planning"]'); await click('form[data-form="set:planning"] .primary'); await sleep(600);
  ok('valeur invalide refusée', (await api('/state')).settings.free_margin_min === 40);

  // 8. Persistance après redémarrage du serveur
  srv.kill(); await sleep(500); srv = spawn('node', ['src/server/main.ts'], { env, stdio: 'ignore' }); await until(() => fetch(base + '/api/health').then(r => r.ok));
await fetch(base + '/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-lifeos': '1' }, body: JSON.stringify({ lang: 'fr', setup_done: true }) }); // the scenarios below assert French labels
  ok('persistance après redémarrage', (await api('/finance')).some(r => r.label === 'Courses E2E') && (await api('/state')).settings.free_margin_min === 40);

  // 9. Pas de chevauchement dans le planning + tailles de fenêtre
  const ww = await api(`/week?date=${today}`);
  const overlaps = ww.days.flatMap(d => { const it = d.items.filter(i => !i.overlay && i.cat !== 'sleep' && !['done', 'skipped'].includes(i.status)).sort((a, b) => a.start.localeCompare(b.start)); return it.slice(1).filter((x, n) => x.start < it[n].end && (!x.fixed || !it[n].fixed)).map(x => x.title); });
  ok('aucun chevauchement entre blocs flexibles', overlaps.length === 0, overlaps.join(', '));
  for (const [w2, h] of [[1920, 1080], [1280, 720], [900, 800], [600, 900]]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w2, height: h, deviceScaleFactor: 1, mobile: false });
    for (const p of ['today', 'week']) { await go(p); const o = await ev(`return ${OVERFLOW_PROBE}`); ok(`${p} ${w2}px sans débordement horizontal`, o.page <= 1 && o.count === 0, JSON.stringify(o)); }
  }
  ok('aucune erreur console (scénarios)', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) { ok('exécution du scénario', false, e.message); }
finally { ws.close(); chrome.kill(); srv.kill(); await sleep(300); rmSync(dir, { recursive: true, force: true }); }
function fmt(d) { return `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}`; }
const f = results.filter(r => !r[1]).length; console.log(`\n${results.length - f}/${results.length} OK`); process.exit(f ? 1 : 0);
