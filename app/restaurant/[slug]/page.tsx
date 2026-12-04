import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Chip, Disclaimer, EvidenceQuote, PageShell, ScoreBadge, StatusMark } from "@/components/ui";
import { getDb } from "@/lib/db";
import { ProfileParam } from "@/lib/data/params";
import { chipsFor, getRestaurant, type RestaurantDetail } from "@/lib/data/queries";
import {
  AMENITY_TEXT,
  CAP_TEXT,
  cuisineText,
  FACT_TEXT,
  factValueText,
  monthYear,
  PATHWAY_TEXT,
  TAG_TEXT,
  TIER_COLOR,
  TIER_TEXT,
} from "@/lib/display";
import { REGIONS } from "@/lib/regions";
import { cuisinePrior } from "@/lib/scoring";
import type { DishTier } from "@/lib/scoring/types";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const d = await getRestaurant(await getDb(), slug);
  return { title: d ? `${d.restaurant.name} · Open GF Score` : "Not found · Open GF Score" };
}

// "Contains gluten" is shown separately, after the caution tiers (§8).
const TIER_ORDER: DishTier[] = ["minimal", "standard", "high", "unknown", "contains_gluten"];
const GF_MARK_TEXT: Record<string, string | null> = { labeled: "Marked GF", on_request: "GF on request", not_marked: null };
// The points facts, in the order they matter most (§6.3).
const HIGHLIGHTS = ["dedicated_fryer", "separate_grill", "cross_contact", "gf_labeling"];

// Link only: Find Me Gluten Free is never fetched, so we search for the place rather than guess its page.
const fmgfSearch = (name: string, city: string) =>
  `https://www.google.com/search?q=${encodeURIComponent(`site:findmeglutenfree.com "${name}" ${city}`)}`;

