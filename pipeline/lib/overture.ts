// Overture Maps Places website gap-fill (CLAUDE.md §4.1b). Fills gaps only; never adds restaurants.
import { DuckDBInstance } from "@duckdb/node-api";
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import type { Region } from "@/lib/regions";
import { websiteOverride } from "../overrides";
import { distanceMeters, nameSimilarity } from "./names";
import { normalizeWebsite, siteKey } from "./site";

export const MATCH_MIN_SIMILARITY = 0.85;
export const MATCH_MAX_METERS = 75;

const BUCKET = "overturemaps-us-west-2";

export interface OverturePlace {
  id: string;
  name: string;
  lat: number;
  lng: number;
  websites: string[];
}

// Newest release folder in the public bucket, e.g. "2026-11-18.0". OVERTURE_RELEASE overrides it.
export async function latestRelease(userAgent: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  if (process.env.OVERTURE_RELEASE) return process.env.OVERTURE_RELEASE;
  const res = await fetchImpl(`https://${BUCKET}.s3.amazonaws.com/?list-type=2&prefix=release/&delimiter=/`, {
    headers: { "User-Agent": userAgent },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Overture release listing: HTTP ${res.status}`);
  const releases = [...(await res.text()).matchAll(/<Prefix>release\/([^/<]+)\/<\/Prefix>/g)].map((m) => m[1]).sort();
  if (!releases.length) throw new Error("Overture release listing returned no releases");
  return releases[releases.length - 1];
}

export async function fetchOverturePlaces(region: Region, release: string): Promise<OverturePlace[]> {
  const { s, w, n, e } = region.bbox;
  const instance = await DuckDBInstance.create(":memory:");
  const conn = await instance.connect();
  try {
    await conn.run(`INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';`);
    // Points have bbox.xmin = lng and bbox.ymin = lat; filtering on bbox lets DuckDB skip row groups.
    const reader = await conn.runAndReadAll(`
      SELECT id, names.primary AS name, websites, bbox.ymin AS lat, bbox.xmin AS lng
      FROM read_parquet('s3://${BUCKET}/release/${release}/theme=places/type=place/*')
      WHERE bbox.xmin BETWEEN ${w} AND ${e} AND bbox.ymin BETWEEN ${s} AND ${n}
        AND websites IS NOT NULL AND len(websites) > 0 AND names.primary IS NOT NULL
        AND operating_status IS DISTINCT FROM 'permanently_closed'`);
    return reader.getRowObjectsJson().map((r) => ({
      id: String(r.id),
      name: String(r.name),
      lat: Number(r.lat),
      lng: Number(r.lng),
      websites: (r.websites as string[]).filter(Boolean),
    }));
  } finally {
    conn.closeSync();
    instance.closeSync();
  }
}

export interface OvertureMatch {
  place: OverturePlace;
  similarity: number;
  meters: number;
}

// Best place with name similarity ≥0.85 and distance ≤75 m: highest similarity, then nearest.
export function matchOverture(r: { name: string; lat: number; lng: number }, places: readonly OverturePlace[]): OvertureMatch | null {
  let best: OvertureMatch | null = null;
  for (const place of places) {
    // ~0.001° ≈ 111 m: a cheap box check before the real distance.
    if (Math.abs(place.lat - r.lat) > 0.001 || Math.abs(place.lng - r.lng) > 0.0013) continue;
    const meters = distanceMeters(r.lat, r.lng, place.lat, place.lng);
    if (meters > MATCH_MAX_METERS) continue;
    const similarity = nameSimilarity(r.name, place.name);
    if (similarity < MATCH_MIN_SIMILARITY) continue;
    if (!best || similarity > best.similarity || (similarity === best.similarity && meters < best.meters)) {
      best = { place, similarity, meters };
    }
  }
  return best;
}

export interface GapFillSummary {
  candidates: number;
  filled: number;
  samples: { name: string; overture: string; website: string; similarity: number; meters: number }[];
}

export async function fillWebsiteGaps(db: Db, region: Region, places: readonly OverturePlace[], now: string): Promise<GapFillSummary> {
  const gaps = await db
    .select()
    .from(restaurants)
    .where(and(eq(restaurants.regionSlug, region.slug), eq(restaurants.status, "active"), isNull(restaurants.website)));
  const summary: GapFillSummary = { candidates: gaps.length, filled: 0, samples: [] };

  await db.transaction(async (tx) => {
    for (const r of gaps) {
      if (websiteOverride(r.osmType, r.osmId)) continue; // a manual correction is final
      const m = matchOverture(r, places);
      const website = m && normalizeWebsite(m.place.websites[0]);
      if (!m || !website) continue;
      await tx
        .update(restaurants)
        .set({ website, websiteSource: "overture", siteKey: siteKey(website), overtureId: m.place.id, updatedAt: now })
        .where(eq(restaurants.id, r.id));
      summary.filled++;
      summary.samples.push({ name: r.name, overture: m.place.name, website, similarity: m.similarity, meters: m.meters });
    }
  });
  return summary;
}
