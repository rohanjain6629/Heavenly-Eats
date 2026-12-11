// The record_gf_facts tool (§4.3, §5.1): JSON schema sent to the model and the zod schema its output
// must pass. Every property is required ("unknown" is the sentinel); lengths are enforced in code,
// enums compare case-insensitively, and quote_match / source are set in code, never by the model.
import { z } from "zod";
import type { FactKey } from "@/lib/scoring/types";
import { COOKING_METHODS, DISH_CATEGORIES } from "@/lib/taxonomy";

export const TOOL_NAME = "record_gf_facts";
export const PROMPT_VERSION = "extract.v4";

// gf_options is computed in code from the dishes, so the model never reports it.
export const LLM_FACT_VALUES = {
  dedicated_gf: ["yes", "no"],
  gf_labeling: ["dedicated_menu", "clear_marks", "partial", "none"],
  dedicated_fryer: ["yes", "no_fryer", "shared"],
  separate_grill: ["yes", "no"],
  separate_pasta_water: ["yes", "no"],
  separate_toaster_or_oven: ["yes", "no"],
  separate_prep_area: ["yes", "no"],
  cross_contact: ["explicit_protocol", "acknowledged", "disclaimer_only"],
  certification: ["none_found", "gffs", "gig", "great_kitchens", "coeliac_uk", "other"],
  flour_heavy_kitchen: ["yes", "no"],
} as const satisfies Partial<Record<FactKey, readonly string[]>>;
export type LlmFactKey = keyof typeof LLM_FACT_VALUES;
export const LLM_FACT_KEYS = Object.keys(LLM_FACT_VALUES) as LlmFactKey[];

export const MAX_QUOTES = 3;
export const MAX_QUOTE_CHARS = 200;
export const MAX_DISHES = 60;
export const GF_MARKED = ["labeled", "on_request", "not_marked"] as const;

const str = { type: "string" } as const;
const strList = { type: "array", items: str } as const;
const obj = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

function factSchema(values: readonly string[]) {
  return obj({
    value: { type: "string", enum: [...values, "unknown"] },
    evidence_kind: { type: "string", enum: ["quote", "absence"] },
    quotes: strList,
    doc_id: str,
  });
}

export const TOOL_INPUT_SCHEMA = obj({
  facts: obj({
    ...Object.fromEntries(LLM_FACT_KEYS.map((k) => [k, factSchema(LLM_FACT_VALUES[k])])),
    menu_complete: { type: "boolean" },
    short_summary: str,
  }),
  dishes: {
    type: "array",
    items: obj({
      name: str,
      menu_section: { type: ["string", "null"] },
      category: { type: "string", enum: [...DISH_CATEGORIES] },
      cooking_methods: { type: "array", items: { type: "string", enum: [...COOKING_METHODS] } },
      gf_marked: { type: "string", enum: [...GF_MARKED] },
      quotes: strList,
      doc_id: str,
      prep_notes: { type: "array", items: obj({ text: str, quotes: strList, doc_id: str }) },
    }),
  },
  transcriptions: { type: "array", items: obj({ doc_id: str, text: str }) },
});

export const TOOL_DESCRIPTION =
  "Record the gluten-free facts and dishes found in the restaurant's documents, each backed by exact quotes. Call exactly once.";

// Case-insensitive enum: lowercase and trim before matching.
const ci = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(values));

const llmFact = (values: readonly string[]) =>
  z.object({
    value: ci(["unknown", ...values]),
    evidence_kind: ci(["quote", "absence"]),
    quotes: z.array(z.string()),
    doc_id: z.string(),
  });

// A nested object sometimes arrives as a JSON-encoded string; decode it before validating.
const jsonish = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => {
    if (typeof v !== "string") return v;
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  }, schema);

// Seen live with Haiku 5.5: the rest of the tool input is serialized into the `facts` string, as
// '{…facts…}, "dishes": […], "transcriptions": []' (sometimes with a trailing "}"). Wrapping it back
// as '{"facts": …}' recovers every field without paying for a retry.
export function salvageFactsString(v: unknown): unknown {
  if (!v || typeof v !== "object" || typeof (v as { facts?: unknown }).facts !== "string") return v;
  const s = (v as { facts: string }).facts;
  for (const wrapped of [`{"facts": ${s}}`, `{"facts": ${s}`]) {
    try {
      const parsed = JSON.parse(wrapped);
      if (parsed && typeof parsed.facts === "object") return { ...v, ...parsed };
    } catch {
      // try the next shape; plain JSON strings are decoded by jsonish below
    }
  }
  return v;
}

const LlmOutputShape = z.object({
  facts: jsonish(z.object({
    ...(Object.fromEntries(LLM_FACT_KEYS.map((k) => [k, llmFact(LLM_FACT_VALUES[k])])) as Record<
      LlmFactKey,
      ReturnType<typeof llmFact>
    >),
    menu_complete: z.boolean(),
    short_summary: z.string(),
  })),
  dishes: jsonish(z.array(
    z.object({
      name: z.string().min(1),
      menu_section: z.string().nullable(),
      category: ci(DISH_CATEGORIES),
      cooking_methods: z.array(ci(COOKING_METHODS)),
      gf_marked: ci(GF_MARKED),
      quotes: z.array(z.string()),
      doc_id: z.string(),
      prep_notes: z.array(z.object({ text: z.string(), quotes: z.array(z.string()), doc_id: z.string() })),
    }),
  )),
  transcriptions: jsonish(z.array(z.object({ doc_id: z.string(), text: z.string() }))),
});
export const LlmOutput = z.preprocess(salvageFactsString, LlmOutputShape);
export type LlmOutput = z.infer<typeof LlmOutputShape>;
export type LlmFact = LlmOutput["facts"][LlmFactKey];
export type LlmDish = LlmOutput["dishes"][number];

// Lengths are enforced here, not in the schema: at most 3 quotes, each cut to 200 chars at a word
// boundary (a cut quote is still a substring of what the model copied, so it can still verify).
function clampQuote(q: string): string {
  if (q.length <= MAX_QUOTE_CHARS) return q;
  const space = q.lastIndexOf(" ", MAX_QUOTE_CHARS);
  return q.slice(0, space > 0 ? space : MAX_QUOTE_CHARS);
}

export function clampQuotes(quotes: readonly string[]): string[] {
  return quotes
    .map((q) => q.trim())
    .filter(Boolean)
    .slice(0, MAX_QUOTES)
    .map(clampQuote);
}
