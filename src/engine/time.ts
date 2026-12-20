// Temps réel en minutes UTC ; dates/heures "murales" converties via le fuseau configuré (UTC par défaut ; le serveur applique le réglage timezone),
// donc les changements d'heure sont corrects (une nuit peut durer 23 h ou 25 h).
export type Min = number;
export const DAY = 1440;
let TZ = 'UTC';
let FMT: Intl.DateTimeFormat | null = null;
export function setTimezone(tz: string): void {
  if (tz === TZ && FMT) return;
  new Intl.DateTimeFormat('en-US', { timeZone: tz }); // lève si le fuseau est inconnu
  TZ = tz; FMT = null;
}
export const getTimezone = (): string => TZ;
const fmt = (): Intl.DateTimeFormat => (FMT ??= new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));

/** Décalage (minutes) du fuseau par rapport à UTC à l'instant utcMin. */
function offsetMin(utcMin: Min): number {
  const p: Record<string, number> = {};
  for (const x of fmt().formatToParts(new Date(utcMin * 60000))) if (x.type !== 'literal') p[x.type] = +x.value;
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 60000 - utcMin;
}
/** 'AAAA-MM-JJ' ou 'AAAA-MM-JJTHH:mm' (heure murale) → minutes UTC. */
export function toMin(s: string): Min {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(s);
  if (!m) throw new Error(`date invalide: ${s}`);
  const naive = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0)) / 60000;
  const o1 = offsetMin(naive), u = naive - o1, o2 = offsetMin(u);
  return o1 === o2 ? u : naive - o2;
}
/** Minutes UTC → 'AAAA-MM-JJTHH:mm' heure murale. */
export function iso(m: Min): string {
  const p: Record<string, string> = {};
  for (const x of fmt().formatToParts(new Date(m * 60000))) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
export const dateOf = (m: Min): string => iso(m).slice(0, 10);
export const hm = (m: Min): string => iso(m).slice(11);
export const nowIso = (): string => iso(Math.floor(Date.now() / 60000));
const dayMs = (d: string): number => { const [y, mo, da] = d.split('-').map(Number); return Date.UTC(y, mo - 1, da); };
export const addDays = (d: string, n: number): string => new Date(dayMs(d) + n * 864e5).toISOString().slice(0, 10);
export const dayDiff = (a: string, b: string): number => Math.round((dayMs(b) - dayMs(a)) / 864e5);
/** 0 = lundi … 6 = dimanche */
export const dow = (d: string): number => (new Date(dayMs(d)).getUTCDay() + 6) % 7;
export const weekStart = (d: string): string => addDays(d, -dow(d));
/** 'HH:MM' → minutes depuis minuit (mural). */
export function hhmm(s: string): Min {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m || +m[1] > 24 || +m[2] > 59) throw new Error(`heure invalide: ${s}`);
  return +m[1] * 60 + +m[2];
}
/** Minutes murales depuis minuit du jour `date` (peut dépasser 1440) → minutes UTC. */
export const atMin = (date: string, wall: number): Min => {
  const d = addDays(date, Math.floor(wall / DAY)), r = ((wall % DAY) + DAY) % DAY;
  return toMin(`${d}T${String(Math.floor(r / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`);
};
export const at = (date: string, t: string): Min => atMin(date, hhmm(t));
export const dayStart = (d: string): Min => toMin(d);
export const dayEnd = (d: string): Min => toMin(addDays(d, 1));
export const ceilTo = (m: Min, step = 5): Min => Math.ceil(m / step) * step;
export const roundTo = (m: number, step = 5): number => Math.round(m / step) * step;
export const fmtDur = (min: number): string => {
  const h = Math.floor(min / 60), r = Math.round(min % 60);
  return h ? `${h} h${r ? String(r).padStart(2, '0') : ''}` : `${r} min`;
};
export type Iv = [Min, Min];
/** Retire [s,e) d'une liste d'intervalles disjoints triés. */
export function subtract(ivs: Iv[], [s, e]: Iv): Iv[] {
  const out: Iv[] = [];
  for (const [a, b] of ivs) {
    if (e <= a || s >= b) { out.push([a, b]); continue; }
    if (s > a) out.push([a, s]);
    if (e < b) out.push([e, b]);
  }
  return out;
}
export const total = (ivs: Iv[]): number => ivs.reduce((n, [a, b]) => n + (b - a), 0);
