# Security policy

## Model
Life OS Community is a **single-user, local** application.
- The server binds to `127.0.0.1` only (not configurable). It checks the `Host` header (DNS-rebinding guard) and requires an `x-lifeos` header on every state-changing request; the UI sends a restrictive Content-Security-Policy.
- Data lives in one SQLite file (mode `0600`) in a `0700` folder. There is no account system: anyone who can run code as your user, or reach `127.0.0.1` from your machine, can read it.
- No telemetry, no third-party scripts, fonts or CDNs.
- **No authentication, by design.** One user, one machine: whoever can run code as your user can read and change everything. Do not share the account, expose the port, or put it behind a reverse proxy or tunnel.
- Every API write is validated before it touches the database (real calendar dates, clock times, enums, bounded numbers, known fields only); invalid requests get HTTP 400 and change nothing. Planning changes are transactional and create exactly one undo point.
- Restoring a backup validates it on a private copy first (SQLite format, integrity, schema version and tables) and keeps your previous database aside.
- The only outbound connection is the **optional** AI box, active only if you set `ANTHROPIC_API_KEY`. When you submit a message in it, these are sent to `api.anthropic.com` over HTTPS: the message (500 characters max); the previous turns of that AI conversation (last 6, 600 characters each); the current date/time; and the plan for today and tomorrow — per block: start and end time, title and status (sleep blocks excluded). Titles can include text you typed and the school/gym names of your profile. Settings, finance, weight, sleep logs, history and other days are never sent. Do not enable it if that is unacceptable.

Do not expose the port with a reverse proxy or tunnel: there is no authentication.

## Reporting a vulnerability
Please do **not** open a public issue. Use GitHub's "Report a vulnerability" (private security advisory) on this repository. Include steps to reproduce and the version. You can expect an acknowledgement within a few days; this is a volunteer project, so no SLA is promised.

## Supported versions
Only the latest release.
