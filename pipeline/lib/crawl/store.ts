// Persist a site crawl: evidence_docs (per site_key, upsert flips is_current), restaurant_docs links
// (scope brand when ≥2 active places share the site), and one crawl_attempts row per restaurant.
import { and, eq, notInArray } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { crawlAttempts, evidenceDocs, restaurantDocs } from "@/lib/db/schema";
import type { CrawlStatus, SiteResult } from "./crawlSite";

// Statuses where the crawl reached the site and its doc set is a fresh, complete picture.
const REPLACES_DOCS = new Set<CrawlStatus>(["ok", "rendered_ok", "no_menu_found", "pdf_scanned", "image_menu"]);

export async function recordAttempts(db: Db, runId: string, restaurantIds: number[], status: CrawlStatus, detail: string, at: string) {
  if (!restaurantIds.length) return;
  await db.insert(crawlAttempts).values(restaurantIds.map((restaurantId) => ({ restaurantId, runId, status, detail, at })));
}

export async function saveSiteResult(
  db: Db,
  run: { runId: string; at: string },
  site: { siteKey: string; restaurantIds: number[] },
  result: SiteResult,
): Promise<void> {
  const scope = site.restaurantIds.length >= 2 ? "brand" : "location";
  await db.transaction(async (tx) => {
    if (REPLACES_DOCS.has(result.status)) {
      const ids: number[] = [];
      for (const d of result.docs) {
        const [row] = await tx
          .insert(evidenceDocs)
          .values({
            siteKey: site.siteKey,
            url: d.url,
            kind: d.kind,
            docRole: d.role,
            httpStatus: d.httpStatus,
            textSha256: d.textSha256,
            text: d.text,
            lastModified: d.lastModified,
            fetchedAt: d.fetchedAt,
            isCurrent: true,
          })
          .onConflictDoUpdate({
            target: [evidenceDocs.siteKey, evidenceDocs.url],
            set: {
              kind: d.kind,
              docRole: d.role,
              httpStatus: d.httpStatus,
              textSha256: d.textSha256,
              text: d.text,
              lastModified: d.lastModified,
              fetchedAt: d.fetchedAt,
              isCurrent: true,
            },
          })
          .returning({ id: evidenceDocs.id });
        ids.push(row.id);
        for (const restaurantId of site.restaurantIds) {
          await tx
            .insert(restaurantDocs)
            .values({ restaurantId, docId: row.id, scope })
            .onConflictDoUpdate({ target: [restaurantDocs.restaurantId, restaurantDocs.docId], set: { scope } });
        }
      }
      const stale = ids.length
        ? and(eq(evidenceDocs.siteKey, site.siteKey), notInArray(evidenceDocs.id, ids))
        : eq(evidenceDocs.siteKey, site.siteKey);
      await tx.update(evidenceDocs).set({ isCurrent: false }).where(stale);
    } else if (result.status === "website_mismatch") {
      // The link points somewhere else: nothing from this site is evidence about these places.
      await tx.update(evidenceDocs).set({ isCurrent: false }).where(eq(evidenceDocs.siteKey, site.siteKey));
    }
    // Other failures (blocked, TLS, robots, HTTP) keep the last good docs as they were.
    await recordAttempts(tx as unknown as Db, run.runId, site.restaurantIds, result.status, result.detail, run.at);
  });
}
