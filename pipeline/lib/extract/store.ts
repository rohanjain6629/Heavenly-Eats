// Persist an extraction (§3): one extractions row, dishes upserted by dish_key (ids stay stable
// across re-extractions), dishes no longer found marked not current, and vision transcriptions
// written back to their evidence_docs rows (text_sha256 stays the hash of the file's bytes).
import { and, eq } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { dishes as dishesTable, evidenceDocs, extractionErrors, extractions } from "@/lib/db/schema";
import type { Processed } from "./postprocess";

export interface ExtractionRecord {
  restaurantId: number;
  model: string;
  promptVersion: string;
  inputHash: string;
  extractorHash: string;
  truncated: boolean;
  inputTokens: number;
  outputTokens: number;
  at: string;
}

export async function saveExtraction(db: Db, rec: ExtractionRecord, p: Processed): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(extractions).values({
      restaurantId: rec.restaurantId,
      model: rec.model,
      promptVersion: rec.promptVersion,
      inputHash: rec.inputHash,
      extractorHash: rec.extractorHash,
      truncated: rec.truncated,
      inputTokens: rec.inputTokens,
      outputTokens: rec.outputTokens,
      factsJson: p.facts,
      createdAt: rec.at,
    });

    const existing = await tx.select().from(dishesTable).where(eq(dishesTable.restaurantId, rec.restaurantId));
    const byKey = new Map(existing.map((d) => [d.dishKey, d]));
    const seen = new Set<string>();
    for (const d of p.dishes) {
      seen.add(d.dish_key);
      const fields = {
        name: d.name,
        menuSection: d.menu_section,
        category: d.category,
        cookingMethods: d.cooking_methods,
        gfMarked: d.gf_marked,
        prepNotes: d.prep_notes,
        evidenceJson: d.evidence,
        docRole: d.doc_role,
        lastSeenAt: rec.at,
        isCurrent: true,
      };
      const prior = byKey.get(d.dish_key);
      if (prior) await tx.update(dishesTable).set(fields).where(eq(dishesTable.id, prior.id));
      else await tx.insert(dishesTable).values({ restaurantId: rec.restaurantId, dishKey: d.dish_key, firstSeenAt: rec.at, ...fields });
    }
    for (const d of existing) {
      if (d.isCurrent && !seen.has(d.dishKey)) await tx.update(dishesTable).set({ isCurrent: false }).where(eq(dishesTable.id, d.id));
    }

    for (const t of p.transcriptions) {
      await tx.update(evidenceDocs).set({ text: t.text }).where(and(eq(evidenceDocs.id, t.dbId), eq(evidenceDocs.isCurrent, true)));
    }
  });
}

export async function recordExtractionError(db: Db, restaurantId: number, error: string, at: string): Promise<void> {
  await db.insert(extractionErrors).values({ restaurantId, error: error.slice(0, 2000), at });
}
