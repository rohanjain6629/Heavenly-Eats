import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DISH_CATEGORIES, PATHWAYS, dishPathways } from "@/lib/taxonomy";
import { CAP } from "./constants";
import { FORMULA_VERSION, ageYears, cuisinePrior, dishRisk, labelFor, recency, score, sourceWeight } from "./index";
import type { Dish, Evidence, ExtractedFacts, Fact, ScoreInput, ScoreOutput } from "./types";

const quote = (span: string, over: Partial<Evidence> = {}): Evidence => ({
  kind: "quote",
  doc_id: "d1",
  url: "https://example.com/menu",
  span,
  quote_match: "exact",
  observed_at: "2026-12-01T00:00:00Z",
  scope: "location",
  ...over,
});
const osmTag: Evidence = { kind: "osm_tag", observed_at: "2026-11-20T00:00:00Z" };
const unknown = <T extends string>(): Fact<T> => ({ value: "unknown", evidence: [] });
const known = <T extends string>(value: T, over: Partial<Evidence> = {}): Fact<T> => ({ value, evidence: [quote(value, over)] });

function facts(overrides: Partial<ExtractedFacts> = {}): ExtractedFacts {
  return {
    dedicated_gf: unknown(),
    gf_labeling: unknown(),
    gf_options: unknown(),
    dedicated_fryer: unknown(),
    separate_grill: unknown(),
    separate_pasta_water: unknown(),
    separate_toaster_or_oven: unknown(),
    separate_prep_area: unknown(),
    cross_contact: unknown(),
    certification: unknown(),
    flour_heavy_kitchen: unknown(),
    menu_complete: false,
    short_summary: "",
    ...overrides,
  };
}

function dish(overrides: Partial<Dish>): Dish {
  return {
    dish_key: "k1",
    name: "Dish",
    menu_section: null,
    category: "other",
    cooking_methods: [],
    gf_marked: "not_marked",
    prep_notes: [],
    evidence: [quote("Dish")],
    doc_role: "menu",
    scope: "location",
    ...overrides,
  };
}

function input(overrides: Partial<ScoreInput> = {}): ScoreInput {
  return {
    restaurant: { id: 1, amenity: "restaurant", cuisine: null, osm_gf: null, brand_wikidata: null },
    facts: null,
    facts_meta: null,
    osm_fallback: {},
    dishes: [],
    community: null,
    profile: "strict",
    today: "2026-12-02",
    ...overrides,
  };
}

const status = (out: ScoreOutput, p: string) => out.restaurant_pathways.find((x) => x.pathway === p)!.status;

const GOLDEN_DIR = "test/fixtures/golden";
const golden: Record<string, ScoreInput> = Object.fromEntries(
  readdirSync(GOLDEN_DIR).map((f) => {
    const { _note, ...rest } = JSON.parse(readFileSync(join(GOLDEN_DIR, f), "utf8"));
    void _note;
    return [f.replace(/\.json$/, ""), rest as ScoreInput];
  }),
);
const g = (name: string) => score(golden[name]);

