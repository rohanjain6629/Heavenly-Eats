// `pnpm db:migrate`: applies drizzle/ migrations to DATABASE_URL (default file:./data/app.db).
import { config } from "dotenv";
config({ path: [".env.local", ".env"], quiet: true });
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { DEFAULT_DATABASE_URL, openDb } from "./index";

const url = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;

if (url.startsWith("file:")) {
  // libSQL won't create a missing parent directory for a file database.
  mkdirSync(dirname(url.slice("file:".length)), { recursive: true });
}

async function main() {
  const { db, client } = await openDb(url);
  await migrate(db, { migrationsFolder: "./drizzle" });
  client.close();
  console.log(`Migrations applied to ${url}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
