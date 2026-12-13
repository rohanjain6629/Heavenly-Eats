import Link from "next/link";
import { Disclaimer, PageShell } from "@/components/ui";
import { getDb } from "@/lib/db";
import { regionCounts } from "@/lib/data/queries";
import { LABEL_COLOR, UNRATED_LABEL, UNVERIFIED_COLOR } from "@/lib/display";
import { LABEL_BANDS } from "@/lib/scoring/constants";
import { REGIONS } from "@/lib/regions";

export const dynamic = "force-dynamic";

export default async function Home() {
  const db = await getDb();
  const regions = await Promise.all(Object.values(REGIONS).map(async (r) => ({ ...r, counts: await regionCounts(db, r.slug) })));
  return (
    <PageShell>
      <h1 className="text-3xl font-semibold tracking-tight">Gluten-free risk, with the evidence shown</h1>
      <p className="mt-3 text-zinc-600 dark:text-zinc-400">
        We read restaurants&apos; own websites and menus and show exactly what they say about gluten-free food, quoted and
        linked. Where they say nothing, we say so instead of guessing.
      </p>

      <form action="/r/berkeley-ca" className="mt-8 flex gap-2">
        <label htmlFor="q" className="sr-only">
          Search restaurants
        </label>
        <input
          id="q"
          name="q"
          placeholder="Search a restaurant or a dish, like “GF pizza”"
          className="min-w-0 flex-1 rounded-md border border-black/15 bg-transparent px-3 py-2 dark:border-white/20"
        />
        <button className="rounded-md bg-zinc-900 px-4 py-2 text-white dark:bg-zinc-100 dark:text-zinc-900">Search</button>
      </form>

      <h2 className="mt-10 text-sm font-medium uppercase tracking-wide text-zinc-500">Regions</h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {regions.map((r) => (
          <li key={r.slug}>
            {r.counts.total ? (
              <Link
                href={`/r/${r.slug}`}
                className="block rounded-lg border border-black/10 p-4 hover:border-black/30 dark:border-white/15 dark:hover:border-white/40"
              >
                <span className="font-medium">
                  {r.name}, {r.state}
                </span>
                <span className="mt-2 block text-sm text-zinc-600 dark:text-zinc-400">
                  {r.counts.coverage.evidence + r.counts.coverage.thin} places with verified info · {r.counts.coverage.no_evidence} cuisine estimates only
                </span>
                <span className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-700 dark:text-zinc-300">
                  {LABEL_BANDS.filter((b) => r.counts.labels[b.label]).map((b) => (
                    <span key={b.label} className="inline-flex items-center gap-1.5">
                      <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: LABEL_COLOR[b.label] }} />
                      {b.label} {r.counts.labels[b.label]}
                    </span>
                  ))}
                  {r.counts.coverage.no_evidence > 0 && (
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: UNVERIFIED_COLOR }} />
                      {UNRATED_LABEL} {r.counts.coverage.no_evidence}
                    </span>
                  )}
                </span>
              </Link>
            ) : (
              <div className="rounded-lg border border-dashed border-black/15 p-4 text-zinc-500 dark:border-white/20">
                {r.name}, {r.state} · not loaded yet
              </div>
            )}
          </li>
        ))}
      </ul>

      <p className="mt-10 text-sm text-zinc-600 dark:text-zinc-400">
        Every score is built from quotes on the restaurant&apos;s own pages, and you can see exactly how.{" "}
        <Link href="/methodology" className="underline underline-offset-2">
          How this works
        </Link>
      </p>
      <Disclaimer className="mt-4" />
    </PageShell>
  );
}
