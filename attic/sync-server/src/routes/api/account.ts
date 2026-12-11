import { createFileRoute } from "@tanstack/react-router";

import { getSql } from "@/lib/db.server";
import {
  clearedCookie,
  constantTimeEqual,
  currentUser,
  decodeFixed,
  fail,
  hashAuthKey,
  ipBucket,
  LIMITS,
  overLimit,
  readJson,
  userBucket,
} from "@/lib/auth.server";

/**
 * Requires the session *and* the auth key, so a stolen cookie alone cannot
 * destroy an account. Vault and sessions cascade from the user row.
 */
export const Route = createFileRoute("/api/account")({
  server: {
    handlers: {
      DELETE: async ({ request }) => {
        const user = await currentUser(request);
        if (!user) return fail("unauthenticated", 401, "Sign in to sync.");

        const body = await readJson(request);
        if (body instanceof Response) return body;

        const authKey = typeof body.authKey === "string" ? body.authKey : "";
        if (decodeFixed(authKey, 32) === null) {
          return fail("invalid_request", 400, "That auth key is not valid.");
        }

        if (await overLimit(userBucket(`delete:${user.username}`), LIMITS.delete)) {
          return fail("too_many_attempts", 429, "Too many attempts. Try again later.");
        }
        if (await overLimit(ipBucket(request), LIMITS.loginPerIp)) {
          return fail("too_many_attempts", 429, "Too many attempts. Try again later.");
        }

        const rows = (await getSql()`
          select auth_hash, encode(server_salt, 'hex') as server_salt
          from users
          where id = ${user.id}
          limit 1
        `) as Array<{ auth_hash: string; server_salt: string }>;

        const record = rows[0];
        if (!record) return fail("unauthenticated", 401, "Sign in to sync.");

        const candidate = await hashAuthKey(authKey, Buffer.from(record.server_salt, "hex"));
        if (!constantTimeEqual(candidate, record.auth_hash)) {
          return fail("invalid_credentials", 401, "Incorrect password.");
        }

        await getSql()`delete from users where id = ${user.id}`;

        return new Response(null, {
          status: 204,
          headers: {
            "set-cookie": clearedCookie(request),
            "cache-control": "no-store",
          },
        });
      },
    },
  },
});
