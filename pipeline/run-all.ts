// `pnpm pipeline --region berkeley-ca [--refresh]` (CLAUDE.md §4.6).
// Steps 03 (extract) and 04 (score) are added in M4–M5.
import { getRegion } from "@/lib/regions";
import { runIngestOsm } from "./01-ingest-osm";
import { runFillOverture } from "./01b-fill-overture";
import { runCrawl } from "./02-crawl";
import { PlaywrightRenderer } from "./lib/crawl/render";
import { openPipelineDb } from "./lib/db";
import { argValue, hasFlag, loadEnv, requireUserAgent } from "./lib/env";

async function main() {
  loadEnv();
  const region = getRegion(argValue("region") ?? "berkeley-ca");
  const userAgent = requireUserAgent();
  const refresh = hasFlag("refresh");
  const max = Number(argValue("max") ?? process.env.MAX_RESTAURANTS ?? 150);
  const delayMs = Number(process.env.CRAWL_DELAY_MS ?? 1500);
  const renderer = process.env.ENABLE_PLAYWRIGHT === "false" ? null : new PlaywrightRenderer(userAgent);
  const { db, client } = await openPipelineDb();
  try {
    await runIngestOsm(db, region, { userAgent, refresh });
    await runFillOverture(db, region, { userAgent, refresh });
    await runCrawl(db, region, { userAgent, max, delayMs, render: renderer?.render ?? null });
  } finally {
    await renderer?.close();
    client.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
