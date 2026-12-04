// Dish categories, cooking methods, contamination pathways and how facts affect them (CLAUDE.md §5.2).
// The structure is final; the contents are common-sense drafts until the interview review.
// No numbers live here.

// CATEGORY_PATHWAYS and METHOD_PATHWAYS are still common-sense drafts. The pathway severity ranking
// (lib/scoring/constants.ts) and the PATHWAY_EFFECTS entries below are the founder's (spec v4 §5.2).
export const TAXONOMY_REVIEWED = false;
export const PATHWAY_RANKING_REVIEWED = true;

export const DISH_CATEGORIES = [
  "pizza",
  "pasta",
  "fried",
  "grilled_protein",
  "salad_raw",
  "soup_stew",
  "sandwich_bread",
  "bakery_dessert",
  "breakfast_griddle",
  "rice_bowl",
  "tortilla_based",
  "sushi",
  "curry_sauce",
  "noodle_asian",
  "beverage",
  "other",
] as const;
export type DishCategory = (typeof DISH_CATEGORIES)[number];

export const COOKING_METHODS = [
  "fried",
  "baked_shared_oven",
  "grilled",
  "griddled",
  "boiled",
  "toasted",
  "raw",
  "steamed",
  "stir_fried",
  "sauced",
  "breaded",
] as const;
export type CookingMethod = (typeof COOKING_METHODS)[number];

// Order here is the display order everywhere pathways are listed.
export const PATHWAYS = [
  "inherent_gluten",
  "shared_fryer",
  "shared_pasta_water",
  "airborne_flour",
  "shared_grill_griddle",
  "shared_toaster_oven",
  "shared_prep_surface_utensils",
  "sauces_marinades_soy",
  "thickened_with_flour",
  "breading_batter",
  "mislabeling",
] as const;
export type Pathway = (typeof PATHWAYS)[number];

export const CATEGORY_PATHWAYS: Record<DishCategory, readonly Pathway[]> = {
  pizza: ["airborne_flour", "shared_toaster_oven", "shared_prep_surface_utensils"],
  pasta: ["shared_pasta_water", "shared_prep_surface_utensils"],
  fried: ["shared_fryer", "breading_batter"],
  grilled_protein: ["shared_grill_griddle", "sauces_marinades_soy"],
  salad_raw: ["shared_prep_surface_utensils", "sauces_marinades_soy"],
  soup_stew: ["thickened_with_flour"],
  sandwich_bread: ["shared_toaster_oven", "shared_prep_surface_utensils"],
  bakery_dessert: ["airborne_flour", "shared_toaster_oven", "shared_prep_surface_utensils"],
  breakfast_griddle: ["shared_grill_griddle"],
  rice_bowl: ["sauces_marinades_soy"],
  tortilla_based: ["shared_grill_griddle"],
  sushi: ["sauces_marinades_soy", "shared_prep_surface_utensils"],
  curry_sauce: ["thickened_with_flour", "sauces_marinades_soy"],
  noodle_asian: ["sauces_marinades_soy", "shared_pasta_water"],
  beverage: [],
  other: [],
};

export const METHOD_PATHWAYS: Record<CookingMethod, readonly Pathway[]> = {
  fried: ["shared_fryer"],
  baked_shared_oven: ["shared_toaster_oven"],
  grilled: ["shared_grill_griddle"],
  griddled: ["shared_grill_griddle"],
  boiled: ["shared_pasta_water"],
  toasted: ["shared_toaster_oven"],
  raw: [],
  steamed: [],
  stir_fried: ["sauces_marinades_soy", "shared_prep_surface_utensils"],
  sauced: ["sauces_marinades_soy", "thickened_with_flour"],
  breaded: ["breading_batter"],
};

// Categories that usually contain gluten unless marked GF. Any breaded dish counts too.
export const USUALLY_GLUTEN_CATEGORIES: readonly DishCategory[] = [
  "pizza",
  "pasta",
  "sandwich_bread",
  "bakery_dessert",
  "noodle_asian",
];

export type GfMarked = "labeled" | "on_request" | "not_marked";

export function dishPathways(dish: {
  category: DishCategory;
  cooking_methods: readonly CookingMethod[];
  gf_marked: GfMarked;
}): Pathway[] {
  const set = new Set<Pathway>(CATEGORY_PATHWAYS[dish.category]);
  for (const m of dish.cooking_methods) for (const p of METHOD_PATHWAYS[m]) set.add(p);
  const usuallyGluten =
    USUALLY_GLUTEN_CATEGORIES.includes(dish.category) || dish.cooking_methods.includes("breaded");
  if (dish.gf_marked === "not_marked" && usuallyGluten) set.add("inherent_gluten");
  return PATHWAYS.filter((p) => set.has(p));
}

export type PathwayEffect = {
  source: "fact" | "checklist" | "report";
  key: string;
  value: string;
  pathway: Pathway;
  effect: "mitigates" | "confirms" | "eliminates";
};

const fact = (key: string, value: string, pathway: Pathway, effect: PathwayEffect["effect"]): PathwayEffect => ({
  source: "fact",
  key,
  value,
  pathway,
  effect,
});

