// `pnpm spotcheck [--region berkeley-ca] [--n 5]`: writes spotcheck.md for a human to check (§9 M4).
// Lists every non-unknown fact (value, matched span, link) and a few dishes for N restaurants, with
// blank ✅/❌ boxes. The boxes are for Rohan to fill in; this script never marks them.
import { writeFileSync } from "node:fs";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { dishes, extractions, restaurants } from "@/lib/db/schema";
import { getRegion, type Region } from "@/lib/regions";
import { FACT_KEYS, type Evidence, type ExtractedFacts, type Fact } from "@/lib/scoring/types";
import { openPipelineDb } from "./lib/db";
import { argValue, loadEnv } from "./lib/env";

export const SPOTCHECK_DISHES = 5;
const BOXES = "☐ ✅ correct ☐ ❌ wrong";

const known = (f: ExtractedFacts) => FACT_KEYS.filter((k) => (f[k] as Fact<string>).value !== "unknown");

function spanLine(e: Evidence): string {
  const span = (e.span ?? "").replace(/\s+/g, " ").trim();
  const tag = e.quote_match === "vision" ? " _(read from menu image)_" : e.quote_match === "fuzzy" ? " _(fuzzy match)_" : "";
  const where = e.url ? `[${e.kind === "absence" ? "menu checked" : "source"}](${e.url})` : "no link";
  return `> ${span || "(no span)"}${tag} · ${where}${e.scope === "brand" ? " · chain-wide" : ""}`;
}

export async function buildSpotcheck(db: Db, region: Region, n: number): Promise<string> {
  const rows = await db.select().from(restaurants).where(eq(restaurants.regionSlug, region.slug));
  const picked: { r: (typeof rows)[number]; facts: ExtractedFacts; at: string; inputHash: string }[] = [];
  for (const r of rows) {
    const [ex] = await db
      .select()
      .from(extractions)
      .where(eq(extractions.restaurantId, r.id))
      .orderBy(desc(extractions.createdAt), desc(extractions.id))
      .limit(1);
    if (ex?.factsJson) picked.push({ r, facts: ex.factsJson as ExtractedFacts, at: ex.createdAt, inputHash: ex.inputHash });
  }
  // Most verified facts first, so the check covers as many fields as possible; then by name.
  picked.sort((a, b) => known(b.facts).length - known(a.facts).length || a.r.name.localeCompare(b.r.name));

  const out: string[] = [
    `# Extraction spot check · ${region.name}`,
    "",
    `Generated ${new Date().toISOString().slice(0, 10)}. For each line, tick ✅ if the value is right *and* the quote supports it, ❌ otherwise. Open the link if unsure.`,
    "",
  ];
  // Chain locations share pages and so share an extraction; check each one once.
  const seen = new Set<string>();
  const unique = picked.filter((p) => !seen.has(p.inputHash) && seen.add(p.inputHash));
  for (const { r, facts, at } of unique.slice(0, n)) {
    out.push(`## ${r.name}`, "", `${r.website ?? "no website"} · extracted ${at.slice(0, 10)} · full menu seen: ${facts.menu_complete ? "yes" : "no"}`, "");
    const keys = known(facts);
    if (!keys.length) out.push("_No facts found (everything unknown)._", "");
    for (const k of keys) {
      const f = facts[k] as Fact<string>;
      out.push(`### ${k} = \`${f.value}\`  ${BOXES}`, "");
      const ev = f.evidence.filter((e) => e.quote_match !== "failed");
      out.push(...(ev.length ? ev.map(spanLine) : ["> (computed from the dishes below)"]), "");
    }
    const ds = await db
      .select()
      .from(dishes)
      .where(and(eq(dishes.restaurantId, r.id), eq(dishes.isCurrent, true)));
    const sample = ds.sort((a, b) => Number(a.gfMarked === "not_marked") - Number(b.gfMarked === "not_marked")).slice(0, SPOTCHECK_DISHES);
    if (sample.length) out.push(`### Dishes (${sample.length} of ${ds.length})`, "");
    for (const d of sample) {
      const methods = (d.cookingMethods as string[]).join(", ") || "none";
      out.push(`- **${d.name}** · ${d.category} · ${methods} · GF: ${d.gfMarked}  ${BOXES}`);
      for (const e of (d.evidenceJson as Evidence[]).slice(0, 1)) out.push(`  ${spanLine(e)}`);
    }
    out.push("");
  }
  if (!picked.length) out.push("_No extractions yet. Run `pnpm run pipeline:extract --go` first._", "");
  return out.join("\n");
}

async function main() {
  loadEnv();
  const region = getRegion(argValue("region") ?? "berkeley-ca");
  const n = Number(argValue("n") ?? 5);
  const { db, client } = await openPipelineDb();
  try {
    writeFileSync("spotcheck.md", await buildSpotcheck(db, region, n));
    console.log(`[spotcheck] wrote spotcheck.md (${n} restaurants)`);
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
