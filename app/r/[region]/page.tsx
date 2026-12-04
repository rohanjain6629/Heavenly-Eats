import Link from "next/link";
import { notFound } from "next/navigation";
import { Chip, Disclaimer, PageShell, ScoreBadge } from "@/components/ui";
import { getDb } from "@/lib/db";
import { ListParams } from "@/lib/data/params";
import { listRestaurants, regionCounts, regionCuisines } from "@/lib/data/queries";
import { AMENITY_TEXT, cuisineText } from "@/lib/display";
import { REGIONS } from "@/lib/regions";
import type { Label } from "@/lib/scoring/types";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
const SCORE_FILTERS: { label: string; min?: string }[] = [
  { label: "All scores" },
  { label: "80+ (standard caution or better)", min: "80" },
  { label: "65+", min: "65" },
];
const CHIPS = ["GF menu", "GF items marked", "Dedicated fryer", "Separate grill", "100% GF"];

type Search = Record<string, string | string[] | undefined>;

function href(region: string, base: Record<string, string | undefined>, over: Record<string, string | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...base, ...over })) if (v) p.set(k, v);
  const s = p.toString();
  return `/r/${region}${s ? `?${s}` : ""}`;
}

const pill = (active: boolean) =>
  `rounded-full border px-3 py-1 ${
    active
      ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
      : "border-black/15 hover:border-black/40 dark:border-white/20"
  }`;

export default async function RegionPage({ params, searchParams }: { params: Promise<{ region: string }>; searchParams: Promise<Search> }) {
  const { region: slug } = await params;
  const region = REGIONS[slug];
  if (!region) notFound();
  const raw = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const parsed = ListParams.safeParse({ ...raw, region: slug, limit: PAGE_SIZE });
  const p = parsed.success ? parsed.data : ListParams.parse({ region: slug, limit: PAGE_SIZE });

  const db = await getDb();
  const [counts, cuisines, { total, items }] = await Promise.all([
    regionCounts(db, slug),
    regionCuisines(db, slug),
    listRestaurants(db, {
      region: slug,
      q: p.q,
      coverage: p.coverage,
      label: p.label as Label | undefined,
      minScore: p.min_score,
      cuisine: p.cuisine,
      chip: p.chip,
      includeBars: p.bars === "1",
      limit: PAGE_SIZE,
      offset: p.offset,
    }),
  ]);
  const base = { q: p.q, min_score: p.min_score?.toString(), cuisine: p.cuisine, chip: p.chip, bars: p.bars };

  return (
    <PageShell wide>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {region.name}, {region.state}
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            {counts.coverage.evidence + counts.coverage.thin} places with verified info · {counts.coverage.no_evidence} cuisine estimates only
          </p>
        </div>
        <Link href={`/r/${slug}/map`} className="rounded-md border border-black/15 px-3 py-1.5 text-sm hover:border-black/40 dark:border-white/20">
          Map view
        </Link>
      </div>

      <form className="mt-6 flex flex-wrap gap-2" action={`/r/${slug}`}>
        <label htmlFor="q" className="sr-only">
          Search restaurants or dishes
        </label>
        <input
          id="q"
          name="q"
          defaultValue={p.q}
          placeholder="Search a restaurant, cuisine or dish, like “GF pizza”"
          className="min-w-0 flex-1 rounded-md border border-black/15 bg-transparent px-3 py-2 dark:border-white/20"
        />
        <label htmlFor="cuisine" className="sr-only">
          Cuisine
        </label>
        <select id="cuisine" name="cuisine" defaultValue={p.cuisine ?? ""} className="rounded-md border border-black/15 bg-transparent px-3 py-2 text-sm dark:border-white/20">
          <option value="">All cuisines</option>
          {cuisines.map((c) => (
            <option key={c} value={c}>
              {cuisineText(c)}
            </option>
          ))}
        </select>
        {p.min_score !== undefined && <input type="hidden" name="min_score" value={p.min_score} />}
        {p.chip && <input type="hidden" name="chip" value={p.chip} />}
        {p.bars && <input type="hidden" name="bars" value={p.bars} />}
        <button className="rounded-md bg-zinc-900 px-4 py-2 text-white dark:bg-zinc-100 dark:text-zinc-900">Search</button>
      </form>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        {SCORE_FILTERS.map((f) => (
          <Link key={f.label} href={href(slug, base, { min_score: f.min, offset: undefined })} className={pill(base.min_score === f.min)}>
            {f.label}
          </Link>
        ))}
        <span className="mx-1 h-5 w-px bg-black/10 dark:bg-white/15" />
        {CHIPS.map((c) => (
          <Link key={c} href={href(slug, base, { chip: p.chip === c ? undefined : c, offset: undefined })} className={pill(p.chip === c)}>
            {c}
          </Link>
        ))}
        <Link
          href={href(slug, base, { bars: p.bars === "1" ? undefined : "1", offset: undefined })}
          className="ml-auto text-zinc-600 underline underline-offset-2 dark:text-zinc-400"
        >
          {p.bars === "1" ? "Hide bars & pubs" : "Show bars & pubs"}
        </Link>
      </div>

      <p className="mt-4 text-sm text-zinc-500">
        {total} {total === 1 ? "place" : "places"}
        {p.q ? ` matching “${p.q}”` : ""} · highest score first
      </p>

      <ul className="mt-2 divide-y divide-black/10 border-y border-black/10 dark:divide-white/10 dark:border-white/10">
        {items.map((r) => (
          <li key={r.slug} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-4">
            <div className="sm:w-72 sm:shrink-0">
              <ScoreBadge score={r.score} label={r.label} coverage={r.coverage} />
            </div>
            <div className="min-w-0 flex-1">
              <Link href={`/restaurant/${r.slug}`} className="font-medium hover:underline">
                {r.name}
              </Link>
              <p className="truncate text-sm text-zinc-500">
                {[AMENITY_TEXT[r.amenity ?? ""] ?? r.amenity, cuisineText(r.cuisine), r.address].filter(Boolean).join(" · ")}
              </p>
              {r.matchedDishes.length > 0 && (
                <p className="mt-0.5 truncate text-sm text-zinc-700 dark:text-zinc-300">On the menu: {r.matchedDishes.slice(0, 3).join(", ")}</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {r.chips.map((c) => (
                <Chip key={c}>{c}</Chip>
              ))}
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
