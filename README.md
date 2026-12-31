# Presence — Attendance Tracker for Students

Presence is an offline attendance tracker for students to track their own
classes, not a teacher dashboard. Build a weekly or rotating timetable, mark each
session attended, missed, or cancelled, and see whether you can afford to miss a
class and still meet each course minimum. Everything stays on the device: no
account, no server, and no tracking.

## Who it's for

Presence is for students managing their own attendance. It is not a
teacher-facing system for tracking other people: there is no roster, no admin
view, and no shared records.

## Features

- Weekly and rotating-cycle class schedules
- Add classes with room and teacher details
- Per-day attendance: attended, missed, or cancelled
- Mark-all present/absent shortcuts with Undo; cancelled classes are left alone
- Pinned week strip starting on today, with attendance dots under each day and a
  daily attendance percentage; cancelled classes are excluded from the percentage
- Tapping the Today tab (even while already on Today) or the Presence logo
  returns to the real current day; calendar button jumps to any date, swipe
  left/right steps a day, and arrow keys / `T` work on desktop
- Live "Happening now / Up next" banner on Today, with Now/Next badges on cards
- Courses overview with overall attendance, on-track / at-risk / unmarked
  counts, filters, and expandable per-course timetable slots and attendance
  history
- Per-course totals, a minimum attendance percentage, and how many classes to
  attend or skip to reach it
- Safe-to-skip guidance: whether missing the next class keeps a course above its
  minimum, or how many classes can still be missed
- Course minimums on Today cards while marking attendance
- Global course minimum in Settings, overridable per course in the schedule
  editor
- Load sample timetable on the setup screen with dummy classes and attendance
  history for trying the app without typing a schedule
- JSON backup export and import
- Light and dark mode, offline indicator, and an in-app install prompt where the
  browser supports it
- Attendance data persists across refreshes via `localStorage`
- Android APK and installable PWA that work fully offline

## Data and privacy

Presence stores attendance data in the browser's `localStorage` under the
`presence.data.v1` key, using schema version 2. Data is per-browser and
per-device: there is no sync, and clearing site data or using private browsing
does not carry it over. Multiple people using the same browser profile share the
same data.

Records written under schema version 1 are migrated automatically when first
read; no action is required.

## Settings

The gear icon in the header opens **Settings**.

**Default status** decides how an unmarked class counts in the daily percentage:

- **Absent** (the default) — counts against attendance until marked.
- **Present** — assumed attended unless marked otherwise.
- **Ignore** — left out of the count until marked.

Cancelled classes are never counted, whichever option is selected.

**Course minimum** is the attendance percentage every course is held to. The
**Courses** tab uses it for courses without their own minimum, showing each
course's percentage against that line, how many classes to attend or skip, and
−/+ buttons to override the minimum. The same minimum can be set with a slider
while adding or editing a class in the schedule editor.

These settings are stored on the device and are not part of a backup.

## Backups

**Export backup** downloads the full state as `presence-YYYY-MM-DD.json`. In the
Android app, it writes the file to the app cache and opens the system share sheet
for saving to Files, Drive, or another device.

**Import backup** validates the file, then offers **Merge** (keeps the newest
version of each record, matched by id and date) or **Replace** (overwrites
everything).

Imports are treated as untrusted input: files over 2 MB are refused, records are
rebuilt field by field from known types, strings and array sizes are bounded,
unknown properties are dropped, and invalid records are skipped. A backup cannot
execute code or add arbitrary properties to the store.

A backup is the only recovery path. There is no account system, so a lost backup
is a lost record.

## Android app

The Android app is a Capacitor 6 WebView around the same bundled web build. It
requests no Android permissions and has no network code: no `INTERNET`, storage,
location, or contacts access. Cleartext traffic and Android backup are disabled,
and backups are shared only from the app-private `cache/exports` folder through a
non-exported `FileProvider`.

Build requirements: JDK 17 (`JAVA_HOME`) and an Android SDK with platform 34 and
build-tools 34.0.0 (`ANDROID_HOME` or `android/local.properties` with
`sdk.dir=...`). Android Studio is not required.

```bash
npm install            # also patches @capacitor/cli for the patched tar 8
npm run build:android  # static SPA build -> dist/client/index.html
npm run android:sync   # web build + npx cap sync android
npm run android:apk    # debug APK: android/app/build/outputs/apk/debug/app-debug.apk
```

Install on a device or emulator with
`adb install -r android/app/build/outputs/apk/release/app-release.apk`. The app
works from first launch with airplane mode on, and its data lives only in the
app's private storage.

## Web app and PWA

A production build can be installed from Chrome on Android or Safari on iOS via
**Add to Home screen**. It launches full screen with its own icon and works
without a connection after the first load.

The offline copy is a service worker (`public/sw.js`). It caches the app shell
and current bundle on first visit, serves them when the network is unavailable,
and offers a reload when a new version is waiting. The manifest
(`public/manifest.webmanifest`) and icons in `public/icons/` define the name,
colors, and home-screen icon.

The service worker is disabled in development. Production builds use the Vercel
preset (`.vercel/output`), which `npm run preview` cannot serve, so offline
behavior should be checked against a deployed build.

## Getting started

Requires a recent Node.js LTS (22+) and npm.

```bash
npm install
npm run dev
```

Open the URL printed by Vite.

## Scripts

| Command                 | What it does                                   |
| ----------------------- | ---------------------------------------------- |
| `npm run dev`           | Start the development server                   |
| `npm run build`         | Build for production (web)                     |
| `npm run preview`       | Preview the production build                   |
| `npm run build:android` | Build the static SPA shell into `dist/client`  |
| `npm run android:sync`  | Build and copy web assets into the Android app |
| `npm run android:apk`   | Build a debug APK                              |
| `npm run lint`          | Run ESLint                                     |
| `npm run format`        | Format with Prettier                           |

No environment variables and no database are needed.

## Deployment

`npm run build` writes a Nitro build to `.output/`. The preset is detected from
the host environment at build time: Vercel writes a Build Output API bundle to
`.vercel/output/` automatically, and no `vercel.json` is required. Set
`NITRO_PRESET` to target a host explicitly.

Use Node.js 22.x or 24.x. Vite 8 requires at least 20.19, or 22.12 and above.

Because the app keeps no server-side data, a static/SPA export is also possible;
the default build includes a small SSR entry.

## Tech stack

- TanStack Start, TanStack Router, TanStack Query
- React 19
- Tailwind CSS 4
- Framer Motion
- Sonner
- Capacitor 6 for the Android app
- Local storage data layer (`src/lib/local-store.ts`)
