# Roadmap

Ideas, not promises. Open an issue to discuss before starting on one.

- Replace the dictionary-based English layer by real message catalogues in the engine, and add more languages.
- Locale-aware date entry (today dates are typed DD/MM/YYYY) and a currency setting (euro only for now).
- Notification backends beyond `notify-send` (macOS, Windows); today only Linux with libnotify is supported.
- Optional access from a phone (needs a design for authentication first; the server only listens on 127.0.0.1 today).
- English phrasing beyond the main intents in the local free-text interpreter; 12-hour (am/pm) times.
- Installer/packaging (no build step exists today: you run the repository directly).
