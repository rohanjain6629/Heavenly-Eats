import Link from "next/link";
import { CoverageBadge, Disclaimer, PageShell } from "@/components/ui";
import { getDb } from "@/lib/db";
import { coverageCounts } from "@/lib/data/queries";
import { REGIONS } from "@/lib/regions";

export const dynamic = "force-dynamic";

export default async function Home() {
  const db = await getDb();
  const regions = await Promise.all(Object.values(REGIONS).map(async (r) => ({ ...r, counts: await coverageCounts(db, r.slug) })));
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
          placeholder="Search Berkeley restaurants or cuisines"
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
                <span className="mt-2 flex flex-wrap gap-2 text-sm text-zinc-600 dark:text-zinc-400">
                  {r.counts.evidence + r.counts.thin} restaurants with evidence · {r.counts.no_evidence} without
                </span>
                <span className="mt-2 flex flex-wrap gap-2">
                  <CoverageBadge coverage="evidence" /> {r.counts.evidence}
                  <CoverageBadge coverage="thin" /> {r.counts.thin}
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
        Scores are still in development, so for now we show the evidence itself.{" "}
        <Link href="/methodology" className="underline underline-offset-2">
          How this works
        </Link>
      </p>
      <Disclaimer className="mt-4" />
    </PageShell>
  );
}
