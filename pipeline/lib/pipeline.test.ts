import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type Db } from "@/lib/db";
import { osmRemaps, restaurants } from "@/lib/db/schema";
import { getRegion, localDate } from "@/lib/regions";
import { WEBSITE_OVERRIDES } from "../overrides";
import { ingestPlaces } from "./ingest";
import { nameSimilarity, normalizeName, uniqueSlug } from "./names";
import { overpassQuery, parseOverpass, type OsmPlace, type OverpassResponse } from "./osm";
import { fetchOverpass } from "./overpass";
import { fillWebsiteGaps, matchOverture, type OverturePlace } from "./overture";
import { isSocialOrAggregator, normalizeWebsite, siteKey } from "./site";

const berkeley = getRegion("berkeley-ca");
const fixture = JSON.parse(readFileSync("test/fixtures/overpass/berkeley-sample.json", "utf8")) as OverpassResponse;
const T1 = "2026-12-01T10:00:00.000Z";
const T2 = "2026-12-02T10:00:00.000Z";

describe("regions", () => {
  it("formats local dates in the region tz", () => {
    expect(localDate(berkeley.tz, new Date("2026-12-02T06:00:00Z"))).toBe("2026-12-01");
  });
  it("rejects unknown regions", () => {
    expect(() => getRegion("nowhere")).toThrow(/Unknown region/);
  });
});

describe("overpass query + parsing", () => {
  it("builds the exact §4.1 query", () => {
    expect(overpassQuery(berkeley)).toBe(
      '[out:json][timeout:120];(nwr[amenity~"^(restaurant|cafe|fast_food|ice_cream|pub|bar)$"][name](37.845,-122.325,37.905,-122.235);nwr[shop=bakery][name](37.845,-122.325,37.905,-122.235););out center tags;',
    );
  });

  const places = parseOverpass(fixture, berkeley);
  const byId = (id: number) => places.find((p) => p.osmId === id)!;

  it("skips elements without a name or coordinates", () => {
    expect(places.map((p) => p.osmId)).toEqual([1001, 2002, 1003, 1004, 1005, 1006, 1007]);
  });

  it("reads tags, centers and website precedence", () => {
    expect(byId(1001)).toMatchObject({
      address: "1517 Shattuck Avenue",
      website: "https://www.chezexample.com/",
      websiteMenu: "https://www.chezexample.com/menu",
      osmGf: null,
      closed: false,
    });
    expect(byId(2002)).toMatchObject({ lat: 37.8702, website: "https://gfcafe.example/", osmGf: "only", city: "Berkeley" });
    expect(byId(1003)).toMatchObject({ amenity: "bakery", website: "http://morningbakery.example/home" });
    expect(byId(1004).brandWikidata).toBe("Q465751");
    expect(byId(1006).closed).toBe(true);
  });
});

