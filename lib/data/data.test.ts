import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, it } from "vitest";
import { openDb, type Db } from "@/lib/db";
import { crawlAttempts, dishes, evidenceDocs, extractions, restaurantDocs, restaurants, scores } from "@/lib/db/schema";
import { getRegion } from "@/lib/regions";
import type { Evidence, ExtractedFacts, Fact } from "@/lib/scoring/types";
import { runScore } from "../../pipeline/04-score";
import { ListParams, MapParams } from "./params";
import { getRestaurant, listRestaurants, mapPoints, regionCounts } from "./queries";
import { osmFallback } from "./scoreInput";

const now = "2026-12-02T00:00:00Z";
const berkeley = getRegion("berkeley-ca");
const unknown = { value: "unknown", evidence: [] } as Fact<string>;
const quote = (span: string): Evidence => ({ kind: "quote", doc_id: "1", url: "https://chez.example/menu", span, quote_match: "exact", observed_at: now, scope: "location" });

function facts(over: Partial<Record<keyof ExtractedFacts, unknown>>): ExtractedFacts {
  return {
    dedicated_gf: unknown,
    gf_labeling: unknown,
    gf_options: unknown,
    dedicated_fryer: unknown,
    separate_grill: unknown,
    separate_pasta_water: unknown,
    separate_toaster_or_oven: unknown,
    separate_prep_area: unknown,
    cross_contact: unknown,
    certification: unknown,
    flour_heavy_kitchen: unknown,
    menu_complete: true,
    short_summary: "Items are marked GF.",
    ...over,
  } as ExtractedFacts;
}

async function seed(): Promise<Db> {
  const db = (await openDb(":memory:")).db;
  await migrate(db, { migrationsFolder: "./drizzle" });
  const base = { regionSlug: "berkeley-ca", status: "active", ingestedAt: now, updatedAt: now, lastSeenAt: now };
  await db.insert(restaurants).values([
    { ...base, osmType: "node", osmId: 1, slug: "chez", name: "Chez Example", amenity: "restaurant", lat: 37.87, lng: -122.27, siteKey: "chez.example" },
    { ...base, osmType: "node", osmId: 2, slug: "thin", name: "Thin Cafe", amenity: "cafe", lat: 37.88, lng: -122.26 },
    { ...base, osmType: "node", osmId: 3, slug: "osm-only", name: "Only GF Bakery", amenity: "bakery", lat: 37.86, lng: -122.25, osmGf: "only" },
    { ...base, osmType: "node", osmId: 4, slug: "nothing", name: "Aardvark Diner", amenity: "restaurant", lat: 37.89, lng: -122.3 },
    { ...base, osmType: "node", osmId: 5, slug: "pub", name: "The Pub", amenity: "pub", lat: 37.87, lng: -122.27 },
    { ...base, osmType: "node", osmId: 6, slug: "far", name: "Far Away", amenity: "restaurant", lat: 40, lng: -100 },
  ]);
  await db.insert(evidenceDocs).values({ siteKey: "chez.example", url: "https://chez.example/menu", kind: "html", docRole: "menu", textSha256: "m", text: "menu", fetchedAt: now });
  await db.insert(restaurantDocs).values({ restaurantId: 1, docId: 1, scope: "location" });
  const ex = (restaurantId: number, f: ExtractedFacts) => ({
    restaurantId, model: "m", promptVersion: "extract.v2", inputHash: "i", extractorHash: "x", factsJson: f, createdAt: now,
  });
  await db.insert(extractions).values([
    ex(1, facts({ gf_labeling: { value: "clear_marks", evidence: [quote("Salmon (GF)")] }, dedicated_fryer: { value: "yes", evidence: [quote("dedicated fryer")] }, flour_heavy_kitchen: { value: "yes", evidence: [quote("bread baked in house")] } })),
    ex(2, facts({ cross_contact: { value: "disclaimer_only", evidence: [quote("cannot guarantee")] } })),
  ]);
  await db.insert(dishes).values({
    restaurantId: 1, dishKey: "k-pizza", name: "Margherita Pizza", category: "pizza", cookingMethods: ["baked_shared_oven"], gfMarked: "not_marked",
    prepNotes: [], evidenceJson: [quote("Margherita Pizza 18")], docRole: "menu", firstSeenAt: now, lastSeenAt: now,
  });
  await db.insert(crawlAttempts).values({ restaurantId: 4, runId: "r", status: "blocked", detail: "403", at: now });
  return db;
}

describe("OSM fallback", () => {
  it("maps diet:gluten_free to facts with osm_tag evidence", () => {
    const f = osmFallback({ osmGf: "only", osmType: "node", osmId: 3, lastSeenAt: now, updatedAt: now } as never);
    expect(f.dedicated_gf).toMatchObject({ value: "yes", evidence: [{ kind: "osm_tag", span: "diet:gluten_free=only", url: "https://www.openstreetmap.org/node/3" }] });
    expect(osmFallback({ osmGf: "limited" } as never).gf_options?.value).toBe("few");
    expect(osmFallback({ osmGf: null } as never)).toEqual({});
  });
});

