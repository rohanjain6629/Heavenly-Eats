// Post-processing in code (§4.3, §4.4): verify every quote against the stored docs, downgrade
// unsupported facts to unknown, compute gf_options from the verified dishes, and build dish rows.
// Evidence spans are always cut from the stored doc text, never taken from the model's strings.
import { createHash } from "node:crypto";
import type { Dish, Evidence, ExtractedFacts, Fact, FactKey } from "@/lib/scoring/types";
import { canonicalize, negationConflict, offTopic, verifyQuote, type QuoteResult, type VerifyDoc } from "@/lib/text";
import { MAX_DOC_CHARS } from "../crawl/clean";
import type { LabeledDoc } from "./input";
import { clampQuotes, LLM_FACT_KEYS, MAX_DISHES, type LlmFact, type LlmFactKey, type LlmOutput } from "./schema";

// Absence is only a valid basis for these values, and only when the docs hold a full menu.
const ABSENCE_VALUES: Partial<Record<LlmFactKey, string>> = { gf_labeling: "none", dedicated_fryer: "no_fryer" };
// "100% gluten-free" must come from the restaurant's own menu, about or allergen page.
const DEDICATED_GF_ROLES = new Set(["menu", "about", "allergen"]);

export interface FieldMetric {
  quotes: number;
  failed: number;
}

export interface Processed {
  facts: ExtractedFacts;
  dishes: Dish[];
  transcriptions: { dbId: number; text: string }[];
  metrics: Record<string, FieldMetric>; // per fact key, plus "dishes"
  downgraded: string[]; // facts the model reported that ended up unknown, and why
}

export function dishKey(restaurantId: number, name: string): string {
  return createHash("sha1").update(`${restaurantId}:${canonicalize(name)}`).digest("hex");
}

// "none" is an absence: its evidence is the menu pages that were read in full, so it still links somewhere.
export function gfOptions(
  dishes: readonly Dish[],
  menuComplete: boolean,
  menuDocs: readonly Pick<LabeledDoc, "dbId" | "url" | "fetchedAt" | "scope">[] = [],
): Fact<"ample" | "some" | "few" | "none"> {
  const gf = dishes.filter((d) => d.gf_marked === "labeled" || d.gf_marked === "on_request");
  const n = gf.length;
  const evidence = gf.slice(0, 3).flatMap((d) => d.evidence.slice(0, 1));
  if (n >= 8) return { value: "ample", evidence };
  if (n >= 3) return { value: "some", evidence };
  if (n >= 1) return { value: "few", evidence };
  if (!menuComplete || !menuDocs.length) return { value: "unknown", evidence: [] };
  return {
    value: "none",
    evidence: menuDocs.map((d) => ({
      kind: "absence",
      doc_id: String(d.dbId),
      url: d.url,
      span: "no dishes marked gluten-free or available gluten-free on request",
      observed_at: d.fetchedAt,
      scope: d.scope,
    })),
  };
}