describe("formula v1: golden tests (§6.8)", () => {
  it("is v1", () => expect(FORMULA_VERSION).toBe("v1"));

  it("mariposa: dedicated GF → ≥92, Minimal caution", () => {
    const out = g("mariposa");
    expect(out.score).toBeGreaterThanOrEqual(92);
    expect(out.label).toBe("Minimal caution");
    expect(out.caps_applied).toContain(CAP.dedicatedFloor);
  });

  it("chipotle: brand-scope allergen chart → 80–89, Standard caution", () => {
    const out = g("chipotle");
    expect(out.score).toBeGreaterThanOrEqual(80);
    expect(out.score).toBeLessThanOrEqual(89);
    expect(out.label).toBe("Standard caution");
    expect(out.tags).toContain("brand_level_info");
  });

  it.each(["five-tacos", "mia-francesca"])("%s → 65–79, Extra caution", (name) => {
    const out = g(name);
    expect(out.score).toBeGreaterThanOrEqual(65);
    expect(out.score).toBeLessThanOrEqual(79);
    expect(out.label).toBe("Extra caution");
  });

  it("jin-28 → 51–64, High caution", () => {
    const out = g("jin-28");
    expect(out.score).toBeGreaterThanOrEqual(51);
    expect(out.score).toBeLessThanOrEqual(64);
    expect(out.label).toBe("High caution");
  });

  it.each(["kung-fu-malatang", "kimchi-garden"])("%s: no facts → ≤50, no_evidence", (name) => {
    const out = g(name);
    expect(out.score).toBeLessThanOrEqual(50);
    expect(out.coverage).toBe("no_evidence");
    expect(out.tags).toContain("no_evidence");
    expect(out.confidence).toBe("low");
  });

  it("matches the spec's hand-computed v1 values", () => {
    const expected = { mariposa: 92, chipotle: 81, "five-tacos": 71, "mia-francesca": 67, "jin-28": 58, "kung-fu-malatang": 40, "kimchi-garden": 40 };
    for (const [name, v] of Object.entries(expected)) expect([name, g(name).score]).toEqual([name, v]);
  });

  it("rank order: mariposa > chipotle > five-tacos > mia-francesca > jin-28 > {kung-fu-malatang, kimchi-garden}", () => {
    const order = ["mariposa", "chipotle", "five-tacos", "mia-francesca", "jin-28"].map((n) => g(n).score);
    for (let i = 1; i < order.length; i++) expect(order[i - 1]).toBeGreaterThan(order[i]);
    expect(order[order.length - 1]).toBeGreaterThan(Math.max(g("kung-fu-malatang").score, g("kimchi-garden").score));
  });

  it("shared-fryer-dish: GF fries in a shared fryer → dish tier high", () => {
    const [fries] = g("shared-fryer-dish").dish_risks;
    expect(fries.tier).toBe("high");
    expect(fries.ask_about.join(" ")).toMatch(/shared fryer/);
  });

  it("dedicated-but-marinade: teriyaki in a dedicated GF kitchen → standard, asks about soy sauce", () => {
    const [teriyaki] = g("dedicated-but-marinade").dish_risks;
    expect(teriyaki.tier).toBe("standard");
    expect(teriyaki.ask_about.join(" ")).toMatch(/soy sauce/);
  });
});

describe("monotonicity (§6.8)", () => {
  const nonNegative: [keyof ExtractedFacts, string][] = [
    ["gf_labeling", "partial"],
    ["gf_labeling", "clear_marks"],
    ["gf_labeling", "dedicated_menu"],
    ["gf_options", "few"],
    ["gf_options", "some"],
    ["gf_options", "ample"],
    ["dedicated_fryer", "yes"],
    ["separate_grill", "yes"],
    ["cross_contact", "explicit_protocol"],
  ];
  for (const cuisine of ["mexican", "italian", "japanese"]) {
    it(`adding a good fact never drops a ${cuisine} place below its no-evidence score`, () => {
      const base = score(input({ restaurant: { id: 1, amenity: "restaurant", cuisine, osm_gf: null, brand_wikidata: null } })).score;
      for (const [k, v] of nonNegative) {
        const out = score(input({ restaurant: { id: 1, amenity: "restaurant", cuisine, osm_gf: null, brand_wikidata: null }, facts: facts({ [k]: known(v) }) }));
        expect([k, v, out.score >= base]).toEqual([k, v, true]);
      }
    });
  }

  it("'few' alone keeps a Mexican place at or above its prior (few = 9, Rohan 2026-12-11; was 8 → 55 dropped to 54)", () => {
    const mex = { id: 1, amenity: "restaurant", cuisine: "mexican", osm_gf: null, brand_wikidata: null };
    const base = score(input({ restaurant: mex })).score;
    const few = score(input({ restaurant: mex, facts: facts({ gf_options: known("few") }) })).score;
    expect(base).toBe(55);
    expect(few).toBe(58);
  });
});