describe("04-score + queries", () => {
  // chez: clear marks + dedicated fryer + in-house dough, cuisine unknown (prior 50) → 79.35 − 3 → 76.
  // thin: only a "cannot guarantee" disclaimer (2/10) → 36. osm-only: OSM "only" tag (w 0.5) gets no
  // dedicated-GF floor → 50. nothing / far: no facts → 50.
  it("writes formula v1 scores once per output, with coverage and labels", async () => {
    const db = await seed();
    const first = await runScore(db, berkeley, { now: new Date(now), log: () => {} });
    expect(first.inserted).toBe(6);
    expect(first.counts).toEqual({ evidence: 1, thin: 2, no_evidence: 3 });
    expect(first.labels).toEqual({ "Extra caution": 1, "Not recommended": 5 });
    expect((await runScore(db, berkeley, { now: new Date(now), log: () => {} })).inserted).toBe(0);
    const rows = await db.select().from(scores);
    expect(rows.every((s) => s.formulaVersion === "v1" && s.profile === "strict" && Number.isInteger(s.score))).toBe(true);
  });

  it("lists food places by score, then confidence, then name, with chips", async () => {
    const db = await seed();
    await runScore(db, berkeley, { now: new Date(now), log: () => {} });
    const { items, total } = await listRestaurants(db, { region: "berkeley-ca" });
    expect(total).toBe(5); // the pub is hidden by default
    expect(items.map((i) => [i.slug, i.score])).toEqual([
      ["chez", 76],
      ["nothing", 50],
      ["far", 50],
      ["osm-only", 50],
      ["thin", 36],
    ]);
    expect(items[0]).toMatchObject({ label: "Extra caution", chips: ["GF items marked", "Dedicated fryer", "3 verified facts"] });
    expect(items.find((i) => i.slug === "osm-only")?.chips).toContain("100% GF");
    expect((await listRestaurants(db, { region: "berkeley-ca", includeBars: true })).total).toBe(6);
    expect((await listRestaurants(db, { region: "berkeley-ca", q: "chez" })).items.map((i) => i.slug)).toEqual(["chez"]);
    expect((await listRestaurants(db, { region: "berkeley-ca", chip: "Dedicated fryer" })).total).toBe(1);
    expect((await listRestaurants(db, { region: "berkeley-ca", minScore: 60 })).items.map((i) => i.slug)).toEqual(["chez"]);
    expect((await listRestaurants(db, { region: "berkeley-ca", label: "Not recommended" })).total).toBe(4);
    expect(await regionCounts(db, "berkeley-ca")).toEqual({
      total: 5,
      coverage: { evidence: 1, thin: 2, no_evidence: 2 },
      labels: { "Extra caution": 1, "Not recommended": 2 },
    });
  });

  it("finds places by dish name, at every score", async () => {
    const db = await seed();
    await runScore(db, berkeley, { now: new Date(now), log: () => {} });
    const { items } = await listRestaurants(db, { region: "berkeley-ca", q: "margherita" });
    expect(items.map((i) => [i.slug, i.matchedDishes])).toEqual([["chez", ["Margherita Pizza"]]]);
  });

  it("returns map points inside the bbox, 65+ by default, with the count in view", async () => {
    const db = await seed();
    await runScore(db, berkeley, { now: new Date(now), log: () => {} });
    const box = { swLat: 37.84, swLng: -122.33, neLat: 37.91, neLng: -122.23 };
    const def = await mapPoints(db, "berkeley-ca", box);
    expect([def.points.map((p) => p.slug), def.inView]).toEqual([["chez"], 4]);
    const all = await mapPoints(db, "berkeley-ca", box, 0);
    expect(all.points.map((p) => p.slug).sort()).toEqual(["chez", "nothing", "osm-only", "thin"]);
    expect(all.points.find((p) => p.slug === "chez")).toMatchObject({ score: 76, label: "Extra caution", coverage: "evidence" });
  });

  it("builds the restaurant detail: score, caps, pathways, dish risks, docs and crawl status", async () => {
    const db = await seed();
    await runScore(db, berkeley, { now: new Date(now), log: () => {} });
    const d = (await getRestaurant(db, "chez"))!;
    expect(d.score).toMatchObject({ coverage: "evidence", score: 76, label: "Extra caution", caps: ["minus_3_in_house_dough"] });
    expect(d.score!.tags).toEqual(["no_user_backed_data"]);
    expect(d.score!.breakdown.find((b) => b.factor === "dedicated_fryer")?.evidence[0].span).toBe("dedicated fryer");
    expect(d.score!.pathways.find((p) => p.pathway === "airborne_flour")?.status).toBe("confirmed");
    expect(d.dishes[0].risk?.tier).toBe("contains_gluten");
    expect(d.docs).toHaveLength(1);
    expect(d.summary).toBe("Items are marked GF.");
    expect(d.osmUrl).toBe("https://www.openstreetmap.org/node/1");

    const blocked = (await getRestaurant(db, "nothing"))!;
    expect(blocked.score).toMatchObject({ coverage: "no_evidence", score: 50, tags: ["no_evidence", "no_user_backed_data"] });
    expect(blocked.crawl?.text).toMatch(/blocks automated access/);
    expect(await getRestaurant(db, "missing")).toBeNull();
  });
});

describe("query params", () => {
  it("validates list params with defaults and limits", () => {
    expect(ListParams.parse({ region: "berkeley-ca" })).toMatchObject({ limit: 50, offset: 0 });
    expect(ListParams.safeParse({ region: "berkeley-ca", limit: "101" }).success).toBe(false);
    expect(ListParams.safeParse({ region: "atlantis" }).success).toBe(false);
  });

  it("rejects map boxes over 0.5° or with swapped corners", () => {
    const ok = { region: "berkeley-ca", swLat: "37.8", swLng: "-122.4", neLat: "37.9", neLng: "-122.2" };
    expect(MapParams.safeParse(ok).success).toBe(true);
    expect(MapParams.safeParse({ ...ok, swLat: "37.0" }).success).toBe(false);
    expect(MapParams.safeParse({ ...ok, swLat: "38.0" }).success).toBe(false);
  });
});
