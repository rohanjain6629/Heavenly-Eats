import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema";

export type Db = LibSQLDatabase<typeof schema>;

export const DEFAULT_DATABASE_URL = "file:./data/app.db";

const LOCAL_PRAGMAS = "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;";

export async function openDb(url: string): Promise<{ db: Db; client: Client }> {
  const isLocal = url.startsWith("file:") || url === ":memory:";
  // A local file gets a single connection: busy_timeout and foreign_keys are per-connection,
  // and libSQL otherwise pools up to 20 connections that would miss the pragmas.
  const client = createClient(isLocal ? { url, concurrency: 1 } : { url });
  if (isLocal) await client.executeMultiple(LOCAL_PRAGMAS);
  return { db: drizzle(client, { schema }), client };
}

// One client per process, kept on globalThis so `next dev` hot reloads reuse it.
const globalForDb = globalThis as typeof globalThis & { __ogsDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  globalForDb.__ogsDb ??= openDb(process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL).then((o) => o.db);
  return globalForDb.__ogsDb;
}

export { schema };
