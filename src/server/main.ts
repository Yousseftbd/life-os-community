import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { addDays, dateOf, toMin } from '../engine/time.ts';
import { planDay, planWeek } from '../engine/plan.ts';
import { MODE_LABEL } from '../engine/types.ts';
import { all, backup, dataDir, exportAll, get, loadSettings, openDb, run, saveSettings } from './db.ts';
import { buildInput, declare, history, runActions, localNow, markDone, patchDay, postponeTask, state, undoDone, updateDone } from './service.ts';
import { notifySend, setActionHandler, snooze, startScheduler } from './notify.ts';
import { restoreLast, withUndo } from './db.ts';
import { resolvePort } from './config.ts';
import { acquireLock } from './lock.ts';
import { cleanDayPatch, dtMin, isDT, isDate, isHM, isInt, isJsonObject, isNum, MODES, ValidationError } from './validate.ts';
import { MAX_TURNS, proposeActions, type Turn } from './ai.ts';
import { setTimezone } from '../engine/time.ts';
import { demoPathProblem, prepareDatabase } from './demo.ts';

const UI = join(fileURLToPath(import.meta.url), '../../../ui');
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

type Col = 'text' | 'num' | 'date' | 'dt' | string[];
/** Routes whose writes can be undone (declare/act manage their own undo point inside runActions). */
const UNDOABLE = new Set(['done', 'tasks', 'shifts', 'events', 'pins', 'day']);
const CATS = ['study', 'business', 'sport', 'finance', 'leisure', 'task'];
/** Tables exposées en CRUD : colonnes autorisées et leur type (validation aux frontières). */
const CRUD: Record<string, { cols: Record<string, Col>; req: string[] }> = {
  tasks: { cols: { title: 'text', cat: CATS, est_min: 'num', due: 'date', status: ['todo', 'done', 'dropped'], not_before: 'date', recur: 'text', notes: 'text', track: ['revision', 'projet', 'cyber', 'stage'], priority: ['1', '2', '3'] }, req: ['title'] },
  shifts: { cols: { start: 'dt', end: 'dt', status: ['planned', 'cancelled'], note: 'text', travel_min: 'num' }, req: ['start', 'end'] },
  pins: { cols: { date: 'date', title: 'text', cat: CATS, start: 'dt', end: 'dt', task_key: 'text' }, req: ['date', 'title', 'cat', 'start', 'end'] },
  fin_recurring: { cols: { label: 'text', amount_cents: 'num', kind: ['income', 'expense', 'saving', 'debt_payment'], day: 'num', active: 'num' }, req: ['label', 'amount_cents', 'kind', 'day'] },
  events: { cols: { title: 'text', start: 'dt', end: 'dt', kind: ['fixed', 'deadline'], cat: 'text' }, req: ['title', 'start'] },
  biz: { cols: { kind: ['idea', 'problem', 'person', 'interview', 'signal', 'commitment'], title: 'text', body: 'text', status: 'text', score: 'text', data: 'text' }, req: ['kind', 'title'] },
  sleep_log: { cols: { date: 'date', bed: 'dt', wake: 'dt', quality: 'num', note: 'text' }, req: ['date'] },
  workouts: { cols: { date: 'date', kind: 'text', minutes: 'num', note: 'text' }, req: ['date'] },
  weights: { cols: { date: 'date', kg: 'num' }, req: ['date', 'kg'] },
  finance: { cols: { date: 'date', label: 'text', amount_cents: 'num', kind: ['income', 'expense', 'debt', 'debt_payment', 'saving', 'saving_out'], note: 'text' }, req: ['date', 'label', 'amount_cents', 'kind'] },
  checkins: { cols: { kind: ['daily', 'weekly'], date: 'date', data: 'text' }, req: ['kind', 'date', 'data'] },
  transit_log: { cols: { date: 'date', leg: ['out', 'back'], depart: 'text', arrive: 'text', minutes: 'num' }, req: ['date', 'leg', 'minutes'] },
};
function check(col: string, spec: Col, v: unknown): string | number | null {
  if (v === null || v === '') return null;
  if (Array.isArray(spec)) { if (!spec.includes(String(v))) throw new ValidationError(`${col}: valeur invalide`); return col === 'priority' ? Number(v) : String(v); }
  if (spec === 'num') { if (typeof v !== 'number' || !Number.isFinite(v) || (col !== 'kg' && !Number.isInteger(v)) || Math.abs(v) > 1e9) throw new ValidationError(`${col}: nombre invalide`); return v; }
  if (typeof v !== 'string' || v.length > 4000) throw new ValidationError(`${col}: texte invalide`);
  if (spec === 'date' && !isDate(v)) throw new ValidationError(`${col}: date AAAA-MM-JJ existante attendue`);
  if (spec === 'dt' && !isDT(v)) throw new ValidationError(`${col}: date-heure AAAA-MM-JJTHH:MM valide attendue`);
  return v;
}
/** Business rules checked on the FULL row (for PATCH: current row merged with the patch). Bounds are sanity limits, not opinions. */
function semantic(table: string, row: Record<string, string | number | null | undefined>): void {
  const bad = (m: string): never => { throw new ValidationError(m); };
  const text = (k: string, max: number, req = false) => { const v = row[k]; if (v == null || v === '') { if (req) bad(`${k}: requis`); return; } if (typeof v !== 'string' || (req && !v.trim()) || v.length > max) bad(`${k}: texte de ${max} caractères max`); };
  const range = (k: string, lo: number, hi: number, int = true) => { const v = row[k]; if (v == null) return; if (!(int ? isInt(v, lo, hi) : isNum(v, lo, hi))) bad(`${k}: valeur entre ${lo} et ${hi} attendue`); };
  const after = (a: string, b: string, maxMin: number) => { const x = row[a], y = row[b]; if (typeof x !== 'string' || typeof y !== 'string') return; const d = dtMin(y) - dtMin(x); if (!(d > 0)) bad(`${b}: doit suivre ${a}`); if (d > maxMin) bad(`${b}: durée supérieure à ${maxMin / 60} h`); };
  switch (table) {
    case 'tasks': text('title', 200, true); range('est_min', 1, 1440); text('recur', 60); text('notes', 2000); break; // a task cannot exceed one day
    case 'shifts': after('start', 'end', 24 * 60); range('travel_min', 0, 300); break;
    case 'pins': text('title', 200, true); after('start', 'end', 24 * 60); break;
    case 'events': text('title', 200, true); if (row.end) after('start', 'end', 7 * 24 * 60); text('cat', 40); break;
    case 'fin_recurring': text('label', 200, true); range('amount_cents', 0, 1e9); range('day', 1, 31); range('active', 0, 1); break; // direction is carried by `kind`, never by a negative amount
    case 'finance': text('label', 200, true); range('amount_cents', 0, 1e9); text('note', 1000); break;
    case 'weights': range('kg', 20, 400, false); break;
    case 'workouts': range('minutes', 1, 1440); text('kind', 60); text('note', 1000); break;
    case 'sleep_log': if (row.bed && row.wake) after('bed', 'wake', 24 * 60); range('quality', 1, 5); text('note', 1000); break;
    case 'transit_log': range('minutes', 1, 300); for (const k of ['depart', 'arrive']) if (row[k] != null && !isHM(row[k])) bad(`${k}: heure HH:MM attendue`); break;
    case 'checkins': if (!isJsonObject(row.data)) bad('data: objet JSON attendu'); break;
    case 'biz': text('title', 200, true); text('body', 4000); text('status', 30); text('score', 200); if (row.data != null && row.data !== '' && !isJsonObject(row.data)) bad('data: objet JSON attendu'); break;
  }
}
function clean(table: string, body: Record<string, unknown>, partial: boolean, current?: Record<string, string | number | null>) {
  const def = CRUD[table], out: Record<string, string | number | null> = {};
  for (const [k, v] of Object.entries(body)) { if (!(k in def.cols)) throw new ValidationError(`colonne inconnue: ${k}`); out[k] = check(k, def.cols[k], v); }
  if (!partial) for (const k of def.req) if (out[k] === undefined || out[k] === null) throw new ValidationError(`champ requis: ${k}`);
  const merged = { ...(current ?? {}), ...out };
  for (const k of def.req) if (merged[k] === undefined || merged[k] === null) throw new ValidationError(`champ requis: ${k}`);
  semantic(table, merged);
  return out;
}

