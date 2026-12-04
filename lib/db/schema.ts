// Drizzle schema for CLAUDE.md §3.
// Timestamps are ISO-8601 UTC strings ending in "Z". Enum-like columns are plain text,
// validated with zod at the edges. JSON columns are text({ mode: "json" }) and are
// always parsed through zod before use.
import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const restaurants = sqliteTable(
  "restaurants",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    osmType: text("osm_type"), // node | way | relation; null when the record comes only from Overture
    osmId: integer("osm_id"),
    overtureId: text("overture_id"),
    slug: text("slug").notNull(), // generated once at insert, never regenerated
    name: text("name").notNull(),
    lat: real("lat").notNull(),
    lng: real("lng").notNull(),
    address: text("address"),
    city: text("city"),
    regionSlug: text("region_slug").notNull(),
    cuisine: text("cuisine"),
    amenity: text("amenity"),
    website: text("website"),
    websiteSource: text("website_source"), // osm | overture | override (pipeline/overrides.ts)
    websiteMenu: text("website_menu"), // OSM website:menu, a menu-page candidate for the crawler
    siteKey: text("site_key"),
    brandWikidata: text("brand_wikidata"),
    phone: text("phone"),
    openingHours: text("opening_hours"),
    osmGf: text("osm_gf"), // only | yes | limited | no
    status: text("status").notNull().default("active"), // active | missing | closed
    currentScoreIds: text("current_score_ids", { mode: "json" }), // { [profile]: scores.id }
    lastSeenAt: text("last_seen_at"),
    ingestedAt: text("ingested_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("restaurants_osm_uq").on(t.osmType, t.osmId),
    uniqueIndex("restaurants_slug_uq").on(t.slug),
    index("restaurants_region_idx").on(t.regionSlug),
    index("restaurants_latlng_idx").on(t.lat, t.lng),
    index("restaurants_site_key_idx").on(t.siteKey),
  ],
);

export const crawlAttempts = sqliteTable(
  "crawl_attempts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    restaurantId: integer("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    runId: text("run_id").notNull(),
    status: text("status").notNull(),
    detail: text("detail"),
    at: text("at").notNull(),
  },
  (t) => [index("crawl_attempts_restaurant_idx").on(t.restaurantId, t.runId)],
);

// Docs belong to a site (site_key), not a restaurant, so chain locations share them.
export const evidenceDocs = sqliteTable(
  "evidence_docs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    siteKey: text("site_key").notNull(),
    url: text("url").notNull(), // final URL after redirects
    kind: text("kind").notNull(), // html | rendered_html | pdf_text | pdf_vision | image_vision
    docRole: text("doc_role").notNull(), // menu | allergen | about | catering | other
    httpStatus: integer("http_status"),
    textSha256: text("text_sha256").notNull(), // hash of the cleaned text
    text: text("text").notNull(), // cleaned, <=60k chars; vision docs hold the model's transcription
    lastModified: text("last_modified"),
    fetchedAt: text("fetched_at").notNull(),
    isCurrent: integer("is_current", { mode: "boolean" }).notNull().default(true),
  },
  (t) => [
    uniqueIndex("evidence_docs_site_url_uq").on(t.siteKey, t.url),
    index("evidence_docs_site_current_idx").on(t.siteKey, t.isCurrent),
  ],
);

export const restaurantDocs = sqliteTable(
  "restaurant_docs",
  {
    restaurantId: integer("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    docId: integer("doc_id")
      .notNull()
      .references(() => evidenceDocs.id),
    scope: text("scope").notNull(), // location | brand
  },
  (t) => [primaryKey({ columns: [t.restaurantId, t.docId] })],
);

export const extractions = sqliteTable(
  "extractions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    restaurantId: integer("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    inputHash: text("input_hash").notNull(), // sha256 of sorted text_sha256 values
    extractorHash: text("extractor_hash").notNull(), // sha256(prompt file + JSON schema + model)
    truncated: integer("truncated", { mode: "boolean" }).notNull().default(false),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    factsJson: text("facts_json", { mode: "json" }), // LLM output after verification only
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("extractions_restaurant_idx").on(t.restaurantId, t.createdAt)],
);

export const extractionErrors = sqliteTable("extraction_errors", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  restaurantId: integer("restaurant_id")
    .notNull()
    .references(() => restaurants.id),
  error: text("error").notNull(),
  at: text("at").notNull(),
});

export const dishes = sqliteTable(
  "dishes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    restaurantId: integer("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    dishKey: text("dish_key").notNull(), // sha1(restaurant_id + normalized name)
    name: text("name").notNull(),
    menuSection: text("menu_section"),
    category: text("category").notNull(),
    cookingMethods: text("cooking_methods", { mode: "json" }).notNull(), // CookingMethod[]
    gfMarked: text("gf_marked").notNull(), // labeled | on_request | not_marked
    prepNotes: text("prep_notes", { mode: "json" }).notNull(), // { text, evidence }[]
    evidenceJson: text("evidence_json", { mode: "json" }).notNull(),
    docRole: text("doc_role"),
    firstSeenAt: text("first_seen_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    isCurrent: integer("is_current", { mode: "boolean" }).notNull().default(true),
  },
  (t) => [
    uniqueIndex("dishes_key_current_uq").on(t.dishKey, t.isCurrent),
    index("dishes_restaurant_idx").on(t.restaurantId, t.isCurrent),
  ],
);

// A new row is inserted only when output_hash changes; restaurants.current_score_ids points at the latest.
export const scores = sqliteTable(
  "scores",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    restaurantId: integer("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    formulaVersion: text("formula_version").notNull(),
    profile: text("profile").notNull(), // strict (one standard until per-user profiles exist)
    score: real("score"),
    label: text("label"),
    confidence: text("confidence"),
    coverage: text("coverage").notNull().default("no_evidence"), // no_evidence | thin | evidence (§8)
    breakdownJson: text("breakdown_json", { mode: "json" }).notNull(),
    pathwaysJson: text("pathways_json", { mode: "json" }), // ScoreOutput.restaurant_pathways
    tagsJson: text("tags_json", { mode: "json" }), // ScoreOutput.tags
    capsJson: text("caps_json", { mode: "json" }), // ScoreOutput.caps_applied
    dishRisksJson: text("dish_risks_json", { mode: "json" }).notNull(),
    outputHash: text("output_hash").notNull(),
    computedAt: text("computed_at").notNull(),
  },
  (t) => [
    index("scores_restaurant_profile_idx").on(t.restaurantId, t.profile, sql`${t.computedAt} DESC`),
  ],
);

export const osmRemaps = sqliteTable("osm_remaps", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  oldKey: text("old_key").notNull(),
  newKey: text("new_key").notNull(),
  reason: text("reason").notNull(),
  at: text("at").notNull(),
});