export default async function RestaurantPage({ params, searchParams }: Params) {
  const { slug } = await params;
  const profile = ProfileParam.catch("strict").parse((await searchParams).profile);
  const d = await getRestaurant(await getDb(), slug, profile);
  if (!d) notFound();
  const r = d.restaurant;
  const region = REGIONS[r.regionSlug];
  const tz = region?.tz ?? "UTC";
  const s = d.score;
  const coverage = s?.coverage ?? "no_evidence";
  const breakdown = s?.breakdown ?? [];
  const known = breakdown.filter((f) => f.value !== "unknown" && !(f.factor === "certification" && f.value === "none_found"));
  const unknown = breakdown.filter((f) => !known.includes(f));
  const checked = d.extractedAt ? monthYear(d.extractedAt, tz) : null;
  const questions = [...new Set(d.dishes.filter((x) => x.gf_marked !== "not_marked").flatMap((x) => x.risk?.ask_about ?? []))];

  return (
    <PageShell>
      {region && (
        <Link href={`/r/${region.slug}`} className="text-sm text-zinc-500 underline underline-offset-2">
          ← {region.name}
        </Link>
      )}

      <header className="mt-3">
        <h1 className="text-3xl font-semibold tracking-tight">{r.name}</h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          {[AMENITY_TEXT[r.amenity ?? ""] ?? r.amenity, cuisineText(r.cuisine), r.address].filter(Boolean).join(" · ")}
        </p>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {r.website && (
            <a href={r.website} className="break-all underline underline-offset-2" rel="nofollow noopener" target="_blank">
              {r.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")} ↗
            </a>
          )}
          <a href={fmgfSearch(r.name, r.city ?? region?.name ?? "")} className="underline underline-offset-2" rel="nofollow noopener" target="_blank">
            Check Find Me Gluten Free ↗
          </a>
        </div>
      </header>

      <section className="mt-6 rounded-xl border border-black/10 p-5 dark:border-white/15">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <ScoreBadge score={s?.score ?? null} label={s?.label ?? null} coverage={coverage} size="lg" />
          {s?.confidence && <span className="text-sm text-zinc-600 dark:text-zinc-400">{s.confidence[0].toUpperCase() + s.confidence.slice(1)} confidence</span>}
        </div>
        {d.summary && <p className="mt-4 text-zinc-800 dark:text-zinc-200">{d.summary}</p>}
        {coverage === "no_evidence" && (
          <p className="mt-4 text-zinc-700 dark:text-zinc-300">
            We found no gluten-free information for this place{checked ? ` (checked ${checked})` : ""}, so this number is only the starting estimate for its
            type of food.
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {(s?.tags ?? [])
            .filter((t) => t !== "no_evidence")
            .map((t) => (
              <span key={t} className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                {TAG_TEXT[t]}
              </span>
            ))}
          {chipsFor(breakdown).map((c) => (
            <Chip key={c}>{c}</Chip>
          ))}
        </div>
      </section>

      <section className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {HIGHLIGHTS.map((k) => {
          const f = breakdown.find((b) => b.factor === k);
          const isKnown = f && f.value !== "unknown";
          return (
            <div key={k} className="rounded-lg border border-black/10 p-3 dark:border-white/15">
              <p className="text-xs uppercase tracking-wide text-zinc-500">{FACT_TEXT[k]?.name}</p>
              <p className={`mt-1 text-sm font-medium ${isKnown ? "" : "text-zinc-500"}`}>{isKnown ? factValueText(k, f.value) : "Not mentioned"}</p>
            </div>
          );
        })}
        <div className="col-span-2 rounded-lg border border-dashed border-black/15 p-3 sm:col-span-4 dark:border-white/20">
          <p className="text-xs uppercase tracking-wide text-zinc-500">Illness reports</p>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">None yet. Diner reports are coming later.</p>
        </div>
      </section>

      {s && s.score !== null && <HowCalculated d={d} known={known} />}

      {questions.length > 0 && (
        <section className="mt-8 rounded-xl bg-emerald-50/60 p-5 dark:bg-emerald-950/30">
          <h2 className="text-lg font-semibold tracking-tight">Questions to ask your server</h2>
          <ol className="mt-3 list-decimal space-y-1.5 pl-5">
            {questions.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ol>
        </section>
      )}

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

      <DishesByCaution d={d} tz={tz} />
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

function HowCalculated({ d, known }: { d: RestaurantDetail; known: NonNullable<RestaurantDetail["score"]>["breakdown"] }) {
  const s = d.score!;
  const prior = cuisinePrior(d.restaurant.cuisine, d.restaurant.amenity ?? "");
  const scored = known.filter((f) => f.max > 0);
  return (
    <details className="mt-8 rounded-xl border border-black/10 p-5 dark:border-white/15" open>
      <summary className="cursor-pointer text-lg font-semibold tracking-tight">How we got {s.score}</summary>
      <p className="mt-3 text-sm text-zinc-700 dark:text-zinc-300">
        Starts at <strong>{prior}</strong>, our estimate for this type of food with no information. Each verified fact then moves the score toward what
        the restaurant&apos;s own pages show. The more facts we have, the further it moves.
      </p>
      {scored.length > 0 && (
        <ul className="mt-4 grid gap-2">
          {scored.map((f) => (
            <li key={f.factor} className="grid grid-cols-[minmax(0,10rem)_1fr_4rem] items-center gap-3 text-sm">
              <span>{FACT_TEXT[f.factor]?.name ?? f.factor}</span>
              <span className="h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                <span
                  className="block h-2 rounded-full"
                  style={{ width: `${Math.round((100 * f.points) / f.max)}%`, background: f.points / f.max >= 0.75 ? "#2F6B45" : f.points > 0 ? "#B7791F" : "#B42318" }}
                />
              </span>
              <span className="text-right text-zinc-500">
                {f.points} / {f.max}
              </span>
            </li>
          ))}
        </ul>
      )}
      <ul className="mt-4 space-y-1 border-t border-black/10 pt-3 text-sm text-zinc-600 dark:border-white/15 dark:text-zinc-400">
        <li>Website quotes count at 90%, menu images at 80%, OpenStreetMap tags at 50%. Chain-wide pages count at 90% of that, and older evidence counts less.</li>
        {s.caps.map((c) => (
          <li key={c}>{CAP_TEXT[c] ?? c}</li>
        ))}
        <li>
          Formula {s.formulaVersion}.{" "}
          <Link href="/methodology" className="underline underline-offset-2">
            How scores work
          </Link>
        </li>
      </ul>
    </details>
  );
}

function DishesByCaution({ d, tz }: { d: RestaurantDetail; tz: string }) {
  if (!d.dishes.length) return null;
  const groups = new Map<DishTier, RestaurantDetail["dishes"]>();
  for (const dish of d.dishes) {
    const tier = dish.risk?.tier ?? "unknown";
    groups.set(tier, [...(groups.get(tier) ?? []), dish]);
  }
  const marked = (x: RestaurantDetail["dishes"][number]) => (x.gf_marked === "not_marked" ? 1 : 0);
  return (
    <section className="mt-10">
      <h2 className="text-xl font-semibold tracking-tight">Dishes by caution</h2>
      {TIER_ORDER.filter((t) => groups.has(t)).map((tier) => (
        <div key={tier} className="mt-6">
          <h3 className="font-medium" style={{ color: TIER_COLOR[tier] }}>
            {TIER_TEXT[tier]} <span className="text-sm font-normal text-zinc-500">({groups.get(tier)!.length})</span>
          </h3>
          {tier === "contains_gluten" && (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">These usually contain gluten and aren&apos;t marked gluten-free on the menu.</p>
          )}
          {tier === "unknown" && <p className="text-sm text-zinc-600 dark:text-zinc-400">Not marked gluten-free, and the menu doesn&apos;t say enough to judge.</p>}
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
                  {dish.risk && dish.risk.ask_about.length > 0 && tier !== "contains_gluten" && (
                    <p className="mt-2 text-sm text-amber-800 dark:text-amber-300">Ask about: {dish.risk.ask_about.join(" ")}</p>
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
