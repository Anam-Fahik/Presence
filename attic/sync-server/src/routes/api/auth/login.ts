import { createFileRoute } from "@tanstack/react-router";

import { getSql } from "@/lib/db.server";
import {
  burnAuthKeyTime,
  clearLimit,
  constantTimeEqual,
  createSession,
  decodeFixed,
  fail,
  hashAuthKey,
  ipBucket,
  json,
  LIMITS,
  normalizeUsername,
  overLimit,
  readJson,
  userBucket,
} from "@/lib/auth.server";

type UserRow = {
  id: string;
  username: string;
  auth_hash: string;
  server_salt: string;
  wrapped_dek: string;
};

/**
 * Wrong username and wrong password return the same body, and an unknown
 * username still pays for an Argon2 hash, so neither timing nor wording says
 * whether an account exists.
 */
export const Route = createFileRoute("/api/auth/login")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const body = await readJson(request);
        if (body instanceof Response) return body;

        const username = normalizeUsername(body.username);
        const authKey = typeof body.authKey === "string" ? body.authKey : "";

        const rejected = () => fail("invalid_credentials", 401, "Incorrect username or password.");

        if (!username || decodeFixed(authKey, 32) === null) {
          if (authKey) await burnAuthKeyTime(authKey);
          return rejected();
        }

        if (await overLimit(ipBucket(request), LIMITS.loginPerIp)) {
          return fail("too_many_attempts", 429, "Too many attempts. Try again in a few minutes.");
        }
        if (await overLimit(userBucket(username), LIMITS.loginPerUser)) {
          return fail("too_many_attempts", 429, "Too many attempts. Try again in a few minutes.");
        }

        const rows = (await getSql()`
          select id, username, auth_hash,
                 encode(server_salt, 'hex') as server_salt,
                 encode(wrapped_dek, 'base64') as wrapped_dek
          from users
          where username_ci = ${username}
          limit 1
        `) as UserRow[];

        const user = rows[0];
        if (!user) {
          await burnAuthKeyTime(authKey);
          return rejected();
        }

        const candidate = await hashAuthKey(authKey, Buffer.from(user.server_salt, "hex"));
        if (!constantTimeEqual(candidate, user.auth_hash)) {
          await burnAuthKeyTime(authKey);
          return rejected();
        }

        const wrapped = Buffer.from(user.wrapped_dek, "base64");
        const nonce = wrapped.subarray(0, 12);
        const ciphertext = wrapped.subarray(12);

        await clearLimit(userBucket(username));
        const { cookie } = await createSession(request, user.id);

        return json(
          {
            username: user.username,
            wrapped: {
              nonce: nonce.toString("base64"),
              ciphertext: ciphertext.toString("base64"),
            },
          },
          200,
          { "set-cookie": cookie },
        );
      },
    },
  },
});
