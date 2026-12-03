import { describe, expect, it } from "vitest";
import { DISH_CATEGORIES, PATHWAYS, dishPathways } from "@/lib/taxonomy";
import { FORMULA_VERSION, dishRisk, score } from "./index";
import type { Dish, Evidence, ExtractedFacts, Fact, ScoreInput, ScoreOutput } from "./types";

const quote = (span: string): Evidence => ({
  kind: "quote",
  doc_id: "d1",
  url: "https://example.com/menu",
  span,
  quote_match: "exact",
  observed_at: "2026-12-01T00:00:00Z",
});
const osmTag: Evidence = { kind: "osm_tag", observed_at: "2026-11-20T00:00:00Z" };
const unknown = <T extends string>(): Fact<T> => ({ value: "unknown", evidence: [] });
const known = <T extends string>(value: T, span = value): Fact<T> => ({ value, evidence: [quote(span)] });

function facts(overrides: Partial<ExtractedFacts> = {}): ExtractedFacts {
  return {
    dedicated_gf: unknown(),
    gf_labeling: unknown(),
    gf_options: unknown(),
    dedicated_fryer: unknown(),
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
    profile: "celiac",
    today: "2026-12-02",
    ...overrides,
  };
}

const status = (out: ScoreOutput, p: string) => out.restaurant_pathways.find((x) => x.pathway === p)!.status;

const friedChickenSandwich = dish({
  dish_key: "fcs",
  name: "Fried chicken sandwich",
  category: "sandwich_bread",
  cooking_methods: ["fried", "breaded"],
});
const gfPasta = dish({ dish_key: "gfp", name: "GF pasta", category: "pasta", cooking_methods: ["boiled"], gf_marked: "labeled" });
const salmon = dish({ dish_key: "sal", name: "Grilled salmon", category: "grilled_protein", cooking_methods: ["grilled"] });

