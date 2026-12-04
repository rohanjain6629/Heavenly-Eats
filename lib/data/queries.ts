// Read-only queries behind the pages and API routes (§7, §8). Server-only: they call lib/db directly.
// Lists sort by score, then confidence, then name. Search matches restaurant names and dish names.
import { and, desc, eq, inArray, like } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { crawlAttempts, dishes, restaurants, scores } from "@/lib/db/schema";
import { FOOD_AMENITIES } from "@/lib/regions";
import type { Confidence, Coverage, DishRisk, Label, PathwayStatus, Profile, ScoreOutput, ScoreTag } from "@/lib/scoring/types";
import { currentDishes, currentDocsMeta, latestExtraction, osmUrl } from "./scoreInput";

type Restaurant = typeof restaurants.$inferSelect;
type ScoreRow = typeof scores.$inferSelect;
export type Breakdown = ScoreOutput["breakdown"];

export const DEFAULT_PROFILE: Profile = "strict";
const CONFIDENCE_RANK: Record<Confidence, number> = { high: 0, medium: 1, low: 2 };
const isFood = (r: Pick<Restaurant, "amenity">) => (FOOD_AMENITIES as readonly string[]).includes(r.amenity ?? "");

export interface ListItem {
  slug: string;
  name: string;
  amenity: string | null;
  cuisine: string | null;
  address: string | null;
  lat: number;
  lng: number;
  score: number | null; // null only before the score step has run
  label: Label | null;
  confidence: Confidence | null;
  coverage: Coverage;
  verifiedFacts: number;
  chips: string[];
  matchedDishes: string[]; // dish names that matched the search
}

const knownFacts = (b: Breakdown) => b.filter((f) => f.value !== "unknown" && !(f.factor === "certification" && f.value === "none_found"));

// "GF menu", "Dedicated fryer", "Separate grill", "100% GF", "4 verified facts" (§8).
export function chipsFor(b: Breakdown): string[] {
  const v = (k: string) => b.find((f) => f.factor === k)?.value;
  const chips: string[] = [];
  if (v("dedicated_gf") === "yes") chips.push("100% GF");
  if (v("gf_labeling") === "dedicated_menu") chips.push("GF menu");
  else if (v("gf_labeling") === "clear_marks") chips.push("GF items marked");
  if (v("dedicated_fryer") === "yes") chips.push("Dedicated fryer");
  if (v("separate_grill") === "yes") chips.push("Separate grill");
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

function toItem(r: Restaurant, s: ScoreRow | undefined, matchedDishes: string[] = []): ListItem {
  const breakdown = (s?.breakdownJson as Breakdown | undefined) ?? [];
  return {
    slug: r.slug,
    name: r.name,
    amenity: r.amenity,
    cuisine: r.cuisine,
    address: r.address,
    lat: r.lat,
    lng: r.lng,
    score: s?.score ?? null,
    label: (s?.label as Label | null | undefined) ?? null,
    confidence: (s?.confidence as Confidence | null | undefined) ?? null,
    coverage: (s?.coverage as Coverage | undefined) ?? "no_evidence",
    verifiedFacts: knownFacts(breakdown).length,
    chips: chipsFor(breakdown),
    matchedDishes,
  };
}

const byScore = (a: ListItem, b: ListItem) =>
  (b.score ?? -1) - (a.score ?? -1) ||
  CONFIDENCE_RANK[a.confidence ?? "low"] - CONFIDENCE_RANK[b.confidence ?? "low"] ||
  a.name.localeCompare(b.name);

async function regionRows(db: Db, region: string, includeBars: boolean): Promise<Restaurant[]> {
  return (
    await db
      .select()
      .from(restaurants)
      .where(and(eq(restaurants.regionSlug, region), eq(restaurants.status, "active")))
  ).filter((r) => includeBars || isFood(r));
}

// Current dishes whose name contains the query, by restaurant id.
async function dishMatches(db: Db, ids: number[], q: string): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  if (!q || !ids.length) return out;
  const rows = await db
    .select({ restaurantId: dishes.restaurantId, name: dishes.name })
    .from(dishes)
    .where(and(eq(dishes.isCurrent, true), like(dishes.name, `%${q.replace(/[%_]/g, "")}%`)));
  const wanted = new Set(ids);
  for (const r of rows) if (wanted.has(r.restaurantId)) out.set(r.restaurantId, [...(out.get(r.restaurantId) ?? []), r.name]);
  return out;
}

