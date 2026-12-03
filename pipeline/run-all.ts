// `pnpm pipeline --region berkeley-ca [--refresh]` (CLAUDE.md §4.6).
// Steps 02 (crawl), 03 (extract) and 04 (score) are added in M3–M5.
import { getRegion } from "@/lib/regions";
import { runIngestOsm } from "./01-ingest-osm";
import { runFillOverture } from "./01b-fill-overture";
import { openPipelineDb } from "./lib/db";
import { argValue, hasFlag, loadEnv, requireUserAgent } from "./lib/env";

async function main() {
  loadEnv();
  const region = getRegion(argValue("region") ?? "berkeley-ca");
  const userAgent = requireUserAgent();
  const refresh = hasFlag("refresh");
  const { db, client } = await openPipelineDb();
  try {
    await runIngestOsm(db, region, { userAgent, refresh });
    await runFillOverture(db, region, { userAgent, refresh });
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
