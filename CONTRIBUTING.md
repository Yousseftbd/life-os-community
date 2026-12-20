# Contributing

Thanks for helping. This project has **zero runtime dependencies** and no build step; please keep it that way unless there is a strong reason.

## Setup
```bash
git clone <your fork> && cd life-os-community
node --version        # >= 22.23 (tested: 22.23, 26.8, 26.13, 26.14)
bin/life-os demo      # http://127.0.0.1:47852 with synthetic data
```

## Before you open a pull request
```bash
npm test              # unit + integration (node:test)
npm run test:smoke    # real server, persistence, backup/restore, request guards
npm run test:e2e      # needs Chromium (set CHROMIUM_BIN if it is not called `chromium`)
npm run test:i18n     # lists text still untranslated in English mode
```
- Add a test for new logic or a fixed bug. The planning engine (`src/engine`) is pure: give it a `PlanInput`, get a plan back.
- **Never commit personal data**, not even in tests: use `DEMO_SETTINGS` from `src/engine/fixtures.ts` and obviously fictional names ("Demo: …").
- User-visible text: the source language of messages is French; the English version lives in `ui/i18n.js`. Add both when you add a string.
- Commit messages: `<type>: <description>` (`feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`).
- Do not add features that are not implemented or described in the docs, and do not add telemetry.

## Reporting bugs
Use the issue templates. Never paste your database or personal schedule; a minimal synthetic reproduction is best.
