// Small shared UI pieces. Server components (no client state).
import type { ReactNode } from "react";
import { COVERAGE_COLOR, COVERAGE_TEXT, LABEL_COLOR, monthYear, STATUS_ICON, UNRATED_LABEL, UNVERIFIED_COLOR, UNVERIFIED_TEXT } from "@/lib/display";
import type { Coverage, Evidence, Label, PathwayStatusValue } from "@/lib/scoring/types";

export const DISCLAIMER = "Informational only. Not medical advice. Always confirm with the restaurant.";

export function Disclaimer({ className = "" }: { className?: string }) {
  return <p className={`text-sm text-zinc-500 dark:text-zinc-400 ${className}`}>{DISCLAIMER}</p>;
}

export function CoverageBadge({ coverage }: { coverage: Coverage }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-black/10 px-2 py-0.5 text-xs font-medium dark:border-white/15">
      <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: COVERAGE_COLOR[coverage] }} />
      {COVERAGE_TEXT[coverage]}
    </span>
  );
}

export function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="whitespace-nowrap rounded-md bg-emerald-50 px-1.5 py-0.5 text-xs text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
      {children}
    </span>
  );
}

export function StatusMark({ status }: { status: PathwayStatusValue }) {
  const s = STATUS_ICON[status];
  return (
    <span className="inline-flex items-center gap-1 text-xs" style={{ color: s.color }}>
      <span aria-hidden className="font-semibold">
        {s.icon}
      </span>
      {s.text}
    </span>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

// One piece of evidence: the matched span from the stored doc, its source, and when it was checked.
export function EvidenceQuote({ e, tz }: { e: Evidence; tz: string }) {
  if (e.quote_match === "failed") return null;
  const checked = e.observed_at ? `checked ${monthYear(e.observed_at, tz)}` : null;
  return (
    <figure className="mt-2">
      {e.kind === "osm_tag" ? (
        <p className="text-sm text-zinc-700 dark:text-zinc-300">
          OpenStreetMap tag <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">{e.span}</code>
        </p>
      ) : e.kind === "absence" ? (
        <p className="text-sm text-zinc-700 dark:text-zinc-300">
          Checked the full menu: {e.span}
        </p>
      ) : (
        <blockquote className="border-l-2 border-zinc-300 pl-3 text-sm italic text-zinc-800 dark:border-zinc-600 dark:text-zinc-200">
          “{e.span}”
        </blockquote>
      )}
      <figcaption className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 pl-3 text-xs text-zinc-500 dark:text-zinc-400">
        {e.url && (
          <a className="underline underline-offset-2 hover:text-zinc-800 dark:hover:text-zinc-200" href={e.url} rel="nofollow noopener" target="_blank">
            {hostOf(e.url)}
          </a>
        )}
        {checked && <span>{checked}</span>}
        {e.quote_match === "vision" && <span className="rounded bg-amber-50 px-1 text-amber-900 dark:bg-amber-950 dark:text-amber-200">read from menu image</span>}
        {e.quote_match === "fuzzy" && <span>close match</span>}
        {e.scope === "brand" && <span className="rounded bg-sky-50 px-1 text-sky-900 dark:bg-sky-950 dark:text-sky-200">chain-wide info</span>}
      </figcaption>
    </figure>
  );
}

export function PageShell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return <main className={`mx-auto w-full px-4 py-8 ${wide ? "max-w-6xl" : "max-w-3xl"}`}>{children}</main>;
}

// Score + caution label. A no-evidence score is only a cuisine estimate, so it shows "Not yet rated" with a
// gray "est." number instead of a caution label (Rohan, 2026-12-12; replaces the §6.5 label + badge rule).
export function ScoreBadge({ score, label, coverage, size = "sm" }: { score: number | null; label: Label | null; coverage: Coverage; size?: "sm" | "lg" }) {
  if (score === null || !label) return <span className="text-xs text-zinc-500">Not scored yet</span>;
  const unverified = coverage === "no_evidence";
  const color = unverified ? UNVERIFIED_COLOR : LABEL_COLOR[label];
  const box = size === "lg" ? "h-24 w-24 rounded-2xl text-4xl" : "h-10 w-10 rounded-lg text-base";
  return (
    <span className="inline-flex items-center gap-2.5">
      <span
        className={`inline-flex shrink-0 items-center justify-center font-semibold ${box} ${unverified ? "border-2 border-dashed" : "text-white"}`}
        style={unverified ? { borderColor: color, color } : { background: color }}
      >
        {unverified ? (
          <span className="flex flex-col items-center leading-none">
            <span className={size === "lg" ? "text-sm font-normal" : "text-[9px] font-normal"}>est.</span>
            {score}
          </span>
        ) : (
          score
        )}
      </span>
      <span className="flex flex-col gap-0.5">
        <span className={`font-medium ${size === "lg" ? "text-2xl" : "text-sm"}`} style={{ color: unverified ? "#52525b" : color }}>
          {unverified ? UNRATED_LABEL : label}
        </span>
        {unverified && <span className="w-fit rounded bg-zinc-100 px-1.5 py-0.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">{UNVERIFIED_TEXT}</span>}
      </span>
    </span>
  );
}
