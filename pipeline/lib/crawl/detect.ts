// Page classification for the crawler (CLAUDE.md §4.2 steps 4, 5, 8).
import { canonicalize } from "@/lib/text/canonicalize";
import { normalizeName } from "../names";

export const MIN_TEXT_CHARS = 300;

// Client-rendered ordering platforms. Matched as hostnames (in the URL or in script/link/iframe
// sources), not bare words: the spec's "olo" would otherwise match "color" and "solo".
const JS_PLATFORM = /\b(snackpass\.co|clover\.com|toasttab\.com|chownow\.com|olo\.com|popmenu\.com|square\.site|order\.online)\b/i;

export function jsPlatform(url: string, html: string): string | null {
  const hit = JS_PLATFORM.exec(new URL(url).hostname) ?? JS_PLATFORM.exec(html);
  return hit ? hit[1].toLowerCase() : null;
}

export function needsRender(url: string, html: string, text: string): string | null {
  if (text.length < MIN_TEXT_CHARS) return `only ${text.length} chars of text`;
  const platform = jsPlatform(url, html);
  return platform ? `client-rendered platform (${platform})` : null;
}

// Words too common in restaurant names to prove a site belongs to this place.
const NAME_STOPWORDS = new Set([
  "bar", "grill", "kitchen", "food", "foods", "pizza", "pizzeria", "coffee", "tea", "house", "bakery",
  "thai", "sushi", "taco", "tacos", "burger", "burgers", "deli", "bistro", "eatery", "express",
  "of", "on", "in", "at", "by", "for", "la", "le", "el", "de", "los", "las",
]);

// `ignore` = extra words that prove nothing here, e.g. the region's city name.
export function nameTokens(name: string, ignore: readonly string[] = []): string[] {
  const skip = new Set(ignore.map((w) => w.toLowerCase()));
  return normalizeName(name)
    .split(" ")
    .filter((t) => t.length >= 3 && !NAME_STOPWORDS.has(t) && !skip.has(t));
}

// A name word (≥5 letters) also matches a page word one edit away ("Quargo" in OSM, "Qargo" on the site).
export function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

// True when none of the place's distinctive name tokens appear in the page title or text.
// Never flagged: names with no distinctive token, and pages with too little text to judge.
export function websiteMismatch(names: readonly string[], title: string, text: string, ignore: readonly string[] = []): boolean {
  if (text.length < MIN_TEXT_CHARS) return false;
  // Fold accents the same way names are normalized ("Grégoire" ↔ "gregoire").
  const canon = canonicalize(`${title}\n${text}`).normalize("NFKD").replace(/\p{M}/gu, "");
  const words = new Set(canon.split(" "));
  const compact = canon.replace(/ /g, "");
  const near = (t: string) => t.length >= 5 && [...words].some((w) => withinOneEdit(w, t));
  let anyTokens = false;
  for (const name of names) {
    const tokens = nameTokens(name, ignore);
    if (!tokens.length) continue;
    anyTokens = true;
    if (tokens.some((t) => words.has(t) || (t.length >= 5 && compact.includes(t)) || near(t))) return false;
  }
  return anyTokens;
}

// Single-page sites and ordering platforms put the whole menu on the homepage.
const PRICE = /(?:\$\s?\d{1,3}(?:\.\d{2})?|\b\d{1,3}\.\d{2}\b)/g;
export function looksLikeMenu(text: string): boolean {
  return (text.match(PRICE)?.length ?? 0) >= 5;
}

const IMAGE_EXT = /\.(jpe?g|png|webp|gif)(\?|$)/i;
export const MAX_MENU_IMAGES = 4;

// Image menus: image files whose URL says "menu", or large images on a page with little text.
export function menuImages(
  text: string,
  images: { url: string; width: number | null }[],
  links: { url: string }[],
): string[] {
  const byUrl = [...images.map((i) => i.url), ...links.map((l) => l.url)].filter((u) => IMAGE_EXT.test(u) && /menu/i.test(u));
  const big = text.length < MIN_TEXT_CHARS ? images.filter((i) => (i.width ?? 0) >= 800).map((i) => i.url) : [];
  return [...new Set([...byUrl, ...big])].slice(0, MAX_MENU_IMAGES);
}
