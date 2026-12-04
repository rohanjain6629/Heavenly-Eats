// Formula v1, evidence mode (CLAUDE.md §6, FINAL). Every number comes from ./constants.
// Pure: no DB, no clock (`today` comes in with the input).
import {
  dishPathways,
  hiddenGlutenMatches,
  PATHWAY_EFFECTS,
  PATHWAY_QUESTIONS,
  PATHWAYS,
  type Pathway,
} from "@/lib/taxonomy";
import {
  BRAND_SCOPE_MULTIPLIER,
  CAP,
  CLEAR_LABELING_VALUES,
  CONFIDENCE_HIGH,
  CONFIDENCE_K,
  CONFIDENCE_MEDIUM_MIN_W,
  COVERAGE_EVIDENCE_MIN_FACTS,
  CUISINE_PRIOR_RULES,
  DAYS_PER_YEAR,
  DEDICATED_GF_FLOOR,
  DEDICATED_GF_MIN_WEIGHT,
  DEFAULT_CUISINE_PRIOR,
  FACT_POINTS,
  FORMULA_VERSION,
  IN_HOUSE_DOUGH_DEDUCTION,
  LABEL_BANDS,
  NO_CLEAR_LABELING_CAP,
  NOT_DEDICATED_CAP,
  PATHWAY_SEVERITY,
  RECENCY,
  SOURCE_WEIGHT,
  type ScoredFact,
} from "./constants";
import {
  FACT_KEYS,
  type Confidence,
  type Coverage,
  type DishRisk,
  type DishTier,
  type Evidence,
  type Fact,
  type FactKey,
  type Label,
  type PathwayStatus,
  type PathwayStatusValue,
  type ScoreInput,
  type ScoreOutput,
  type ScoreTag,
} from "./types";

export * from "./types";
export { FORMULA_VERSION };

type EffectiveFacts = Partial<Record<FactKey, Fact<string>>>;

const isKnown = (key: FactKey, f: Fact<string> | undefined): f is Fact<string> =>
  !!f && f.value !== "unknown" && !(key === "certification" && f.value === "none_found");

// The OSM fallback fills a fact only when extraction left it unknown (or produced nothing).
export function effectiveFacts(i: ScoreInput): EffectiveFacts {
  const out: EffectiveFacts = {};
  for (const key of FACT_KEYS) {
    const extracted = i.facts?.[key] as Fact<string> | undefined;
    const fallback = i.osm_fallback[key];
    if (extracted && extracted.value !== "unknown") out[key] = extracted;
    else if (fallback && fallback.value !== "unknown") out[key] = fallback;
    else if (extracted) out[key] = extracted;
  }
  return out;
}

// --- evidence weight ---------------------------------------------------------------------------

export function cuisinePrior(cuisine: string | null, amenity: string): number {
  const tags = (cuisine ?? "")
    .toLowerCase()
    .split(";")
    .map((t) => t.trim())
    .filter(Boolean);
  for (const rule of CUISINE_PRIOR_RULES) {
    if (tags.some((t) => rule.cuisines.includes(t)) || rule.amenities?.includes(amenity)) return rule.prior;
  }
  return DEFAULT_CUISINE_PRIOR;
}

// Source weight w of one piece of evidence (before recency); 0 if it can't support a fact.
export function sourceWeight(e: Evidence): number {
  if (e.quote_match === "failed") return 0;
  let w = 0;
  if (e.kind === "osm_tag") w = SOURCE_WEIGHT.osm_tag;
  else if (e.kind === "quote" || e.kind === "absence") w = e.quote_match === "vision" ? SOURCE_WEIGHT.vision : SOURCE_WEIGHT.document;
  return e.scope === "brand" ? w * BRAND_SCOPE_MULTIPLIER : w;
}

const isDocument = (e: Evidence) => (e.kind === "quote" || e.kind === "absence") && e.quote_match !== "failed";

export function ageYears(observedAt: string, today: string): number {
  const ms = Date.parse(`${today}T00:00:00Z`) - Date.parse(observedAt);
  return Number.isFinite(ms) ? Math.max(0, ms / 86_400_000 / DAYS_PER_YEAR) : 0;
}

export function recency(a: number): number {
  if (a <= RECENCY.fullYears) return 1;
  if (a <= 2) return 1 - RECENCY.slopeYear2 * (a - 1);
  return Math.max(RECENCY.floor, RECENCY.after2Start - RECENCY.after2Slope * (a - 2));
}

// w·r for a fact: its best piece of evidence.
function factWeight(f: Fact<string>, today: string): number {
  return Math.max(0, ...f.evidence.map((e) => sourceWeight(e) * recency(ageYears(e.observed_at, today))));
}

// --- pathways and dishes -------------------------------------------------------------------------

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

const severityOf = (p: Pathway) => (p === "inherent_gluten" ? null : PATHWAY_SEVERITY[p]);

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
  return { pathway, status, severity: severityOf(pathway), sources: summarizeSources(evidence), evidence };
}

function restaurantPathways(facts: EffectiveFacts): Map<Pathway, PathwayStatus> {
  return new Map(PATHWAYS.map((p) => [p, restaurantPathway(p, facts)]));
}

const isDedicatedGf = (facts: EffectiveFacts) => facts.dedicated_gf?.value === "yes";

