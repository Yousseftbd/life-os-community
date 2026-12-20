// Input validation shared by the API routes. Everything here is deliberately strict about *shape* (real calendar dates,
// real clock times, known keys and enums) and only loosely bounded about *size* (limits are sanity bounds, not opinions).
import { MODE_LABEL } from '../engine/types.ts';

export class ValidationError extends Error {}
const bad = (m: string): never => { throw new ValidationError(m); };

export const isHM = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
/** A date that exists in the calendar (2026-02-30 and 2026-99-99 are rejected). */
export const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export const isDT = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) && isDate(s.slice(0, 10)) && isHM(s.slice(11));
export const dtMin = (s: string): number => Date.parse(`${s}:00Z`) / 60000;
export const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
export const isNum = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
export const isJsonObject = (s: unknown): boolean => { if (typeof s !== 'string') return false; try { const v = JSON.parse(s); return typeof v === 'object' && v !== null && !Array.isArray(v); } catch { return false; } };

export const MODES = Object.keys(MODE_LABEL);
type Kind = 'hm' | 'mode' | 'bool' | 'delay';
const DAY_KEYS: Record<string, Kind> = { school_end: 'hm', bed: 'hm', wake: 'hm', mode: 'mode', car: 'bool', no_school: 'bool', fatigue: 'bool', bad_sleep: 'bool', delay_out: 'delay', delay_back: 'delay' };

/**
 * Validates a day_state patch BEFORE anything is written. Unknown keys are rejected; `null` means "clear this key".
 * Returns the cleaned patch (null kept as null); throws ValidationError, so a single bad field leaves the database untouched.
 */
export function cleanDayPatch(p: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) {
    const kind = DAY_KEYS[k];
    if (!kind) return bad(`propriété inconnue : ${k}`);
    if (v === null) { out[k] = null; continue; }
    if (kind === 'hm' && !isHM(v)) return bad(`${k} : heure HH:MM attendue`);
    if (kind === 'mode' && !MODES.includes(v as string)) return bad(`${k} : mode inconnu`);
    if (kind === 'bool' && typeof v !== 'boolean') return bad(`${k} : booléen attendu`);
    if (kind === 'delay' && !isInt(v, 0, 600)) return bad(`${k} : entier de 0 à 600 minutes attendu (retard cumulé d'une journée)`);
    out[k] = v;
  }
  return out;
}
