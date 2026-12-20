// Notifications : déduplication persistante, rappels manqués regroupés (reprise après veille / redémarrage).
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { addDays, dateOf, toMin } from '../engine/time.ts';
import { planDay } from '../engine/plan.ts';
import type { PItem } from '../engine/types.ts';
import { all, run } from './db.ts';
import { buildInput, ensurePlanSnapshot } from './service.ts';
import { tr } from '../../ui/i18n.js';

let lang: 'en' | 'fr' = 'fr'; // langue des notifications natives, mise à jour à chaque tick depuis les réglages

export interface Ctx { key: string; title: string }
export type Sender = (title: string, body: string, urgent: boolean, ctx?: Ctx) => Promise<boolean>;
export const SNOOZE_MIN = 10;
let onAction: (action: string, ctx: Ctx) => void = () => {};
export const setActionHandler = (f: typeof onAction): void => { onAction = f; };
const CLI = join(dirname(fileURLToPath(import.meta.url)), '../../bin/life-os');
export const FRESH_MIN = 3;       // au-delà, un rappel est « manqué » et regroupé en un seul message
export const MISSED_MAX_MIN = 90; // au-delà, on ne rappelle plus rien

/** Notification native avec actions « Ouvrir » et « Reporter » (si le démon les supporte, sinon elles sont ignorées). */
let noNotifier = false; // notify-send absent : on le dit une fois, puis on cesse d'essayer
export const notifySend: Sender = (title, body, urgent, ctx) => new Promise(res => {
  if (noNotifier) return res(true);
  const args = ['-a', 'Life OS', '-u', urgent ? 'critical' : 'normal', '-i', 'appointment-soon'];
  if (ctx) args.push('-A', `open=${tr('Ouvrir', lang)}`, '-A', `snooze=${tr('Reporter', lang)} ${SNOOZE_MIN} min`, '-w', '-t', '30000');
  args.push(tr(title, lang), tr(body, lang));
  const child = spawn('notify-send', args, { stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '', settled = false;
  const fin = (v: boolean) => { if (!settled) { settled = true; res(v); } };
  child.stdout.on('data', d => { out += d; });
  child.on('error', e => {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') { noNotifier = true; console.error('[notify] notify-send introuvable : notifications natives désactivées (installe libnotify).'); fin(true); return; }
    console.error(`[notify] notify-send a échoué: ${e.message}`); fin(false);
  });
  child.on('exit', code => {
    if (code !== 0) console.error(`[notify] notify-send code ${code}`);
    const a = out.trim();
    if (ctx && a === 'open') spawn(CLI, ['open'], { detached: true, stdio: 'ignore' }).unref();
    else if (ctx && a === 'snooze') onAction(a, ctx);
    fin(code === 0);
  });
  setTimeout(() => fin(true), 600); // livrée : le processus reste vivant tant que la notification est affichée
});

const lead = (i: PItem, s: { notify_lead_min: number; notify_transit_lead_min: number }) =>
  i.cat === 'transit' ? s.notify_transit_lead_min : i.key.includes(':wake') ? 0 : s.notify_lead_min;
const claim = (db: DatabaseSync, key: string, now: string) => Number(run(db, 'INSERT OR IGNORE INTO notified(key,at) VALUES(?,?)', key, now).changes) === 1;
const release = (db: DatabaseSync, key: string) => run(db, 'DELETE FROM notified WHERE key=?', key);

/** Un passage du planificateur. Retourne les titres envoyés (utile aux tests). */
export async function tick(db: DatabaseSync, now: string, send: Sender): Promise<string[]> {
  const inp = buildInput(db, now);
  if (!inp.settings.notify_enabled) return [];
  lang = inp.settings.lang;
  const today = dateOf(toMin(now)), nowM = toMin(now), sent: string[] = [];
  const plan = planDay(inp, today);
  ensurePlanSnapshot(db, plan);
  const due = plan.items
    .filter(i => i.status !== 'done' && !i.overlay && (i.notify || (inp.settings.notify_all && i.cat !== 'sleep' && i.cat !== 'meal')))
    .map(i => ({ i, trig: toMin(i.start) - lead(i, inp.settings) }))
    .filter(({ i, trig }) => trig <= nowM && nowM < toMin(i.end) && nowM - trig <= MISSED_MAX_MIN)
    .sort((a, b) => a.trig - b.trig);
  const fresh = due.filter(x => nowM - x.trig <= FRESH_MIN), missed = due.filter(x => nowM - x.trig > FRESH_MIN);
  const k = (i: PItem) => `${i.key}@${i.start}`;
  for (const { i } of fresh) {
    if (!claim(db, k(i), now)) continue;
    const mins = Math.max(0, toMin(i.start) - nowM);
    const ok = await send(i.title, mins > 0 ? `Dans ${mins} min (${i.start.slice(11)})` : `Maintenant (${i.start.slice(11)})`, i.cat === 'transit' || i.cat === 'work', { key: k(i), title: i.title });
    if (ok) sent.push(i.title); else release(db, k(i));
  }
  const claimed = missed.filter(({ i }) => claim(db, k(i), now));
  if (claimed.length) {
    const ok = await send(`Rappels manqués (${claimed.length})`, claimed.map(({ i }) => `${i.start.slice(11)} ${i.title}`).join('\n'), false);
    if (ok) sent.push(`missed:${claimed.length}`); else claimed.forEach(({ i }) => release(db, k(i)));
  }
  for (const r of all<{ key: string; until: string; title: string }>(db, 'SELECT * FROM snoozes WHERE until<=?', now)) {
    run(db, 'DELETE FROM snoozes WHERE key=?', r.key);
    if (await send(`Rappel : ${r.title}`, 'Reporté', false, { key: r.key, title: r.title })) sent.push(`snooze:${r.title}`);
  }
  run(db, 'DELETE FROM notified WHERE at<?', `${addDays(today, -7)}T00:00`);
  return sent;
}

/** Boucle : détecte la reprise après veille (saut d'horloge) ; la logique « manqué » fait le reste. */
export function startScheduler(db: DatabaseSync, nowFn: () => string, send: Sender, everyMs = 15000) {
  let last = Date.now(), busy = false;
  const t = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const gap = Date.now() - last; last = Date.now();
      if (gap > everyMs * 4) console.log(`[sched] reprise détectée (${Math.round(gap / 1000)} s d'écart)`);
      await tick(db, nowFn(), send);
    } catch (e) { console.error('[sched]', e); } finally { busy = false; }
  }, everyMs);
  return () => clearInterval(t);
}
/** Programme un nouveau rappel dans SNOOZE_MIN minutes (appelé quand l'utilisateur choisit « Reporter »). */
export function snooze(db: DatabaseSync, ctx: Ctx, nowFn: () => string): void {
  const until = new Date(Date.parse(`${nowFn()}:00Z`) + SNOOZE_MIN * 60000).toISOString().slice(0, 16);
  run(db, 'INSERT OR REPLACE INTO snoozes(key,until,title) VALUES(?,?,?)', ctx.key, until, ctx.title);
}
export const countNotified = (db: DatabaseSync) => all(db, 'SELECT key FROM notified').length;