/** Valide une action structurée venant de l'interface (même contrat que l'interpréteur). */
function checkAction(a: Record<string, unknown>): void {
  const bad = (m: string) => { throw new HttpError(400, `action invalide : ${m}`); };
  const str = (k: string, ok: (v: unknown) => boolean) => { if (!ok(a[k])) bad(k); };
  const num = (k: string, lo: number, hi: number) => { if (typeof a[k] !== 'number' || !Number.isInteger(a[k]) || (a[k] as number) < lo || (a[k] as number) > hi) bad(k); };
  switch (a.type) {
    case 'school_end': str('date', isDate); str('time', isHM); break;
    case 'shift_add': str('start', isDT); str('end', isDT); if (a.travel_min != null) num('travel_min', 0, 300); break;
    case 'shift_cancel': str('date', isDate); break;
    case 'car': str('date', isDate); if (typeof a.value !== 'boolean') bad('value'); break;
    case 'fatigue': case 'bad_sleep': str('date', isDate); break;
    case 'transit_delay': num('minutes', 1, 240); if (a.leg != null && a.leg !== 'out' && a.leg !== 'back') bad('leg'); break;
    case 'bed': str('date', isDate); str('time', isHM); break;
    case 'event_add': str('start', isDT); str('end', isDT); if (typeof a.title !== 'string' || !a.title.trim() || a.title.length > 120) bad('title'); break;
    case 'mode': str('date', isDate); if (!MODES.includes(a.mode as string)) bad('mode'); break;
    default: bad('type');
  }
}
/** Contexte donné au modèle : l'heure et le planning d'aujourd'hui et de demain (rien d'autre ne quitte la machine). */
function planContext(db: DatabaseSync, now: string): string {
  const today = dateOf(toMin(now)), input = buildInput(db, now);
  const day = (d: string) => `${d} :\n` + planDay(input, d).items.filter(i => i.cat !== 'sleep').map(i => `  ${i.start.slice(11, 16)}-${i.end.slice(11, 16)} ${i.title} (${i.status})`).join('\n');
  return `Maintenant : ${now.replace('T', ' ')} (aujourd'hui ${today}).\nPlanning actuel\n${day(today)}\n${day(addDays(today, 1))}`;
}
class HttpError extends Error {
  status: number;
  constructor(status: number, m: string) { super(m); this.status = status; }
}
const json = (res: ServerResponse, code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let n = 0; const parts: Buffer[] = [];
  for await (const c of req) { n += (c as Buffer).length; if (n > 262144) throw new HttpError(413, 'corps trop gros'); parts.push(c as Buffer); }
  if (!n) return {};
  try { const v = JSON.parse(Buffer.concat(parts).toString('utf8')); if (typeof v !== 'object' || !v) throw 0; return v; } catch { throw new HttpError(400, 'JSON invalide'); }
}

