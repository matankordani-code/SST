// Runs every migration in supabase/migrations on the TEST database, in order.
// Usage (PowerShell):  $env:TEST_DB_URL = "<Session pooler connection string>"; node scripts/migrate-test.mjs
// Refuses the production project. Skips 0015 (the hourly email job belongs to production).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const url = process.env.TEST_DB_URL ?? "";
if (!url.startsWith("postgres")) {
  console.error("Set TEST_DB_URL to the test project's connection string first.");
  process.exit(1);
}
if (url.includes("xuznemkxglbrbfustzco")) {
  console.error("This is the PRODUCTION database. Refusing.");
  process.exit(1);
}

const dir = join(import.meta.dirname, "..", "supabase", "migrations");
const files = readdirSync(dir).filter((f) => f.endsWith(".sql") && !f.startsWith("0015")).sort();
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();
for (const f of files) {
  process.stdout.write(`${f} ... `);
  try {
    await client.query(readFileSync(join(dir, f), "utf8"));
    console.log("ok");
  } catch (e) {
    console.log("FAILED");
    console.error(e.message);
    await client.end();
    process.exit(1);
  }
}
await client.end();
console.log("All migrations ran on the test database.");
