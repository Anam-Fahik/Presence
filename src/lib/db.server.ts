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
 * and Vercel integrations actually emit. First match wins.
 */
export function databaseUrl(): string {
  const url =
    process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? process.env.DATABASE_URL_UNPOOLED;

  if (!url) {
    throw new Error(
      "No database configured. Set DATABASE_URL (or POSTGRES_URL / DATABASE_URL_UNPOOLED).",
    );
  }

  return url;
}

export function getSql(): ReturnType<typeof neon> {
  client ??= neon(databaseUrl());
  return client;
}