export function postprocess(out: LlmOutput, seen: readonly LabeledDoc[], restaurantId: number, truncated: boolean): Processed {
  // Vision docs are checked against the model's own transcription (weaker: quote_match "vision").
  const transcribed = new Map(out.transcriptions.map((t) => [t.doc_id.trim(), t.text.slice(0, MAX_DOC_CHARS)]));
  const docs = seen.map((d) => (d.vision ? { ...d, text: transcribed.get(d.label) ?? "" } : d));
  const byLabel = new Map(docs.map((d) => [d.label, d]));
  const verifyDocs: VerifyDoc[] = docs.filter((d) => d.text).map((d) => ({ id: d.label, text: d.text, vision: d.vision }));

  const metrics: Record<string, FieldMetric> = {};
  const metric = (field: string) => (metrics[field] ??= { quotes: 0, failed: 0 });
  const downgraded: string[] = [];

  function evidenceFor(field: string, kind: "quote" | "absence", quotes: readonly string[], cited: string): Evidence[] {
    return clampQuotes(quotes).map((q) => {
      const r: QuoteResult = verifyQuote(q, cited.trim(), verifyDocs);
      metric(field).quotes++;
      if (r.match === "failed") metric(field).failed++;
      const doc = byLabel.get(r.doc_id ?? cited.trim());
      return {
        kind,
        doc_id: doc ? String(doc.dbId) : undefined,
        url: doc?.url,
        span: r.span,
        quote_match: r.match,
        observed_at: doc?.fetchedAt ?? "",
        scope: doc?.scope,
      };
    });
  }

  const verified = (ev: readonly Evidence[]) => ev.filter((e) => e.quote_match !== "failed");
  const roleOf = (e: Evidence) => docs.find((d) => String(d.dbId) === e.doc_id)?.role;

  function fact(key: LlmFactKey, f: LlmFact): Fact<string> {
    if (f.value === "unknown") return { value: "unknown", evidence: [] };
    const absence = f.evidence_kind === "absence" && ABSENCE_VALUES[key] === f.value;
    if (absence && !out.facts.menu_complete) {
      downgraded.push(`${key}=${f.value}: absence without a full menu`);
      return { value: "unknown", evidence: [] };
    }
    const evidence = evidenceFor(key, absence ? "absence" : "quote", f.quotes, f.doc_id);
    const ok = verified(evidence);
    if (!ok.length) {
      downgraded.push(`${key}=${f.value}: no quote verified`);
      return { value: "unknown", evidence };
    }
    if (key === "dedicated_gf" && f.value === "yes" && !ok.some((e) => DEDICATED_GF_ROLES.has(roleOf(e) ?? ""))) {
      downgraded.push(`${key}=yes: not stated on a menu, about or allergen page`);
      return { value: "unknown", evidence };
    }
    if (offTopic(key as FactKey, ok.map((e) => e.span ?? ""))) {
      downgraded.push(`${key}=${f.value}: quote doesn't mention the topic`);
      return { value: "unknown", evidence, flags: ["off_topic_quote"] };
    }
    if (negationConflict(key as FactKey, f.value, ok.map((e) => e.span ?? ""))) {
      downgraded.push(`${key}=${f.value}: negation near the key term`);
      return { value: "unknown", evidence, flags: ["negation_conflict"] };
    }
    return { value: f.value, evidence };
  }

  const factsOut = Object.fromEntries(LLM_FACT_KEYS.map((k) => [k, fact(k, out.facts[k])])) as Record<LlmFactKey, Fact<string>>;

  // Dishes: drop any whose quotes all fail; dedupe by key; GF-marked first; cap at 60.
  const dishes: Dish[] = [];
  const keys = new Set<string>();
  const ordered = [...out.dishes].sort((a, b) => Number(a.gf_marked === "not_marked") - Number(b.gf_marked === "not_marked"));
  for (const d of ordered) {
    if (dishes.length >= MAX_DISHES) break;
    const key = dishKey(restaurantId, d.name);
    if (keys.has(key) || !canonicalize(d.name)) continue;
    const evidence = verified(evidenceFor("dishes", "quote", d.quotes, d.doc_id));
    if (!evidence.length) continue;
    keys.add(key);
    const first = docs.find((x) => String(x.dbId) === evidence[0].doc_id);
    dishes.push({
      dish_key: key,
      name: d.name.trim(),
      menu_section: d.menu_section?.trim() || null,
      category: d.category,
      cooking_methods: [...new Set(d.cooking_methods)],
      gf_marked: d.gf_marked,
      prep_notes: d.prep_notes
        .map((n) => ({ text: n.text.trim(), evidence: verified(evidenceFor("prep_notes", "quote", n.quotes, n.doc_id)) }))
        .filter((n) => n.text && n.evidence.length),
      evidence,
      doc_role: first?.role ?? "menu",
      scope: first?.scope ?? "location",
    });
  }

  const facts = {
    ...factsOut,
    gf_options: gfOptions(
      dishes,
      out.facts.menu_complete,
      docs.filter((d) => d.role === "menu" && d.text),
    ),
    menu_complete: out.facts.menu_complete,
    // Shown only when nothing the model claimed was thrown out; otherwise it may restate a dropped claim.
    short_summary: downgraded.length ? "" : out.facts.short_summary.trim(),
  } as ExtractedFacts;
  if (truncated) {
    for (const k of [...LLM_FACT_KEYS, "gf_options"] as const) {
      const f = facts[k] as Fact<string>;
      f.flags = [...(f.flags ?? []), "truncated_input"];
    }
  }

  const transcriptions = docs.filter((d) => d.vision && d.text).map((d) => ({ dbId: d.dbId, text: d.text }));
  return { facts, dishes, transcriptions, metrics, downgraded };
}

// Merges two half-results after a max_tokens split: the first non-unknown value wins per fact,
// dish lists are concatenated, and menu_complete holds if either half saw a full menu.
export function mergeOutputs(a: LlmOutput, b: LlmOutput): LlmOutput {
  const facts = { ...a.facts };
  for (const k of LLM_FACT_KEYS) if (facts[k].value === "unknown") facts[k] = b.facts[k];
  facts.menu_complete = a.facts.menu_complete || b.facts.menu_complete;
  facts.short_summary = [a.facts.short_summary, b.facts.short_summary].filter(Boolean).join(" ");
  return { facts, dishes: [...a.dishes, ...b.dishes], transcriptions: [...a.transcriptions, ...b.transcriptions] };
}
