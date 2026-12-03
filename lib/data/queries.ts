// Read-only queries behind the pages and API routes (§7, §8). Server-only: they call lib/db directly.
// While scores are pending, lists sort by coverage, then the number of verified facts, then name.
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { crawlAttempts, restaurants, scores } from "@/lib/db/schema";
import { FOOD_AMENITIES } from "@/lib/regions";
import type { Coverage, DishRisk, PathwayStatus, Profile, ScoreOutput } from "@/lib/scoring/types";
import { currentDishes, currentDocsMeta, latestExtraction, osmUrl } from "./scoreInput";

type Restaurant = typeof restaurants.$inferSelect;
type ScoreRow = typeof scores.$inferSelect;
export type Breakdown = ScoreOutput["breakdown"];

export const COVERAGE_RANK: Record<Coverage, number> = { evidence: 0, thin: 1, no_evidence: 2 };
const isFood = (r: Pick<Restaurant, "amenity">) => (FOOD_AMENITIES as readonly string[]).includes(r.amenity ?? "");

export interface ListItem {
  slug: string;
  name: string;
  amenity: string | null;
  cuisine: string | null;
  address: string | null;
  lat: number;
  lng: number;
  coverage: Coverage;
  label: string | null;
  verifiedFacts: number;
  chips: string[];
}

const knownFacts = (b: Breakdown) => b.filter((f) => f.value !== "unknown");

// "GF menu", "Dedicated fryer", "100% GF", "4 verified facts" (§8).
export function chipsFor(b: Breakdown): string[] {
  const v = (k: string) => b.find((f) => f.factor === k)?.value;
  const chips: string[] = [];
  if (v("dedicated_gf") === "yes") chips.push("100% GF");
  if (v("gf_labeling") === "dedicated_menu") chips.push("GF menu");
  else if (v("gf_labeling") === "clear_marks") chips.push("GF items marked");
  if (v("dedicated_fryer") === "yes") chips.push("Dedicated fryer");
  const n = knownFacts(b).length;
  if (n) chips.push(`${n} verified fact${n === 1 ? "" : "s"}`);
  return chips;
}

async function currentScores(db: Db, rows: Restaurant[], profile: Profile): Promise<Map<number, ScoreRow>> {
  const ids = rows
    .map((r) => (r.currentScoreIds as Record<string, number> | null)?.[profile])
    .filter((id): id is number => typeof id === "number");
  const out = new Map<number, ScoreRow>();
  for (let i = 0; i < ids.length; i += 500) {
    for (const s of await db.select().from(scores).where(inArray(scores.id, ids.slice(i, i + 500)))) out.set(s.restaurantId, s);
  }
  return out;
}

function toItem(r: Restaurant, s: ScoreRow | undefined): ListItem {
  const breakdown = (s?.breakdownJson as Breakdown | undefined) ?? [];
  return {
    slug: r.slug,
    name: r.name,
    amenity: r.amenity,
    cuisine: r.cuisine,
    address: r.address,
    lat: r.lat,
    lng: r.lng,
    coverage: (s?.coverage as Coverage | undefined) ?? "no_evidence",
    label: s?.label ?? null,
    verifiedFacts: knownFacts(breakdown).length,
    chips: chipsFor(breakdown),
  };
}

const byPendingOrder = (a: ListItem, b: ListItem) =>
  COVERAGE_RANK[a.coverage] - COVERAGE_RANK[b.coverage] || b.verifiedFacts - a.verifiedFacts || a.name.localeCompare(b.name);

async function regionItems(db: Db, region: string, profile: Profile, includeBars: boolean): Promise<ListItem[]> {
  const rows = (
    await db
      .select()
      .from(restaurants)
      .where(and(eq(restaurants.regionSlug, region), eq(restaurants.status, "active")))
  ).filter((r) => includeBars || isFood(r));
  const s = await currentScores(db, rows, profile);
  return rows.map((r) => toItem(r, s.get(r.id))).sort(byPendingOrder);
}

export interface ListQuery {
  region: string;
  q?: string;
  coverage?: Coverage;
  chip?: string;
  includeBars?: boolean;
  profile?: Profile;
  limit?: number;
  offset?: number;
}

export async function listRestaurants(db: Db, query: ListQuery) {
  const all = await regionItems(db, query.region, query.profile ?? "celiac", query.includeBars ?? false);
  const q = query.q?.trim().toLowerCase();
  const filtered = all.filter(
    (i) =>
      (!q || i.name.toLowerCase().includes(q) || (i.cuisine ?? "").toLowerCase().includes(q)) &&
      (!query.coverage || i.coverage === query.coverage) &&
      (!query.chip || i.chips.some((c) => c === query.chip || (query.chip === "verified" && c.endsWith("verified facts")))),
  );
  const offset = query.offset ?? 0;
  const limit = query.limit ?? 50;
  return { total: filtered.length, items: filtered.slice(offset, offset + limit) };
}

