// `pnpm pipeline:overture --region berkeley-ca [--refresh]`: fill missing websites from Overture Places (§4.1b).
import { join } from "node:path";
import type { Db } from "@/lib/db";
import { getRegion, type Region } from "@/lib/regions";
import { CACHE_DIR, readJsonCache, writeJsonCache } from "./lib/cache";
import { openPipelineDb } from "./lib/db";
import { argValue, hasFlag, loadEnv, requireUserAgent } from "./lib/env";
import { formatCoverage, regionStats } from "./lib/ingest";
import { fetchOverturePlaces, fillWebsiteGaps, latestRelease, type OverturePlace } from "./lib/overture";

export async function runFillOverture(db: Db, region: Region, opts: { userAgent: string; refresh?: boolean }) {
  const before = await regionStats(db, region);
  const release = await latestRelease(opts.userAgent);
  const cachePath = join(CACHE_DIR, "overture", `${region.slug}-${release}.json`);
  let places = opts.refresh ? null : readJsonCache<OverturePlace[]>(cachePath);
  if (places) {
    console.log(`[overture] using cached places ${cachePath}`);
  } else {
    console.log(`[overture] reading release ${release} for ${region.slug} (takes ~10 s)…`);
    places = await fetchOverturePlaces(region, release);
    writeJsonCache(cachePath, places);
  }
  console.log(`[overture] ${places.length} Overture places with a website in the bbox`);

  const summary = await fillWebsiteGaps(db, region, places, new Date().toISOString());
  const after = await regionStats(db, region);
  console.log(`[overture] ${summary.filled} of ${summary.candidates} active places without a website matched`);
  for (const s of summary.samples.slice(0, 8)) {
    console.log(`[overture]   ${s.name} ≈ ${s.overture} (${s.similarity.toFixed(2)}, ${s.meters.toFixed(0)} m) → ${s.website}`);
  }
  console.log(`[overture] before: ${formatCoverage(before)}`);
  console.log(`[overture] after:  ${formatCoverage(after)}`);
  return { summary, before, after };
}

async function main() {
  loadEnv();
  const region = getRegion(argValue("region") ?? "berkeley-ca");
  const userAgent = requireUserAgent();
  const { db, client } = await openPipelineDb();
  try {
    await runFillOverture(db, region, { userAgent, refresh: hasFlag("refresh") });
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