describe("fetchOverpass failover", () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

  it("retries 502s with backoff, then fails over to the next endpoint", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      calls.push(String(url));
      return String(url).includes("a.example") ? new Response("busy", { status: 502 }) : ok({ elements: [] });
    }) as unknown as typeof fetch;
    const sleeps: number[] = [];
    const res = await fetchOverpass("q", {
      userAgent: "test",
      endpoints: ["https://a.example/api", "https://b.example/api"],
      fetchImpl,
      sleep: async (ms) => void sleeps.push(ms),
      baseDelayMs: 10,
    });
    expect(res.elements).toEqual([]);
    expect(calls).toEqual(["https://a.example/api", "https://a.example/api", "https://a.example/api", "https://b.example/api"]);
    expect(sleeps).toEqual([10, 20]);
  });

  it("treats a timeout remark as a failure and moves on", async () => {
    let n = 0;
    const fetchImpl = (async () =>
      n++ === 0 ? ok({ elements: [], remark: "runtime error: Query timed out" }) : ok({ elements: [{ type: "node", id: 1 }] })) as unknown as typeof fetch;
    const res = await fetchOverpass("q", { userAgent: "t", endpoints: ["https://a", "https://b"], fetchImpl, sleep: async () => {}, baseDelayMs: 0 });
    expect(res.elements).toHaveLength(1);
  });

  it("does not retry a 400 on the same endpoint", async () => {
    const fetchImpl = vi.fn(async () => new Response("bad", { status: 400 })) as unknown as typeof fetch;
    await expect(
      fetchOverpass("q", { userAgent: "t", endpoints: ["https://a", "https://b"], fetchImpl, sleep: async () => {} }),
    ).rejects.toThrow(/All Overpass endpoints failed/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe("names + sites", () => {
  it("normalizes names across sources", () => {
    expect(normalizeName("Café Rouge & Co.")).toBe("rouge");
    expect(normalizeName("The Restaurant")).toBe("the restaurant");
    expect(nameSimilarity("Chez Panisse", "Chez Panisse Restaurant")).toBe(1);
    expect(nameSimilarity("Joe's Pizza", "Joes Pizza")).toBe(1);
    expect(nameSimilarity("Thai Basil", "Thai Garden")).toBeLessThan(0.85);
  });

  it("generates unique slugs", () => {
    const taken = new Set<string>();
    expect(uniqueSlug("Café Rouge", "Berkeley", taken)).toBe("cafe-rouge-berkeley");
    expect(uniqueSlug("Cafe Rouge", "Berkeley", taken)).toBe("cafe-rouge-berkeley-2");
  });

  it("computes site keys that share chains but not multi-tenant hosts", () => {
    expect(siteKey("https://locations.chipotle.com/ca/berkeley/x")).toBe("chipotle.com");
    expect(siteKey("https://www.chipotle.com/")).toBe("chipotle.com");
    expect(siteKey("https://places.singleplatform.com/joes-diner/menu")).toBe("places.singleplatform.com/joes-diner");
    expect(siteKey("https://joes.square.site/")).toBe("joes.square.site");
    expect(siteKey("https://www.instagram.com/cornerpub/")).toBe("instagram.com/cornerpub");
    expect(siteKey("http://www.yelp.com/biz/the-hot-shop-albany")).toBe("yelp.com/biz/the-hot-shop-albany");
    expect(siteKey("http://www.yelp.com/biz/artichoke-basilles-pizza-berkeley")).not.toBe(
      siteKey("http://www.yelp.com/biz/the-hot-shop-albany"),
    );
    expect(siteKey("https://example.co.uk/menu")).toBe("example.co.uk");
    expect(siteKey("https://dining.berkeley.edu/campus-restaurants/browns/")).toBe(
      "dining.berkeley.edu/campus-restaurants/browns",
    );
    expect(siteKey("https://dining.berkeley.edu/campus-restaurants/local-x-design/")).not.toBe(
      siteKey("https://dining.berkeley.edu/campus-restaurants/browns/"),
    );
  });

  it("normalizes websites and spots social/aggregator links", () => {
    expect(normalizeWebsite("example.com/menu")).toBe("https://example.com/menu");
    expect(normalizeWebsite("not a url")).toBeNull();
    expect(isSocialOrAggregator("https://instagram.com/x")).toBe(true);
    expect(isSocialOrAggregator("https://www.yelp.com/biz/x")).toBe(true);
    expect(isSocialOrAggregator("https://www.google.com/maps/place/x")).toBe(true);
    expect(isSocialOrAggregator("http://www.citysearch.com/profile/1029589/berkeley_ca/caffe_strada.html")).toBe(true);
    expect(isSocialOrAggregator("https://www.findmeglutenfree.com/biz/zacharys/1234")).toBe(true);
    expect(isSocialOrAggregator("https://www.reddit.com/r/Celiac/")).toBe(true);
    expect(isSocialOrAggregator("https://www.groupon.com/biz/berkeley/x")).toBe(true);
    expect(isSocialOrAggregator("https://some-cafe.hub.biz/")).toBe(true);
    expect(isSocialOrAggregator("https://www.chezexample.com/")).toBe(false);
  });
});

describe("ingestPlaces", () => {
  let db: Db;
  beforeEach(async () => {
    db = (await openDb(":memory:")).db;
    await migrate(db, { migrationsFolder: "./drizzle" });
  });

  const places = () => parseOverpass(fixture, berkeley);

  it("inserts once and a re-run creates no duplicates", async () => {
    const first = await ingestPlaces(db, berkeley, places(), T1);
    expect(first).toMatchObject({ inserted: 7, updated: 0, closed: 1 });
    const second = await ingestPlaces(db, berkeley, places(), T2);
    expect(second).toMatchObject({ inserted: 0, updated: 7, markedMissing: 0 });
    const rows = await db.select().from(restaurants);
    expect(rows).toHaveLength(7);
    const chez = rows.find((r) => r.osmId === 1001)!;
    expect(chez).toMatchObject({ slug: "chez-example-berkeley", siteKey: "chezexample.com", lastSeenAt: T2, ingestedAt: T1, status: "active" });
    expect(rows.find((r) => r.osmId === 1006)!.status).toBe("closed");
  });

  it("marks vanished features missing and never regenerates slugs", async () => {
    await ingestPlaces(db, berkeley, places(), T1);
    const renamed = places()
      .filter((p) => p.osmId !== 1007)
      .map((p) => (p.osmId === 1001 ? { ...p, name: "Chez Example Bistro" } : p));
    const s = await ingestPlaces(db, berkeley, renamed, T2);
    expect(s.markedMissing).toBe(1);
    const [thai] = await db.select().from(restaurants).where(eq(restaurants.osmId, 1007));
    expect(thai.status).toBe("missing");
    const [chez] = await db.select().from(restaurants).where(eq(restaurants.osmId, 1001));
    expect(chez).toMatchObject({ name: "Chez Example Bistro", slug: "chez-example-berkeley" });
  });

  it("remaps a re-mapped feature (same name within 50 m) instead of inserting", async () => {
    await ingestPlaces(db, berkeley, places(), T1);
    const [before] = await db.select().from(restaurants).where(eq(restaurants.osmId, 1007));
    const moved: OsmPlace[] = places().map((p) => (p.osmId === 1007 ? { ...p, osmType: "way", osmId: 3007, lat: p.lat + 0.0001 } : p));
    const s = await ingestPlaces(db, berkeley, moved, T2);
    expect(s).toMatchObject({ remapped: 1, inserted: 0, markedMissing: 0 });
    const [after] = await db.select().from(restaurants).where(eq(restaurants.osmId, 3007));
    expect(after.id).toBe(before.id);
    expect(after.slug).toBe(before.slug);
    expect(await db.select().from(osmRemaps)).toMatchObject([{ oldKey: "node/1007", newKey: "way/3007" }]);
  });

  it("keeps an Overture website until OSM gains one", async () => {
    await ingestPlaces(db, berkeley, places(), T1);
    await db.update(restaurants).set({ website: "https://thai.example/", websiteSource: "overture" }).where(eq(restaurants.osmId, 1007));
    await ingestPlaces(db, berkeley, places(), T2);
    const [thai] = await db.select().from(restaurants).where(eq(restaurants.osmId, 1007));
    expect(thai).toMatchObject({ website: "https://thai.example/", websiteSource: "overture" });
  });
});

describe("website overrides", () => {
  afterEach(() => {
    delete WEBSITE_OVERRIDES["node/1001"];
    delete WEBSITE_OVERRIDES["node/1007"];
  });

  it("removes a wrong link and stops Overture from filling it back", async () => {
    const db = (await openDb(":memory:")).db;
    await migrate(db, { migrationsFolder: "./drizzle" });
    WEBSITE_OVERRIDES["node/1001"] = { website: null, reason: "test", added: "2026-12-02" };
    WEBSITE_OVERRIDES["node/1007"] = { website: "https://right.example/", reason: "test", added: "2026-12-02" };
    await ingestPlaces(db, berkeley, parseOverpass(fixture, berkeley), T1);
    const s = await fillWebsiteGaps(
      db,
      berkeley,
      [{ id: "ov", name: "Chez Example", lat: 37.8796, lng: -122.2691, websites: ["https://wrong.example"] }],
      T2,
    );
    expect(s.filled).toBe(0);
    const [chez] = await db.select().from(restaurants).where(eq(restaurants.osmId, 1001));
    expect(chez).toMatchObject({ website: null, websiteSource: null, siteKey: null });
    const [thai] = await db.select().from(restaurants).where(eq(restaurants.osmId, 1007));
    expect(thai).toMatchObject({ website: "https://right.example/", websiteSource: "override", siteKey: "right.example" });
  });

  it("only overrides verified Berkeley problems", () => {
    expect(WEBSITE_OVERRIDES["node/318886214"]?.website).toBeNull();
  });
});

describe("Overture gap-fill", () => {
  const ov = (o: Partial<OverturePlace>): OverturePlace => ({ id: "ov1", name: "No Website Thai", lat: 37.8611, lng: -122.2541, websites: ["https://nowebsitethai.example"], ...o });

  it("matches on name similarity ≥0.85 within 75 m", () => {
    const r = { name: "No Website Thai", lat: 37.8611, lng: -122.2541 };
    expect(matchOverture(r, [ov({})])?.similarity).toBe(1);
    expect(matchOverture(r, [ov({ lat: 37.8611 + 0.0009 })])).toBeNull(); // ~100 m away
    expect(matchOverture(r, [ov({ name: "Totally Different Grill" })])).toBeNull();
    const best = matchOverture(r, [ov({ id: "far", lat: 37.8615 }), ov({ id: "near" })]);
    expect(best?.place.id).toBe("near");
  });

  it("fills only active places that have no website", async () => {
    const db = (await openDb(":memory:")).db;
    await migrate(db, { migrationsFolder: "./drizzle" });
    await ingestPlaces(db, berkeley, parseOverpass(fixture, berkeley), T1);
    const s = await fillWebsiteGaps(db, berkeley, [ov({}), ov({ id: "ov2", name: "Old Diner", lat: 37.8601, lng: -122.2531 })], T2);
    expect(s).toMatchObject({ candidates: 1, filled: 1 });
    const [thai] = await db.select().from(restaurants).where(eq(restaurants.osmId, 1007));
    expect(thai).toMatchObject({ website: "https://nowebsitethai.example/", websiteSource: "overture", overtureId: "ov1", siteKey: "nowebsitethai.example" });
  });
});
