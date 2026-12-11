// Every number in formula v1 (CLAUDE.md §6). Nothing else in the codebase may hold a scoring constant.
// Changing one means a new formula_version, updated golden tests and a DECISIONS.md entry.
import type { Severity } from "./types";
import type { Pathway } from "@/lib/taxonomy";

export const FORMULA_VERSION = "v1";

// §5.2 CUISINE_PRIORS: the starting score from the OSM cuisine tag (or amenity), first rule that matches wins.
export const CUISINE_PRIOR_RULES: readonly { cuisines: readonly string[]; amenities?: readonly string[]; prior: number }[] = [
  { cuisines: ["mexican"], prior: 55 },
  {
    cuisines: ["italian", "american", "burger", "pizza", "chicken", "korean", "chinese", "hotpot", "fish_and_chips", "fried"],
    amenities: ["fast_food"],
    prior: 40,
  },
];
export const DEFAULT_CUISINE_PRIOR = 50;

// §6.3 step 2: points e for each value, out of max m. Values not listed (and unknown) score nothing.
export const FACT_POINTS = {
  gf_labeling: { max: 25, points: { dedicated_menu: 25, clear_marks: 20, partial: 15, none: 0 } },
  gf_options: { max: 15, points: { ample: 15, some: 10, few: 9, none: 0 } },
  dedicated_fryer: { max: 15, points: { yes: 15, no_fryer: 15, shared: 0 } },
  separate_grill: { max: 12, points: { yes: 12, no: 0 } },
  cross_contact: { max: 10, points: { explicit_protocol: 10, acknowledged: 6, disclaimer_only: 2 } },
  separate_prep_area: { max: 8, points: { yes: 8, no: 0 } },
  // Any named certification scores 5; none_found counts as unknown.
  certification: { max: 5, points: { gffs: 5, gig: 5, great_kitchens: 5, coeliac_uk: 5, other: 5 } },
  separate_pasta_water: { max: 3, points: { yes: 3, no: 0 } },
  separate_toaster_or_oven: { max: 3, points: { yes: 3, no: 0 } },
} as const satisfies Record<string, { max: number; points: Record<string, number> }>;
export type ScoredFact = keyof typeof FACT_POINTS;

// Source weight w by evidence (§6.3), then ×0.9 for chain-wide (brand-scope) evidence.
export const SOURCE_WEIGHT = { document: 0.9, vision: 0.8, osm_tag: 0.5 } as const;
export const BRAND_SCOPE_MULTIPLIER = 0.9;

// Recency multiplier r from evidence age a in years.
export const RECENCY = { fullYears: 1, slopeYear2: 0.25, after2Start: 0.75, after2Slope: 0.06, floor: 0.25 } as const;
export const DAYS_PER_YEAR = 365.25;

// Confidence shrink c = W / (W + CONFIDENCE_K).
export const CONFIDENCE_K = 10;

// §6.3 founder decision (2026-12-03): explicit in-house dough/bread → −3, before the gates.
export const IN_HOUSE_DOUGH_DEDUCTION = 3;

// §6.4 gates.
export const DEDICATED_GF_FLOOR = 92;
export const DEDICATED_GF_MIN_WEIGHT = 0.8;
export const NOT_DEDICATED_CAP = 89;
export const NO_CLEAR_LABELING_CAP = 79;
export const CLEAR_LABELING_VALUES = ["dedicated_menu", "clear_marks"] as const;

export const CAP = {
  dedicatedFloor: "min_92_dedicated_gf",
  notDedicated: "max_89_not_dedicated",
  noClearLabeling: "max_79_no_clear_labeling",
  inHouseDough: "minus_3_in_house_dough",
} as const;

// §6.5 labels: lowest score for each band, highest band first.
export const LABEL_BANDS = [
  { min: 90, label: "Minimal caution", color: "#2F6B45" },
  { min: 80, label: "Standard caution", color: "#4A7C59" },
  { min: 65, label: "Extra caution", color: "#B7791F" },
  { min: 51, label: "High caution", color: "#C05621" },
  { min: 0, label: "Not recommended", color: "#B42318" },
] as const;

// §6.5 confidence and coverage.
export const CONFIDENCE_HIGH = { minW: 40, minFacts: 4 } as const;
export const CONFIDENCE_MEDIUM_MIN_W = 20;
export const COVERAGE_EVIDENCE_MIN_FACTS = 3;

// §5.2 founder ranking (Q29). inherent_gluten is handled separately as contains_gluten.
export const PATHWAY_SEVERITY: Record<Exclude<Pathway, "inherent_gluten">, Severity> = {
  shared_fryer: "high",
  shared_grill_griddle: "high",
  shared_prep_surface_utensils: "moderate",
  sauces_marinades_soy: "moderate",
  thickened_with_flour: "moderate",
  breading_batter: "moderate",
  mislabeling: "moderate",
  shared_pasta_water: "low",
  airborne_flour: "low",
  shared_toaster_oven: "low",
};

// §6.7 community mode (reserved; unused while community is null).
export const COMMUNITY = { illnessWindowDays: 90, illnessFirstPoints: 6, illnessDecay: 0.5 } as const;
