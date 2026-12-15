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
- Native Android APK (Capacitor) with everything bundled inside the app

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

**Export backup** downloads the full state as `presence-YYYY-MM-DD.json`. In the
Android app it writes the file to the app cache and opens the system share sheet
so you can save it to Files, Drive, or send it to another device.

**Import backup** validates the file, then offers **Merge** (keeps the newest
version of each record, matched by id and date) or **Replace** (overwrites
everything).

Imports are treated as untrusted input: files over 2 MB are refused, records
are rebuilt field by field from known types, strings and array sizes are
bounded, unknown properties are dropped, and invalid records are skipped.
Nothing in a backup can execute code or add arbitrary properties to the store.

A backup is the only recovery path. There is no account system, so a lost
backup is a lost record.

## Android app

The Android app is a Capacitor 6 WebView around the same bundled web build. It
has no network code and **zero Android permissions** — no `INTERNET`, storage,
location or contacts access. Cleartext traffic is disabled, Android backup is
disabled (`allowBackup="false"`), and backups are shared only from the
app-private `cache/exports` folder through a non-exported `FileProvider`.

Prerequisites: JDK 17 (`JAVA_HOME`), Android SDK with platform 34 and
build-tools 34.0.0 (`ANDROID_HOME` or `android/local.properties` with
`sdk.dir=...`). No Android Studio is required.

```bash
npm install            # also patches @capacitor/cli for the patched tar 8
npm run build:android  # static SPA build -> dist/client/index.html
npm run android:sync   # web build + npx cap sync android
npm run android:apk    # debug APK: android/app/build/outputs/apk/debug/app-debug.apk
```

A signed release APK is built from `android/` with `gradlew.bat assembleRelease`
once `android/keystore.properties` exists (git-ignored, never commit it):

```properties
storeFile=C:/path/to/presence-release.keystore
storePassword=...
keyAlias=presence
keyPassword=...
```

Without that file the release variant is unsigned. Keep the keystore and its
password backed up somewhere safe; Android requires the same key to install
updates over an existing install.

Install on a device or emulator with
`adb install -r android/app/build/outputs/apk/release/app-release.apk`. The app
works from first launch with airplane mode on, and its data lives only inside
the app's private storage.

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
the host environment at build time: on Vercel it writes a Build Output API
bundle to `.vercel/output/` automatically, and no `vercel.json` is required.
Set `NITRO_PRESET` to target a host explicitly.

Use Node.js 22.x or 24.x. Vite 8 requires at least 20.19, or 22.12 and above.

Because this app keeps no server-side data, a static/SPA export is also possible
if you configure one; the default build still includes a small SSR entry.

## Roadmap

The web app and Android APK are both finished. There is no account system and
none is planned: data stays on the device, and JSON exports are the way to move
it or back it up.

## Tech stack

- TanStack Start, TanStack Router, TanStack Query
- React 19
- Tailwind CSS 4
- Framer Motion
- Sonner
- Local storage data layer (`src/lib/local-store.ts`)