export function makeHandler(db: DatabaseSync, nowFn = localNow, port = resolvePort()) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  return async (req: IncomingMessage, res: ServerResponse) => {
    try {
      if (!hosts.has(req.headers.host ?? '')) throw new HttpError(403, 'hôte refusé');
      const url = new URL(req.url ?? '/', `http://${req.headers.host}`), path = url.pathname, m = req.method ?? 'GET';
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('content-security-policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'");
      if (!path.startsWith('/api/')) {
        const file = normalize(join(UI, path === '/' ? 'index.html' : path));
        if (!file.startsWith(UI) || !existsSync(file) || !statSync(file).isFile()) throw new HttpError(404, 'introuvable');
        res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
        return res.end(readFileSync(file));
      }
      if (m !== 'GET') {
        const origin = req.headers.origin;
        if (req.headers['x-lifeos'] !== '1' || (origin && !hosts.has(new URL(origin).host))) throw new HttpError(403, 'requête refusée');
      }
      const now = nowFn(), today = dateOf(toMin(now)), seg = path.split('/').filter(Boolean).slice(1);
      const body = m === 'GET' || m === 'DELETE' ? {} : await readBody(req);
      const dateQ = url.searchParams.get('date') ?? undefined;
      if (dateQ && !/^\d{4}-\d{2}-\d{2}$/.test(dateQ)) throw new HttpError(400, 'date invalide');

      if (m === 'POST' && seg[0] === 'interpret') {
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text || text.length > 500) throw new HttpError(400, 'texte requis (500 caractères max)');
        const key = process.env.ANTHROPIC_API_KEY;
        if (!key) return json(res, 200, { ai: false });
        const hist: Turn[] = (Array.isArray(body.history) ? body.history : []).slice(-MAX_TURNS).map((t: unknown) => {
          const o = t as { role?: unknown; text?: unknown };
          if ((o.role !== 'user' && o.role !== 'assistant') || typeof o.text !== 'string' || o.text.length > 600) throw new HttpError(400, 'historique invalide');
          return { role: o.role, text: o.text };
        });
        try {
          const p = await proposeActions(text, planContext(db, now), key, hist);
          try { p.actions.forEach(checkAction); } catch { return json(res, 200, { ai: true, reply: 'Je n\'ai pas réussi à formuler une modification valide : reformule avec plus de détails.', actions: [] }); }
          return json(res, 200, { ai: true, reply: p.reply, actions: p.actions });
        } catch (e) { console.error('[ai]', e instanceof Error ? e.message : e); return json(res, 200, { ai: false, error: 'IA indisponible, interpréteur local utilisé.' }); }
      }
      // Everything below is synchronous: undoable routes run inside ONE transaction that also records the (single) undo point.
      const route = (): unknown => {
      if (m === 'POST' && seg[0] === 'undo') { const label = restoreLast(db); if (!label) throw new HttpError(409, 'rien à annuler'); return json(res, 200, { undone: label }); }
      if (m === 'GET' && seg[0] === 'history') return json(res, 200, history(db, dateQ ?? addDays(today, -7), url.searchParams.get('to') ?? today));
      if (m === 'GET' && seg[0] === 'done' && seg[1]) { const r = get(db, 'SELECT * FROM done WHERE id=?', Number(seg[1])); if (!r) throw new HttpError(404, 'introuvable'); return json(res, 200, r); }
      if (m === 'PATCH' && seg[0] === 'done') { updateDone(db, Number(seg[1]), body as never); return json(res, 200, { ok: true }); }
      if (m === 'GET' && seg[0] === 'health') return json(res, 200, { ok: true, now });
      if (m === 'GET' && seg[0] === 'state') return json(res, 200, state(db, dateQ, now));
      if (m === 'GET' && seg[0] === 'week') return json(res, 200, planWeek(buildInput(db, now), dateQ ?? today));
      if (m === 'POST' && seg[0] === 'declare') {
        if (typeof body.text !== 'string' || body.text.length > 300) throw new HttpError(400, 'texte requis');
        return json(res, 200, declare(db, body.text, now));
      }
      if (m === 'POST' && seg[0] === 'act') {
        const acts = body.actions;
        if (!Array.isArray(acts) || !acts.length || acts.length > 5) throw new HttpError(400, 'actions requises');
        for (const a of acts as Record<string, unknown>[]) checkAction(a);
        return json(res, 200, runActions(db, acts as never, now, typeof body.label === 'string' ? body.label.slice(0, 200) : 'action'));
      }
      if (m === 'POST' && seg[0] === 'done') return json(res, 200, { id: markDone(db, body as never, now) });
      if (m === 'DELETE' && seg[0] === 'done') { undoDone(db, Number(seg[1])); return json(res, 200, { ok: true }); }
      if (m === 'POST' && seg[0] === 'tasks' && seg[2] === 'postpone') { if (!get(db, "SELECT 1 FROM tasks WHERE id=? AND status='todo'", Number(seg[1]))) throw new HttpError(404, 'tâche introuvable'); postponeTask(db, Number(seg[1]), now); return json(res, 200, { ok: true }); }
      if (m === 'PUT' && seg[0] === 'day') {
        const { date, ...p } = body as Record<string, unknown>;
        if (!isDate(date)) throw new HttpError(400, 'date requise (AAAA-MM-JJ existante)');
        const clean = cleanDayPatch(p); // validated entirely before any write
        patchDay(db, date, clean as never); return json(res, 200, { ok: true });
      }
      if (seg[0] === 'settings') {
        if (m === 'GET') return json(res, 200, loadSettings(db));
        if (m === 'PUT') { saveSettings(db, body); const cur = loadSettings(db); setTimezone(cur.timezone); return json(res, 200, cur); }
      }
      if (seg[0] === 'biz-main') {
        if (m === 'GET') { const r = get<{ value: string }>(db, "SELECT value FROM settings WHERE key='biz_main'"); return json(res, 200, r ? JSON.parse(r.value) : {}); }
        if (m === 'PUT') {
          const o: Record<string, string> = {};
          for (const k of ['biz_id', 'next_action', 'continue_if', 'stop_if']) {
            const v = body[k];
            if (v != null && ((typeof v !== 'string' && typeof v !== 'number') || String(v).length > 1000)) throw new HttpError(400, `${k} invalide`);
            o[k] = String(v ?? '');
          }
          run(db, "INSERT INTO settings(key,value) VALUES('biz_main',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", JSON.stringify(o));
          return json(res, 200, o);
        }
      }
      if (m === 'GET' && seg[0] === 'export') { res.setHeader('content-disposition', `attachment; filename="life-os-${today}.json"`); return json(res, 200, exportAll(db)); }
      if (m === 'POST' && seg[0] === 'backup') {
        const file = backup(db, today) ?? backup(db, `${today}-${now.slice(11, 16).replace(':', '')}`);
        if (!file) throw new HttpError(409, 'une sauvegarde manuelle existe déjà pour cette minute');
        return json(res, 200, { file });
      }
      if (m === 'GET' && seg[0] === 'bilan') return json(res, 200, bilan(db, dateQ ?? today, now));
      const def = CRUD[seg[0]];
      if (def) {
        const id = seg[1] ? Number(seg[1]) : null;
        if (m === 'GET') return json(res, 200, all(db, `SELECT * FROM ${seg[0]} ORDER BY id DESC LIMIT ${Math.min(2000, Number(url.searchParams.get('limit')) || 300)}`));
        if (m === 'POST') {
          const o = clean(seg[0], body, false);
          if (seg[0] === 'tasks') o.created = now;
          if (seg[0] === 'biz') { o.created = now; o.updated = now; }
          const ks = Object.keys(o);
          const r = run(db, `INSERT INTO ${seg[0]}(${ks.join(',')}) VALUES(${ks.map(() => '?').join(',')})`, ...ks.map(k => o[k]));
          return json(res, 201, { id: Number(r.lastInsertRowid) });
        }
        if (m === 'PATCH' && id) {
          const cur = get<Record<string, string | number | null>>(db, `SELECT * FROM ${seg[0]} WHERE id=?`, id);
          if (!cur) throw new HttpError(404, 'introuvable');
          const o = clean(seg[0], body, true, cur);
          if (seg[0] === 'biz') o.updated = now;
          const ks = Object.keys(o);
          if (ks.length) run(db, `UPDATE ${seg[0]} SET ${ks.map(k => `${k}=?`).join(',')} WHERE id=?`, ...ks.map(k => o[k]), id);
          return json(res, 200, { ok: true });
        }
        if (m === 'DELETE' && id) { if (!get(db, `SELECT 1 FROM ${seg[0]} WHERE id=?`, id)) throw new HttpError(404, 'introuvable'); run(db, `DELETE FROM ${seg[0]} WHERE id=?`, id); return json(res, 200, { ok: true }); }
      }
      throw new HttpError(404, 'route inconnue');
      };
      const undoable = m !== 'GET' && UNDOABLE.has(seg[0]);
      return undoable ? withUndo(db, `${m} ${seg[0]}`, now, route) : route();
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 400;
      if (!(e instanceof HttpError) && !(e instanceof ValidationError)) console.error('[api]', e);
      json(res, status, { error: e instanceof Error ? e.message : 'erreur' });
    }
  };
}

