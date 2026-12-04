// `pnpm run pipeline:score --region berkeley-ca` (§4.5): formula v1 scores for every active restaurant,
// profile "strict". A row is inserted only when output_hash changes, and restaurants.current_score_ids
// points at the latest per profile. Prints counts by coverage and by label.
import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { restaurants, scores } from "@/lib/db/schema";
import { buildScoreInput, PROFILES } from "@/lib/data/scoreInput";
import { getRegion, localDate, type Region } from "@/lib/regions";
import { FORMULA_VERSION, score, type Coverage, type Label } from "@/lib/scoring";
import { openPipelineDb } from "./lib/db";
import { argValue, loadEnv } from "./lib/env";

export async function runScore(db: Db, region: Region, opts: { now?: Date; log?: (msg: string) => void } = {}) {
  const log = opts.log ?? console.log;
  const now = opts.now ?? new Date();
  const today = localDate(region.tz, now);
  const at = now.toISOString();
  const active = await db
    .select()
    .from(restaurants)
    .where(and(eq(restaurants.regionSlug, region.slug), eq(restaurants.status, "active")));

  const counts: Record<Coverage, number> = { evidence: 0, thin: 0, no_evidence: 0 };
  const labels: Partial<Record<Label, number>> = {};
  let inserted = 0;
  for (const r of active) {
    const current: Record<string, number> = {};
    for (const profile of PROFILES) {
      const out = score(await buildScoreInput(db, r, profile, today));
      // The hash covers what is displayed, so an unchanged result never adds a row.
      const outputHash = createHash("sha256").update(JSON.stringify([FORMULA_VERSION, out])).digest("hex");
      const [last] = await db
        .select({ id: scores.id, outputHash: scores.outputHash })
        .from(scores)
        .where(and(eq(scores.restaurantId, r.id), eq(scores.profile, profile)))
        .orderBy(desc(scores.computedAt), desc(scores.id))
        .limit(1);
      if (last?.outputHash === outputHash) {
        current[profile] = last.id;
      } else {
        const [row] = await db
          .insert(scores)
          .values({
            restaurantId: r.id,
            formulaVersion: FORMULA_VERSION,
            profile,
            score: out.score,
            label: out.label,
            confidence: out.confidence,
            coverage: out.coverage,
            breakdownJson: out.breakdown,
            pathwaysJson: out.restaurant_pathways,
            tagsJson: out.tags,
            capsJson: out.caps_applied,
            dishRisksJson: out.dish_risks,
            outputHash,
            computedAt: at,
          })
          .returning({ id: scores.id });
        current[profile] = row.id;
        inserted++;
      }
      if (profile === "strict") {
        counts[out.coverage]++;
        labels[out.label] = (labels[out.label] ?? 0) + 1;
      }
    }
    await db.update(restaurants).set({ currentScoreIds: current }).where(eq(restaurants.id, r.id));
  }
  log(`[score] formula ${FORMULA_VERSION} · ${active.length} active restaurants · ${inserted} new score rows`);
  log(`[score] coverage: evidence ${counts.evidence} · thin ${counts.thin} · no_evidence ${counts.no_evidence}`);
  log(`[score] labels: ${Object.entries(labels).map(([l, n]) => `${l} ${n}`).join(" · ")}`);
  return { counts, labels, inserted };
}

async function main() {
  loadEnv();
  const region = getRegion(argValue("region") ?? "berkeley-ca");
  const { db, client } = await openPipelineDb();
  try {
    await runScore(db, region);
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
