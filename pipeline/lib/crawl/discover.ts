// Menu discovery (CLAUDE.md §4.2 step 6): same-site links, or links on known menu hosts, whose URL
// or anchor text looks like a menu. Priority: gluten/allergen/nutrition/ingredients > website:menu tag > menu > PDFs;
// catering only when nothing else exists.
import { getDomain } from "tldts";
import { isSocialOrAggregator } from "../site";

export type DocRole = "menu" | "allergen" | "about" | "catering" | "other";

export const MENU_HOSTS = /(^|\.)(singleplatform\.com|toasttab\.com|kwickmenu\.com|bentobox[a-z]*\.com|getbento\.com|popmenu\.com|slicelife\.com)$/i;
const MENU_LINK = /menu|food|dinner|lunch|brunch|gluten|allergen|allergy|dietary|nutrition|ingredient/i;
const ALLERGEN_LINK = /gluten|allergen|allergy|dietary|celiac|coeliac|nutrition|ingredient/i;
const CATERING = /catering/i;
const SKIP_EXT = /\.(jpe?g|png|gif|webp|svg|mp4|mov|zip|docx?|xlsx?|ics)(\?|$)/i;

export const PRIORITY = { allergen: 0, websiteMenu: 1, menu: 2, pdf: 3, catering: 9 } as const;

export interface Candidate {
  url: string;
  role: DocRole;
  priority: number;
  level: number;
}

export function isPdfUrl(url: string): boolean {
  return /\.pdf(\?|$)/i.test(new URL(url).pathname + new URL(url).search);
}

export function sameSite(url: string, siteUrl: string): boolean {
  const a = new URL(url).hostname;
  const b = new URL(siteUrl).hostname;
  return a === b || (getDomain(a) !== null && getDomain(a) === getDomain(b));
}

export function classifyLink(url: string, text: string, siteUrl: string, level: number): Candidate | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (SKIP_EXT.test(u.pathname) || isSocialOrAggregator(url)) return null;
  if (!sameSite(url, siteUrl) && !MENU_HOSTS.test(u.hostname)) return null;
  const hay = `${decodeURIComponent(u.pathname + u.search)} ${text}`;
  if (CATERING.test(hay)) return { url, role: "catering", priority: PRIORITY.catering, level };
  if (ALLERGEN_LINK.test(hay)) return { url, role: "allergen", priority: PRIORITY.allergen, level };
  if (!MENU_LINK.test(hay)) return null;
  return { url, role: "menu", priority: isPdfUrl(url) ? PRIORITY.pdf : PRIORITY.menu, level };
}

export function byPriority(a: Candidate, b: Candidate): number {
  return a.priority - b.priority || a.level - b.level;
}
