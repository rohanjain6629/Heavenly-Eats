// Cheap support check (CLAUDE.md §4.4): a positive fryer, cross-contact or dedicated-GF value whose
// verified span has a negation within 5 tokens of the key term is downgraded to unknown.
// Key terms and "positive" values are common-sense drafts, reviewed with the taxonomy.
import type { FactKey } from "@/lib/scoring/types";
import { canonicalize } from "./canonicalize";

export const NEGATION_WINDOW = 5;

// Canonical forms: "isn't" → "isn t" and "can't" → "can t" are rejoined before matching.
const NEGATIONS = new Set(["not", "no", "isnt", "cannot", "cant", "shared", "same"]);

export const SUPPORT_CHECK: Partial<Record<FactKey, { keyTerms: string[]; positiveValues: string[] }>> = {
  dedicated_fryer: { keyTerms: ["fryer", "fryers", "fried", "fry"], positiveValues: ["yes"] },
  separate_grill: { keyTerms: ["grill", "griddle", "flattop", "pan", "grilled"], positiveValues: ["yes"] },
  cross_contact: {
    keyTerms: ["cross", "contact", "contamination", "separate", "dedicated", "protocol"],
    positiveValues: ["explicit_protocol"],
  },
  dedicated_gf: { keyTerms: ["gluten", "dedicated", "celiac", "coeliac"], positiveValues: ["yes"] },
};

// Topic check: a grill fact (any value) needs a verified span that names a grill, griddle, flattop or pan.
// Catches general warnings ("prep and cooking surfaces are not dairy-free") read as grill facts.
export const TOPIC_CHECK: Partial<Record<FactKey, string[]>> = {
  separate_grill: ["grill", "grills", "griddle", "griddles", "flattop", "flat top", "pan", "pans", "grilled"],
};

// True when the fact's verified spans never mention its topic → caller sets unknown + off_topic_quote.
export function offTopic(key: FactKey, spans: readonly string[]): boolean {
  const terms = TOPIC_CHECK[key];
  if (!terms) return false;
  return !spans.some((s) => {
    const text = ` ${canonicalize(s)} `;
    return terms.some((t) => text.includes(` ${t} `));
  });
}

export function hasNegationNear(span: string, keyTerms: readonly string[], window = NEGATION_WINDOW): boolean {
  const tokens = canonicalize(span)
    .replace(/\b(isn|can) t\b/g, "$1t")
    .split(" ");
  const keys = new Set(keyTerms);
  for (let i = 0; i < tokens.length; i++) {
    if (!keys.has(tokens[i])) continue;
    for (let j = Math.max(0, i - window); j <= Math.min(tokens.length - 1, i + window); j++) {
      if (j !== i && NEGATIONS.has(tokens[j])) return true;
    }
  }
  return false;
}

// True when the value is positive but a verified span contradicts it → caller sets unknown + negation_conflict.
export function negationConflict(key: FactKey, value: string, spans: readonly string[]): boolean {
  const rule = SUPPORT_CHECK[key];
  if (!rule || !rule.positiveValues.includes(value)) return false;
  return spans.some((s) => hasNegationNear(s, rule.keyTerms));
}
