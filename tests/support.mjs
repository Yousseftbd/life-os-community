// Shared by the browser tests: a clear error when the browser is missing, cleanup that always runs, and a reliable overflow probe.
import { spawnSync } from 'node:child_process';

/** Returns the browser binary (CHROMIUM_BIN or "chromium"); exits with a readable message (code 2) if it cannot run. */
export function requireBrowser() {
  const bin = process.env.CHROMIUM_BIN ?? 'chromium';
  const r = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 15000 });
  if (r.error || r.status !== 0) {
    console.error(`Browser tests need Chromium/Chrome, but "${bin}" could not be run${r.error ? ` (${r.error.code ?? r.error.message})` : ''}.\n` +
      'Install Chromium or point CHROMIUM_BIN at a Chrome/Chromium binary, e.g.  CHROMIUM_BIN=google-chrome npm run test:e2e');
    process.exit(2);
  }
  return bin;
}

/** Runs `fn` (synchronously) once when the process ends for ANY reason: normal exit, Ctrl+C, crash during setup. */
export function cleanupAlways(fn) {
  let done = false;
  const once = () => { if (done) return; done = true; try { fn(); } catch { /* best effort */ } };
  process.on('exit', once);
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { once(); process.exit(130); });
  process.on('uncaughtException', e => { console.error(e); once(); process.exit(1); });
  process.on('unhandledRejection', e => { console.error(e); once(); process.exit(1); });
}

/** Browser-side expression: elements sticking out of the viewport that are NOT inside a deliberately scrollable container, plus the page's own scroll width. */
export const OVERFLOW_PROBE = `(() => {
  const vw = document.documentElement.clientWidth, bad = [];
  const scrolls = el => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return true; } return false; };
  for (const el of document.body.querySelectorAll('*')) {
    const r = el.getBoundingClientRect(); if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
    if (r.right > vw + 1 && !scrolls(el)) bad.push(el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''));
  }
  return { page: document.documentElement.scrollWidth - vw, bad: bad.slice(0, 5), count: bad.length };
})()`;
