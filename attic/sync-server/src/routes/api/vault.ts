import { createFileRoute } from "@tanstack/react-router";

import { getSql } from "@/lib/db.server";
import {
  currentUser,
  decodeBounded,
  decodeFixed,
  fail,
  json,
  readJson,
} from "@/lib/auth.server";

/** Base64 inflates by ~4/3, so the text cap is larger than the document cap. */
const MAX_BODY_TEXT = 2 * 1_048_576;
const MAX_DOCUMENT = 1_048_576;

type VaultRow = { version: number; nonce: string; ciphertext: string };

async function loadVault(userId: string): Promise<VaultRow | null> {
  const rows = (await getSql()`
    select version,
           encode(nonce, 'base64') as nonce,
           encode(ciphertext, 'base64') as ciphertext
    from vaults
    where user_id = ${userId}
    limit 1
  `) as VaultRow[];
  return rows[0] ?? null;
}

export const Route = createFileRoute("/api/vault")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const user = await currentUser(request);
        if (!user) return fail("unauthenticated", 401, "Sign in to sync.");

        const vault = await loadVault(user.id);
        if (!vault) return fail("no_vault", 404, "This account has no data yet.");

        return json(vault);
      },

      PUT: async ({ request }) => {
        const user = await currentUser(request);
        if (!user) return fail("unauthenticated", 401, "Sign in to sync.");

        const body = await readJson(request, MAX_BODY_TEXT);
        if (body instanceof Response) return body;

        const baseVersion = body.baseVersion;
        if (typeof baseVersion !== "number" || !Number.isInteger(baseVersion) || baseVersion < 0) {
          return fail("invalid_request", 400, "baseVersion must be a whole number.");
        }

        const nonce = decodeFixed(body.nonce, 12);
        const ciphertext = decodeBounded(body.ciphertext, 16, MAX_DOCUMENT);
        if (!nonce || !ciphertext) {
          return fail("invalid_request", 400, "That vault payload is not valid.");
        }

        const conflict = async () =>
          fail(
            "version_conflict",
            409,
            "The vault changed on another device.",
            { current: await loadVault(user.id) },
          );

        if (baseVersion === 0) {
          // Create. `do nothing` turns a race with another device into a 409
          // instead of a primary-key error.
          const created = (await getSql()`
            insert into vaults (user_id, version, nonce, ciphertext)
            values (
              ${user.id},
              1,
              decode(${nonce.toString("hex")}, 'hex'),
              decode(${ciphertext.toString("hex")}, 'hex')
            )
            on conflict (user_id) do nothing
            returning version
          `) as Array<{ version: number }>;

          if (!created[0]) return conflict();
          return json({ version: created[0].version });
        }

        const updated = (await getSql()`
          update vaults
          set version = version + 1,
              nonce = decode(${nonce.toString("hex")}, 'hex'),
              ciphertext = decode(${ciphertext.toString("hex")}, 'hex'),
              updated_at = now()
          where user_id = ${user.id} and version = ${baseVersion}
          returning version
        `) as Array<{ version: number }>;

        if (!updated[0]) return conflict();
        return json({ version: updated[0].version });
      },
    },
  },
});
