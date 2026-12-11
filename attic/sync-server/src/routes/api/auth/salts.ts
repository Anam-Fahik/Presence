import { createFileRoute } from "@tanstack/react-router";

import { getSql } from "@/lib/db.server";
import {
  decoySalts,
  fail,
  ipBucket,
  json,
  LIMITS,
  normalizeUsername,
  overLimit,
  usernameProblem,
} from "@/lib/auth.server";

/**
 * The client needs the KDF salts before it can derive `authKey`, so this is
 * unauthenticated. Unknown usernames get deterministic decoy salts: the reply
 * is byte-stable and indistinguishable, which stops the endpoint being used to
 * enumerate accounts.
 */
export const Route = createFileRoute("/api/auth/salts")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const raw = new URL(request.url).searchParams.get("username");
        const problem = usernameProblem(raw);
        if (problem) return fail("invalid_username", 400, problem);

        const username = normalizeUsername(raw);
        if (!username) return fail("invalid_username", 400, "Enter a username.");

        if (await overLimit(ipBucket(request), LIMITS.salts)) {
          return fail("too_many_attempts", 429, "Too many attempts. Try again in a few minutes.");
        }

        const rows = (await getSql()`
          select encode(auth_salt, 'base64') as auth_salt,
                 encode(enc_salt, 'base64') as enc_salt
          from users
          where username_ci = ${username}
          limit 1
        `) as Array<{ auth_salt: string; enc_salt: string }>;

        const row = rows[0];
        return json(
          row ? { authSalt: row.auth_salt, encSalt: row.enc_salt } : decoySalts(username),
        );
      },
    },
  },
});
