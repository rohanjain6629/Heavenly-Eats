import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { DEFAULT_DATABASE_URL, openDb } from "@/lib/db";

// Opens the pipeline's DB connection and makes sure the schema is current.
export async function openPipelineDb() {
  const url = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
  if (url.startsWith("file:")) mkdirSync(dirname(url.slice("file:".length)), { recursive: true });
  const opened = await openDb(url);
  await migrate(opened.db, { migrationsFolder: "./drizzle" });
  return opened;
}
