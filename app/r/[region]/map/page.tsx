import Link from "next/link";
import { notFound } from "next/navigation";
import MapLoader from "@/components/MapLoader";
import { COVERAGE_COLOR, COVERAGE_TEXT } from "@/lib/display";
import { REGIONS } from "@/lib/regions";
import type { Coverage } from "@/lib/scoring/types";

export const dynamic = "force-dynamic";

export default async function MapPage({ params }: { params: Promise<{ region: string }> }) {
  const { region: slug } = await params;
  const region = REGIONS[slug];
  if (!region) notFound();
  return (
    <main className="flex h-[calc(100vh-7.5rem)] min-h-[420px] flex-col">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <h1 className="text-lg font-semibold tracking-tight">
          {region.name} map{" "}
          <Link href={`/r/${slug}`} className="ml-2 text-sm font-normal text-zinc-600 underline underline-offset-2 dark:text-zinc-400">
            List view
          </Link>
        </h1>
        <ul className="flex flex-wrap gap-3 text-xs text-zinc-600 dark:text-zinc-400">
          {(Object.keys(COVERAGE_TEXT) as Coverage[]).map((c) => (
            <li key={c} className="flex items-center gap-1.5">
              <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: COVERAGE_COLOR[c] }} />
              {COVERAGE_TEXT[c]}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex-1">
        <MapLoader region={slug} bbox={region.bbox} />
      </div>
    </main>
  );
}
