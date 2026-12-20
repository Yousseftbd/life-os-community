# Installation and operation

## Requirements
- Node.js ≥ 22.23 (`node --version`). No `npm install`: there are no dependencies (`package-lock.json` is empty on purpose, for `npm ci` in CI).
- Optional: `libnotify` (`notify-send`) for notifications; Chromium for the app-style window.
- Verified on Linux only (see README → Status). macOS/Windows: untested.

## Try it first (demo)
```bash
bin/life-os demo
```
Synthetic data in `~/.local/share/life-os-community-demo`, on port 47852 (`bin/life-os demo --open` also opens the window). Delete that folder any time. The demo only ever initialises an **empty** folder, never overlaps your real data folder, and refuses a folder that already holds data or settings.

## Run with your own data
```bash
bin/life-os run                     # foreground, Ctrl+C to stop
LIFEOS_PORT=48000 bin/life-os run   # another port if 47851 is taken
bin/life-os open                    # opens http://127.0.0.1:<port>
```
On first launch a setup card asks for language, time zone, wake-up, commutes, bedtime and fixed days. Everything can be changed later in Settings; "Later" keeps neutral defaults.

## Optional: start at login (Linux, systemd user service)
```bash
bin/life-os install     # writes ~/.config/systemd/user/life-os-community.service and starts it
bin/life-os status | logs 50 | restart | stop
bin/life-os uninstall   # removes the service only; data is kept
```
The unit uses the absolute path of this checkout and of the `node` found at install time; re-run `install` if either moves. Put `ANTHROPIC_API_KEY=...` in `~/.config/life-os-community/env` (`chmod 600`) to enable the AI box.
The service is stopped when you log out (no lingering is configured).

## Configuration
| Variable | Default | Meaning |
|---|---|---|
| `LIFEOS_PORT` | 47851 (demo 47852) | Port (1024–65535), always on 127.0.0.1. An explicit value always wins; `npm start` and `bin/life-os run` use 47851 |
| `LIFEOS_DATA` | `$XDG_DATA_HOME/life-os-community` | Data folder |
| `ANTHROPIC_API_KEY` | unset | Enables the AI box (sends data to Anthropic) |
| `LIFEOS_AI_MODEL` | `claude-sonnet-5-5` | Model used by the AI box |
| `CHROMIUM_BIN` | `chromium` | Browser binary for the test scripts only |

## Backup and restore
- Automatic: one snapshot per day in `<data>/backups/life-os-YYYY-MM-DD.db`, 14 kept (rotation); taken at start and every 6 h.
- Manual: `bin/life-os backup` (server running; if today's snapshot exists, a `life-os-YYYY-MM-DD-HHMM.db` file is written; the 20 newest manual ones are kept, separately from the 14 daily ones). `bin/life-os export [file.json]` writes the JSON export with mode `0600`, also over an existing file. Both commands fail with a non-zero exit code if the server refuses or is not running; nothing is written in that case.
- Restore: stop the app, then `bin/life-os restore <backup.db>`. The backup is checked on a private copy first: SQLite format, integrity, schema version (a newer version is refused, an older one is migrated) and expected tables/columns, with any `-wal` file next to it included. Only then is the current database (with its `-wal`/`-shm`) moved to `<data>/before-restore-<timestamp>/` and the new one renamed into place; on any failure your previous database is put back. Restoring the active database onto itself is refused. A `data.lock` SQLite file in the data folder (held by an open `BEGIN IMMEDIATE` transaction, shared by the server and `restore`, independent of the port) makes `restore` refuse while any server uses that folder, and stops a second server from starting on it; the kernel releases it if the process dies, even by SIGKILL; the file is never deleted. Keep the data folder on a local disk. File names with spaces or quotes are fine.

## Uninstall
```bash
bin/life-os uninstall          # if you installed the service
rm -rf ~/.local/share/life-os-community ~/.local/share/life-os-community-demo   # your data, only if you want it gone
```
Then delete the checkout. Nothing else is written outside the data folder, the optional unit file and `~/.config/life-os-community/env`.

## Tests
```bash
npm test               # 35 unit/integration tests
npm run test:smoke     # real server: demo seed, persistence, backup/restore, request guards
npm run test:e2e       # headless Chromium (CHROMIUM_BIN if needed)
```