describe("evidence weight and recency", () => {
  it("recency multiplier at 0.5, 1.5, 3 and 20 years (floor 0.25)", () => {
    expect(recency(0.5)).toBe(1);
    expect(recency(1.5)).toBeCloseTo(0.875);
    expect(recency(3)).toBeCloseTo(0.69);
    expect(recency(20)).toBe(0.25);
  });

  it("measures age in years from today", () => {
    expect(ageYears("2025-12-02T00:00:00Z", "2026-12-02")).toBeCloseTo(1, 2);
    expect(ageYears("2026-12-03T00:00:00Z", "2026-12-02")).toBe(0);
  });

  it("weights sources: document 0.9, vision 0.8, OSM 0.5, ×0.9 for chain-wide", () => {
    expect(sourceWeight(quote("x"))).toBe(0.9);
    expect(sourceWeight(quote("x", { quote_match: "vision" }))).toBe(0.8);
    expect(sourceWeight(osmTag)).toBe(0.5);
    expect(sourceWeight(quote("x", { scope: "brand" }))).toBeCloseTo(0.81);
    expect(sourceWeight(quote("x", { quote_match: "failed" }))).toBe(0);
  });

  it("old evidence counts less", () => {
    const fresh = score(input({ facts: facts({ gf_labeling: known("clear_marks"), gf_options: known("some") }) }));
    const old = score(input({ facts: facts({ gf_labeling: known("clear_marks", { observed_at: "2020-01-01T00:00:00Z" }), gf_options: known("some", { observed_at: "2020-01-01T00:00:00Z" }) }) }));
    expect(old.score).toBeLessThan(fresh.score);
    expect(old.score).toBeGreaterThan(50);
  });

  it("cuisine priors: first matching rule wins, fast food by amenity", () => {
    expect(cuisinePrior("mexican", "restaurant")).toBe(55);
    expect(cuisinePrior("pizza;italian", "restaurant")).toBe(40);
    expect(cuisinePrior("Korean", "restaurant")).toBe(40);
    expect(cuisinePrior(null, "fast_food")).toBe(40);
    expect(cuisinePrior("thai", "restaurant")).toBe(50);
    expect(cuisinePrior(null, "cafe")).toBe(50);
  });

  it("the OSM fallback counts at weight 0.5 and only where the fact is unknown", () => {
    const fallback = { gf_options: { value: "some", evidence: [osmTag] } };
    const out = score(input({ facts: facts(), osm_fallback: fallback }));
    expect(out.breakdown.find((b) => b.factor === "gf_options")).toMatchObject({ value: "some", points: 10, max: 15, weight: 0.5 });
    const kept = score(input({ facts: facts({ gf_options: known("ample") }), osm_fallback: fallback }));
    expect(kept.breakdown.find((b) => b.factor === "gf_options")?.value).toBe("ample");
  });

  it("certification none_found counts as unknown", () => {
    const out = score(input({ facts: facts({ certification: known("none_found") }) }));
    expect(out.coverage).toBe("no_evidence");
    expect(out.score).toBe(50);
  });
});

describe("gates (§6.4)", () => {
  const all = facts({
    gf_labeling: known("dedicated_menu"),
    gf_options: known("ample"),
    dedicated_fryer: known("yes"),
    separate_grill: known("yes"),
    cross_contact: known("explicit_protocol"),
    separate_prep_area: known("yes"),
    certification: known("gffs"),
    separate_pasta_water: known("yes"),
    separate_toaster_or_oven: known("yes"),
  });

  it("caps a perfect non-dedicated place at 89", () => {
    const out = score(input({ facts: all }));
    expect(out.score).toBe(89);
    expect(out.caps_applied).toEqual([CAP.notDedicated]);
    expect(out.confidence).toBe("high");
  });

  it("caps at 79 without clear labeling, however good the rest is", () => {
    const out = score(input({ facts: { ...all, gf_labeling: known("partial") } }));
    expect(out.score).toBe(79);
    expect(out.caps_applied).toContain(CAP.noClearLabeling);
  });

  it("lifts a documented 100% GF place to 92, but not on an OSM tag alone", () => {
    expect(score(input({ facts: facts({ dedicated_gf: known("yes") }) })).score).toBe(92);
    const osmOnly = score(input({ osm_fallback: { dedicated_gf: { value: "yes", evidence: [osmTag] } } }));
    expect(osmOnly.score).toBeLessThanOrEqual(79);
    expect(osmOnly.caps_applied).not.toContain(CAP.dedicatedFloor);
  });

  it("subtracts 3 for explicit in-house dough (Rohan's rule)", () => {
    const base = facts({ gf_labeling: known("clear_marks"), gf_options: known("some") });
    const a = score(input({ facts: base }));
    const b = score(input({ facts: { ...base, flour_heavy_kitchen: known("yes") } }));
    expect(a.score - b.score).toBe(3);
    expect(b.caps_applied).toContain(CAP.inHouseDough);
  });
});

