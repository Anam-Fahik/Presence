# Cross-device sync — design spec

Status: proposed, not implemented.
Scope: add optional account-based sync to Presence without weakening its
local-only, no-PII posture. Anonymous local-only mode must keep working
unchanged.

---

## 1. Goal and non-goals

**Goal.** A student opens the app on a second device, signs in, and sees the
same timetable and attendance history.

**Non-goals.**

- No email address, phone number, real name, or any other personal identifier.
- No server-side access to timetable or attendance content.
- No self-serve password recovery.
- No social features, sharing, or multi-user collaboration.

## 2. Decisions

| #   | Decision                                       | Rationale                                                                                                             |
| --- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 1   | Identity is `username` + `password` only       | Nothing in the credential is a personal identifier, so there is no inbox to phish and no addressable profile to steal |
| 2   | No email column exists in the schema           | A column that does not exist cannot accidentally be populated later                                                   |
| 3   | No password recovery, ever                     | Recovery is the weakest link in every account system; removing it removes the attack surface                          |
| 4   | Export/import JSON is the stated recovery path | Users can always take their data with them and restore it manually                                                    |
| 5   | Vault is end-to-end encrypted                  | A database breach yields ciphertext, not attendance records                                                           |
| 6   | Server never receives the raw password         | Client derives an auth key; the password never crosses the wire                                                       |
| 7   | One encrypted document per user                | Sync model stays trivial; no per-row merge across devices                                                             |
| 8   | Guest mode is the default                      | Signup is additive, never required                                                                                    |

## 3. Threat model

| Threat                           | Outcome                                                                                   |
| -------------------------------- | ----------------------------------------------------------------------------------------- |
| Database dump                    | Usernames, Argon2id hashes, encrypted vaults. No attendance data, no PII beyond a handle  |
| Credential stuffing              | Rate limited per username and per IP                                                      |
| XSS on the app origin            | Game over — the client holds the decryption key. Mitigated by a strict CSP, not by crypto |
| Malicious hosting / supply chain | Same class of risk as XSS; no E2EE scheme can prevent it in a browser                     |
| Lost password                    | Data is unrecoverable by design. Export/import is the only path                           |
| Username enumeration             | Salts endpoint returns deterministic dummy values for unknown users                       |

Explicitly accepted: the server operator can serve modified JavaScript. Any
browser-delivered E2EE has this property. State it in the UI rather than
pretending otherwise.

## 4. Key hierarchy

Two independent derivations from one password, so the server never sees it.

```
authSalt (16B, public)   encSalt (16B, public)   serverSalt (16B, private)

authKey = Argon2id(password, authSalt)      -> sent to server on login
KEK     = Argon2id(password, encSalt)       -> never leaves the client

DEK     = random 32B                        -> encrypts the vault
wrapped = AES-GCM(KEK, DEK)                 -> stored server-side

server stores: Argon2id(authKey, serverSalt)
```

Password change re-wraps `DEK` with a new `KEK` and rotates `authKey`. The
vault ciphertext is untouched.

**Parameters** (OWASP baseline):

```
Argon2id: m = 19456 KiB, t = 2, p = 1
AES-GCM:  256-bit key, 12-byte random nonce, 16-byte tag
```

Server hashing must use a WASM or prebuilt binding (`hash-wasm` or
`@node-rs/argon2`). The native `argon2` package will not build on Lambda.

## 5. Schema (Postgres)

```sql
create table users (
  id            uuid primary key default gen_random_uuid(),
  username      text not null,                  -- as typed, for display
  username_ci   text not null unique,           -- lowercased, for lookup
  auth_hash     text not null,                  -- Argon2id(authKey, serverSalt)
  server_salt   bytea not null,
  auth_salt     bytea not null,                 -- public, returned pre-login
  enc_salt      bytea not null,                 -- public, returned pre-login
  wrapped_dek   bytea not null,
  created_at    timestamptz not null default now()
);

create table vaults (
  user_id     uuid primary key references users(id) on delete cascade,
  version     integer not null default 1,
  nonce       bytea not null,
  ciphertext  bytea not null,
  updated_at  timestamptz not null default now()
);

create table sessions (
  token_hash  text primary key,                 -- sha256(raw token)
  user_id     uuid not null references users(id) on delete cascade,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);

create table login_attempts (
  bucket       text not null,                   -- 'u:<username_ci>' or 'i:<ip hash>'
  window_start timestamptz not null,
  count        integer not null default 0,
  primary key (bucket, window_start)
);
```

No email, no name, no last-IP column.

## 6. HTTP API

Routes live in `src/routes/api/` using this version's server-route shape:

```ts
export const Route = createFileRoute("/api/vault")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        /* ... */
      },
    },
  },
});
```

| Method | Path                 | Body / params                                          | Response                                                  |
| ------ | -------------------- | ------------------------------------------------------ | --------------------------------------------------------- |
| GET    | `/api/auth/salts`    | `?username=`                                           | `{ authSalt, encSalt }` (dummy values if unknown)         |
| POST   | `/api/auth/register` | `{ username, authKey, authSalt, encSalt, wrappedDek }` | `204` + session cookie                                    |
| POST   | `/api/auth/login`    | `{ username, authKey }`                                | `{ wrappedDek }` + session cookie                         |
| POST   | `/api/auth/logout`   | —                                                      | `204`, cookie cleared                                     |
| GET    | `/api/vault`         | —                                                      | `{ version, nonce, ciphertext }`                          |
| PUT    | `/api/vault`         | `{ baseVersion, nonce, ciphertext }`                   | `200 { version }` or `409 { version, nonce, ciphertext }` |
| DELETE | `/api/account`       | `{ authKey }`                                          | `204`, cascade delete                                     |

