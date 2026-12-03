// Plain-English wording and colors for the UI (§8). Label colors are placeholders until §6.3.
import type { Coverage, DishTier, PathwayStatusValue } from "@/lib/scoring/types";
import type { Pathway } from "@/lib/taxonomy";

export const COVERAGE_COLOR: Record<Coverage, string> = { evidence: "#2F6B45", thin: "#B7791F", no_evidence: "#9CA3AF" };
export const COVERAGE_TEXT: Record<Coverage, string> = {
  evidence: "Evidence found",
  thin: "Thin evidence",
  no_evidence: "Not enough data",
};

export const LABEL_COLOR: Record<string, string> = {
  Excellent: "#2F6B45",
  "Great Option": "#4A7C59",
  Good: "#7A8F3A",
  "Ask Questions": "#B7791F",
  Limited: "#C05621",
  "High Risk": "#B42318",
  Pending: "#6B7280",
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
  lower: "Lower risk",
  ask_first: "Ask first",
  avoid: "Avoid",
  contains_gluten: "Contains gluten as listed",
  unknown: "Risk not rated yet",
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