function dishRisksFrom(i: ScoreInput, facts: EffectiveFacts, byPathway: Map<Pathway, PathwayStatus>): DishRisk[] {
  const dedicated = isDedicatedGf(facts);
  return i.dishes.map((dish) => {
    const pathways = dishPathways(dish).map((p): PathwayStatus => {
      const restaurant = byPathway.get(p)!;
      if (p !== "inherent_gluten") return restaurant;
      // The dish itself is the evidence for inherent gluten; only an establishment-wide fact removes it.
      if (restaurant.status === "eliminated") return restaurant;
      return { pathway: p, status: "confirmed", severity: null, sources: summarizeSources(dish.evidence), evidence: dish.evidence };
    });
    const hidden = hiddenGlutenMatches(dish);

    // §6.6, in order.
    let tier: DishTier = "unknown";
    const highConfirmed = pathways.some((p) => p.severity === "high" && p.status === "confirmed");
    if (pathways.some((p) => p.pathway === "inherent_gluten" && p.status === "confirmed")) tier = "contains_gluten";
    else if (dedicated && !hidden.length) tier = "minimal";
    else if (highConfirmed) tier = "high";
    else if (dish.gf_marked === "labeled" || dish.gf_marked === "on_request" || dedicated) tier = "standard";

    const ask_about = [
      ...pathways.filter((p) => p.status !== "mitigated" && p.status !== "eliminated").map((p) => PATHWAY_QUESTIONS[p.pathway]),
      ...hidden.map((h) => h.question),
    ];
    return { dish_key: dish.dish_key, tier, pathways, ask_about: [...new Set(ask_about)] };
  });
}

export function dishRisk(i: ScoreInput): DishRisk[] {
  const facts = effectiveFacts(i);
  return dishRisksFrom(i, facts, restaurantPathways(facts));
}

// --- score -----------------------------------------------------------------------------------------

export function labelFor(score: number): Label {
  return LABEL_BANDS.find((b) => score >= b.min)!.label;
}

export function score(i: ScoreInput): ScoreOutput {
  const facts = effectiveFacts(i);
  const P = cuisinePrior(i.restaurant.cuisine, i.restaurant.amenity);

  // Step 2: W = Σ w·r·m and E = Σ w·r·e over known, scored facts.
  let W = 0;
  let E = 0;
  const breakdown: ScoreOutput["breakdown"] = [];
  for (const key of FACT_KEYS) {
    const f = facts[key];
    const known = isKnown(key, f);
    const spec = FACT_POINTS[key as ScoredFact] as { max: number; points: Record<string, number> } | undefined;
    const weight = known ? factWeight(f, i.today) : 0;
    const m = spec?.max ?? 0;
    const e = known && spec ? (spec.points[f.value] ?? 0) : 0;
    if (known && spec) {
      W += weight * m;
      E += weight * e;
    }
    breakdown.push({ factor: key, value: f?.value ?? "unknown", points: e, max: m, weight: round3(weight), evidence: f?.evidence ?? [] });
  }
  const raw = W === 0 ? P : (100 * E) / W;
  const c = W / (W + CONFIDENCE_K);
  let s = P + c * (raw - P);

  const caps: string[] = [];
  const dough = facts.flour_heavy_kitchen;
  if (dough?.value === "yes" && dough.evidence.some(isDocument)) {
    s -= IN_HOUSE_DOUGH_DEDUCTION;
    caps.push(CAP.inHouseDough);
  }

  // Step 3: gates (§6.4), in order. Each is recorded only when it changes the score.
  const dedicatedGf = facts.dedicated_gf;
  const dedicatedByDocument =
    dedicatedGf?.value === "yes" && dedicatedGf.evidence.some((e) => isDocument(e) && sourceWeight(e) >= DEDICATED_GF_MIN_WEIGHT);
  if (dedicatedByDocument) {
    if (s < DEDICATED_GF_FLOOR) caps.push(CAP.dedicatedFloor);
    s = Math.max(s, DEDICATED_GF_FLOOR);
  } else {
    if (s > NOT_DEDICATED_CAP) caps.push(CAP.notDedicated);
    s = Math.min(s, NOT_DEDICATED_CAP);
    // A 100% GF kitchen doesn't need item labels, so this cap applies only to non-dedicated places (DECISIONS.md).
    const labeling = facts.gf_labeling?.value ?? "unknown";
    if (!(CLEAR_LABELING_VALUES as readonly string[]).includes(labeling)) {
      if (s > NO_CLEAR_LABELING_CAP) caps.push(CAP.noClearLabeling);
      s = Math.min(s, NO_CLEAR_LABELING_CAP);
    }
  }

  // Step 4: community adjustments (§6.7) are a no-op while community is null.
  const final = Math.round(Math.min(100, Math.max(0, s)));

  const knownCount = FACT_KEYS.filter((k) => isKnown(k, facts[k])).length;
  const coverage: Coverage = knownCount === 0 ? "no_evidence" : knownCount < COVERAGE_EVIDENCE_MIN_FACTS ? "thin" : "evidence";
  const confidence: Confidence =
    W >= CONFIDENCE_HIGH.minW && knownCount >= CONFIDENCE_HIGH.minFacts ? "high" : W >= CONFIDENCE_MEDIUM_MIN_W ? "medium" : "low";

  const used = FACT_KEYS.filter((k) => isKnown(k, facts[k])).flatMap((k) => facts[k]!.evidence);
  const tags: ScoreTag[] = [];
  if (coverage === "no_evidence") tags.push("no_evidence");
  if (i.community === null) tags.push("no_user_backed_data");
  if (used.some((e) => e.scope === "brand" && e.quote_match !== "failed")) tags.push("brand_level_info");
  if (i.facts_meta?.truncated) tags.push("truncated_input");

  const byPathway = restaurantPathways(facts);
  return {
    score: final,
    label: labelFor(final),
    confidence,
    coverage,
    tags,
    breakdown,
    restaurant_pathways: [...byPathway.values()],
    dish_risks: dishRisksFrom(i, facts, byPathway),
    caps_applied: caps,
  };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
