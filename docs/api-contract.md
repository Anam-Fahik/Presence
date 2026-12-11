# API contract — sync endpoints

Status: proposed. Nothing implemented yet. This is the review document for
Phase 1 of [`sync-spec.md`](./sync-spec.md).

All endpoints live under `/api` in the same Nitro function as the page, so
there is no extra deployment surface.

---

## Conventions

**Content type.** Every request and response body is JSON. `POST` and `PUT`
bodies must send `content-type: application/json`; anything else is `415`.

**Errors.** A single shape, always with a stable machine code:

```json
{ "error": { "code": "invalid_credentials", "message": "Incorrect username or password." } }
```

| Code                  | Status | Meaning                                            |
| --------------------- | ------ | -------------------------------------------------- |
| `invalid_request`     | 400    | Malformed body, wrong types, bad base64            |
| `invalid_username`    | 400    | Fails the username rules                           |
| `username_taken`      | 409    | `username_ci` already exists                       |
| `invalid_credentials` | 401    | Wrong username **or** password (never specified)   |
| `unauthenticated`     | 401    | No or expired session cookie                       |
| `too_many_attempts`   | 429    | Rate limit hit                                     |
| `no_vault`            | 404    | Account exists, no vault uploaded yet              |
| `version_conflict`    | 409    | `baseVersion` is stale; current vault returned     |
| `payload_too_large`   | 413    | Body over the size cap                             |
| `internal`            | 500    | Unexpected failure; details logged, never returned |

**Caching.** Every API response sends `cache-control: no-store`.

**Session cookie.**

```
presence_session=<32 random bytes, base64url>
  HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000
```

Only `sha256(token)` is stored in `sessions`. Fixed 30-day lifetime, no sliding
refresh — a silent extension makes "log out everywhere" unreliable.

---

## GET /api/auth/salts

Returns the KDF salts the client needs _before_ it can compute `authKey`.
Unauthenticated by design.

**Query:** `?username=<name>`

**200**

```json
{ "authSalt": "…16 bytes base64…", "encSalt": "…16 bytes base64…" }
```

**Unknown user.** Returns deterministic dummy salts derived from
`HMAC(serverSecret, username_ci)`, so the response is byte-stable per username
and indistinguishable from a real one. This is why signup can't be probed by
watching for a different response.

**400** `invalid_username` if the name is absent or fails the rules.

Rate limited per IP at 30 requests / 15 min — enough for retries, too low for
enumeration at scale.

---

## POST /api/auth/register

**Request**

```json
{
  "username": "alice",
  "authKey": "…44 chars base64, 32 bytes…",
  "authSalt": "…16 bytes base64…",
  "encSalt": "…16 bytes base64…",
  "wrapped": { "nonce": "…12 bytes base64…", "ciphertext": "…base64…" }
}
```

The server never sees the password, only `authKey`. It generates its own
`serverSalt`, stores `authHash = Argon2id(authKey, serverSalt)`, and keeps
`authSalt` / `encSalt` / `wrapped` verbatim.

**201** — session cookie set

```json
{ "username": "alice" }
```

**400** `invalid_username` · `invalid_request` (salt or nonce wrong length)
**409** `username_taken`
**429** `too_many_attempts` (5 registrations / IP / hour)

**No vault row is created here.** The client uploads local data with
`PUT /api/vault` immediately after, so the first write is an ordinary create.

---

## POST /api/auth/login

**Request**

```json
{ "username": "alice", "authKey": "…44 chars base64…" }
```

**200** — session cookie set. Returns the wrapped key so the client can unwrap
its DEK and decrypt the vault.

```json
{ "wrapped": { "nonce": "…", "ciphertext": "…" } }
```

**401** `invalid_credentials` — identical body whether the username is unknown
or the key is wrong.

**429** `too_many_attempts` after 5 failures for that username in 15 minutes, or
20 failures from one IP in the same window. A successful login clears the
username bucket but not the IP bucket.

