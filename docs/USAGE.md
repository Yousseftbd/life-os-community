# Using Life OS Community

## The idea
Your day is built from **fixed blocks** (classes/work, commutes, shifts, events, pinned slots), then **sleep, meals, sport, protected leisure**, then **tasks and weekly goals** in whatever time is left. A free-time margin is kept on purpose. When something changes, you tell the app and it re-plans; it never moves fixed blocks or sleep behind your back.

## First steps
1. Complete the setup card (or open **Settings**): wake-up, departure, commutes, bedtime, sleep target, fixed days, meals, goals.
2. Add things in **Settings**: fixed events, deadlines, time-off ranges, shifts (including overnight; leave the commute empty if unknown — nothing is invented).
3. Add tasks on **Today** (title + estimated minutes). Mark them *Done* when finished.

## Today
Current/next action, last/coming night, free time, quick changes, the day's plan, weekly goal bars and "explanations" (why a block is where it is). Buttons per block: Done, Postpone, Dismiss (skip), Edit/Pin.
**Quick changes**: Tired, Slept badly, I have the car, Night shift, Transit delay, Classes end, Unexpected event, Log a real commute, Mode. Every change can be undone from the toast.

## Free text
Type e.g. "I'm tired", "classes end at 15:00", "I work tonight from 21:00 to 06:00", "train delay 20 minutes", "go to bed at 23:30", "postpone the report task" (French equivalents also work). If something is missing the app asks; if it does not understand it says so. With an API key the AI box handles more phrasing and shows a preview you must apply.

## Other pages
- **Week**: proportional calendar; click a block for details.
- **Goals**: weekly study/business/finance/sport targets; reduced (and explained) when time is short. Before the *start date* setting, goals are informational only ("calibration").
- **Business Lab**: a guided checklist (problems → people → conversations → signals → idea). It never promises revenue; ideas are scored only with proof.
- **Study**, **Fitness**, **Sleep**, **Finance**: logs and simple summaries of what *you* record. No projections, no weight target.
- **History**: planned (frozen at first opening each day) vs done, and every plan adaptation.
- **Settings**: all parameters, shifts, events, real-commute log, backup and JSON export.

## Language
The language (English/French) is chosen in the setup card and can be changed in Settings → Profile. The engine's messages are French at the source and translated by `ui/i18n.js`; text you type is shown as typed. Dates are typed DD/MM/YYYY, times in 24 h, money in euros (current limitations).
