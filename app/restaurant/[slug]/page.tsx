import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Chip, CoverageBadge, Disclaimer, EvidenceQuote, PageShell, StatusMark } from "@/components/ui";
import { getDb } from "@/lib/db";
import { ProfileParam } from "@/lib/data/params";
import { chipsFor, getRestaurant, type RestaurantDetail } from "@/lib/data/queries";
import { AMENITY_TEXT, cuisineText, FACT_TEXT, factValueText, monthYear, PATHWAY_TEXT, TIER_TEXT } from "@/lib/display";
import { REGIONS } from "@/lib/regions";
import type { DishTier } from "@/lib/scoring/types";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const d = await getRestaurant(await getDb(), slug);
  return { title: d ? `${d.restaurant.name} · Open GF Score` : "Not found · Open GF Score" };
}

const TIER_ORDER: DishTier[] = ["lower", "ask_first", "avoid", "unknown"];
const GF_MARK_TEXT: Record<string, string | null> = { labeled: "Marked GF", on_request: "GF on request", not_marked: null };

export default async function RestaurantPage({ params, searchParams }: Params) {
  const { slug } = await params;
  const profile = ProfileParam.catch("celiac").parse((await searchParams).profile);
  const d = await getRestaurant(await getDb(), slug, profile);
  if (!d) notFound();
  const r = d.restaurant;
  const region = REGIONS[r.regionSlug];
  const tz = region?.tz ?? "UTC";
  const coverage = d.score?.coverage ?? "no_evidence";
  const breakdown = d.score?.breakdown ?? [];
  const known = breakdown.filter((f) => f.value !== "unknown");
  const unknown = breakdown.filter((f) => f.value === "unknown");
  const checked = d.extractedAt ? monthYear(d.extractedAt, tz) : null;

  return (
    <PageShell>
      {region && (
        <Link href={`/r/${region.slug}`} className="text-sm text-zinc-500 underline underline-offset-2">
          ← {region.name}
        </Link>
      )}

      <header className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold tracking-tight">{r.name}</h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            {[AMENITY_TEXT[r.amenity ?? ""] ?? r.amenity, cuisineText(r.cuisine), r.address].filter(Boolean).join(" · ")}
          </p>
          {r.website && (
            <a href={r.website} className="mt-1 inline-block break-all text-sm underline underline-offset-2" rel="nofollow noopener" target="_blank">
              {r.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
            </a>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <CoverageBadge coverage={coverage} />
            {chipsFor(breakdown).map((c) => (
              <Chip key={c}>{c}</Chip>
            ))}
          </div>
        </div>
        <Gauge />
      </header>

      {d.summary && <p className="mt-6 rounded-lg bg-zinc-50 p-4 text-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">{d.summary}</p>}

      <section className="mt-10">
        <h2 className="text-xl font-semibold tracking-tight">What we found</h2>
        {known.length ? (
          <ul className="mt-4 grid gap-3">
            {known.map((f) => (
              <li key={f.factor} className="rounded-lg border border-black/10 p-4 dark:border-white/15">
                <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">{FACT_TEXT[f.factor]?.name ?? f.factor}</p>
                <p className="mt-1 font-medium">{factValueText(f.factor, f.value)}</p>
                {f.factor === "gf_options" && <p className="mt-1 text-xs text-zinc-500">Counted from the dishes marked or available gluten-free below.</p>}
                {f.evidence.map((e, i) => (
                  <EvidenceQuote key={i} e={e} tz={tz} />
                ))}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-zinc-600 dark:text-zinc-400">No verified gluten-free information yet.</p>
        )}
        {checked && unknown.length > 0 && (
          <p className="mt-4 text-sm text-zinc-600 dark:text-zinc-400">
            Not mentioned on their website (checked {checked}): {unknown.map((f) => FACT_TEXT[f.factor]?.name.toLowerCase() ?? f.factor).join(", ")}.
          </p>
        )}
      </section>

      <KitchenRisks d={d} />
      <MenuByRisk d={d} tz={tz} />
      {coverage !== "evidence" && <WhySoLittle d={d} tz={tz} />}
      <Sources d={d} tz={tz} />

      <section className="mt-10 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        {d.osmUrl && (
          <a className="underline underline-offset-2" href={d.osmUrl} rel="noopener" target="_blank">
            Fix this place on OpenStreetMap
          </a>
        )}
        <a className="underline underline-offset-2" href={`mailto:?subject=${encodeURIComponent(`Open GF Score: ${r.name}`)}`}>
          Restaurant owner? Tell us
        </a>
      </section>
      <Disclaimer className="mt-6" />
    </PageShell>
  );
}

function Gauge() {
  return (
    <div className="flex h-28 w-28 shrink-0 flex-col items-center justify-center rounded-full border-4 border-dashed border-zinc-300 text-center dark:border-zinc-700">
      <span className="text-xs font-medium text-zinc-500">Score</span>
      <span className="text-xs text-zinc-500">coming soon</span>
    </div>
  );
}

function KitchenRisks({ d }: { d: RestaurantDetail }) {
  const shown = (d.score?.pathways ?? []).filter((p) => p.status !== "unknown");
  if (!shown.length) return null;
  return (
    <section className="mt-10">
      <h2 className="text-xl font-semibold tracking-tight">Kitchen practices</h2>
      <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">How the facts above affect each way gluten can get into food here.</p>
      <ul className="mt-3 grid gap-1.5">
        {shown.map((p) => (
          <li key={p.pathway} className="flex flex-wrap items-baseline gap-2 text-sm">
            <span className="min-w-56">{PATHWAY_TEXT[p.pathway]}</span>
            <StatusMark status={p.status} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function MenuByRisk({ d, tz }: { d: RestaurantDetail; tz: string }) {
  if (!d.dishes.length) return null;
  const groups = new Map<DishTier, RestaurantDetail["dishes"]>();
  for (const dish of d.dishes) {
    const tier = dish.risk?.tier ?? "unknown";
    groups.set(tier, [...(groups.get(tier) ?? []), dish]);
  }
  const marked = (x: RestaurantDetail["dishes"][number]) => (x.gf_marked === "not_marked" ? 1 : 0);
  return (
    <section className="mt-10">
      <h2 className="text-xl font-semibold tracking-tight">Menu by risk</h2>
      <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
        Risk ratings are coming. For now each dish lists the ways gluten could get into it and what the restaurant says about each.
      </p>
      {[...TIER_ORDER, "contains_gluten" as const]
        .filter((t) => groups.has(t))
        .map((tier) => (
          <div key={tier} className="mt-6">
            <h3 className="font-medium">
              {TIER_TEXT[tier]} <span className="text-sm font-normal text-zinc-500">({groups.get(tier)!.length})</span>
            </h3>
            {tier === "contains_gluten" && (
              <p className="text-sm text-zinc-600 dark:text-zinc-400">These usually contain gluten and aren&apos;t marked gluten-free on the menu.</p>
            )}
            <ul className="mt-2 divide-y divide-black/10 rounded-lg border border-black/10 dark:divide-white/10 dark:border-white/15">
              {[...groups.get(tier)!]
                .sort((a, b) => marked(a) - marked(b) || a.name.localeCompare(b.name))
                .map((dish) => (
                  <li key={dish.dish_key} className="p-3">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="font-medium">{dish.name}</span>
                      {GF_MARK_TEXT[dish.gf_marked] && <Chip>{GF_MARK_TEXT[dish.gf_marked]}</Chip>}
                      {dish.menu_section && <span className="text-xs text-zinc-500">{dish.menu_section}</span>}
                    </div>
                    {dish.risk && dish.risk.pathways.length > 0 && (
                      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                        {dish.risk.pathways.map((p) => (
                          <li key={p.pathway} className="flex items-baseline gap-1.5 text-sm">
                            <span className="text-zinc-700 dark:text-zinc-300">{PATHWAY_TEXT[p.pathway]}</span>
                            <StatusMark status={p.status} />
                          </li>
                        ))}
                      </ul>
                    )}
                    {dish.evidence.slice(0, 1).map((e, i) => (
                      <EvidenceQuote key={i} e={e} tz={tz} />
                    ))}
                    {dish.prep_notes.map((n, i) => (
                      <div key={i} className="mt-2 text-sm">
                        <span className="text-zinc-700 dark:text-zinc-300">Note: {n.text}</span>
                        {n.evidence.slice(0, 1).map((e, j) => (
                          <EvidenceQuote key={j} e={e} tz={tz} />
                        ))}
                      </div>
                    ))}
                  </li>
                ))}
            </ul>
          </div>
        ))}
    </section>
  );
}

function WhySoLittle({ d, tz }: { d: RestaurantDetail; tz: string }) {
  const crawlOk = d.crawl && ["ok", "rendered_ok"].includes(d.crawl.status);
  return (
    <section className="mt-10 rounded-lg border border-black/10 p-4 dark:border-white/15">
      <h2 className="font-semibold">Why so little info?</h2>
      <p className="mt-2 text-sm text-zinc-700 dark:text-zinc-300">
        {d.crawl ? `${d.crawl.text} (checked ${monthYear(d.crawl.at, tz)})` : "We haven't checked this place's website yet."}
      </p>
      {crawlOk && !d.extractedAt && <p className="mt-2 text-sm text-zinc-700 dark:text-zinc-300">We haven&apos;t read the pages we found yet.</p>}
      {crawlOk && d.extractedAt && (
        <p className="mt-2 text-sm text-zinc-700 dark:text-zinc-300">Their website says little or nothing about gluten-free food. Most restaurant websites don&apos;t.</p>
      )}
      <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">Ask the restaurant directly about gluten-free options and how they prevent cross-contact.</p>
    </section>
  );
}

const ROLE_TEXT: Record<string, string> = { menu: "Menu", allergen: "Allergen info", about: "Home / about", catering: "Catering menu", other: "Page" };

function Sources({ d, tz }: { d: RestaurantDetail; tz: string }) {
  if (!d.docs.length) return null;
  return (
    <section className="mt-10">
      <h2 className="text-xl font-semibold tracking-tight">Pages we read</h2>
      <ul className="mt-3 grid gap-1 text-sm">
        {d.docs.map((doc) => (
          <li key={doc.id} className="flex flex-wrap gap-x-2">
            <span className="text-zinc-500">{ROLE_TEXT[doc.role] ?? doc.role}:</span>
            <a className="min-w-0 truncate underline underline-offset-2" href={doc.url} rel="nofollow noopener" target="_blank">
              {doc.url.replace(/^https?:\/\/(www\.)?/, "")}
            </a>
            <span className="text-zinc-500">
              checked {monthYear(doc.fetchedAt, tz)}
              {doc.kind === "pdf_vision" || doc.kind === "image_vision" ? " · menu image" : ""}
              {doc.scope === "brand" ? " · chain-wide" : ""}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
