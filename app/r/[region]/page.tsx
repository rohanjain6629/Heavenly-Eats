import Link from "next/link";
import { notFound } from "next/navigation";
import { Chip, CoverageBadge, Disclaimer, PageShell } from "@/components/ui";
import { getDb } from "@/lib/db";
import { ListParams } from "@/lib/data/params";
import { coverageCounts, listRestaurants } from "@/lib/data/queries";
import { AMENITY_TEXT, cuisineText } from "@/lib/display";
import { REGIONS } from "@/lib/regions";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
const FILTERS: { label: string; params: Record<string, string> }[] = [
  { label: "All", params: {} },
  { label: "With evidence", params: { coverage: "evidence" } },
  { label: "GF menu", params: { chip: "GF menu" } },
  { label: "GF items marked", params: { chip: "GF items marked" } },
  { label: "Dedicated fryer", params: { chip: "Dedicated fryer" } },
  { label: "100% GF", params: { chip: "100% GF" } },
];

type Search = Record<string, string | string[] | undefined>;

function href(region: string, base: Record<string, string | undefined>, over: Record<string, string | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...base, ...over })) if (v) p.set(k, v);
  const s = p.toString();
  return `/r/${region}${s ? `?${s}` : ""}`;
}

export default async function RegionPage({ params, searchParams }: { params: Promise<{ region: string }>; searchParams: Promise<Search> }) {
  const { region: slug } = await params;
  const region = REGIONS[slug];
  if (!region) notFound();
  const raw = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const parsed = ListParams.safeParse({ ...raw, region: slug, limit: PAGE_SIZE });
  const p = parsed.success ? parsed.data : ListParams.parse({ region: slug, limit: PAGE_SIZE });

  const db = await getDb();
  const [counts, { total, items }] = await Promise.all([
    coverageCounts(db, slug),
    listRestaurants(db, { region: slug, q: p.q, coverage: p.coverage, chip: p.chip, includeBars: p.bars === "1", limit: PAGE_SIZE, offset: p.offset }),
  ]);
  const base = { q: p.q, coverage: p.coverage, chip: p.chip, bars: p.bars };
  const activeFilter = FILTERS.find((f) => f.params.coverage === p.coverage && f.params.chip === p.chip)?.label;

  return (
    <PageShell wide>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {region.name}, {region.state}
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            {counts.evidence + counts.thin} restaurants with evidence · {counts.no_evidence} without · scores coming soon
          </p>
        </div>
        <Link href={`/r/${slug}/map`} className="rounded-md border border-black/15 px-3 py-1.5 text-sm hover:border-black/40 dark:border-white/20">
          Map view
        </Link>
      </div>

      <form className="mt-6 flex gap-2" action={`/r/${slug}`}>
        <label htmlFor="q" className="sr-only">
          Search
        </label>
        <input
          id="q"
          name="q"
          defaultValue={p.q}
          placeholder="Search by name or cuisine"
          className="min-w-0 flex-1 rounded-md border border-black/15 bg-transparent px-3 py-2 dark:border-white/20"
        />
        {p.bars && <input type="hidden" name="bars" value={p.bars} />}
        <button className="rounded-md bg-zinc-900 px-4 py-2 text-white dark:bg-zinc-100 dark:text-zinc-900">Search</button>
      </form>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        {FILTERS.map((f) => (
          <Link
            key={f.label}
            href={href(slug, { q: p.q, bars: p.bars }, f.params)}
            className={`rounded-full border px-3 py-1 ${
              (activeFilter ?? "All") === f.label
                ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
                : "border-black/15 hover:border-black/40 dark:border-white/20"
            }`}
          >
            {f.label}
          </Link>
        ))}
        <Link href={href(slug, base, { bars: p.bars === "1" ? undefined : "1", offset: undefined })} className="ml-auto text-zinc-600 underline underline-offset-2 dark:text-zinc-400">
          {p.bars === "1" ? "Hide bars & pubs" : "Show bars & pubs"}
        </Link>
      </div>

      <p className="mt-4 text-sm text-zinc-500">
        {total} {total === 1 ? "place" : "places"}
        {p.q ? ` matching “${p.q}”` : ""}
      </p>

      <ul className="mt-2 divide-y divide-black/10 border-y border-black/10 dark:divide-white/10 dark:border-white/10">
        {items.map((r) => (
          <li key={r.slug} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:gap-4">
            <div className="min-w-0 flex-1">
              <Link href={`/restaurant/${r.slug}`} className="font-medium hover:underline">
                {r.name}
              </Link>
              <p className="truncate text-sm text-zinc-500">
                {[AMENITY_TEXT[r.amenity ?? ""] ?? r.amenity, cuisineText(r.cuisine), r.address].filter(Boolean).join(" · ")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {r.chips.map((c) => (
                <Chip key={c}>{c}</Chip>
              ))}
              <CoverageBadge coverage={r.coverage} />
            </div>
          </li>
        ))}
        {!items.length && <li className="py-8 text-center text-zinc-500">No places match.</li>}
      </ul>

      {total > PAGE_SIZE && (
        <nav className="mt-4 flex items-center justify-between text-sm">
          {p.offset > 0 ? (
            <Link className="underline underline-offset-2" href={href(slug, base, { offset: String(Math.max(0, p.offset - PAGE_SIZE)) })}>
              ← Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-zinc-500">
            {p.offset + 1}–{Math.min(p.offset + PAGE_SIZE, total)} of {total}
          </span>
          {p.offset + PAGE_SIZE < total ? (
            <Link className="underline underline-offset-2" href={href(slug, base, { offset: String(p.offset + PAGE_SIZE) })}>
              Next →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
      <Disclaimer className="mt-8" />
    </PageShell>
  );
}
