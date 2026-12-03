// `pnpm run pipeline:crawl --region berkeley-ca [--max 60]`: fetch each site once → evidence docs (§4.2).
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { FOOD_AMENITIES, getRegion, type Region } from "@/lib/regions";
import { CACHE_DIR } from "./lib/cache";
import { crawlSite, type CrawlStatus, type SiteJob } from "./lib/crawl/crawlSite";
import { Fetcher } from "./lib/crawl/http";
import { PlaywrightRenderer, type Renderer } from "./lib/crawl/render";
import { recordAttempts, saveSiteResult } from "./lib/crawl/store";
import { openPipelineDb } from "./lib/db";
import { argValue, loadEnv, requireUserAgent } from "./lib/env";
import { isSocialOrAggregator } from "./lib/site";

export const CRAWL_CONCURRENCY = 4;

export interface CrawlOptions {
  userAgent: string;
  max: number;
  delayMs: number;
  cacheDir?: string;
  render: Renderer | null;
  fetchImpl?: typeof fetch;
  log?: (msg: string) => void;
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

export async function runCrawl(db: Db, region: Region, opts: CrawlOptions) {
  const log = opts.log ?? console.log;
  const at = new Date().toISOString();
  const runId = `crawl-${at}`;
  const fetcher = new Fetcher({
    userAgent: opts.userAgent,
    cacheDir: opts.cacheDir ?? join(CACHE_DIR, "http"),
    delayMs: opts.delayMs,
    fetchImpl: opts.fetchImpl,
  });

  const active = await db
    .select()
    .from(restaurants)
    .where(and(eq(restaurants.regionSlug, region.slug), eq(restaurants.status, "active")));
  const food = active.filter((r) => (FOOD_AMENITIES as readonly string[]).includes(r.amenity ?? ""));

  // Deterministic order: has diet:gluten_free → osm_id. Places without a website are recorded, not fetched.
  const withSite = food
    .filter((r) => r.website)
    .sort((a, b) => Number(b.osmGf !== null) - Number(a.osmGf !== null) || (a.osmId ?? 0) - (b.osmId ?? 0))
    .slice(0, opts.max);
  const histogram = new Map<CrawlStatus, number>();
  const count = (s: CrawlStatus, n: number) => {
    if (n > 0) histogram.set(s, (histogram.get(s) ?? 0) + n);
  };

  const noWebsite = food.filter((r) => !r.website).map((r) => r.id);
  await recordAttempts(db, runId, noWebsite, "no_website", "no website in OSM or Overture", at);
  count("no_website", noWebsite.length);

  // One job per site_key; every active place on that site shares its docs.
  const jobs = new Map<string, SiteJob & { restaurantIds: number[] }>();
  for (const r of withSite) {
    if (!r.siteKey || jobs.has(r.siteKey)) continue;
    const sharing = active.filter((x) => x.siteKey === r.siteKey);
    jobs.set(r.siteKey, {
      siteKey: r.siteKey,
      homepage: r.website!,
      websiteMenus: [...new Set(sharing.map((x) => x.websiteMenu).filter((u): u is string => !!u && !isSocialOrAggregator(u)))],
      names: [...new Set(sharing.map((x) => x.name))],
      restaurantIds: sharing.map((x) => x.id),
    });
  }
  const badUrl = withSite.filter((r) => !r.siteKey).map((r) => r.id);
  await recordAttempts(db, runId, badUrl, "error", "website is not a valid URL", at);
  count("error", badUrl.length);

  const all = [...jobs.values()];
  const social = all.filter((j) => isSocialOrAggregator(j.homepage));
  for (const j of social) {
    await recordAttempts(db, runId, j.restaurantIds, "social_or_aggregator", `not fetched: ${new URL(j.homepage).hostname}`, at);
    count("social_or_aggregator", j.restaurantIds.length);
  }
  const toCrawl = all.filter((j) => !isSocialOrAggregator(j.homepage));
  log(`[crawl] ${withSite.length} places with a website → ${toCrawl.length} sites to crawl, ${social.length} social/aggregator skipped`);

  let done = 0;
  // Sites crawl in parallel, but writes go one at a time: the local DB has a single connection and
  // libSQL rejects (rather than queues) a second concurrent transaction on it.
  let writes = Promise.resolve();
  await pool(toCrawl, CRAWL_CONCURRENCY, async (job) => {
    let result;
    try {
      result = await crawlSite(job, { fetcher, render: opts.render, ignoreNameWords: [region.name] });
    } catch (err) {
      result = { status: "error" as const, detail: String((err as Error).message).slice(0, 300), docs: [], fetches: 0 };
    }
    const save = writes.then(() =>
      saveSiteResult(db, { runId, at }, { siteKey: job.siteKey, restaurantIds: job.restaurantIds }, result),
    );
    writes = save.catch(() => {});
    await save;
    count(result.status, job.restaurantIds.length);
    done++;
    log(`[crawl] ${String(done).padStart(3)}/${toCrawl.length} ${result.status.padEnd(16)} ${job.siteKey} · ${result.detail}`);
  });

  log(`[crawl] status histogram (restaurants, run ${runId}):`);
  for (const [status, n] of [...histogram].sort((a, b) => b[1] - a[1])) log(`[crawl]   ${status.padEnd(20)} ${n}`);
  const s = fetcher.stats;
  log(`[crawl] requests: ${s.network} fetched · ${s.notModified} not modified (304) · ${s.runCache} reused this run · ${s.robotsFetches} robots.txt`);
  return { runId, histogram: Object.fromEntries(histogram), stats: s };
}

async function main() {
  loadEnv();
  const region = getRegion(argValue("region") ?? "berkeley-ca");
  const userAgent = requireUserAgent();
  const max = Number(argValue("max") ?? process.env.MAX_RESTAURANTS ?? 150);
  const delayMs = Number(process.env.CRAWL_DELAY_MS ?? 1500);
  const renderer = process.env.ENABLE_PLAYWRIGHT === "false" ? null : new PlaywrightRenderer(userAgent);
  const { db, client } = await openPipelineDb();
  try {
    await runCrawl(db, region, { userAgent, max, delayMs, render: renderer?.render ?? null });
  } finally {
    await renderer?.close();
    client.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
