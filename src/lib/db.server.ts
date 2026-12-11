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
 * Integrations disagree about the variable name and may prefix the whole set
 * with a user-chosen connection name, so the real URL can be `DATABASE_URL`,
 * `POSTGRES_URL`, `DATABASE_URL_DATABASE_URL`, or anything else ending in
 * `_DATABASE_URL`. Rather than guess, prefer the known names and then scan.
 *
 * Values are validated, never trusted: `vercel env pull` writes the literal
 * string "[SENSITIVE]" for variables Vercel marked sensitive, and empty values
 * are easy to leave behind. Neither is a usable connection string.
 */
function isPostgresUrl(value: string | undefined): value is string {
  return /^postgres(ql)?:\/\//.test(value ?? "");
}

/** Prefer pooled endpoints; direct ones are acceptable but listed after. */
function isDirectOnly(name: string) {
  return name.includes("UNPOOLED") || name.includes("NON_POOLING");
}

export function databaseUrl(): string {
  const preferredNames = [
    "DATABASE_URL",
    "DATABASE_URL_DATABASE_URL",
    "POSTGRES_URL",
    "DATABASE_URL_POSTGRES_URL",
    "DATABASE_URL_UNPOOLED",
  ];

  const explicit = preferredNames
    .map((name) => [name, process.env[name]] as const)
    .filter((entry): entry is readonly [string, string] => isPostgresUrl(entry[1]))
    .sort((a, b) => Number(isDirectOnly(a[0])) - Number(isDirectOnly(b[0])));

  if (explicit.length > 0) return explicit[0][1];

  const discovered = Object.entries(process.env)
    .filter((entry): entry is [string, string] => isPostgresUrl(entry[1]))
    .sort((a, b) => Number(isDirectOnly(a[0])) - Number(isDirectOnly(b[0])));

  if (discovered.length > 0) return discovered[0][1];

  const seen = Object.entries(process.env)
    .filter(([name]) => /DATABASE_URL|POSTGRES_URL|PGHOST/.test(name))
    .map(([name, value]) => `${name}=${(value ?? "").slice(0, 12)}`);

  throw new Error(
    "No usable database URL. Set DATABASE_URL to a postgres:// connection string. " +
      "If a value reads [SENSITIVE], Vercel marked the variable sensitive and the CLI " +
      "cannot decrypt it — copy the connection string from your database provider. " +
      `Candidates seen: ${seen.length > 0 ? seen.join(", ") : "(none)"}`,
  );
}

export function getSql(): ReturnType<typeof neon> {
  client ??= neon(databaseUrl());
  return client;
}
