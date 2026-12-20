# Life OS Community

**A local-first personal planning and productivity system that adapts to your real-life constraints.**

[Français](README.fr.md) · [Install](docs/INSTALL.md) · [Usage](docs/USAGE.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## The problem
Calendars and to-do apps assume a flat, predictable day. Real days have fixed commitments, commutes, uneven sleep, meals, and the energy you actually have. When something slips, a normal planner leaves you with a pile of overdue items and guilt.

## What it does
You describe your constraints once (wake-up, fixed days, commutes, sleep target, meals, leisure, weekly goals). Life OS builds a realistic week around them, **re-plans when reality changes** ("I'm tired", "my train is 20 min late", "classes end early"), and explains every decision. Everything runs on your machine, with one SQLite file.

## Features (all implemented and covered by tests unless noted)
- **Deterministic planning engine** (`planDay` / `planWeek`): fixed blocks, commutes, sleep, meals, protected leisure, tasks with a daily cap, weekly goal quotas (study, business, finance, sport). Sleep is never silently sacrificed: obligations *reduce* it and the conflict is shown. Time zone and daylight-saving aware.
- **Modes**: normal, lightened, recovery, deadline crunch, free day, night work.
- **Quick changes and free text**: tired, slept badly, car available, commute delay, classes ended, unexpected event, shifts (including overnight), bedtime. A local interpreter understands simple French and English phrases (24 h times) and asks a clarifying question rather than guessing.
- **Pins, skip, postpone, undo** (last 30 changes), frozen "planned vs done" history.
- **Learning commutes**: after 3 logged trips per direction, the median of the last 5 replaces the configured duration.
- **Pages**: Today, Week (calendar), Goals, Business Lab (a discovery checklist: problems → people → conversations → signals → idea), Study (tracks, sessions), Fitness (sessions, weight log — no target imposed), Sleep (planned vs real, gradual bedtime), Finance (income/expense/debt/saving log, recurring items, errands), History, Settings.
- **Native notifications** on Linux (`notify-send`), de-duplicated, grouped after suspend, with Open / Postpone actions.
- **Backups**: daily SQLite snapshot (14 kept), manual backups (20 kept), JSON export, validated restore command.
- **Demo mode** with clearly synthetic data, in a separate folder and port.
- **English and French** interface. Optional **AI box** (off unless you provide an API key).

Not implemented: accounts, sync, mobile app, cloud, multi-user, calendar import/export, notifications outside Linux.

## Quick start
Requirements: **Node.js ≥ 22.23** (no `npm install` needed: zero dependencies). Optional: `libnotify` (notifications), Chromium (opens the UI as an app window; otherwise your default browser is used).

```bash
git clone <this repository> life-os-community && cd life-os-community
bin/life-os demo          # synthetic data, http://127.0.0.1:47852 (Ctrl+C to stop)
bin/life-os demo --open   # same, and opens the window
bin/life-os run           # your own data, http://127.0.0.1:47851
bin/life-os open          # in another terminal: open the UI
```
Details, service installation, backup and uninstall: [docs/INSTALL.md](docs/INSTALL.md).

## Architecture
```
src/engine/   pure planning logic (no I/O): plan.ts, time.ts, interpret.ts, types.ts, tests
src/server/   node:http API on 127.0.0.1, SQLite (node:sqlite, migrations via user_version), notifications, optional AI, demo seed
ui/           vanilla ES modules served as static files; i18n.js = English layer
bin/life-os   launcher (run, demo, backup, restore, optional systemd user service)
tests/        smoke (real server), browser E2E, i18n coverage crawl
```
No framework, no bundler, no runtime dependency. TypeScript runs natively through Node's type stripping.

## Privacy
- Data stays in `~/.local/share/life-os-community` (SQLite, `0600`; folder `0700`). No telemetry, no external requests, no third-party assets.
- **Single-user, local model, no authentication.** The server listens on `127.0.0.1` only and has no login: anything running as your user on this machine can read and change your data. Do not expose the port (no reverse proxy, no tunnel, no shared machine account).
- The only network feature is the optional AI box (`ANTHROPIC_API_KEY`) sends, **only when you submit a message in it**, to `api.anthropic.com` over HTTPS: (1) the message you typed (500 characters max); (2) the previous turns of that AI conversation (last 6 turns, 600 characters each) so it can follow up; (3) the current date and time and your plan for **today and tomorrow** — for each block its start and end time, its title and its status (planned/done/skipped), sleep blocks excluded. Block titles can contain text you typed (task and event titles) and the school/gym names from your profile. Nothing else is sent: no settings, finance, weight, sleep, history or other days; your API key only authenticates the request. Unset the variable and nothing is ever sent.
- Interface translation is applied in the browser; free text you type is stored as typed.

## Backup
```bash
bin/life-os backup                 # snapshot now (server running)
bin/life-os export [file.json]     # readable export
bin/life-os restore FILE.db        # app stopped; validated first (format, integrity, schema), current DB moved aside, never deleted
```
Automatic daily snapshots are in `<data>/backups/`.

## Contributing
See [CONTRIBUTING.md](CONTRIBUTING.md). Please never include personal data, even in tests.

## Status and tested platforms
Verified: Linux (Arch-based), Node 22.23.5 / 26.8.2 / 26.13.1 / 26.14.0, Chromium. Not verified: macOS, Windows, other browsers, Node 24 — the code does not depend on anything platform-specific except `notify-send` and the optional systemd service, but nothing is promised there.

## License
MIT — see [LICENSE](LICENSE).
