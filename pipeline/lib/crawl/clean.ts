// HTML → text (CLAUDE.md §4.2 step 7). Drops scripts, hidden elements and chat widgets; keeps header
// and footer (allergen disclaimers live there); puts a newline after every block element so
// "Fries" and "Salad" never glue; keeps alt / aria-label / abbr title text (GF icons are often alt text).
import * as cheerio from "cheerio";

export interface CleanedPage {
  title: string;
  text: string;
  links: { url: string; text: string }[];
  images: { url: string; alt: string; width: number | null }[];
}

const DROP = [
  "script",
  "style",
  "noscript",
  "svg",
  "iframe",
  "template",
  "[hidden]",
  '[aria-hidden="true"]',
  "[class*=chat]",
  "[id*=chat]",
].join(",");

const BLOCKS = "p, div, li, tr, h1, h2, h3, h4, h5, h6, section, article, header, footer, nav, main, aside, ul, ol, table, dl, dt, dd, blockquote, pre, form, figure, figcaption";

export const MAX_DOC_CHARS = 60_000;

function resolve(href: string | undefined, base: string): string | null {
  if (!href) return null;
  try {
    const u = new URL(href, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

export function collapseText(raw: string): string {
  return raw
    .replace(/[ \t \f\v]+/g, " ")
    .split("\n")
    .map((l) => l.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function cleanHtml(html: string, baseUrl: string): CleanedPage {
  const $ = cheerio.load(html);
  const title = $("title").first().text().trim();

  $(DROP).remove();
  $("[style]").each((_, el) => {
    if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test($(el).attr("style") ?? "")) $(el).remove();
  });

  const links: CleanedPage["links"] = [];
  $("a[href]").each((_, el) => {
    const url = resolve($(el).attr("href"), baseUrl);
    if (!url) return;
    const text = [$(el).text(), $(el).attr("aria-label"), $(el).attr("title")].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    links.push({ url, text });
  });

  const images: CleanedPage["images"] = [];
  $("img").each((_, el) => {
    const url = resolve($(el).attr("src") ?? $(el).attr("data-src"), baseUrl);
    const width = Number.parseInt($(el).attr("width") ?? "", 10);
    if (url) images.push({ url, alt: $(el).attr("alt")?.trim() ?? "", width: Number.isFinite(width) ? width : null });
  });

  $("img[alt]").each((_, el) => {
    const alt = $(el).attr("alt")?.trim();
    $(el).replaceWith(alt ? ` ${alt} ` : " ");
  });
  $("abbr[title]").each((_, el) => {
    $(el).append(` (${$(el).attr("title")})`);
  });
  $("[aria-label]").each((_, el) => {
    if (!$(el).text().trim()) $(el).append(` ${$(el).attr("aria-label")} `);
  });
  $("br").replaceWith("\n");
  $("td, th").after(" ");
  $(BLOCKS).after("\n");

  const raw = $("body").length ? $("body").text() : $.root().text();
  return { title, text: collapseText(raw), links, images };
}
