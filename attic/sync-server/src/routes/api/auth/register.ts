import { createFileRoute } from "@tanstack/react-router";
import { randomBytes } from "node:crypto";

import { getSql } from "@/lib/db.server";
import {
  createSession,
  decodeBounded,
  decodeFixed,
  fail,
  hashAuthKey,
  ipBucket,
  json,
  LIMITS,
  normalizeUsername,
  overLimit,
  readJson,
  usernameProblem,
} from "@/lib/auth.server";

/** Creates the account and the first session. No vault row: the client pushes. */
export const Route = createFileRoute("/api/auth/register")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const body = await readJson(request);
        if (body instanceof Response) return body;

        const problem = usernameProblem(body.username);
        if (problem) return fail("invalid_username", 400, problem);

        const username = normalizeUsername(body.username);
        if (!username) return fail("invalid_username", 400, "Enter a username.");

        const authKey = typeof body.authKey === "string" ? body.authKey : "";
        if (decodeFixed(authKey, 32) === null) {
          return fail("invalid_request", 400, "That auth key is not valid.");
        }

        const authSalt = decodeFixed(body.authSalt, 16);
        const encSalt = decodeFixed(body.encSalt, 16);
        if (!authSalt || !encSalt) {
          return fail("invalid_request", 400, "Those salts are not valid.");
        }

        const wrapped = body.wrapped as { nonce?: unknown; ciphertext?: unknown } | undefined;
        const nonce = decodeFixed(wrapped?.nonce, 12);
        const ciphertext = decodeBounded(wrapped?.ciphertext, 32, 1024);
        if (!nonce || !ciphertext) {
          return fail("invalid_request", 400, "That wrapped key is not valid.");
        }

        if (await overLimit(ipBucket(request), LIMITS.register, 60)) {
          return fail("too_many_attempts", 429, "Too many sign-ups. Try again later.");
        }

        const serverSalt = randomBytes(16);
        const authHash = await hashAuthKey(authKey, serverSalt);
        const wrappedBytes = Buffer.concat([nonce, ciphertext]);

        let rows: Array<{ id: string }>;
        try {
          rows = (await getSql()`
            insert into users (username, username_ci, auth_hash, server_salt, auth_salt, enc_salt, wrapped_dek)
            values (
              ${username},
              ${username},
              ${authHash},
              decode(${serverSalt.toString("hex")}, 'hex'),
              decode(${authSalt.toString("hex")}, 'hex'),
              decode(${encSalt.toString("hex")}, 'hex'),
              decode(${wrappedBytes.toString("hex")}, 'hex')
            )
            on conflict (username_ci) do nothing
            returning id
          `) as Array<{ id: string }>;
        } catch {
          return fail("internal", 500, "Could not create that account.");
        }

        const created = rows[0];
        if (!created) {
          return fail(
            "username_taken",
            409,
            "That username is taken. Pick another one.",
            {},
            { "cache-control": "no-store" },
          );
        }

        const { cookie } = await createSession(request, created.id);

        return json({ username }, 201, { "set-cookie": cookie });
      },
    },
  },
});