export async function coverageCounts(db: Db, region: string): Promise<Record<Coverage, number> & { total: number }> {
  const items = await regionItems(db, region, "celiac", false);
  const counts = { evidence: 0, thin: 0, no_evidence: 0, total: items.length };
  for (const i of items) counts[i.coverage]++;
  return counts;
}

export interface MapPoint {
  slug: string;
  name: string;
  lat: number;
  lng: number;
  coverage: Coverage;
  label: string | null;
}

export const MAX_MAP_POINTS = 2000;

export async function mapPoints(
  db: Db,
  region: string,
  bbox: { swLat: number; swLng: number; neLat: number; neLng: number },
): Promise<MapPoint[]> {
  const items = await regionItems(db, region, "celiac", false);
  return items
    .filter((i) => i.lat >= bbox.swLat && i.lat <= bbox.neLat && i.lng >= bbox.swLng && i.lng <= bbox.neLng)
    .slice(0, MAX_MAP_POINTS)
    .map(({ slug, name, lat, lng, coverage, label }) => ({ slug, name, lat, lng, coverage, label }));
}

// Plain-English crawl statuses for "Why so little info?" (§8).
export const CRAWL_STATUS_TEXT: Record<string, string> = {
  ok: "We read their website.",
  rendered_ok: "We read their website (it needed a full browser to load).",
  no_website: "We couldn't find a website for this place in OpenStreetMap or Overture.",
  social_or_aggregator: "Their only link is a social media, delivery or directory page, which we don't read.",
  robots_disallowed: "Their website asks automated tools not to read it, so we don't.",
  blocked: "Their website blocks automated access.",
  tls_error: "Their website has a security certificate problem, so we couldn't load it safely.",
  http_error: "Their website returned an error when we tried to load it.",
  js_required: "Their website only works in a full browser, which wasn't available for this check.",
  no_menu_found: "We reached their website but couldn't find a menu or allergen page.",
  pdf_scanned: "Their menu is a scanned PDF.",
  image_menu: "Their menu is only an image.",
  website_mismatch: "The website linked to this place seems to belong to someone else, so we ignored it.",
  error: "Something went wrong while checking their website.",
};

export interface RestaurantDetail {
  restaurant: Restaurant;
  osmUrl: string | null;
  score: {
    profile: Profile;
    formulaVersion: string;
    score: number | null;
    label: string | null;
    confidence: string | null;
    coverage: Coverage;
    computedAt: string;
    breakdown: Breakdown;
    pathways: PathwayStatus[];
  } | null;
  summary: string | null;
  menuComplete: boolean | null;
  extractedAt: string | null;
  dishes: (Awaited<ReturnType<typeof currentDishes>>[number] & { risk: DishRisk | null })[];
  docs: Awaited<ReturnType<typeof currentDocsMeta>>;
  crawl: { status: string; detail: string | null; at: string; text: string } | null;
}

export async function getRestaurant(db: Db, slug: string, profile: Profile = "celiac"): Promise<RestaurantDetail | null> {
  const [r] = await db.select().from(restaurants).where(eq(restaurants.slug, slug)).limit(1);
  if (!r) return null;
  const s = (await currentScores(db, [r], profile)).get(r.id);
  const ex = await latestExtraction(db, r.id);
  const risks = new Map(((s?.dishRisksJson as DishRisk[] | undefined) ?? []).map((d) => [d.dish_key, d]));
  const [attempt] = await db
    .select()
    .from(crawlAttempts)
    .where(eq(crawlAttempts.restaurantId, r.id))
    .orderBy(desc(crawlAttempts.at), desc(crawlAttempts.id))
    .limit(1);
  const facts = ex?.factsJson as { short_summary?: string; menu_complete?: boolean } | null | undefined;
  return {
    restaurant: r,
    osmUrl: osmUrl(r),
    score: s
      ? {
          profile,
          formulaVersion: s.formulaVersion,
          score: s.score,
          label: s.label,
          confidence: s.confidence,
          coverage: s.coverage as Coverage,
          computedAt: s.computedAt,
          breakdown: s.breakdownJson as Breakdown,
          pathways: (s.pathwaysJson as PathwayStatus[] | null) ?? [],
        }
      : null,
    summary: facts?.short_summary || null,
    menuComplete: facts?.menu_complete ?? null,
    extractedAt: ex?.createdAt ?? null,
    dishes: (await currentDishes(db, r.id)).map((d) => ({ ...d, risk: risks.get(d.dish_key) ?? null })),
    docs: await currentDocsMeta(db, r.id),
    crawl: attempt
      ? { status: attempt.status, detail: attempt.detail, at: attempt.at, text: CRAWL_STATUS_TEXT[attempt.status] ?? attempt.status }
      : null,
  };
}

