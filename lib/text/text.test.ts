import { describe, expect, it } from "vitest";
import { canonicalize, canonicalizeWithMap, originalSpan } from "./canonicalize";
import { hasNegationNear, negationConflict, offTopic } from "./negation";
import { tokenSetSimilarity, verifyQuote } from "./verifyQuote";

describe("canonicalize", () => {
  it("expands ligatures (NFKC)", () => {
    expect(canonicalize("Gluten-free ﬁsh & chips")).toBe("gluten free fish chips");
  });

  it("strips soft hyphens and zero-width characters", () => {
    expect(canonicalize("glu­ten​-free")).toBe("gluten free");
  });

  it("joins -\\n line-break hyphenation", () => {
    expect(canonicalize("dedi-\ncated fryer")).toBe("dedicated fryer");
    expect(canonicalize("dedi- \n  cated fryer")).toBe("dedicated fryer");
  });

  it("maps curly quotes, dashes and minus signs to ASCII before collapsing", () => {
    expect(canonicalize("“Chef’s” choice — GF−friendly")).toBe("chef s choice gf friendly");
  });

  it("keeps block-separated words apart", () => {
    expect(canonicalize("Fries\nSalad")).toBe("fries salad");
  });

  it("maps canonical ranges back to the original text", () => {
    const src = "Our  “Dedicated”\nﬁ-ryer";
    const c = canonicalizeWithMap(src);
    expect(c.text).toBe("our dedicated fi ryer");
    const at = c.text.indexOf("dedicated");
    expect(originalSpan(src, c, at, at + "dedicated".length)).toBe("Dedicated");
  });
});

describe("verifyQuote", () => {
  const menu = {
    id: "d1",
    text: "STARTERS\nFries\nSalad\nAll fried items are cooked in a dedi-\ncated gluten-free fryer.\nPasta made in house.",
  };
  const allergen = { id: "d2", text: "Please tell your server about any allergies. We use separate utensils for GF orders." };

  it("matches exactly in the cited doc and returns the stored span", () => {
    const r = verifyQuote("cooked in a dedicated gluten-free fryer", "d1", [menu, allergen]);
    expect(r).toMatchObject({ match: "exact", doc_id: "d1" });
    expect(r.span).toBe("cooked in a dedi-\ncated gluten-free fryer");
  });

  it("matches across block gluing (Fries\\nSalad)", () => {
    expect(verifyQuote("Fries Salad", "d1", [menu]).match).toBe("exact");
  });

  it("falls back to the restaurant's other docs and rewrites doc_id", () => {
    const r = verifyQuote("We use separate utensils for GF orders", "d1", [menu, allergen]);
    expect(r).toMatchObject({ match: "exact", doc_id: "d2" });
  });

  it("matches a hyphenated word split across a line break either way", () => {
    const doc = { id: "d1", text: "Ask for our gluten-\nfree bun." };
    expect(verifyQuote("gluten-free bun", "d1", [doc]).match).toBe("exact");
    expect(verifyQuote("glutenfree bun", "d1", [doc]).match).toBe("exact");
  });

  it("does not accept a quote stitched from two distant fragments", () => {
    const r = verifyQuote("All fried items are cooked in house", "d1", [menu]);
    expect(r.match).not.toBe("exact");
  });

  it("does not match inside a word", () => {
    expect(verifyQuote("ries", "d1", [menu]).match).toBe("failed");
  });

  it("accepts a fuzzy match at exactly 0.9", () => {
    const doc = { id: "d1", text: "one two three four five six seven eight nine ten" };
    const quote = "one two three four five six seven eight nine eleven";
    expect(tokenSetSimilarity(quote.split(" "), doc.text.split(" "))).toBeCloseTo(0.9);
    const r = verifyQuote(quote, "d1", [doc]);
    expect(r.match).toBe("fuzzy");
    expect(r.similarity).toBeGreaterThanOrEqual(0.9);
  });

  it("rejects a fuzzy match below 0.9", () => {
    const doc = { id: "d1", text: "one two three four five six seven eight nine ten" };
    expect(verifyQuote("one two three four five six seven eight eleven twelve", "d1", [doc]).match).toBe("failed");
  });

  it("marks matches in vision transcriptions as vision", () => {
    const doc = { id: "v1", text: "GF crust available +$3", vision: true };
    expect(verifyQuote("GF crust available", "v1", [doc]).match).toBe("vision");
  });

  it("fails when nothing matches", () => {
    expect(verifyQuote("100% gluten-free kitchen", "d1", [menu, allergen])).toEqual({ match: "failed" });
  });
});

describe("negation support check", () => {
  it("flags a negation conflict for a positive fryer value", () => {
    expect(hasNegationNear("Fries are cooked in a shared fryer", ["fryer"])).toBe(true);
    expect(negationConflict("dedicated_fryer", "yes", ["We can't guarantee a separate fryer"])).toBe(true);
  });

  it("passes a supported positive value", () => {
    expect(negationConflict("dedicated_fryer", "yes", ["All GF fries use a dedicated fryer"])).toBe(false);
  });

  it("ignores negative values and negations outside the window", () => {
    expect(negationConflict("dedicated_fryer", "shared", ["shared fryer"])).toBe(false);
    expect(hasNegationNear("no substitutions please and thank you very much we use a dedicated fryer", ["fryer"])).toBe(
      false,
    );
  });
});

describe("topic check (validation failure: Zachary's, 2026-12)", () => {
  it("rejects a grill fact whose quote is a general surface warning", () => {
    // Real misread: this line about dairy and meat was extracted as separate_grill = no.
    expect(offTopic("separate_grill", ["Prep and cooking surfaces are not dairy-free or meat-free"])).toBe(true);
  });

  it("accepts a quote that names a grill, griddle or pan", () => {
    expect(offTopic("separate_grill", ["GF burgers are cooked on a shared griddle"])).toBe(false);
    expect(offTopic("separate_grill", ["cooked in a separate pan"])).toBe(false);
    expect(offTopic("separate_grill", ["pancakes made fresh"])).toBe(true);
  });

  it("only applies to facts with a topic list", () => {
    expect(offTopic("cross_contact", ["Prep and cooking surfaces are not dairy-free or meat-free"])).toBe(false);
  });
});