**Session cookie:** `presence_session`, random 32 bytes (base64url), stored as
`sha256(token)`, `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000`.

**Rate limits:** 5 failed logins per username per 15 min, 20 per IP per 15 min.
Return a generic `401` — never distinguish "no such user" from "wrong password".

**Username rules:** 3–24 chars, `[a-z0-9_-]`, case-insensitive uniqueness.

## 7. Client architecture

| File                     | Change                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------ |
| `src/lib/crypto.ts`      | new — `deriveKeys`, `wrapDek`, `unwrapDek`, `encryptVault`, `decryptVault`           |
| `src/lib/sync-client.ts` | new — typed wrappers over the API                                                    |
| `src/lib/local-store.ts` | `version` 1 → 2 (add `updated_at`, tombstones); add `exportState()`, `importState()` |
| `src/routes/sync.tsx`    | new — sign in / sign up screen                                                       |
| `src/routes/index.tsx`   | sync status badge, conflict dialog, account menu                                     |
| `src/routes/api/**`      | new — handlers from §6                                                               |
| `src/routes/__root.tsx`  | CSP header in the existing `head` config                                             |

`localStorage` stays the working copy. The vault is an encrypted snapshot of it.
Every mutation writes locally first, then schedules a debounced push (~2s), so
the app remains fully usable offline and on a flaky connection.

## 8. Data model changes (local-store v2)

```ts
type LocalAttendance = {
  class_id: string;
  date: string;
  status: AttendanceStatus;
  updated_at: string; // NEW — ISO timestamp, drives merge
  deleted?: true; // NEW — tombstone, stops deletes from resurrecting
};

type LocalClass = { /* ...existing... */ deleted?: true }; // NEW tombstone
```

Migration: on read, if `version === 1`, stamp every record with
`updated_at = schedule.start_date` and bump to 2. No data loss, no user action.

## 9. Merge policy

Conflicts are rare (one human, two devices), so v1 keeps it deterministic:

- **Attendance:** union by `(class_id, date)`; highest `updated_at` wins.
- **Classes:** union by `id`; highest `updated_at` wins; `deleted: true` masks.
- **Schedule:** newest `updated_at` wins wholesale.

`PUT` sends `baseVersion`. `409` means the server moved on — pull, merge in
memory, retry once with the merged document. A second `409` surfaces a dialog
rather than silently discarding work.

## 10. Guest → account migration

1. Guest uses the app exactly as today.
2. "Sync across devices" → username + password
   → derive keys, generate DEK, wrap, `POST /register`, `PUT /vault` with the
   current local state as version 1.
3. Second device → "Sign in" → fetch salts → derive keys → login → unwrap DEK
   → `GET /vault` → decrypt → if local state exists, merge (§9) → write local.
4. Sign out → offer "keep a copy on this device?" and default to clearing the
   decrypted vault from `localStorage`.

## 11. Export / import

The only recovery mechanism, so it ships first and works without an account:

```
Export → presence-export-YYYY-MM-DD.json
{ "version": 2, "exported_at": "...", "state": { ...LocalState } }
```

Import validates `version`, shows a summary (n classes, n records), then merges
rather than overwrites by default.

## 12. Vercel deployment

Build output is unchanged — Nitro's `vercel` preset already routes `/api/*`
into `__server.func` (verified: `config.json` falls through to `/__server`).

New requirements:

| Item            | Value                                                                       |
| --------------- | --------------------------------------------------------------------------- |
| Env vars        | `DATABASE_URL` (Neon or Supabase Postgres)                                  |
| Function region | Aligned with the DB region, or every sync pays a cross-region round trip    |
| Runtime         | Node 22.x or 24.x                                                           |
| Dependencies    | `hash-wasm` (or `@node-rs/argon2`), `@neondatabase/serverless`              |
| Rate limiting   | Postgres table (§5) or Vercel WAF rules — no in-process state on serverless |

Cold starts are fine: Argon2id at 19 MiB runs well inside the default budget.

## 13. Phases

| Phase | Deliverable                                              | Effort   |
| ----- | -------------------------------------------------------- | -------- |
| 0     | `local-store` v2 + export/import UI                      | 0.5 day  |
| 1     | Schema, DB access, auth endpoints, sessions, rate limits | 1.5 days |
| 2     | Client crypto, sign-in screen, vault push/pull, merge    | 1 day    |
| 3     | CSP, conflict dialog, account deletion, hardening        | 1 day    |

Phase 0 alone is worth shipping even if sync never happens.

## 14. Open questions

1. Should the vault include the schedule structure, or only attendance? Including
   everything keeps one document but means a corrupt vault loses the timetable too.
2. Account deletion: immediate cascade, or a 24-hour grace period?
3. Do we surface "the operator could serve you modified JavaScript" in the UI,
   or keep it to the docs?
