# Presence

A local-only class attendance tracker. Build your timetable, mark each session as attended, missed, or cancelled, and keep the whole thing in your browser.

No accounts, no backend, no API keys, no data leaves the device.

## Features

- Weekly or rotating-cycle schedules
- Add classes manually with room and teacher details
- Per-day attendance: attended, missed, cancelled
- Mark-all present/absent shortcuts
- Day navigation with a daily attendance percentage
- Export and import JSON backups
- Light/dark mode
- Data survives refreshes via `localStorage`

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

## Backups

The database icon in the header opens **Backup and restore**:

- **Export backup** downloads the full state as `presence-YYYY-MM-DD.json`.
- **Import backup** validates the file, then offers **Merge** (keeps the newest
  version of each record, matched by id and date) or **Replace** (overwrites
  everything).

A backup is the only recovery path. There is no account system, so a lost
backup is a lost record.

## Getting started

Requires a recent Node.js LTS (22+) and npm.

```bash
npm install
npm run dev
```

Open the URL printed by Vite.

## Scripts

| Command            | What it does                             |
| ------------------ | ---------------------------------------- |
| `npm run dev`      | Start the development server             |
| `npm run build`    | Build for production                     |
| `npm run preview`  | Preview the production build             |
| `npm run lint`     | Run ESLint                               |
| `npm run format`   | Format with Prettier                     |
| `npm run db:apply` | Create the sync tables in `DATABASE_URL` |

No environment variables are required by the app today. `.env.example` lists the
one cross-device sync would add; leave it empty until that ships.

## Deployment

`npm run build` writes a Nitro build to `.output/`. The preset is detected from
the host environment at build time: on Vercel it writes a Build Output API
bundle to `.vercel/output/` automatically, and no `vercel.json` is required.
Set `NITRO_PRESET` to target a host explicitly.

Use Node.js 22.x or 24.x. Vite 8 requires at least 20.19, or 22.12 and above.

Because this app has no server-side data, a static/SPA export is also possible
if you configure one; the default build still includes a small SSR entry.

## Roadmap

**Mobile.** A PWA comes first (installable, works offline, no Android toolchain),
then a Capacitor wrapper for a real APK. The full task list, including the one
blocker — the build currently emits no `index.html` — is in
[`docs/mobile-plan.md`](docs/mobile-plan.md).

**Sync.** Optional cross-device sync is designed but not implemented. It is
end-to-end encrypted, uses a username and password only, and collects no email
address, so there is no password recovery — exports are the backup path.

| Document                                       | Contents                                          |
| ---------------------------------------------- | ------------------------------------------------- |
| [`docs/sync-spec.md`](docs/sync-spec.md)       | Threat model, key hierarchy, schema, merge policy |
| [`docs/api-contract.md`](docs/api-contract.md) | Endpoint shapes, status codes, rate limits        |
| [`docs/mobile-plan.md`](docs/mobile-plan.md)   | PWA then Capacitor, with acceptance criteria      |
| [`db/schema.sql`](db/schema.sql)               | Postgres tables, ready to apply                   |
| [`.env.example`](.env.example)                 | The one environment variable sync would need      |

Phase 0 (schema v2 plus export/import) has shipped. Phase 1 (auth and vault
endpoints) is written but parked in [`attic/sync-server/`](attic/sync-server/) —
it is not built or deployed. The app itself still needs no database and no
environment variables.

## Tech stack

- TanStack Start, TanStack Router, TanStack Query
- React 19
- Tailwind CSS 4
- Framer Motion
- Sonner
- Local storage data layer (`src/lib/local-store.ts`)
