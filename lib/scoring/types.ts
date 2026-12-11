// Shared types from CLAUDE.md §5.1 and §6.1.
import type { CookingMethod, DishCategory, GfMarked, Pathway } from "@/lib/taxonomy";

export type EvidenceKind = "quote" | "absence" | "osm_tag" | "overture" | "checklist" | "report"; // last two reserved (§11)
export type QuoteMatch = "exact" | "fuzzy" | "vision" | "failed";

export interface Evidence {
  kind: EvidenceKind;
  doc_id?: string;
  url?: string;
  span?: string;
  quote_match?: QuoteMatch;
  observed_at: string; // doc fetched_at or report date
  scope?: "location" | "brand";
}

export interface Fact<T extends string> {
  value: T | "unknown";
  evidence: Evidence[];
  flags?: ("negation_conflict" | "off_topic_quote" | "truncated_input")[];
}

export interface ExtractedFacts {
  dedicated_gf: Fact<"yes" | "no">;
  gf_labeling: Fact<"dedicated_menu" | "clear_marks" | "partial" | "none">;
  gf_options: Fact<"ample" | "some" | "few" | "none">; // computed in code (§4.3)
  dedicated_fryer: Fact<"yes" | "no_fryer" | "shared">;
  separate_grill: Fact<"yes" | "no">; // separate GF grill/griddle or a separate pan (extract.v3+)
  separate_pasta_water: Fact<"yes" | "no">;
  separate_toaster_or_oven: Fact<"yes" | "no">;
  separate_prep_area: Fact<"yes" | "no">;
  cross_contact: Fact<"explicit_protocol" | "acknowledged" | "disclaimer_only">;
  certification: Fact<"none_found" | "gffs" | "gig" | "great_kitchens" | "coeliac_uk" | "other">;
  flour_heavy_kitchen: Fact<"yes" | "no">; // in-house dough/pasta/bakery
  menu_complete: boolean; // docs appear to contain a full menu
  short_summary: string; // display only if every claim in it maps to a verified fact; else hide
}

export const FACT_KEYS = [
  "dedicated_gf",
  "gf_labeling",
  "gf_options",
  "dedicated_fryer",
  "separate_grill",
  "separate_pasta_water",
  "separate_toaster_or_oven",
  "separate_prep_area",
  "cross_contact",
  "certification",
  "flour_heavy_kitchen",
] as const satisfies readonly (keyof ExtractedFacts)[];
export type FactKey = (typeof FACT_KEYS)[number];

export interface ExtractedDish {
  name: string;
  menu_section: string | null;
  category: DishCategory;
  cooking_methods: CookingMethod[];
  gf_marked: GfMarked;
  quotes: string[];
  doc_id: string;
  prep_notes: { text: string; quotes: string[]; doc_id: string }[];
}

// The parsed `dishes` DB row, used in ScoreInput.
export interface Dish {
  dish_key: string;
  name: string;
  menu_section: string | null;
  category: DishCategory;
  cooking_methods: CookingMethod[];
  gf_marked: GfMarked;
  prep_notes: { text: string; evidence: Evidence[] }[];
  evidence: Evidence[];
  doc_role: string;
  scope: "location" | "brand";
}

// Reserved for §11: `never` means it can only be null for now.
export type CommunitySignals = never;

// One strict standard for everyone until per-user profiles exist (§6.1).
export type Profile = "strict";

export interface ScoreInput {
  restaurant: { id: number; amenity: string; cuisine: string | null; osm_gf: string | null; brand_wikidata: string | null };
  facts: ExtractedFacts | null; // null = no usable evidence
  facts_meta: {
    extracted_at: string;
    truncated: boolean;
    docs: { id: string; url: string; role: string; fetched_at: string; last_modified: string | null }[];
  } | null;
  osm_fallback: Partial<Record<FactKey, Fact<string>>>; // applied in score(), not stored in facts_json
  dishes: Dish[];
  community: CommunitySignals | null; // always null in the prototype
  profile: Profile;
  today: string; // YYYY-MM-DD in the region tz
}

export type PathwayStatusValue = "mitigated" | "confirmed" | "eliminated" | "conflicting" | "unknown";

export type Severity = "high" | "moderate" | "low";

export interface PathwayStatus {
  pathway: Pathway;
  status: PathwayStatusValue;
  severity: Severity | null; // null for inherent_gluten, which is handled as contains_gluten
  sources: { kind: EvidenceKind; n: number; latest: string }[];
  evidence: Evidence[];
}

export type DishTier = "minimal" | "standard" | "high" | "contains_gluten" | "unknown";

export interface DishRisk {
  dish_key: string;
  tier: DishTier;
  pathways: PathwayStatus[];
  ask_about: string[]; // questions for the server: unmitigated pathways + HIDDEN_GLUTEN_PRIORS notes
}

export type Label = "Minimal caution" | "Standard caution" | "Extra caution" | "High caution" | "Not recommended";
export type Confidence = "high" | "medium" | "low";
export type ScoreTag = "no_evidence" | "no_user_backed_data" | "brand_level_info" | "truncated_input";

export type Coverage = "no_evidence" | "thin" | "evidence";

export interface ScoreOutput {
  score: number; // integer 0–100, always present (no-evidence places get a cuisine estimate)
  label: Label;
  confidence: Confidence;
  coverage: Coverage;
  tags: ScoreTag[];
  // weight = w·r, the evidence weight times recency (0 when the fact is unknown)
  breakdown: { factor: string; value: string; points: number; max: number; weight: number; evidence: Evidence[] }[];
  restaurant_pathways: PathwayStatus[];
  dish_risks: DishRisk[];
  caps_applied: string[];
}
