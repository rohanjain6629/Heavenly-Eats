import { Disclaimer, PageShell } from "@/components/ui";
import { FACT_TEXT, PATHWAY_TEXT } from "@/lib/display";
import {
  BRAND_SCOPE_MULTIPLIER,
  CONFIDENCE_K,
  DEDICATED_GF_FLOOR,
  DEFAULT_CUISINE_PRIOR,
  FACT_POINTS,
  FORMULA_VERSION,
  IN_HOUSE_DOUGH_DEDUCTION,
  LABEL_BANDS,
  NO_CLEAR_LABELING_CAP,
  NOT_DEDICATED_CAP,
  PATHWAY_SEVERITY,
  SOURCE_WEIGHT,
} from "@/lib/scoring/constants";

export const metadata = { title: "How scores work · Open GF Score" };

const pct = (n: number) => `${Math.round(n * 100)}%`;

export default function Methodology() {
  const severity = (s: string) =>
    Object.entries(PATHWAY_SEVERITY)
      .filter(([, v]) => v === s)
      .map(([p]) => PATHWAY_TEXT[p as keyof typeof PATHWAY_TEXT].toLowerCase())
      .join(", ");
  return (
    <PageShell>
      <h1 className="text-3xl font-semibold tracking-tight">How scores work</h1>
      <p className="mt-2 text-sm text-zinc-500">Formula {FORMULA_VERSION}. Every number on this page is the one the code uses.</p>

      <div className="mt-6 space-y-4 leading-relaxed text-zinc-800 dark:text-zinc-200">
        <p>
          A score tells you <strong>how much caution to bring</strong>, from 0 to 100. It is never a guarantee about the food.
          Always confirm with the restaurant.
        </p>

        <h2 className="pt-4 text-xl font-semibold tracking-tight">Where the facts come from</h2>
        <p>
          We read each restaurant&apos;s own website: menus, allergen pages, and PDF or image menus. A language model pulls out what those pages
          say about gluten-free food and must quote the page for every claim. Our code checks every quote against the saved page and throws
          out any claim whose quote isn&apos;t really there.
        </p>

        <h2 className="pt-4 text-xl font-semibold tracking-tight">1. A starting estimate</h2>
        <p>
          Every place starts from an estimate for its type of food: 55 for Mexican; 40 for Italian, American, burgers, pizza, chicken, Korean,
          Chinese, hot pot, fish and chips, fried food and fast food; {DEFAULT_CUISINE_PRIOR} for everything else. A place we know nothing about
          keeps this number, shown in gray as keeps this number, shown in gray as an unverified estimate.quot;Not yet ratedkeeps this number, shown in gray as an unverified estimate.quot; with an estimated score.
        </p>

        <h2 className="pt-4 text-xl font-semibold tracking-tight">2. Points for verified facts</h2>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-black/10 dark:border-white/15">
              <th className="py-1.5 font-medium">Fact</th>
              <th className="py-1.5 text-right font-medium">Up to</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(FACT_POINTS).map(([k, v]) => (
              <tr key={k} className="border-b border-black/5 dark:border-white/10">
                <td className="py-1.5">{FACT_TEXT[k]?.name ?? k}</td>
                <td className="py-1.5 text-right">{v.max}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Facts count more when the source is stronger: a quote from the restaurant&apos;s website counts {pct(SOURCE_WEIGHT.document)}, text read
          from a menu image {pct(SOURCE_WEIGHT.vision)}, an OpenStreetMap tag {pct(SOURCE_WEIGHT.osm_tag)}. Chain-wide pages count{" "}
          {pct(BRAND_SCOPE_MULTIPLIER)} of that. Evidence older than a year slowly counts less.
        </p>
        <p>
          With only one or two facts, the score moves only part of the way from the starting estimate toward what the facts show. The more
          evidence, the further it moves (each fact&apos;s weighted points W are compared with W + {CONFIDENCE_K}).
        </p>
        <p>
          A restaurant that says it makes its own dough or bread on site loses {IN_HOUSE_DOUGH_DEDUCTION} points, for flour in the air.
        </p>

        <h2 className="pt-4 text-xl font-semibold tracking-tight">3. Limits strong points can&apos;t get past</h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>A restaurant that says on its own pages that its whole kitchen is gluten-free scores at least {DEDICATED_GF_FLOOR}.</li>
          <li>Anywhere else scores at most {NOT_DEDICATED_CAP}: 90+ is for 100% gluten-free kitchens.</li>
          <li>Without clear gluten-free labeling (items marked, a GF menu, or an allergen chart), the most is {NO_CLEAR_LABELING_CAP}.</li>
        </ul>

        <h2 className="pt-4 text-xl font-semibold tracking-tight">Labels</h2>
        <ul className="space-y-1">
          {LABEL_BANDS.map((b, i) => (
            <li key={b.label} className="flex items-center gap-2">
              <span aria-hidden className="h-3 w-3 rounded-full" style={{ background: b.color }} />
              <strong>{b.label}</strong>
              <span className="text-zinc-500">{i === 0 ? `${b.min}–100` : `${b.min}–${LABEL_BANDS[i - 1].min - 1}`}</span>
            </li>
          ))}
        </ul>

        <h2 className="pt-4 text-xl font-semibold tracking-tight">Dishes</h2>
        <p>
          Each dish lists the ways gluten could get into it, ranked by how risky they are. High: {severity("high")}. Moderate:{" "}
          {severity("moderate")}. Low: {severity("low")}. A gluten-free dish cooked in a confirmed shared fryer or on a shared grill gets
          &quot;High caution&quot;. Only a 100% gluten-free kitchen can get &quot;Minimal caution&quot; for a dish, and not for dishes where gluten
          often hides (teriyaki or other soy-based sauces, gravies, beer batter, flour-dusted fish, seitan, imitation crab). We list questions to
          ask your server for each.
        </p>

        <h2 className="pt-4 text-xl font-semibold tracking-tight">Coming later</h2>
        <p>
          Reports from diners: verified illness reports from the last 90 days will lower a score, and repeated clean meals can raise it. Until
          then every score is marked &quot;No diner reports yet&quot;.
        </p>

        <h2 className="pt-4 text-xl font-semibold tracking-tight">Data sources</h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            Restaurant list: <a className="underline" href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> (ODbL), with missing websites
            filled from Overture Maps Places.
          </li>
          <li>
            Restaurant websites, read politely: we follow robots.txt, identify our crawler, and never read social media, review sites, Find Me
            Gluten Free, Reddit or delivery apps. We link to Find Me Gluten Free so you can read diner reviews there.
          </li>
        </ul>
      </div>
      <Disclaimer className="mt-10" />
    </PageShell>
  );
}
