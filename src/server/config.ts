export const DEFAULT_PORT = 47851;
export const DEMO_PORT = 47852;

/** Port from LIFEOS_PORT (validated), else 47851, or 47852 in demo mode. Never the port of any other install. */
export function resolvePort(env: Record<string, string | undefined> = process.env): number {
  const raw = env.LIFEOS_PORT;
  if (raw === undefined || raw === '') return env.LIFEOS_DEMO === '1' ? DEMO_PORT : DEFAULT_PORT;
  const n = /^\d{1,5}$/.test(raw) ? Number(raw) : NaN;
  if (!(n >= 1024 && n <= 65535)) throw new Error(`LIFEOS_PORT invalide : « ${raw.slice(0, 20)} » (entier de 1024 à 65535 attendu)`);
  return n;
}