---

## POST /api/auth/logout

No body required. Deletes the session row and clears the cookie.

**204** always — including when no cookie was present, so a stale tab can't
error.

---

## GET /api/auth/session

Not in the original spec, but the client needs it: after a reload the only
evidence of a session is the cookie, and the UI has to know whether to show
"sign in" or "synced".

**200**

```json
{ "username": "alice" }
```

**401** `unauthenticated`

---

## GET /api/vault

Requires a session.

**200**

```json
{ "version": 4, "nonce": "…", "ciphertext": "…" }
```

**404** `no_vault` — account exists but has never uploaded. Treated by the
client as "this account is empty", not an error.

**401** `unauthenticated`

---

## PUT /api/vault

**Request**

```json
{ "baseVersion": 4, "nonce": "…", "ciphertext": "…" }
```

`baseVersion: 0` means "create". Any other value must equal the stored version.

**200**

```json
{ "version": 5 }
```

**409** `version_conflict` — another device wrote first. The current server
state is included so the client can merge and retry without a second round trip.

```json
{
  "error": { "code": "version_conflict", "message": "The vault changed on another device." },
  "current": { "version": 5, "nonce": "…", "ciphertext": "…" }
}
```

**413** `payload_too_large` — body over **1 MiB**. A year of attendance for one
student is a few tens of KB, so this only trips on something wrong.

**400** `invalid_request` — wrong nonce length, non-numeric version.
**401** `unauthenticated`

---

## DELETE /api/account

Requires a session **and** a fresh `authKey`, so a stolen cookie alone cannot
destroy an account.

**Request**

```json
{ "authKey": "…44 chars base64…" }
```

The server re-runs `Argon2id(authKey, serverSalt)` and compares with `authHash`
in constant time.

**204** — `users` row deleted, `vaults` and `sessions` cascade.
**401** `invalid_credentials` if the key is wrong (session stays valid).
**429** `too_many_attempts` after 5 wrong attempts in 15 minutes.

---

## Validation rules

| Field                     | Rule                                                |
| ------------------------- | --------------------------------------------------- |
| `username`                | 3–24 chars, `[a-z0-9_-]`, unique case-insensitively |
| `authKey`                 | base64, exactly 32 bytes decoded                    |
| `authSalt` / `encSalt`    | base64, exactly 16 bytes                            |
| `nonce`                   | base64, exactly 12 bytes                            |
| `ciphertext`              | base64, 16 B – 1 MiB (AES-GCM tag included)         |
| `version` / `baseVersion` | integer ≥ 0                                         |

Anything that fails is `invalid_request`; the database CHECK constraints from
`db/schema.sql` remain the second line of defence.

---

## Server-side KDF parameters

Argon2id, `m = 19456 KiB`, `t = 2`, `p = 1` — same as the client, applied to
`authKey` rather than the password. Input is already 32 high-entropy bytes, so
this stage exists to make an offline attack on a database dump pointless, not to
stretch a weak secret.

Measured cost is roughly 30–60 ms per login, well inside a serverless budget.

---

## Open questions for review

1. **Session lifetime.** Fixed 30 days with no refresh is simple and honest, but
   means a daily user gets logged out monthly. Sliding 30-day refresh is nicer
   in practice and leaks nothing extra if the token is rotated on refresh.
2. **Rate-limit reset.** Clearing the username bucket on success helps real users
   who typo'd four times; it also gives an attacker one free guess per success.
   Keeping it (recommended) is standard.
3. **Logout scope.** `POST /api/auth/logout` currently ends only this session.
   A "log out everywhere" would delete all rows for the user — worth adding?
4. **Account deletion grace.** Immediate cascade, or a 24-hour window? Immediate
   is simpler and matches the "you own your data" pitch.
5. **Payload cap.** 1 MiB. Generous, or tight enough to catch a bug early?
