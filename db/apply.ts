/**
 * Applies db/schema.sql to the database in DATABASE_URL.
 *
 *   npm run db:apply
 *
 * Splits the file on statement boundaries and runs each one in order. The schema
 * is written with `create ... if not exists`, so re-running is harmless.
 */
import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";
import { databaseUrl } from "../src/lib/db.server.ts";

const source = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");

const statements = source
  .split("\n")
  .filter((line) => !line.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((statement) => statement.trim())
  .filter(Boolean);

if (statements.length === 0) {
  console.error("No statements found in db/schema.sql");
  process.exit(1);
}

const sql = neon(databaseUrl());

for (const statement of statements) {
  await sql.query(statement);
  const label = statement.split("\n")[0].replace(/\s+/g, " ").slice(0, 70);
  console.log(`ok  ${label}`);
}

const tables = await sql.query(
  `select table_name from information_schema.tables
   where table_schema = 'public'
   order by table_name`,
);

console.log("\nTables:");
for (const row of tables as Array<{ table_name: string }>) {
  console.log(`  ${row.table_name}`);
}
