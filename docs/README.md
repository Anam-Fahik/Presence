# Documentation

Design documents for work that is planned but not yet implemented. Nothing here
is required to run the app.

| Document                               | Status  | Contents                                                                      |
| -------------------------------------- | ------- | ----------------------------------------------------------------------------- |
| [`sync-spec.md`](./sync-spec.md)       | Design  | Goal, threat model, key hierarchy, database schema, merge policy, phased plan |
| [`api-contract.md`](./api-contract.md) | Design  | Endpoint contracts, status codes, rate limits, validation rules               |
| [`mobile-plan.md`](./mobile-plan.md)   | Planned | PWA then Capacitor: tasks, blockers, acceptance criteria                      |

Related files:

- [`../db/schema.sql`](../db/schema.sql) — the Postgres schema from the spec, applied with `npm run db:apply`
- [`../.env.example`](../.env.example) — the single variable sync will need
- [`../attic/sync-server/`](../attic/sync-server/README.md) — the parked API, not built or deployed

## Shipped so far

- **Phase 0** — `local-store` schema v2 (`updated_at` timestamps, deletion
  tombstones) plus JSON backup export/import. See the main README.
- **Key hierarchy** — `src/lib/crypto.ts` implements the two-derivation scheme:
  `authKey` for the server, `KEK` for wrapping the data key.

## Not implemented

- Auth endpoints, sessions and rate limiting — written, parked in
  [`../attic/sync-server/`](../attic/sync-server/README.md)
- Vault push/pull and conflict merge on the client
- Sign-in UI
- PWA manifest, icons and service worker — see [`mobile-plan.md`](./mobile-plan.md)
- Capacitor wrapper and Android release — same document, later phase
