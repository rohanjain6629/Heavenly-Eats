// `pnpm pipeline:osm --region berkeley-ca [--refresh]`: Overpass → restaurants (CLAUDE.md §4.1).
import { join } from "node:path";
import type { Db } from "@/lib/db";
import { getRegion, localDate, type Region } from "@/lib/regions";
import { CACHE_DIR, readJsonCache, writeJsonCache } from "./lib/cache";
import { openPipelineDb } from "./lib/db";
import { argValue, hasFlag, loadEnv, requireUserAgent } from "./lib/env";
import { formatCoverage, ingestPlaces, regionStats } from "./lib/ingest";
import { overpassQuery, parseOverpass, type OverpassResponse } from "./lib/osm";
import { fetchOverpass } from "./lib/overpass";

export async function runIngestOsm(db: Db, region: Region, opts: { userAgent: string; refresh?: boolean }) {
  const now = new Date();
  const cachePath = join(CACHE_DIR, "overpass", `${region.slug}-${localDate(region.tz, now)}.json`);
  let raw = opts.refresh ? null : readJsonCache<OverpassResponse>(cachePath);
  if (raw) {
    console.log(`[osm] using cached Overpass response ${cachePath}`);
  } else {
    console.log(`[osm] querying Overpass for ${region.slug}…`);
    raw = await fetchOverpass(overpassQuery(region), {
      userAgent: opts.userAgent,
      log: (m) => console.log(`[osm]   ${m}`),
    });
    writeJsonCache(cachePath, raw);
  }

  const places = parseOverpass(raw, region);
  const summary = await ingestPlaces(db, region, places, now.toISOString());
  const stats = await regionStats(db, region);
  console.log(
    `[osm] ${summary.fetched} places · ${summary.inserted} new · ${summary.updated} updated · ` +
      `${summary.remapped} remapped · ${summary.markedMissing} now missing · ${summary.closed} closed`,
  );
  console.log(`[osm] active by type: ${JSON.stringify(stats.byAmenity)}`);
  console.log(`[osm] ${stats.food} active food places · ${formatCoverage(stats)}`);
  return { summary, stats };
}

async function main() {
  loadEnv();
  const region = getRegion(argValue("region") ?? "berkeley-ca");
  const userAgent = requireUserAgent();
  const { db, client } = await openPipelineDb();
  try {
    await runIngestOsm(db, region, { userAgent, refresh: hasFlag("refresh") });
  } finally {
    client.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
