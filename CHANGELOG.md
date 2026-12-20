# Changelog

## 1.0.0 — 2026-12-20

### Fixes after the independent audit (included in 1.0.0)
- API: `PUT /api/day` validates every field (times, modes, booleans, delays), rejects unknown keys and mutates nothing on error; `null` clears a key.
- API: all CRUD routes check real calendar dates, clock times, bounded numbers, end > start and validate PATCH on the merged row; finished activities validate their status.
- Undo: exactly one undo point per successful change, none for rejected, clarified or no-op requests; change and snapshot share one transaction (savepoints).
- Restore: validated on a private copy (format, integrity, schema, migrations), atomic swap with rollback, WAL/SHM handled, self-restore refused.
- Demo: refuses any database that holds data or settings, never overlaps the real data folder, seeds in one transaction, keeps an existing demo's changes.
- Ports: 47851 normal / 47852 demo for the launcher, `npm start` and the server; `LIFEOS_PORT` validated.
- Launcher: no value interpolated into code, HTTP status checked for backup/export, exports always `0600`, systemd unit values escaped, manual backups rotated (20).
- Data-folder lock (SQLite `BEGIN IMMEDIATE`, released by the kernel on death) shared by server and `restore` (any port, also `npm start`); settings dates must exist (`launch_date`); migration test now builds a genuine schema-v1 database.
- Tests: new regression suite, stricter horizontal-overflow probe, keyboard navigation checks, browser availability check, guaranteed cleanup; i18n coverage runs in CI.

First community release, derived from a private personal project (code only; no history, data or settings carried over).

- Neutral defaults: nothing is hard-coded about a person, school, employer, gym or schedule. First-run setup card.
- Demo mode (`life-os demo`): synthetic data in a separate folder and port.
- English and French interface (the engine's own messages are translated through a dictionary layer).
- English phrasing for the main free-text intents (24 h times).
- Optional AI box now uses only `ANTHROPIC_API_KEY` (the earlier CLI-based path was removed).
- Portable launcher `bin/life-os` (`run`, `demo`, `backup`, `restore`, optional systemd user service); default port 47851.
- Fixes: timezone setting now applies without a restart; week calendar, tables and long buttons no longer widen the page on phones (375 px); `notify-send` missing is reported once instead of every tick.
- Tests: 35 unit/integration, 9 smoke (real server, persistence, backup/restore, request guards), 41 + 9 browser E2E, i18n coverage crawl.
