// verifyQuote (CLAUDE.md §4.4): exact canonical match in the cited doc, then in any of the
// restaurant's docs, then a fuzzy sliding-window match, else "failed". The returned span is always
// cut from the stored doc text, never the model's string.
import type { QuoteMatch } from "@/lib/scoring/types";
import { canonicalizeWithMap, originalSpan, type CanonicalText } from "./canonicalize";

export const FUZZY_THRESHOLD = 0.9;
// Below this many tokens a fuzzy match is too easy to hit by accident.
export const FUZZY_MIN_TOKENS = 4;

export interface VerifyDoc {
  id: string;
  text: string;
  vision?: boolean; // text is the model's own transcription of a PDF/image (§4.4)
}

export interface QuoteResult {
  match: QuoteMatch;
  doc_id?: string;
  span?: string;
  similarity?: number;
}

interface Prepared {
  doc: VerifyDoc;
  variants: CanonicalText[]; // hyphenation joined, then not joined
}

function prepare(doc: VerifyDoc): Prepared {
  return {
    doc,
    variants: [canonicalizeWithMap(doc.text), canonicalizeWithMap(doc.text, { joinHyphenation: false })],
  };
}

// Token match must start and end on word boundaries.
function findWhole(hay: string, needle: string): number {
  let from = 0;
  for (;;) {
    const at = hay.indexOf(needle, from);
    if (at < 0) return -1;
    const before = at === 0 || hay[at - 1] === " ";
    const after = at + needle.length === hay.length || hay[at + needle.length] === " ";
    if (before && after) return at;
    from = at + 1;
  }
}

function exactIn(p: Prepared, quote: string): QuoteResult | null {
  for (const c of p.variants) {
    const at = findWhole(c.text, quote);
    if (at >= 0) {
      return {
        match: p.doc.vision ? "vision" : "exact",
        doc_id: p.doc.id,
        span: originalSpan(p.doc.text, c, at, at + quote.length),
        similarity: 1,
      };
    }
  }
  return null;
}

function tokenize(c: CanonicalText): { tokens: string[]; offsets: number[] } {
  const tokens: string[] = [];
  const offsets: number[] = [];
  let i = 0;
  for (const t of c.text.split(" ")) {
    if (t) {
      tokens.push(t);
      offsets.push(i);
    }
    i += t.length + 1;
  }
  return { tokens, offsets };
}

// Sørensen–Dice on token sets.
export function tokenSetSimilarity(a: readonly string[], b: readonly string[]): number {
  const A = new Set(a);
  const B = new Set(b);
  if (A.size + B.size === 0) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return (2 * inter) / (A.size + B.size);
}

function fuzzyIn(p: Prepared, quoteTokens: string[]): QuoteResult | null {
  const c = p.variants[0];
  const { tokens, offsets } = tokenize(c);
  const n = quoteTokens.length;
  let best: { sim: number; from: number; to: number } | null = null;
  for (const size of [n, n - 1, n + 1]) {
    if (size < 1 || size > tokens.length) continue;
    for (let s = 0; s + size <= tokens.length; s++) {
      const sim = tokenSetSimilarity(quoteTokens, tokens.slice(s, s + size));
      if (sim >= FUZZY_THRESHOLD && (!best || sim > best.sim)) {
        const last = s + size - 1;
        best = { sim, from: offsets[s], to: offsets[last] + tokens[last].length };
      }
    }
  }
  if (!best) return null;
  return {
    match: p.doc.vision ? "vision" : "fuzzy",
    doc_id: p.doc.id,
    span: originalSpan(p.doc.text, c, best.from, best.to),
    similarity: best.sim,
  };
}

export function verifyQuote(quote: string, citedDocId: string, docs: readonly VerifyDoc[]): QuoteResult {
  const q = canonicalizeWithMap(quote).text;
  if (!q) return { match: "failed" };

  const prepared = docs.map(prepare);
  const ordered = [
    ...prepared.filter((p) => p.doc.id === citedDocId),
    ...prepared.filter((p) => p.doc.id !== citedDocId),
  ];

  for (const p of ordered) {
    const hit = exactIn(p, q);
    if (hit) return hit;
  }

  const quoteTokens = q.split(" ");
  if (quoteTokens.length >= FUZZY_MIN_TOKENS) {
    for (const p of ordered) {
      const hit = fuzzyIn(p, quoteTokens);
      if (hit) return hit;
    }
  }
  return { match: "failed" };
}
