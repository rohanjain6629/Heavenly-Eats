// `pnpm run pipeline:extract --region berkeley-ca [--max 5] [--budget 1] [--go | --cached-only]` (§4.3).
// Without --go this is a dry run: it prints what would be sent and the estimated cost, and calls
// nothing. With --go it stops before any call that would push spend past --budget (USD).
// Chain locations with the same docs share one call, and raw outputs are cached on disk, so a
// re-run or a crash never pays twice for the same input. --cached-only re-applies post-processing to
// cached outputs and never calls the API (free).
import { createHash } from "node:crypto";
import { join } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { evidenceDocs, extractions, restaurantDocs, restaurants } from "@/lib/db/schema";
import { FOOD_AMENITIES, getRegion, type Region } from "@/lib/regions";
import { CACHE_DIR, readJsonCache, writeJsonCache } from "./lib/cache";
import { buildInput, estimateTextTokens, inputHash, labelDocs, splitDocs, type ExtractDoc, type LabeledDoc } from "./lib/extract/input";
import { anthropicCaller, extractOnce, extractorHash, loadPrompt, TOOL, type CallModel } from "./lib/extract/llm";
import { mergeOutputs, postprocess, type FieldMetric } from "./lib/extract/postprocess";
import { PROMPT_VERSION, type LlmOutput } from "./lib/extract/schema";
import { recordExtractionError, saveExtraction } from "./lib/extract/store";
import { openPipelineDb } from "./lib/db";
import { argValue, hasFlag, loadEnv } from "./lib/env";
import { costUsd, priceFor } from "./pricing";

export const EXTRACT_CONCURRENCY = 4;
export const DEFAULT_MAX = 5;
export const DEFAULT_BUDGET_USD = 1;
// Output is unknown until the call returns; this is a deliberately high guess for estimates.
export const EST_OUTPUT_TOKENS = 4_000;

export interface ExtractOptions {
  model: string;
  max: number;
  budgetUsd: number;
  go: boolean;
  cachedOnly?: boolean; // reprocess cached outputs only; never calls the API
  call?: CallModel; // default: the real Anthropic API
  httpCacheDir?: string;
  llmCacheDir?: string;
  log?: (msg: string) => void;
}

interface Group {
  inputHash: string;
  docs: LabeledDoc[];
  restaurantIds: number[];
  names: string[];
  estInputTokens: number;
  cached: CachedOutput | null;
}

