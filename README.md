# Presence

A local-only class attendance tracker. Build your timetable, mark each session as attended, missed, or cancelled, and keep the whole thing in your browser.

No accounts, no backend, no API keys, no data leaves the device.

## Features

- Weekly or rotating-cycle schedules
- Add classes manually with room and teacher details
- Per-day attendance: attended, missed, cancelled
- Mark-all present/absent shortcuts
- Day navigation with a pinned week strip (starting on today) and a daily
  attendance percentage; cancelled classes are excluded from that percentage
- Courses tab with per-course totals, a minimum attendance percentage, and how
  many classes to attend or that can still be missed to reach it; the same
  requirement is shown on each class card while you mark it on the Today tab
- Bottom tab bar to switch between Today and Courses on a phone
- A global course minimum in Settings, overridable per course in the schedule
  editor with a slider
- Export and import JSON backups
- Light/dark mode
- Data survives refreshes via `localStorage`
- Installs to a phone home screen and works with the network off

## Data and privacy

Everything is stored under the `presence.data.v1` key in the browser's
`localStorage`, as schema version 2. That means:

- Data is per-browser and per-device.
- There is no sync between devices.
- Clearing site data, using a different browser, or using private browsing
  will not carry your data over.
- Multiple people on the same browser profile share the same data.

Records written under schema version 1 are migrated automatically the first
time they are read; nothing is lost and no action is required.

## Settings

The gear icon in the header opens **Settings**.

**Default status** decides what a class you have not marked yet counts as in the
daily percentage:

- **Absent** (the default) — it counts against you until you mark it.
- **Present** — you are assumed to have attended unless you say otherwise.
- **Ignore** — left out of the count until it is marked.

Cancelled classes are never counted, whichever option is chosen.

**Course minimum** is the attendance percentage every course is held to. The
**Courses** tab uses it for any course without a minimum of its own; there, each
course shows its percentage against that line, says how many more classes to
attend or how many can still be missed, and has −/+ buttons to override the
minimum. The same minimum can be set with a slider while adding or editing a
class in the schedule editor.

These settings are stored on this device and are not part of a backup.

## Backups

**Export backup** downloads the full state as `presence-YYYY-MM-DD.json`.
**Import backup** validates the file, then offers **Merge** (keeps the newest
version of each record, matched by id and date) or **Replace** (overwrites
everything).

A backup is the only recovery path. There is no account system, so a lost
backup is a lost record.

## Install on a phone

Open the deployed site in Chrome on Android or Safari on iOS and choose
**Add to Home screen**. It launches full screen, keeps its own icon, and works
without a connection once it has loaded once.

The offline copy is a service worker (`public/sw.js`). It caches the app shell
and the current bundle on first visit, serves them when the network is gone, and
asks you to reload when a new version is waiting. The manifest
(`public/manifest.webmanifest`) and the icons in `public/icons/` control the
name, colours and home-screen icon.

To try it locally, install from a production build rather than `npm run dev` -
the worker is disabled in development. This project builds with the Vercel
preset (`.vercel/output`), which `npm run preview` cannot serve, so check offline
behaviour against a deployed build.

## Getting started

Requires a recent Node.js LTS (22+) and npm.

```bash
npm install
npm run dev
```

Open the URL printed by Vite.

## Scripts

| Command           | What it does                 |
| ----------------- | ---------------------------- |
| `npm run dev`     | Start the development server |
| `npm run build`   | Build for production         |
| `npm run preview` | Preview the production build |
| `npm run lint`    | Run ESLint                   |
| `npm run format`  | Format with Prettier         |

No environment variables and no database are needed.

## Deployment

`npm run build` writes a Nitro build to `.output/`. The preset is detected from
the host environment at build time: on Vercel it writes a Build Output API
bundle to `.vercel/output/` automatically, and no `vercel.json` is required.
Set `NITRO_PRESET` to target a host explicitly.

Use Node.js 22.x or 24.x. Vite 8 requires at least 20.19, or 22.12 and above.

Because this app keeps no server-side data, a static/SPA export is also possible
if you configure one; the default build still includes a small SSR entry.

## Roadmap

The web app is finished. The only remaining work is packaging it as an Android
APK with Capacitor, which is documented step by step in
[`docs/mobile-plan.md`](docs/mobile-plan.md) — including the one blocker (the
build emits no static `index.html` yet) and the WebView issues to fix.

There is no account system and none is planned: data stays on the device, and
JSON exports are the way to move it or back it up.

## Tech stack

- TanStack Start, TanStack Router, TanStack Query
- React 19
- Tailwind CSS 4
- Framer Motion
- Sonner
- Local storage data layer (`src/lib/local-store.ts`)