describe("labels, coverage, confidence, tags", () => {
  it("labels by band", () => {
    expect([90, 89, 80, 79, 65, 64, 51, 50, 0].map(labelFor)).toEqual([
      "Minimal caution",
      "Standard caution",
      "Standard caution",
      "Extra caution",
      "Extra caution",
      "High caution",
      "High caution",
      "Not recommended",
      "Not recommended",
    ]);
  });

  it("coverage: 0 facts no_evidence, 1–2 thin, 3+ evidence", () => {
    expect(score(input()).coverage).toBe("no_evidence");
    expect(score(input({ facts: facts({ gf_labeling: known("clear_marks"), gf_options: known("some") }) })).coverage).toBe("thin");
    expect(score(input({ facts: facts({ gf_labeling: known("clear_marks"), gf_options: known("some"), dedicated_fryer: known("yes") }) })).coverage).toBe("evidence");
  });

  it("always has a score, label and confidence, and tags missing user data", () => {
    for (const inp of Object.values(golden)) {
      const out = score(inp);
      expect(Number.isInteger(out.score)).toBe(true);
      expect(out.label).toBeTruthy();
      expect(out.confidence).toBeTruthy();
      expect(out.tags).toContain("no_user_backed_data");
    }
  });

  it("tags truncated input", () => {
    const out = score(input({ facts: facts(), facts_meta: { extracted_at: "x", truncated: true, docs: [] } }));
    expect(out.tags).toContain("truncated_input");
  });
});

describe("pathways and dish tiers (§6.6)", () => {
  const friedChickenSandwich = dish({ dish_key: "fcs", name: "Fried chicken sandwich", category: "sandwich_bread", cooking_methods: ["fried", "breaded"] });
  const gfFries = dish({ dish_key: "fries", name: "Fries", category: "fried", cooking_methods: ["fried"], gf_marked: "labeled" });
  const salmon = dish({ dish_key: "sal", name: "Grilled salmon", category: "grilled_protein", cooking_methods: ["grilled"] });

  it("unions category and method pathways for multi-method dishes", () => {
    expect(dishPathways(friedChickenSandwich)).toEqual(["inherent_gluten", "shared_fryer", "shared_toaster_oven", "shared_prep_surface_utensils", "breading_batter"]);
  });

  it("gives every category a pathway entry", () => {
    for (const c of DISH_CATEGORIES) expect(() => dishPathways(dish({ category: c }))).not.toThrow();
  });

  it("dedicated_gf=yes eliminates every pathway except mislabeling", () => {
    const out = score(input({ facts: facts({ dedicated_gf: known("yes") }) }));
    for (const p of PATHWAYS) expect(status(out, p)).toBe(p === "mislabeling" ? "unknown" : "eliminated");
  });

  it("separate_grill mitigates or confirms the grill pathway", () => {
    expect(status(score(input({ facts: facts({ separate_grill: known("yes") }) })), "shared_grill_griddle")).toBe("mitigated");
    expect(status(score(input({ facts: facts({ separate_grill: known("no") }) })), "shared_grill_griddle")).toBe("confirmed");
  });

  it("marks a pathway conflicting when sources disagree", () => {
    const f = facts({ separate_prep_area: known("no"), cross_contact: known("explicit_protocol") });
    expect(status(score(input({ facts: f })), "shared_prep_surface_utensils")).toBe("conflicting");
  });

  it("carries the founder's severity ranking", () => {
    const out = score(input());
    const sev = (p: string) => out.restaurant_pathways.find((x) => x.pathway === p)!.severity;
    expect([sev("shared_fryer"), sev("shared_grill_griddle"), sev("sauces_marinades_soy"), sev("airborne_flour"), sev("inherent_gluten")]).toEqual([
      "high",
      "high",
      "moderate",
      "low",
      null,
    ]);
  });

  it("tiers: contains_gluten, high, standard, unknown, minimal", () => {
    const shared = score(input({ facts: facts({ dedicated_fryer: known("shared") }), dishes: [friedChickenSandwich, gfFries, salmon] }));
    expect(shared.dish_risks.map((d) => d.tier)).toEqual(["contains_gluten", "high", "unknown"]);

    const dedicatedFryer = score(input({ facts: facts({ dedicated_fryer: known("yes") }), dishes: [gfFries] }));
    expect(dedicatedFryer.dish_risks[0].tier).toBe("standard");
    expect(dedicatedFryer.dish_risks[0].ask_about.join(" ")).not.toMatch(/shared fryer/);

    const dedicated = score(input({ facts: facts({ dedicated_gf: known("yes") }), dishes: [salmon] }));
    expect(dedicated.dish_risks[0].tier).toBe("minimal");
  });

  it("hidden-gluten priors add questions even on GF-marked dishes", () => {
    const glazed = dish({ dish_key: "g", name: "Miso-glazed cod", category: "grilled_protein", cooking_methods: ["grilled"], gf_marked: "labeled" });
    const [risk] = dishRisk(input({ facts: facts({ separate_grill: known("yes") }), dishes: [glazed] }));
    expect(risk.tier).toBe("standard");
    expect(risk.ask_about.some((q) => /soy sauce/.test(q))).toBe(true);
  });
});
