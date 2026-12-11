import { neon } from "@neondatabase/serverless";

/**
 * Server-only database access.
 *
 * The Neon HTTP driver is used instead of a TCP pool: on serverless, each query
 * becomes a request rather than a held connection, so there is no pool to size
 * and no `max_connections` cliff under load. Direct (unpooled) URLs work fine
 * with it for the same reason.
 */

let client: ReturnType<typeof neon> | undefined;

/**
 * Integrations disagree about the variable name, so accept the three the Neon
 * and Vercel integrations actually emit. Values are validated rather than
 * trusted: `vercel env pull` writes the literal string "[SENSITIVE]" for
 * variables Vercel has marked sensitive, and an empty string is easy to leave
 * behind, neither of which is a usable connection string.
 */
export function databaseUrl(): string {
  const candidates = [
    process.env.DATABASE_URL,
    process.env.POSTGRES_URL,
    process.env.DATABASE_URL_UNPOOLED,
  ];

  const url = candidates.find((value) => /^postgres(ql)?:\/\//.test(value ?? ""));

  if (!url) {
    const seen = candidates.map((value) => (value ?? "(missing)").slice(0, 12));
    throw new Error(
      "No usable database URL. Set DATABASE_URL to a postgres:// connection string. " +
        "If the value reads [SENSITIVE], Vercel marked the variable sensitive and the " +
        "CLI cannot decrypt it — copy the connection string from your database provider. " +
        `Candidates seen: ${seen.join(", ")}`,
    );
  }

  return url;
}

export function getSql(): ReturnType<typeof neon> {
  client ??= neon(databaseUrl());
  return client;
}
