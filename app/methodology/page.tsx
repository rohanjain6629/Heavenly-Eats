import { Disclaimer, PageShell } from "@/components/ui";
import { PATHWAY_TEXT } from "@/lib/display";
import { PATHWAYS } from "@/lib/taxonomy";

export const metadata = { title: "How it works · Open GF Score" };

export default function Methodology() {
  return (
    <PageShell>
      <h1 className="text-3xl font-semibold tracking-tight">How it works</h1>
      <p className="mt-2 inline-block rounded bg-amber-50 px-2 py-0.5 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
        Formula in development: no scores are shown yet.
      </p>

      <div className="mt-6 space-y-4 leading-relaxed text-zinc-800 dark:text-zinc-200">
        <p>
          For each restaurant we read its own website: menus, allergen pages and PDF or image menus. A language model pulls out
          what those pages say about gluten-free food, and it must quote the page for every claim. Our code then checks every
          quote against the saved page. If a quote isn&apos;t really there, the claim is thrown out.
        </p>

        <h2 className="pt-4 text-xl font-semibold tracking-tight">Principles</h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>Risk is judged dish by dish.</strong> Gluten gets into food in specific ways (a shared fryer, shared pasta
            water, flour in the air). Each dish lists the ways that apply to it, and each restaurant summary is built from those.
          </li>
          <li>
            <strong>Evidence first.</strong> Unknown stays unknown. If a restaurant says nothing, we show &quot;Not enough
            data&quot;, never a made-up number.
          </li>
          <li>
            <strong>We never say &quot;safe&quot;.</strong> The best rating will be &quot;Lower risk&quot;.
          </li>
          <li>
            <strong>Everything is dated and linked.</strong> Every claim shows the exact words from the restaurant&apos;s page,
            a link, and when we checked it.
          </li>
          <li>
            <strong>Silence isn&apos;t a bad mark.</strong> We say &quot;not mentioned on their website (checked Dec 2026)&quot;,
            never a negative label based only on missing information.
          </li>
          <li>
            <strong>Reports of illness will cap a rating</strong> once community reports are added, rather than being a small
            deduction.
          </li>
          <li>
            <strong>The formula is versioned.</strong> Every change is recorded publicly.
          </li>
        </ul>

        <h2 className="pt-4 text-xl font-semibold tracking-tight">Ways gluten gets into food</h2>
        <ul className="grid gap-1 sm:grid-cols-2">
          {PATHWAYS.map((p) => (
            <li key={p}>{PATHWAY_TEXT[p]}</li>
          ))}
        </ul>

        <h2 className="pt-4 text-xl font-semibold tracking-tight">Data sources</h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            Restaurant list: <a className="underline" href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> (ODbL),
            with missing websites filled from Overture Maps Places.
          </li>
          <li>
            Restaurant websites, read politely: we follow robots.txt, identify our crawler and never read social media, review
            sites or delivery apps.
          </li>
          <li>The OpenStreetMap tag diet:gluten_free, when a restaurant has one.</li>
        </ul>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Most restaurant websites say nothing about how they prevent cross-contact, so many places show little or no
          information. That&apos;s accurate, not a gap in our checking.
        </p>
      </div>
      <Disclaimer className="mt-10" />
    </PageShell>
  );
}
