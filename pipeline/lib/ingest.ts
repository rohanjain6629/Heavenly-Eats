// Upsert OSM places into `restaurants` (CLAUDE.md §4.1, §3 osm_remaps).
import { eq } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { osmRemaps, restaurants } from "@/lib/db/schema";
import { FOOD_AMENITIES, type Region } from "@/lib/regions";
import { websiteOverride } from "../overrides";
import { distanceMeters, normalizeName, uniqueSlug } from "./names";
import type { OsmPlace } from "./osm";
import { siteKey } from "./site";

export const REMAP_MAX_METERS = 50;

export interface IngestSummary {
  fetched: number;
  inserted: number;
  updated: number;
  remapped: number;
  markedMissing: number;
  closed: number;
}

type Row = typeof restaurants.$inferSelect;
const key = (type: string | null, id: number | null) => `${type}/${id}`;

function placeFields(p: OsmPlace, existing: Row | undefined, now: string) {
  // OSM is the source of truth for the website when it has one. An Overture-filled website is kept
  // until OSM gains one; an OSM website that disappeared is cleared.
  let website = existing?.website ?? null;
  let websiteSource = existing?.websiteSource ?? null;
  const override = websiteOverride(p.osmType, p.osmId);
  if (override) {
    website = override.website;
    websiteSource = override.website ? "override" : null;
  } else if (p.website) {
    website = p.website;
    websiteSource = "osm";
  } else if (websiteSource !== "overture") {
    website = null;
    websiteSource = null;
  }
  return {
    osmType: p.osmType,
    osmId: p.osmId,
    name: p.name,
    lat: p.lat,
    lng: p.lng,
    address: p.address,
    city: p.city,
    cuisine: p.cuisine,
    amenity: p.amenity,
    website,
    websiteSource,
    websiteMenu: p.websiteMenu,
    siteKey: website ? siteKey(website) : null,
    brandWikidata: p.brandWikidata,
    phone: p.phone,
    openingHours: p.openingHours,
    osmGf: p.osmGf,
    status: p.closed ? "closed" : "active",
    lastSeenAt: now,
    updatedAt: now,
  };
}

export async function ingestPlaces(db: Db, region: Region, places: OsmPlace[], now: string): Promise<IngestSummary> {
  const summary: IngestSummary = { fetched: places.length, inserted: 0, updated: 0, remapped: 0, markedMissing: 0, closed: 0 };

  await db.transaction(async (tx) => {
    const existing = await tx.select().from(restaurants).where(eq(restaurants.regionSlug, region.slug));
    const byKey = new Map(existing.filter((r) => r.osmType).map((r) => [key(r.osmType, r.osmId), r]));
    const taken = new Set((await tx.select({ slug: restaurants.slug }).from(restaurants)).map((r) => r.slug));
    const incoming = new Set(places.map((p) => key(p.osmType, p.osmId)));

    // Rows whose OSM feature vanished this run: candidates for a remap, otherwise missing.
    const unseen = existing.filter((r) => r.osmType && !incoming.has(key(r.osmType, r.osmId)));

    for (const p of places) {
      if (p.closed) summary.closed++;
      const current = byKey.get(key(p.osmType, p.osmId));
      if (current) {
        await tx.update(restaurants).set(placeFields(p, current, now)).where(eq(restaurants.id, current.id));
        summary.updated++;
        continue;
      }

      // Same normalized name within 50 m of a vanished feature = the same place re-mapped in OSM
      // (e.g. node → building way). Keep the row (and every FK pointing at it) and log the remap.
      const name = normalizeName(p.name);
      const i = unseen.findIndex(
        (r) => normalizeName(r.name) === name && distanceMeters(r.lat, r.lng, p.lat, p.lng) <= REMAP_MAX_METERS,
      );
      if (i >= 0) {
        const old = unseen.splice(i, 1)[0];
        await tx.update(restaurants).set(placeFields(p, old, now)).where(eq(restaurants.id, old.id));
        await tx.insert(osmRemaps).values({
          oldKey: key(old.osmType, old.osmId),
          newKey: key(p.osmType, p.osmId),
          reason: `same name within ${Math.round(distanceMeters(old.lat, old.lng, p.lat, p.lng))} m`,
          at: now,
        });
        summary.remapped++;
        continue;
      }

      await tx.insert(restaurants).values({
        ...placeFields(p, undefined, now),
        slug: uniqueSlug(p.name, p.city, taken),
        regionSlug: region.slug,
        ingestedAt: now,
      });
      summary.inserted++;
    }

    for (const r of unseen) {
      if (r.status === "missing") continue;
      await tx.update(restaurants).set({ status: "missing", updatedAt: now }).where(eq(restaurants.id, r.id));
      summary.markedMissing++;
    }
  });

  return summary;
}

export interface CoverageStats {
  active: number;
  food: number;
  foodWithWebsite: number;
  byAmenity: Record<string, number>;
  bySource: Record<string, number>;
}

export async function regionStats(db: Db, region: Region): Promise<CoverageStats> {
  const rows = await db
    .select({ amenity: restaurants.amenity, website: restaurants.website, source: restaurants.websiteSource, status: restaurants.status })
    .from(restaurants)
    .where(eq(restaurants.regionSlug, region.slug));
  const active = rows.filter((r) => r.status === "active");
  const food = active.filter((r) => (FOOD_AMENITIES as readonly string[]).includes(r.amenity ?? ""));
  const count = (xs: (string | null)[]) => xs.reduce<Record<string, number>>((m, x) => ((m[x ?? "none"] = (m[x ?? "none"] ?? 0) + 1), m), {});
  return {
    active: active.length,
    food: food.length,
    foodWithWebsite: food.filter((r) => r.website).length,
    byAmenity: count(active.map((r) => r.amenity)),
    bySource: count(food.map((r) => r.source)),
  };
}

export function formatCoverage(s: CoverageStats): string {
  const pct = s.food ? ((100 * s.foodWithWebsite) / s.food).toFixed(0) : "0";
  return `${s.foodWithWebsite}/${s.food} food places have a website (${pct}%)`;
}
