// Plain-English wording and colors for the UI (§8). Label colors come from formula v1 (§6.5).
import { CAP, LABEL_BANDS } from "@/lib/scoring/constants";
import type { Coverage, DishTier, Label, PathwayStatusValue, ScoreTag } from "@/lib/scoring/types";
import type { Pathway } from "@/lib/taxonomy";

export const COVERAGE_COLOR: Record<Coverage, string> = { evidence: "#2F6B45", thin: "#B7791F", no_evidence: "#9CA3AF" };
export const COVERAGE_TEXT: Record<Coverage, string> = {
  evidence: "Evidence found",
  thin: "Thin evidence",
  no_evidence: "Not enough data",
};

export const LABEL_COLOR = Object.fromEntries(LABEL_BANDS.map((b) => [b.label, b.color])) as Record<Label, string>;
export const UNVERIFIED_COLOR = "#8A8F8A";
// No-evidence places show "Not yet rated" instead of a caution label (Rohan, 2026-12-12).
export const UNRATED_LABEL = "Not yet rated";
export const UNVERIFIED_TEXT = "Cuisine estimate only";

export const TAG_TEXT: Record<ScoreTag, string> = {
  no_evidence: UNVERIFIED_TEXT,
  no_user_backed_data: "No diner reports yet",
  brand_level_info: "Chain-wide info",
  truncated_input: "Some pages not read",
};

export const CAP_TEXT: Record<string, string> = {
  [CAP.dedicatedFloor]: "Raised to 92: the restaurant says it is a 100% gluten-free kitchen.",
  [CAP.notDedicated]: "Capped at 89: only 100% gluten-free kitchens can score 90 or more.",
  [CAP.noClearLabeling]: "Capped at 79: no clear gluten-free labeling or allergen chart.",
  [CAP.inHouseDough]: "−3: they make dough or bread on site, so there may be flour in the air.",
};

export const FACT_TEXT: Record<string, { name: string; values: Record<string, string> }> = {
  dedicated_gf: { name: "Whole place is gluten-free", values: { yes: "Yes, 100% gluten-free", no: "No, gluten is used here" } },
  gf_labeling: {
    name: "Gluten-free labeling",
    values: {
      dedicated_menu: "Separate gluten-free menu",
      clear_marks: "Items marked gluten-free",
      partial: "Some items mentioned",
      none: "No gluten-free labeling on the menu",
    },
  },
  gf_options: { name: "Gluten-free options", values: { ample: "Many (8+)", some: "Some (3–7)", few: "A few (1–2)", none: "None found on a full menu" } },
  dedicated_fryer: { name: "Fryer", values: { yes: "Dedicated gluten-free fryer", shared: "Shared fryer", no_fryer: "No fried food on the menu" } },
  separate_grill: { name: "Grill / griddle", values: { yes: "Separate gluten-free grill or pan", no: "Shared grill or griddle" } },
  separate_pasta_water: { name: "Gluten-free pasta water", values: { yes: "Cooked in separate water", no: "Shared pasta water" } },
  separate_toaster_or_oven: { name: "Toaster / oven", values: { yes: "Separate for gluten-free", no: "Shared" } },
  separate_prep_area: { name: "Prep area", values: { yes: "Separate gluten-free prep area", no: "Shared prep area" } },
  cross_contact: {
    name: "Cross-contact practices",
    values: {
      explicit_protocol: "Concrete practices described",
      acknowledged: "Mentions cross-contact, no practices",
      disclaimer_only: "Only a standard disclaimer",
    },
  },
  certification: {
    name: "Certification",
    values: {
      none_found: "Says it has none",
      gffs: "Gluten-Free Food Service (GFFS)",
      gig: "Gluten Intolerance Group (GIG)",
      great_kitchens: "GREAT Kitchens",
      coeliac_uk: "Coeliac UK",
      other: "Other certification",
    },
  },
  flour_heavy_kitchen: { name: "Makes its own dough or bread", values: { yes: "Yes, on site (flour in the air)", no: "No" } },
};

export function factValueText(key: string, value: string): string {
  return FACT_TEXT[key]?.values[value] ?? value.replace(/_/g, " ");
}

export const PATHWAY_TEXT: Record<Pathway, string> = {
  inherent_gluten: "Contains gluten",
  shared_fryer: "Shared fryer",
  shared_pasta_water: "Shared pasta water",
  airborne_flour: "Flour in the air",
  shared_grill_griddle: "Shared grill or griddle",
  shared_toaster_oven: "Shared toaster or oven",
  shared_prep_surface_utensils: "Shared prep surfaces and utensils",
  sauces_marinades_soy: "Sauces, marinades, soy sauce",
  thickened_with_flour: "Thickened with flour",
  breading_batter: "Breading or batter",
  mislabeling: "Mislabeling",
};

export const STATUS_ICON: Record<PathwayStatusValue, { icon: string; text: string; color: string }> = {
  mitigated: { icon: "✔", text: "addressed", color: "#2F6B45" },
  eliminated: { icon: "⊘", text: "ruled out", color: "#2F6B45" },
  confirmed: { icon: "✖", text: "confirmed risk", color: "#B42318" },
  conflicting: { icon: "⚠", text: "sources disagree", color: "#B7791F" },
  unknown: { icon: "?", text: "unknown", color: "#6B7280" },
};

export const TIER_TEXT: Record<DishTier, string> = {
  minimal: "Minimal caution",
  standard: "Standard caution",
  high: "High caution",
  unknown: "Not enough information",
  contains_gluten: "Contains gluten as listed",
};
export const TIER_COLOR: Record<DishTier, string> = {
  minimal: "#2F6B45",
  standard: "#4A7C59",
  high: "#C05621",
  unknown: "#6B7280",
  contains_gluten: "#B42318",
};

export const AMENITY_TEXT: Record<string, string> = {
  restaurant: "Restaurant",
  fast_food: "Fast food",
  cafe: "Café",
  bakery: "Bakery",
  bar: "Bar",
  pub: "Pub",
  ice_cream: "Ice cream",
};

export function monthYear(iso: string, tz: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: tz }).format(d);
}

export function cuisineText(c: string | null): string | null {
  if (!c) return null;
  return c
    .split(";")
    .map((s) => s.trim().replace(/_/g, " "))
    .filter(Boolean)
    .map((s) => s[0].toUpperCase() + s.slice(1))
    .join(", ");
}
