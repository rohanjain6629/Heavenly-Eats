// §6 STATUS: ON HOLD. This is the stub from CLAUDE.md §6.1: it computes coverage and pathway
// statuses (structure) but never a score, points, label, confidence or non-gluten tier (math).
// Pure: no DB, no clock.
import { dishPathways, PATHWAY_EFFECTS, PATHWAYS, type Pathway } from "@/lib/taxonomy";
import {
  FACT_KEYS,
  type Coverage,
  type DishRisk,
  type Evidence,
  type Fact,
  type FactKey,
  type PathwayStatus,
  type PathwayStatusValue,
  type ScoreInput,
  type ScoreOutput,
} from "./types";

export * from "./types";

export const FORMULA_VERSION = "pending";

type EffectiveFacts = Partial<Record<FactKey, Fact<string>>>;

// The OSM fallback fills a fact only when extraction left it unknown (or produced nothing).
export function effectiveFacts(i: ScoreInput): EffectiveFacts {
  const out: EffectiveFacts = {};
  for (const key of FACT_KEYS) {
    const extracted = i.facts?.[key];
    const fallback = i.osm_fallback[key];
    if (extracted && extracted.value !== "unknown") out[key] = extracted;
    else if (fallback && fallback.value !== "unknown") out[key] = fallback;
    else if (extracted) out[key] = extracted;
  }
  return out;
}

function knownCount(facts: EffectiveFacts): number {
  return FACT_KEYS.filter((k) => facts[k] && facts[k].value !== "unknown").length;
}

function coverage(i: ScoreInput, facts: EffectiveFacts): Coverage {
  const hasFallback = FACT_KEYS.some((k) => i.osm_fallback[k] && i.osm_fallback[k].value !== "unknown");
  if (i.facts === null && !hasFallback) return "no_evidence";
  return knownCount(facts) < 2 ? "thin" : "evidence";
}

function summarizeSources(evidence: Evidence[]): PathwayStatus["sources"] {
  const byKind = new Map<Evidence["kind"], { n: number; latest: string }>();
  for (const e of evidence) {
    const cur = byKind.get(e.kind);
    if (!cur) byKind.set(e.kind, { n: 1, latest: e.observed_at });
    else {
      cur.n += 1;
      if (e.observed_at > cur.latest) cur.latest = e.observed_at;
    }
  }
  return [...byKind].map(([kind, v]) => ({ kind, ...v }));
}

function restaurantPathway(pathway: Pathway, facts: EffectiveFacts): PathwayStatus {
  const hits = PATHWAY_EFFECTS.filter(
    (e) => e.source === "fact" && e.pathway === pathway && facts[e.key as FactKey]?.value === e.value,
  );
  const effects = new Set(hits.map((h) => h.effect));
  let status: PathwayStatusValue = "unknown";
  if (effects.has("confirms") && (effects.has("mitigates") || effects.has("eliminates"))) status = "conflicting";
  else if (effects.has("eliminates")) status = "eliminated";
  else if (effects.has("mitigates")) status = "mitigated";
  else if (effects.has("confirms")) status = "confirmed";

  const evidence = [...new Set(hits.map((h) => h.key as FactKey))].flatMap((k) => facts[k]?.evidence ?? []);
  return { pathway, status, sources: summarizeSources(evidence), evidence };
}

function restaurantPathways(facts: EffectiveFacts): Map<Pathway, PathwayStatus> {
  return new Map(PATHWAYS.map((p) => [p, restaurantPathway(p, facts)]));
}

function dishRisksFrom(i: ScoreInput, byPathway: Map<Pathway, PathwayStatus>): DishRisk[] {
  return i.dishes.map((dish) => {
    const pathways = dishPathways(dish).map((p): PathwayStatus => {
      const restaurant = byPathway.get(p)!;
      if (p !== "inherent_gluten") return restaurant;
      // The dish itself is the evidence for inherent gluten; only an establishment-wide fact removes it.
      if (restaurant.status === "eliminated") return restaurant;
      return { pathway: p, status: "confirmed", sources: summarizeSources(dish.evidence), evidence: dish.evidence };
    });
    const inherent = pathways.find((p) => p.pathway === "inherent_gluten");
    return {
      dish_key: dish.dish_key,
      tier: inherent?.status === "confirmed" ? "contains_gluten" : "unknown",
      pathways,
    };
  });
}

export function dishRisk(i: ScoreInput): DishRisk[] {
  return dishRisksFrom(i, restaurantPathways(effectiveFacts(i)));
}

export function score(i: ScoreInput): ScoreOutput {
  const facts = effectiveFacts(i);
  const byPathway = restaurantPathways(facts);
  return {
    score: null,
    label: null,
    confidence: null,
    coverage: coverage(i, facts),
    breakdown: FACT_KEYS.map((k) => ({
      factor: k,
      value: facts[k]?.value ?? "unknown",
      points: null,
      max: null,
      evidence: facts[k]?.evidence ?? [],
    })),
    restaurant_pathways: [...byPathway.values()],
    dish_risks: dishRisksFrom(i, byPathway),
    caps_applied: [],
  };
}
