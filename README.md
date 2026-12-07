# Household Chores & Allowance: public demo (fictional data)

> **All data in this demo is fictional.** The "Rivera household" (parent Alex, kids Sam and Jordan), every email (`@example.test`), every PIN, every dollar amount and every chore list were invented for this demo. Nothing here comes from a real family, and the demo never connects to any cloud service.

## What the app does
A small web app (installable as a phone PWA) that helps a parent run kids' chores and a weekly allowance without spreadsheets:

- Each child has a list of chores with days, a time-of-day slot (morning / evening), a "how to" and a deadline.
- Kids check things off; the parent confirms, sends back, or marks a miss.
- The app works out the week's allowance from simple rules: a weekly amount, money off per miss (with a weekly cap and a floor), an optional perfect-week bonus, and a screen-time allowance that goes up or down with the week.
- It is a **tally only**: no money moves in the app; parents pay outside it and the app records what is owed.

## Key features (all visible in this demo)
| Feature | Where to see it |
|---|---|
| Parent board with the week grid, "waiting for review" queue, per-child switcher | `/?as=guardian` (screenshots 1, 5) |
| Week tally: per-chore check marks, misses, money off, bonus, payout day | tap **Week tally** (screenshot 2) |
| Kid sign-in with a PIN (fictional PINs below) and a kid-only view; kids mark "I did it", parent confirms | `/kid/login` (screenshot 3) |
| Settings: money rules, perfect-week bonus, screen time, chores, time slots, guardians and children | `/settings?as=guardian` (screenshot 4) |
| Excuse a whole day or a date range (no misses, no alerts) | "Excuse a whole day" card on the board |
| Built-in help center, searchable | `/help?as=guardian` (screenshot 6) |
| Light/dark theme, kitchen-screen ("kiosk") view, live sync between devices, offline queue, push alerts | present in the code; the kiosk pairing, live sync and push need a real deployment and are **not** exercised in this local demo |

Screenshots are in `screenshots/` (captured from this local demo with headless Chrome; see `tools/capture.py`).

## Tech stack
- **Runtime (production design):** one Cloudflare Worker (plain JavaScript, no framework) serving a static PWA, with Cloudflare D1 (SQLite) for data and a Durable Object per household for live sync. Cloudflare Access handles guardian sign-in; kids use a salted-and-peppered PBKDF2 PIN stored only as a hash, with lockouts.
- **Code layout:** `src/core/` pure rules (weeks, deductions, bonus, screen time), `src/api/` routes and data access, `ui/` vanilla-JS front end, `content/help.json` single source of help text. The UI is bundled into the Worker with esbuild (`build.mjs`).
- **This demo:** the *same* Worker code runs locally in Node. `demo/server.mjs` is a tiny HTTP wrapper that supplies an in-memory SQLite database (Node's built-in `node:sqlite`), an in-memory key-value store, and a fake sign-in switch (`?as=guardian|sam|jordan`). The sample data is created by `demo/seed.mjs` each time the server starts. Nothing is written to disk and nothing leaves your machine.

## How it was built with Grok Bot
The app was built by a parent working with Grok Bot agents starting Oct 22, 2026 (59 commits in the private original). The working pattern: describe a need in plain language (for example "let a kid mark a chore done, but only count it after I confirm"), have the bot build it in small steps in a Git repository, review screenshots from a headless browser on a phone-sized viewport, then release one feature at a time with a written rollback for each. Help text, the setup wizard and the review flow were all written and revised in that loop. The private original also has an automated test suite and browser tests; those are **not** included in this demo copy because they are tied to the private household's data.

## Run the demo locally
Requirements: Node.js 22.5 or newer (tested on Node 24; uses built-in `node:sqlite`).

```bash
cd app
npm install          # installs esbuild only
npm run demo         # builds, then serves http://localhost:8799
```
Then open:
- Parent board: <http://localhost:8799/?as=guardian> (you are "Alex"; use the Child menu to switch between Sam and Jordan)
- Settings: <http://localhost:8799/settings?as=guardian>
- Kid sign-in: <http://localhost:8799/kid/login>: pick **Sam** and enter PIN **1111**, or **Jordan** with PIN **2222** (fake PINs; the app's normal "no repeated digits" rule is only enforced when setting a PIN, and the demo seeds its hashes directly)
- Kid view without a PIN: <http://localhost:8799/?as=sam>

The demo clock is frozen at **Wed Dec 9, 2026, 5:30 PM** so the screens always look the same. Data resets when you restart the server (it lives only in memory). To retake the screenshots: keep the server running, then `pip install playwright` and run `python3 tools/capture.py` (set `CHROME=/path/to/chrome` if Chrome is not at `/usr/bin/google-chrome`).

## Folder map
- `app/` demo copy of the app: `src/`, `ui/`, `content/`, `migrations/` (database schema), `demo/` (seed data + local server), `test/helpers/d1.js` (SQLite shim for D1)
- `screenshots/` six PNGs
- `tools/capture.py` screenshot script; `tools/captured-text/` the visible text of each captured screen (used for the privacy check)
- `PRIVACY-CHECK.md` what was scrubbed and the grep results

## Not included on purpose
Deployment scripts, the real household's data, rollback scripts, internal status notes, and anything that talks to a cloud account. This folder is a **draft for review**; nothing has been published or deployed.
