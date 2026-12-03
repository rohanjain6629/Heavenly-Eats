// Crawl one site (one site_key) per CLAUDE.md §4.2 steps 3–8: homepage → (render) → sanity check →
// menu discovery (≤2 link levels, ≤8 fetches) → text docs, PDFs, and vision candidates.
import { createHash } from "node:crypto";
import { cleanHtml, collapseText, MAX_DOC_CHARS, type CleanedPage } from "./clean";
import { looksLikeMenu, menuImages, needsRender, websiteMismatch } from "./detect";
import { byPriority, classifyLink, PRIORITY, type Candidate, type DocRole } from "./discover";
import { normalizeUrl, MAX_PDF_BYTES, type Fetcher, type FetchOutcome } from "./http";
import { isPdf, readPdf } from "./pdf";
import type { Renderer } from "./render";

export const MAX_FETCHES_PER_SITE = 8;
export const MAX_LINK_LEVEL = 2;

export type CrawlStatus =
  | "ok"
  | "no_website"
  | "social_or_aggregator"
  | "robots_disallowed"
  | "blocked"
  | "tls_error"
  | "http_error"
  | "js_required"
  | "rendered_ok"
  | "no_menu_found"
  | "pdf_scanned"
  | "image_menu"
  | "website_mismatch"
  | "error";

export type DocKind = "html" | "rendered_html" | "pdf_text" | "pdf_vision" | "image_vision";

export interface CrawledDoc {
  url: string;
  kind: DocKind;
  role: DocRole;
  httpStatus: number;
  text: string; // cleaned; empty for vision docs until M4 transcribes them
  textSha256: string; // of the cleaned text; of the raw bytes for vision docs
  lastModified: string | null;
  fetchedAt: string;
}

export interface SiteJob {
  siteKey: string;
  homepage: string;
  websiteMenus: string[]; // OSM website:menu tags of the places on this site
  names: string[]; // place names, for the sanity check
}

export interface SiteResult {
  status: CrawlStatus;
  detail: string;
  docs: CrawledDoc[];
  fetches: number;
}

export interface CrawlDeps {
  fetcher: Pick<Fetcher, "get" | "polite">;
  render: Renderer | null; // null = Playwright disabled
  ignoreNameWords?: string[];
}

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

