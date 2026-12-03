// `pnpm run pipeline --region berkeley-ca [--refresh] [--go --extract-max N --budget USD]` (CLAUDE.md §4.6).
// Extraction is a dry run unless --go is passed. Step 04 writes pending scores (§6 is on hold).
import { getRegion } from "@/lib/regions";
import { runIngestOsm } from "./01-ingest-osm";
import { runFillOverture } from "./01b-fill-overture";
import { runCrawl } from "./02-crawl";
import { DEFAULT_BUDGET_USD, DEFAULT_MAX, runExtract } from "./03-extract";
import { runScore } from "./04-score";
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
  const go = hasFlag("go");
  // Fail before crawling, not after, if a paid run was asked for without a key.
  if (go && !process.env.ANTHROPIC_API_KEY?.trim()) throw new Error("ANTHROPIC_API_KEY is empty. Add it to .env.local first.");
  let renderer = process.env.ENABLE_PLAYWRIGHT === "false" ? null : new PlaywrightRenderer(userAgent);
  const { db, client } = await openPipelineDb();
  try {
    await runIngestOsm(db, region, { userAgent, refresh });
    await runFillOverture(db, region, { userAgent, refresh });
    await runCrawl(db, region, { userAgent, max, delayMs, render: renderer?.render ?? null });
    await renderer?.close();
    renderer = null;
    await runExtract(db, region, {
      model: process.env.EXTRACT_MODEL || "claude-haiku-5-5",
      max: Number(argValue("extract-max") ?? DEFAULT_MAX),
      budgetUsd: Number(argValue("budget") ?? DEFAULT_BUDGET_USD),
      go,
    });
    await runScore(db, region);
  } finally {
    await renderer?.close();
    client.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