interface CachedOutput {
  output: LlmOutput;
  truncated: boolean;
  inputTokens: number;
  outputTokens: number;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const usd = (n: number) => `$${n.toFixed(n < 0.1 ? 4 : 2)}`;

async function currentDocs(db: Db, restaurantId: number): Promise<ExtractDoc[]> {
  const rows = await db
    .select({ doc: evidenceDocs, scope: restaurantDocs.scope })
    .from(restaurantDocs)
    .innerJoin(evidenceDocs, eq(restaurantDocs.docId, evidenceDocs.id))
    .where(and(eq(restaurantDocs.restaurantId, restaurantId), eq(evidenceDocs.isCurrent, true)));
  return rows.map(({ doc, scope }) => ({
    dbId: doc.id,
    url: doc.url,
    kind: doc.kind,
    role: doc.docRole,
    text: doc.text,
    textSha256: doc.textSha256,
    fetchedAt: doc.fetchedAt,
    lastModified: doc.lastModified,
    scope: scope === "brand" ? "brand" : "location",
  }));
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

export async function runExtract(db: Db, region: Region, opts: ExtractOptions) {
  const log = opts.log ?? console.log;
  const httpCacheDir = opts.httpCacheDir ?? join(CACHE_DIR, "http");
  const llmCacheDir = opts.llmCacheDir ?? join(CACHE_DIR, "llm");
  const prompt = loadPrompt();
  const exHash = extractorHash(prompt, opts.model);
  const overheadTokens = estimateTextTokens(prompt + JSON.stringify(TOOL));
  const at = new Date().toISOString();

  // Eligible: active food places with current docs whose input or extractor changed (§4.3).
  const places = (
    await db
      .select()
      .from(restaurants)
      .where(and(eq(restaurants.regionSlug, region.slug), eq(restaurants.status, "active")))
  )
    .filter((r) => (FOOD_AMENITIES as readonly string[]).includes(r.amenity ?? ""))
    .sort((a, b) => Number(b.osmGf !== null) - Number(a.osmGf !== null) || (a.osmId ?? 0) - (b.osmId ?? 0));

  const groups = new Map<string, Group>();
  let upToDate = 0;
  let eligible = 0;
  for (const r of places) {
    const docs = await currentDocs(db, r.id);
    if (!docs.length) continue;
    const hash = inputHash(docs);
    const [last] = await db
      .select({ inputHash: extractions.inputHash, extractorHash: extractions.extractorHash })
      .from(extractions)
      .where(eq(extractions.restaurantId, r.id))
      .orderBy(desc(extractions.createdAt), desc(extractions.id))
      .limit(1);
    if (last?.inputHash === hash && last.extractorHash === exHash) {
      upToDate++;
      continue;
    }
    if (eligible >= opts.max) continue;
    eligible++;
    const g = groups.get(hash);
    if (g) {
      g.restaurantIds.push(r.id);
      g.names.push(r.name);
      continue;
    }
    const docsLabeled = labelDocs(docs);
    const built = buildInput(docsLabeled, { cacheDir: httpCacheDir });
    groups.set(hash, {
      inputHash: hash,
      docs: docsLabeled,
      restaurantIds: [r.id],
      names: [r.name],
      estInputTokens: built.estInputTokens + overheadTokens,
      cached: readJsonCache<CachedOutput>(join(llmCacheDir, `${sha256(hash + exHash)}.json`)),
    });
  }

  const all = [...groups.values()].filter((g) => g.cached || !opts.cachedOnly);
  const toCall = all.filter((g) => !g.cached);
  const price = priceFor(opts.model);
  const estIn = toCall.reduce((s, g) => s + g.estInputTokens, 0);
  const estOut = toCall.length * EST_OUTPUT_TOKENS;
  const estCost = price ? costUsd(price, estIn, estOut) : null;

  log(`[extract] model ${opts.model} · ${upToDate} restaurants already up to date`);
  log(`[extract] ${eligible} restaurants to extract (max ${opts.max}) → ${toCall.length} API calls, ${all.length - toCall.length} reused from cache`);
  for (const g of all) {
    const who = g.names.length > 1 ? `${g.names[0]} (+${g.names.length - 1} sharing the same pages)` : g.names[0];
    log(`[extract]   ${g.cached ? "cached " : `~${String(g.estInputTokens).padStart(6)} tok`}  ${g.docs.length} docs  ${who}`);
  }
  log(
    `[extract] estimate: ~${estIn.toLocaleString()} input + ~${estOut.toLocaleString()} output tokens ≈ ${estCost === null ? "unknown (no price for this model)" : usd(estCost)} · budget ${usd(opts.budgetUsd)}`,
  );

  const summary = {
    calls: 0,
    reused: 0,
    extracted: 0,
    errors: 0,
    skippedForBudget: 0,
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    metrics: {} as Record<string, FieldMetric>,
    downgraded: 0,
    dryRun: !opts.go,
  };
  if (!opts.go && !opts.cachedOnly) {
    log(`[extract] dry run: nothing was sent. Add --go to run it (spend stops at --budget, now ${usd(opts.budgetUsd)}).`);
    return summary;
  }
  if (toCall.length && !price) throw new Error(`No price for ${opts.model} in pipeline/pricing.ts, so spend can't be capped. Refusing to call the API.`);

  const call = opts.call ?? anthropicCaller();
  let spent = 0;
  let reserved = 0;
  let writes = Promise.resolve();
  const serial = (fn: () => Promise<void>) => {
    const p = writes.then(fn);
    writes = p.catch(() => {});
    return p;
  };

  const system = prompt;
  async function callDocs(docs: LabeledDoc[], depth: number): Promise<CachedOutput | { error: string; inputTokens: number; outputTokens: number }> {
    const built = buildInput(docs, { cacheDir: httpCacheDir });
    const r = await extractOnce(call, { model: opts.model, system, content: built.content });
    if (r.ok) return { output: r.output, truncated: built.truncated, inputTokens: r.inputTokens, outputTokens: r.outputTokens };
    if (r.reason === "max_tokens" && depth === 0 && docs.length > 1) {
      const [a, b] = splitDocs(docs);
      const ra = await callDocs(a, 1);
      const rb = await callDocs(b, 1);
      const tokens = { inputTokens: r.inputTokens + ra.inputTokens + rb.inputTokens, outputTokens: r.outputTokens + ra.outputTokens + rb.outputTokens };
      if ("error" in ra) return { ...tokens, error: ra.error };
      if ("error" in rb) return { ...tokens, error: rb.error };
      return { ...tokens, output: mergeOutputs(ra.output, rb.output), truncated: ra.truncated || rb.truncated };
    }
    // Kept on disk (gitignored) so a bad response can be inspected without paying for it again.
    if (r.raw !== undefined) writeJsonCache(join(llmCacheDir, "invalid", `${inputHash(docs)}.json`), r.raw);
    return { error: `${r.reason}: ${r.detail}`, inputTokens: r.inputTokens, outputTokens: r.outputTokens };
  }

  async function save(g: Group, result: CachedOutput) {
    for (const id of g.restaurantIds) {
      const p = postprocess(result.output, g.docs, id, result.truncated);
      for (const [field, m] of Object.entries(p.metrics)) {
        const s = (summary.metrics[field] ??= { quotes: 0, failed: 0 });
        s.quotes += m.quotes;
        s.failed += m.failed;
      }
      summary.downgraded += p.downgraded.length;
      await serial(() =>
        saveExtraction(
          db,
          {
            restaurantId: id,
            model: opts.model,
            promptVersion: PROMPT_VERSION,
            inputHash: g.inputHash,
            extractorHash: exHash,
            truncated: result.truncated,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            at,
          },
          p,
        ),
      );
      summary.extracted++;
    }
  }

  for (const g of all.filter((x) => x.cached)) {
    await save(g, g.cached!);
    summary.reused += g.restaurantIds.length;
  }

  let done = 0;
  await pool(toCall, EXTRACT_CONCURRENCY, async (g) => {
    const est = costUsd(price!, g.estInputTokens, EST_OUTPUT_TOKENS);
    if (spent + reserved + est > opts.budgetUsd) {
      summary.skippedForBudget += g.restaurantIds.length;
      log(`[extract] skipped (budget) ${g.names[0]}: ~${usd(est)} would pass ${usd(opts.budgetUsd)} (spent ${usd(spent)})`);
      return;
    }
    reserved += est;
    let result;
    try {
      result = await callDocs(g.docs, 0);
    } catch (err) {
      result = { error: String((err as Error).message).slice(0, 500), inputTokens: 0, outputTokens: 0 };
    }
    reserved -= est;
    const cost = costUsd(price!, result.inputTokens, result.outputTokens);
    spent += cost;
    summary.calls++;
    summary.inputTokens += result.inputTokens;
    summary.outputTokens += result.outputTokens;
    done++;
    if ("error" in result) {
      summary.errors += g.restaurantIds.length;
      for (const id of g.restaurantIds) await serial(() => recordExtractionError(db, id, result.error, at));
      log(`[extract] ${String(done).padStart(3)}/${toCall.length} ERROR ${g.names[0]} · ${result.error}`);
      return;
    }
    writeJsonCache(join(llmCacheDir, `${sha256(g.inputHash + exHash)}.json`), result);
    await save(g, result);
    log(
      `[extract] ${String(done).padStart(3)}/${toCall.length} ok ${g.names[0]} · ${result.output.dishes.length} dishes · ${result.inputTokens}+${result.outputTokens} tok · ${usd(cost)}`,
    );
  });
  summary.costUsd = spent;

  log(`[extract] done: ${summary.extracted} extracted (${summary.reused} from cache) · ${summary.errors} errors · ${summary.skippedForBudget} skipped for budget`);
  log(`[extract] tokens: ${summary.inputTokens.toLocaleString()} in + ${summary.outputTokens.toLocaleString()} out · cost ${usd(spent)}`);
  log(`[extract] quote failures by field:`);
  for (const [field, m] of Object.entries(summary.metrics).sort()) {
    log(`[extract]   ${field.padEnd(26)} ${m.failed}/${m.quotes} (${m.quotes ? Math.round((100 * m.failed) / m.quotes) : 0}%)`);
  }
  log(`[extract] facts downgraded to unknown: ${summary.downgraded}`);
  return summary;
}

async function main() {
  loadEnv();
  const region = getRegion(argValue("region") ?? "berkeley-ca");
  const go = hasFlag("go");
  const cachedOnly = hasFlag("cached-only");
  if (go && !process.env.ANTHROPIC_API_KEY?.trim()) {
    throw new Error("ANTHROPIC_API_KEY is empty. Add it to .env.local (see README), then run again.");
  }
  const { db, client } = await openPipelineDb();
  try {
    await runExtract(db, region, {
      model: process.env.EXTRACT_MODEL || "claude-haiku-5-5",
      max: Number(argValue("max") ?? DEFAULT_MAX),
      budgetUsd: Number(argValue("budget") ?? DEFAULT_BUDGET_USD),
      go,
      cachedOnly,
    });
  } finally {
    client.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