export interface ListQuery {
  region: string;
  q?: string;
  coverage?: Coverage;
  label?: Label;
  minScore?: number;
  cuisine?: string;
  chip?: string;
  includeBars?: boolean;
  profile?: Profile;
  limit?: number;
  offset?: number;
}

const cuisineTags = (c: string | null) => (c ?? "").toLowerCase().split(";").map((t) => t.trim());

export async function listRestaurants(db: Db, query: ListQuery) {
  const rows = await regionRows(db, query.region, query.includeBars ?? false);
  const s = await currentScores(db, rows, query.profile ?? DEFAULT_PROFILE);
  const q = query.q?.trim().toLowerCase() ?? "";
  const matches = await dishMatches(db, rows.map((r) => r.id), q);
  const items = rows
    .filter((r) => !q || r.name.toLowerCase().includes(q) || cuisineTags(r.cuisine).some((t) => t.includes(q)) || matches.has(r.id))
    .map((r) => toItem(r, s.get(r.id), matches.get(r.id)))
    .filter(
      (i) =>
        (!query.coverage || i.coverage === query.coverage) &&
        (!query.label || i.label === query.label) &&
        (query.minScore === undefined || (i.score ?? 0) >= query.minScore) &&
        (!query.cuisine || cuisineTags(i.cuisine).includes(query.cuisine.toLowerCase())) &&
        (!query.chip || i.chips.includes(query.chip)),
    )
    .sort(byScore);
  const offset = query.offset ?? 0;
  const limit = query.limit ?? 50;
  return { total: items.length, items: items.slice(offset, offset + limit) };
}

export async function regionCounts(db: Db, region: string) {
  const rows = await regionRows(db, region, false);
  const s = await currentScores(db, rows, DEFAULT_PROFILE);
  const coverage: Record<Coverage, number> = { evidence: 0, thin: 0, no_evidence: 0 };
  const labels: Partial<Record<Label, number>> = {};
  for (const r of rows) {
    const item = toItem(r, s.get(r.id));
    coverage[item.coverage]++;
    if (item.label && item.coverage !== "no_evidence") labels[item.label] = (labels[item.label] ?? 0) + 1;
  }
  return { total: rows.length, coverage, labels };
}

export async function regionCuisines(db: Db, region: string): Promise<string[]> {
  const rows = await regionRows(db, region, false);
  const counts = new Map<string, number>();
  for (const r of rows) for (const t of cuisineTags(r.cuisine)) if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).map(([t]) => t);
}

export interface MapPoint {
  slug: string;
  name: string;
  lat: number;
  lng: number;
  score: number | null;
  label: Label | null;
  coverage: Coverage;
  cuisine: string | null;
}

export const MAX_MAP_POINTS = 2000;
export const MAP_DEFAULT_MIN_SCORE = 80;

export async function mapPoints(
  db: Db,
  region: string,
  bbox: { swLat: number; swLng: number; neLat: number; neLng: number },
  minScore = MAP_DEFAULT_MIN_SCORE,
): Promise<{ points: MapPoint[]; inView: number }> {
  const rows = (await regionRows(db, region, false)).filter(
    (r) => r.lat >= bbox.swLat && r.lat <= bbox.neLat && r.lng >= bbox.swLng && r.lng <= bbox.neLng,
  );
  const s = await currentScores(db, rows, DEFAULT_PROFILE);
  const items = rows.map((r) => toItem(r, s.get(r.id))).sort(byScore);
  const points = items
    .filter((i) => (i.score ?? 0) >= minScore)
    .slice(0, MAX_MAP_POINTS)
    .map(({ slug, name, lat, lng, score, label, coverage, cuisine }) => ({ slug, name, lat, lng, score, label, coverage, cuisine }));
  return { points, inView: items.length };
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
    label: Label | null;
    confidence: Confidence | null;
    coverage: Coverage;
    tags: ScoreTag[];
    caps: string[];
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

export async function getRestaurant(db: Db, slug: string, profile: Profile = DEFAULT_PROFILE): Promise<RestaurantDetail | null> {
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
          label: s.label as Label | null,
          confidence: s.confidence as Confidence | null,
          coverage: s.coverage as Coverage,
          tags: (s.tagsJson as ScoreTag[] | null) ?? [],
          caps: (s.capsJson as string[] | null) ?? [],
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