/** Bilans : uniquement des données réellement enregistrées. */
function bilan(db: DatabaseSync, date: string, now: string) {
  const ws = addDays(date, -((new Date(date + 'T12:00Z').getUTCDay() + 6) % 7)), we = addDays(ws, 6);
  const sum = (cat: string) => get<{ n: number }>(db, 'SELECT COALESCE(SUM(minutes),0) n FROM done WHERE cat=? AND date BETWEEN ? AND ?', cat, ws, we)?.n ?? 0;
  return {
    date, week: [ws, we], now, modes: MODE_LABEL,
    done_today: all(db, 'SELECT * FROM done WHERE date=? ORDER BY start', date),
    postponed_today: all(db, "SELECT text FROM changes WHERE kind='postpone' AND substr(at,1,10)=?", date),
    sleep_today: get(db, 'SELECT * FROM sleep_log WHERE date=? ORDER BY id DESC', date) ?? null,
    week_minutes: { study: sum('study'), business: sum('business'), finance: sum('finance'), sport_sessions: get<{ n: number }>(db, "SELECT COUNT(*) n FROM done WHERE cat='sport' AND date BETWEEN ? AND ?", ws, we)?.n ?? 0 },
    sleep_week: all(db, 'SELECT date,bed,wake,quality FROM sleep_log WHERE date BETWEEN ? AND ? ORDER BY date', ws, we),
    weights: all(db, 'SELECT date,kg FROM weights ORDER BY date DESC LIMIT 12'),
    finance_week: all(db, 'SELECT * FROM finance WHERE date BETWEEN ? AND ? ORDER BY date', ws, we),
    saved: all(db, 'SELECT * FROM checkins WHERE date BETWEEN ? AND ? ORDER BY id DESC', ws, we),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.umask(0o077);
  const demo = process.env.LIFEOS_DEMO === '1';
  const port = resolvePort();
  const clash = demo ? demoPathProblem(dataDir()) : null;
  if (clash) { console.error(`[life-os] ${clash}`); process.exit(2); }
  let releaseLock: () => void;
  try { mkdirSync(dataDir(), { recursive: true, mode: 0o700 }); releaseLock = acquireLock(dataDir()); }
  catch (e) { console.error(`[life-os] ${e instanceof Error ? e.message : e}`); process.exit(2); }
  process.on('exit', releaseLock);
  const db = openDb();
  try { if (prepareDatabase(db, demo, dateOf(toMin(localNow()))) === 'seeded') console.log('[life-os] demo data (synthetic) loaded'); }
  catch (e) { console.error(`[life-os] ${e instanceof Error ? e.message : e}`); process.exit(2); }
  setTimezone(loadSettings(db).timezone);
  setActionHandler((_a, ctx) => snooze(db, ctx, localNow));
  const server = createServer(makeHandler(db, localNow, port));
  server.listen(port, '127.0.0.1', () => console.log(`[life-os] http://127.0.0.1:${port} (data: ${dataDir()})`));
  const stop = startScheduler(db, localNow, notifySend);
  const doBackup = () => { try { const f = backup(db, dateOf(toMin(localNow()))); if (f) console.log(`[backup] ${f}`); } catch (e) { console.error('[backup]', e); } };
  doBackup();
  const bt = setInterval(doBackup, 6 * 3600_000);
  const quit = () => { stop(); clearInterval(bt); server.close(); try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close(); } catch { /* déjà fermée */ } process.exit(0); };
  process.on('SIGTERM', quit); process.on('SIGINT', quit);
}