export const PATHWAY_EFFECTS: readonly PathwayEffect[] = [
  fact("dedicated_fryer", "yes", "shared_fryer", "mitigates"),
  fact("dedicated_fryer", "shared", "shared_fryer", "confirms"),
  fact("dedicated_fryer", "no_fryer", "shared_fryer", "eliminates"),
  fact("separate_grill", "yes", "shared_grill_griddle", "mitigates"),
  fact("separate_grill", "no", "shared_grill_griddle", "confirms"),
  fact("separate_pasta_water", "yes", "shared_pasta_water", "mitigates"),
  fact("separate_pasta_water", "no", "shared_pasta_water", "confirms"),
  fact("separate_toaster_or_oven", "yes", "shared_toaster_oven", "mitigates"),
  fact("separate_toaster_or_oven", "no", "shared_toaster_oven", "confirms"),
  fact("separate_prep_area", "yes", "shared_prep_surface_utensils", "mitigates"),
  fact("separate_prep_area", "no", "shared_prep_surface_utensils", "confirms"),
  fact("cross_contact", "explicit_protocol", "shared_prep_surface_utensils", "mitigates"),
  fact("flour_heavy_kitchen", "yes", "airborne_flour", "confirms"),
  fact("flour_heavy_kitchen", "no", "airborne_flour", "mitigates"),
  // A 100% GF establishment removes every pathway except the item being mislabeled.
  ...PATHWAYS.filter((p) => p !== "mislabeling").map((p) => fact("dedicated_gf", "yes", p, "eliminates")),
];

// Questions for the server when a pathway on a dish isn't mitigated or ruled out (§6.6 ask_about).
export const PATHWAY_QUESTIONS: Record<Pathway, string> = {
  inherent_gluten: "Is there a gluten-free version of this dish?",
  shared_fryer: "Is this fried in a shared fryer with breaded or battered food?",
  shared_pasta_water: "Is gluten-free pasta cooked in fresh water, separate from regular pasta?",
  airborne_flour: "Is flour used in the kitchen near where this is made?",
  shared_grill_griddle: "Is this cooked on the same grill or griddle as bread or breaded food? Can it be made in a separate pan?",
  shared_toaster_oven: "Is this baked or toasted in a shared oven or toaster, on a separate tray?",
  shared_prep_surface_utensils: "Is this prepared on a clean surface with clean utensils?",
  sauces_marinades_soy: "Do the sauces or marinades contain regular soy sauce or wheat?",
  thickened_with_flour: "Is the sauce or soup thickened with flour?",
  breading_batter: "Is there any breading, batter or flour coating?",
  mislabeling: "Has the kitchen confirmed this dish is gluten-free?",
};

// HIDDEN_GLUTEN_PRIORS (spec v4 §5.2, from the founder's Banff reaction): dish types whose gluten source is easy
// to miss even when the dish is marked GF. A match adds an ask_about note and keeps the dish out of "minimal".
export interface HiddenGlutenPrior {
  id: string;
  test: (dish: { name: string; category: DishCategory; cooking_methods: readonly CookingMethod[] }) => boolean;
  question: string;
}

const nameHas = (re: RegExp) => (d: { name: string }) => re.test(d.name);
const FISH = /\b(fish|salmon|tuna|cod|halibut|trout|snapper|sea bass|branzino|scallops?|ahi|mahi)\b/i;

export const HIDDEN_GLUTEN_PRIORS: readonly HiddenGlutenPrior[] = [
  {
    id: "soy_sauce",
    test: (d) => /\b(marinated|teriyaki|stir[- ]?fr(y|ied)|glazed?)\b/i.test(d.name) || d.cooking_methods.includes("stir_fried"),
    question: "Is the marinade, glaze or stir-fry sauce made with regular soy sauce?",
  },
  {
    id: "flour_thickener",
    test: nameHas(/\b(gravy|roux|cream of|cream soup|bisque|chowder)\b/i),
    question: "Is the gravy, soup or sauce thickened with flour (a roux)?",
  },
  {
    id: "flour_dredge",
    test: (d) => /\b(dusted|crispy|crisp)\b/i.test(d.name) || (/\bseared\b/i.test(d.name) && FISH.test(d.name)),
    question: "Is it dusted or dredged in flour before cooking?",
  },
  {
    id: "barley_malt",
    test: nameHas(/\b(beer[- ]battered|malt|malted|malt vinegar)\b/i),
    question: "Does it contain beer, malt or malt vinegar (barley)?",
  },
  { id: "seitan", test: nameHas(/\bseitan\b/i), question: "Seitan is made from wheat gluten. Is there a substitute?" },
  {
    id: "imitation_crab",
    test: nameHas(/\b(imitation crab|krab|surimi|crab stick)\b/i),
    question: "Is the crab real, or imitation crab (which contains wheat)?",
  },
];

export function hiddenGlutenMatches(dish: { name: string; category: DishCategory; cooking_methods: readonly CookingMethod[] }): HiddenGlutenPrior[] {
  return HIDDEN_GLUTEN_PRIORS.filter((p) => p.test(dish));
}