function decode(body: Buffer, contentType: string): string {
  const charset = /charset=([^;]+)/i.exec(contentType)?.[1]?.trim();
  try {
    return new TextDecoder(charset || "utf-8").decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

function textDoc(o: Extract<FetchOutcome, { kind: "ok" }>, kind: DocKind, role: DocRole, text: string): CrawledDoc {
  const clipped = text.slice(0, MAX_DOC_CHARS);
  return { url: o.url, kind, role, httpStatus: o.status, text: clipped, textSha256: sha256(clipped), lastModified: o.lastModified, fetchedAt: o.fetchedAt };
}

function visionDoc(o: Extract<FetchOutcome, { kind: "ok" }>, kind: DocKind, role: DocRole): CrawledDoc {
  return { url: o.url, kind, role, httpStatus: o.status, text: "", textSha256: sha256(o.body), lastModified: o.lastModified, fetchedAt: o.fetchedAt };
}

interface Processed {
  doc: CrawledDoc | null;
  page: CleanedPage | null; // for link discovery
  jsRequired?: string;
}

async function processPage(o: Extract<FetchOutcome, { kind: "ok" }>, role: DocRole, deps: CrawlDeps): Promise<Processed> {
  if (isPdf(o.contentType, o.url, o.body)) {
    const pdf = await readPdf(o.body).catch(() => null);
    if (!pdf) return { doc: null, page: null };
    return { doc: pdf.scanned ? visionDoc(o, "pdf_vision", role) : textDoc(o, "pdf_text", role, pdf.text), page: null };
  }
  if (!/html|text\/plain|^$/i.test(o.contentType)) return { doc: null, page: null };

  const html = decode(o.body, o.contentType);
  const page = cleanHtml(html, o.url);
  const reason = needsRender(o.url, html, page.text);
  if (!reason) return { doc: textDoc(o, "html", role, page.text), page };
  // Without Playwright, keep the static text and links: a short page is often just a short page.
  if (!deps.render) return { doc: page.text ? textDoc(o, "html", role, page.text) : null, page, jsRequired: reason };

  const rendered = await deps.fetcher.polite(o.url, () => deps.render!(o.url));
  const renderedPage = cleanHtml(rendered.html, rendered.url);
  const text = collapseText(rendered.text);
  return { doc: textDoc(o, "rendered_html", role, text), page: { ...renderedPage, text } };
}

function failure(o: Exclude<FetchOutcome, { kind: "ok" }>, fetches: number): SiteResult {
  return { status: o.kind, detail: `${o.detail} (${o.url})`, docs: [], fetches };
}

export async function crawlSite(job: SiteJob, deps: CrawlDeps): Promise<SiteResult> {
  let fetches = 0;
  const docs: CrawledDoc[] = [];
  const seen = new Set<string>();
  const notes: string[] = [];

  // 1. Homepage.
  const home = await deps.fetcher.get(job.homepage);
  fetches++;
  seen.add(normalizeUrl(job.homepage));
  if (home.kind !== "ok") return failure(home, fetches);
  seen.add(normalizeUrl(home.url));

  const homeResult = await processPage(home, "about", deps);
  // The sanity check needs the real page text, which an unrendered JS shell doesn't have.
  if (
    !homeResult.jsRequired &&
    homeResult.page &&
    homeResult.doc &&
    websiteMismatch(job.names, homeResult.page.title, homeResult.doc.text, deps.ignoreNameWords)
  ) {
    return { status: "website_mismatch", detail: `homepage "${homeResult.page.title.slice(0, 80)}" doesn't mention ${job.names[0]}`, docs: [], fetches };
  }
  const rendered = homeResult.doc?.kind === "rendered_html";
  if (homeResult.doc) {
    if (homeResult.doc.kind !== "pdf_vision" && looksLikeMenu(homeResult.doc.text)) homeResult.doc.role = "menu";
    if (isPdf(home.contentType, home.url, home.body)) homeResult.doc.role = "menu";
    docs.push(homeResult.doc);
  }

  // 2. Candidates: website:menu tags and homepage links.
  const queue: Candidate[] = job.websiteMenus.map((url) => ({ url, role: "menu", priority: PRIORITY.websiteMenu, level: 1 }));
  const catering: Candidate[] = [];
  const enqueue = (page: CleanedPage | null, level: number) => {
    if (!page || level > MAX_LINK_LEVEL) return;
    for (const link of page.links) {
      const c = classifyLink(link.url, link.text, home.url, level);
      if (!c || seen.has(normalizeUrl(c.url))) continue;
      (c.role === "catering" ? catering : queue).push(c);
    }
  };
  enqueue(homeResult.page, 1);
  let anyRendered = rendered;

  const visit = async (c: Candidate) => {
    const key = normalizeUrl(c.url);
    if (seen.has(key)) return;
    seen.add(key);
    const o = await deps.fetcher.get(c.url, isLikelyBinary(c.url) ? MAX_PDF_BYTES : undefined);
    fetches++;
    if (o.kind !== "ok") {
      notes.push(`${o.kind} ${o.url}`);
      return;
    }
    seen.add(normalizeUrl(o.url));
    const r = await processPage(o, c.role, deps);
    if (r.jsRequired) notes.push(`js_required ${o.url}`);
    if (r.doc) {
      if (r.doc.kind === "rendered_html") anyRendered = true;
      docs.push(r.doc);
    }
    enqueue(r.page, c.level + 1);
  };

  // 3. Menu discovery, best candidates first.
  while (queue.length && fetches < MAX_FETCHES_PER_SITE) {
    queue.sort(byPriority);
    await visit(queue.shift()!);
  }
  const hasMenu = () => docs.some((d) => d.role === "menu" || d.role === "allergen");
  if (!hasMenu()) {
    for (const c of catering.sort(byPriority)) {
      if (fetches >= MAX_FETCHES_PER_SITE) break;
      await visit(c);
      if (hasMenu() || docs.some((d) => d.role === "catering")) break;
    }
  }

  // 4. Image menus, only when no text menu was found.
  const hasTextMenu = () =>
    docs.some((d) => (d.role === "menu" || d.role === "allergen" || d.role === "catering") && d.kind !== "pdf_vision" && d.kind !== "image_vision");
  if (!hasTextMenu() && homeResult.page) {
    for (const url of menuImages(homeResult.doc?.text ?? "", homeResult.page.images, homeResult.page.links)) {
      if (fetches >= MAX_FETCHES_PER_SITE) break;
      const o = await deps.fetcher.get(url, MAX_PDF_BYTES);
      fetches++;
      if (o.kind === "ok") docs.push(visionDoc(o, "image_vision", "menu"));
    }
  }

  const unique = [...new Map(docs.map((d) => [normalizeUrl(d.url), d])).values()];
  const roles = [...new Set(unique.map((d) => d.role))].join(", ");
  const detail = `${unique.length} docs (${roles || "none"}); ${fetches} fetches${notes.length ? `; ${notes.slice(0, 3).join("; ")}` : ""}`;

  let status: CrawlStatus;
  if (hasTextMenu()) status = anyRendered ? "rendered_ok" : "ok";
  else if (unique.some((d) => d.kind === "pdf_vision")) status = "pdf_scanned";
  else if (unique.some((d) => d.kind === "image_vision")) status = "image_menu";
  else if (homeResult.jsRequired) {
    // Nothing usable from the static page of a site that needs JS: store nothing, say why.
    return { status: "js_required", detail: `${homeResult.jsRequired}; Playwright disabled`, docs: [], fetches };
  } else status = "no_menu_found";
  return { status, detail, docs: unique, fetches };
}

function isLikelyBinary(url: string): boolean {
  return /\.(pdf|jpe?g|png|webp|gif)(\?|$)/i.test(url);
}
