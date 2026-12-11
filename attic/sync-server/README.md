# Parked: sync server

This directory holds the server half of cross-device sync. It is **not built and
not deployed** — nothing here is imported by the app, and the files sit outside
`src/` so they are not type-checked or bundled.

Parked on request, before the endpoints were ever run. Treat the code as a draft:
it compiles in isolation but has not been exercised against the database.

## What is here

| Path | Purpose |
| --- | --- |
| `src/lib/auth.server.ts` | Argon2id hashing, sessions, cookies, rate limits, validation |
| `src/routes/api/auth/salts.ts` | `GET` — KDF salts, with decoy values for unknown usernames |
| `src/routes/api/auth/register.ts` | `POST` — create account, first session |
| `src/routes/api/auth/login.ts` | `POST` — verify auth key, return wrapped data key |
| `src/routes/api/auth/logout.ts` | `POST` — end the session |
| `src/routes/api/auth/session.ts` | `GET` — who is signed in |
| `src/routes/api/vault.ts` | `GET` / `PUT` — encrypted document with version conflicts |
| `src/routes/api/account.ts` | `DELETE` — remove account, requires the auth key again |

Contracts are in [`../../docs/api-contract.md`](../../docs/api-contract.md); the
tables are already created by `db/schema.sql`.

## To bring it back

1. Move `src/lib/auth.server.ts` to `src/lib/auth.server.ts`.
2. Move `src/routes/api/**` to `src/routes/api/**`.
3. Run a build (`npm run build`) so `src/routeTree.gen.ts` picks up the new
   routes, then `npx tsc --noEmit`.
4. Add the client half: sign-in UI plus pull/merge/push (see `docs/sync-spec.md`).
5. Decide where the API lives before shipping a packaged mobile build — a
   Capacitor or TWA app has no same-origin server, so it needs an absolute base
   URL and CORS.

## Known gaps

- No client code calls any of this, so nothing is tested end to end.
- Session cleanup (`delete from sessions where expires_at < now()`) is still a
  comment in `db/schema.sql`, not a scheduled task.
- Passwords never reach the server, but `authKey` does. It is a bearer-equivalent
  credential: TLS and the `HttpOnly` cookie are load-bearing.
