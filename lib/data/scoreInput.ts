// Assembles ScoreInput (§6.1) from the DB: the latest extraction's facts, the OSM diet:gluten_free
// fallback, and the restaurant's current dishes. Shared by pipeline/04-score.ts and the app.
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { dishes, evidenceDocs, extractions, restaurantDocs, restaurants } from "@/lib/db/schema";
import type { Dish, Evidence, ExtractedFacts, Fact, FactKey, Profile, ScoreInput } from "@/lib/scoring/types";

type Restaurant = typeof restaurants.$inferSelect;

export const PROFILES: Profile[] = ["celiac", "sensitive", "preference"];

export const osmUrl = (r: Pick<Restaurant, "osmType" | "osmId">) =>
  r.osmType && r.osmId ? `https://www.openstreetmap.org/${r.osmType}/${r.osmId}` : null;

// diet:gluten_free → facts (draft mapping, see DECISIONS.md): "only" means the whole place is GF;
// yes / limited / no describe how many GF options there are.
const OSM_GF: Record<string, { key: FactKey; value: string }> = {
  only: { key: "dedicated_gf", value: "yes" },
  yes: { key: "gf_options", value: "some" },
  limited: { key: "gf_options", value: "few" },
  no: { key: "gf_options", value: "none" },
};

export function osmFallback(r: Restaurant): ScoreInput["osm_fallback"] {
  const m = r.osmGf ? OSM_GF[r.osmGf] : undefined;
  if (!m) return {};
  const evidence: Evidence = {
    kind: "osm_tag",
    url: osmUrl(r) ?? undefined,
    span: `diet:gluten_free=${r.osmGf}`,
    observed_at: r.lastSeenAt ?? r.updatedAt,
    scope: "location",
  };
  return { [m.key]: { value: m.value, evidence: [evidence] } as Fact<string> };
}

export async function latestExtraction(db: Db, restaurantId: number) {
  const [ex] = await db
    .select()
    .from(extractions)
    .where(eq(extractions.restaurantId, restaurantId))
    .orderBy(desc(extractions.createdAt), desc(extractions.id))
    .limit(1);
  return ex ?? null;
}

export async function currentDocsMeta(db: Db, restaurantId: number) {
  return db
    .select({
      id: evidenceDocs.id,
      url: evidenceDocs.url,
      role: evidenceDocs.docRole,
      kind: evidenceDocs.kind,
      fetchedAt: evidenceDocs.fetchedAt,
      lastModified: evidenceDocs.lastModified,
      scope: restaurantDocs.scope,
    })
    .from(restaurantDocs)
    .innerJoin(evidenceDocs, eq(restaurantDocs.docId, evidenceDocs.id))
    .where(and(eq(restaurantDocs.restaurantId, restaurantId), eq(evidenceDocs.isCurrent, true)));
}

export async function currentDishes(db: Db, restaurantId: number): Promise<Dish[]> {
  const rows = await db
    .select()
    .from(dishes)
    .where(and(eq(dishes.restaurantId, restaurantId), eq(dishes.isCurrent, true)));
  return rows.map((d) => {
    const evidence = d.evidenceJson as Evidence[];
    return {
      dish_key: d.dishKey,
      name: d.name,
      menu_section: d.menuSection,
      category: d.category as Dish["category"],
      cooking_methods: d.cookingMethods as Dish["cooking_methods"],
      gf_marked: d.gfMarked as Dish["gf_marked"],
      prep_notes: d.prepNotes as Dish["prep_notes"],
      evidence,
      doc_role: d.docRole ?? "menu",
      scope: evidence[0]?.scope === "brand" ? "brand" : "location",
    };
  });
}

export async function buildScoreInput(db: Db, r: Restaurant, profile: Profile, today: string): Promise<ScoreInput> {
  const ex = await latestExtraction(db, r.id);
  const docs = ex ? await currentDocsMeta(db, r.id) : [];
  return {
    restaurant: { id: r.id, amenity: r.amenity ?? "", cuisine: r.cuisine, osm_gf: r.osmGf, brand_wikidata: r.brandWikidata },
    facts: (ex?.factsJson as ExtractedFacts | null) ?? null,
    facts_meta: ex
      ? {
          extracted_at: ex.createdAt,
          truncated: ex.truncated,
          docs: docs.map((d) => ({ id: String(d.id), url: d.url, role: d.role, fetched_at: d.fetchedAt, last_modified: d.lastModified })),
        }
      : null,
    osm_fallback: osmFallback(r),
    dishes: ex ? await currentDishes(db, r.id) : [],
    community: null,
    profile,
    today,
  };
}