describe("scoring stub", () => {
  it("is pending", () => {
    expect(FORMULA_VERSION).toBe("pending");
  });

  it("returns the right shape", () => {
    const out = score(input({ facts: facts(), dishes: [salmon] }));
    expect(Object.keys(out).sort()).toEqual(
      ["breakdown", "caps_applied", "confidence", "coverage", "dish_risks", "label", "restaurant_pathways", "score"].sort(),
    );
    expect(out.restaurant_pathways.map((p) => p.pathway)).toEqual([...PATHWAYS]);
    expect(out.breakdown).toHaveLength(10);
    expect(out.dish_risks).toHaveLength(1);
    expect(out.caps_applied).toEqual([]);
    expect(dishRisk(input({ facts: facts(), dishes: [salmon] }))).toEqual(out.dish_risks);
  });

  it("unions category and method pathways for multi-method dishes", () => {
    expect(dishPathways(friedChickenSandwich)).toEqual([
      "inherent_gluten",
      "shared_fryer",
      "shared_toaster_oven",
      "shared_prep_surface_utensils",
      "breading_batter",
    ]);
  });

  it("adds inherent_gluten only to unmarked dishes that usually contain gluten", () => {
    expect(dishPathways(gfPasta)).not.toContain("inherent_gluten");
    expect(dishPathways(salmon)).not.toContain("inherent_gluten");
    expect(dishPathways(dish({ category: "fried", cooking_methods: ["breaded"] }))).toContain("inherent_gluten");
  });

  it("gives every category a pathway entry", () => {
    for (const c of DISH_CATEGORIES) expect(() => dishPathways(dish({ category: c }))).not.toThrow();
  });

  describe("coverage", () => {
    it("is no_evidence with no facts and no OSM fallback", () => {
      expect(score(input()).coverage).toBe("no_evidence");
    });
    it("is thin with fewer than 2 known facts", () => {
      expect(score(input({ facts: facts({ gf_labeling: known("clear_marks") }) })).coverage).toBe("thin");
      expect(score(input({ osm_fallback: { dedicated_gf: { value: "yes", evidence: [osmTag] } } })).coverage).toBe("thin");
    });
    it("is evidence with 2 or more known facts", () => {
      const f = facts({ gf_labeling: known("clear_marks"), dedicated_fryer: known("yes") });
      expect(score(input({ facts: f })).coverage).toBe("evidence");
    });
  });

  describe("OSM fallback", () => {
    const fallback = { dedicated_gf: { value: "yes", evidence: [osmTag] } };

    it("applies when the extracted fact is unknown", () => {
      const out = score(input({ facts: facts(), osm_fallback: fallback }));
      expect(out.breakdown.find((b) => b.factor === "dedicated_gf")).toMatchObject({ value: "yes", evidence: [osmTag] });
    });

    it("does not override a known extracted fact", () => {
      const out = score(input({ facts: facts({ dedicated_gf: known("no") }), osm_fallback: fallback }));
      expect(out.breakdown.find((b) => b.factor === "dedicated_gf")?.value).toBe("no");
      expect(status(out, "shared_fryer")).toBe("unknown");
    });
  });

  it("dedicated_gf=yes eliminates every pathway except mislabeling", () => {
    const out = score(input({ facts: facts({ dedicated_gf: known("yes") }), dishes: [friedChickenSandwich] }));
    for (const p of PATHWAYS) expect(status(out, p)).toBe(p === "mislabeling" ? "unknown" : "eliminated");
    expect(out.dish_risks[0].tier).toBe("unknown");
    expect(out.dish_risks[0].pathways.every((p) => p.status === "eliminated")).toBe(true);
  });

  it("maps single facts to mitigated / confirmed / eliminated", () => {
    expect(status(score(input({ facts: facts({ dedicated_fryer: known("yes") }) })), "shared_fryer")).toBe("mitigated");
    expect(status(score(input({ facts: facts({ dedicated_fryer: known("shared") }) })), "shared_fryer")).toBe("confirmed");
    expect(status(score(input({ facts: facts({ dedicated_fryer: known("no_fryer") }) })), "shared_fryer")).toBe("eliminated");
    expect(status(score(input({ facts: facts({ flour_heavy_kitchen: known("yes") }) })), "airborne_flour")).toBe("confirmed");
  });

  it("marks a pathway conflicting when two sources disagree", () => {
    const f = facts({ separate_prep_area: known("no"), cross_contact: known("explicit_protocol") });
    const p = score(input({ facts: f })).restaurant_pathways.find((x) => x.pathway === "shared_prep_surface_utensils")!;
    expect(p.status).toBe("conflicting");
    expect(p.evidence).toHaveLength(2);
    expect(p.sources).toEqual([{ kind: "quote", n: 2, latest: "2026-12-01T00:00:00Z" }]);
  });

  it("tiers dishes as contains_gluten only via inherent gluten", () => {
    const out = score(input({ facts: facts({ dedicated_fryer: known("yes") }), dishes: [friedChickenSandwich, gfPasta, salmon] }));
    expect(out.dish_risks.map((d) => [d.dish_key, d.tier])).toEqual([
      ["fcs", "contains_gluten"],
      ["gfp", "unknown"],
      ["sal", "unknown"],
    ]);
    const inherent = out.dish_risks[0].pathways.find((p) => p.pathway === "inherent_gluten")!;
    expect(inherent).toMatchObject({ status: "confirmed", evidence: friedChickenSandwich.evidence });
  });

  it("never produces a score, points, max or non-gluten tier", () => {
    const cases: ScoreInput[] = [
      input(),
      input({ facts: facts(), dishes: [salmon] }),
      input({
        facts: facts({
          dedicated_gf: known("yes"),
          gf_labeling: known("dedicated_menu"),
          dedicated_fryer: known("yes"),
          cross_contact: known("explicit_protocol"),
          certification: known("gffs"),
          menu_complete: true,
        }),
        dishes: [friedChickenSandwich, gfPasta, salmon],
      }),
      input({ facts: facts({ dedicated_fryer: known("shared"), flour_heavy_kitchen: known("yes") }), dishes: [gfPasta] }),
    ];
    for (const profile of ["celiac", "sensitive", "preference"] as const) {
      for (const c of cases) {
        const out = score({ ...c, profile });
        expect(out.score).toBeNull();
        expect(out.label).toBeNull();
        expect(out.confidence).toBeNull();
        for (const b of out.breakdown) {
          expect(b.points).toBeNull();
          expect(b.max).toBeNull();
        }
        for (const d of out.dish_risks) expect(["contains_gluten", "unknown"]).toContain(d.tier);
      }
    }
  });
});
