import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, it } from "vitest";
import { openDb, type Db } from "@/lib/db";
import { crawlAttempts, evidenceDocs, restaurantDocs, restaurants } from "@/lib/db/schema";
import { getRegion } from "@/lib/regions";
import { runCrawl } from "../../02-crawl";
import { cleanHtml } from "./clean";
import { crawlSite, type SiteJob } from "./crawlSite";
import { jsPlatform, looksLikeMenu, needsRender, websiteMismatch, withinOneEdit } from "./detect";
import { classifyLink, PRIORITY } from "./discover";
import { Fetcher } from "./http";
import { isAllowed, parseRobots, rulesFromResponse } from "./robots";

const FIX = "test/fixtures/sites";
const fixture = (f: string) => readFileSync(join(FIX, f));
const HTML = { "content-type": "text/html; charset=utf-8" };
const PDF = { "content-type": "application/pdf" };
const UA = "OpenGFScoreBot/0.1 (+https://github.com/x/y; contact: test@example.com)";

interface Route {
  status?: number;
  headers?: Record<string, string>;
  file?: string;
  body?: string;
  throws?: unknown;
}

function fakeWeb(routes: Record<string, Route>) {
  const log: string[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    log.push(url);
    const r = routes[url];
    if (!r) return new Response("not found", { status: 404 });
    if (r.throws) throw r.throws;
    const headers = new Headers(r.headers);
    const inm = new Headers(init?.headers).get("if-none-match");
    if (inm && headers.get("etag") === inm) return new Response(null, { status: 304, headers });
    return new Response(r.file ? fixture(r.file) : (r.body ?? ""), { status: r.status ?? 200, headers });
  }) as typeof fetch;
  return { fetchImpl, log };
}

const tmpCache = () => mkdtempSync(join(tmpdir(), "ogs-crawl-"));
const fetcherFor = (fetchImpl: typeof fetch, cacheDir = tmpCache()) =>
  new Fetcher({ userAgent: UA, cacheDir, delayMs: 0, fetchImpl, sleep: async () => {} });

const H = "https://www.chezexample.com";
const chezRoutes: Record<string, Route> = {
  [`${H}/robots.txt`]: { file: "robots.txt", headers: { "content-type": "text/plain" } },
  [`${H}/`]: { file: "chez-home.html", headers: { ...HTML, etag: '"home-v1"' } },
  [`${H}/menu`]: { file: "chez-menu.html", headers: { ...HTML, etag: '"menu-v1"' } },
  [`${H}/menu/lunch`]: { file: "chez-lunch.html", headers: HTML },
  [`${H}/gluten-free`]: { file: "chez-gf.html", headers: HTML },
  [`${H}/catering`]: { file: "catering.html", headers: HTML },
  [`${H}/files/menu.pdf`]: { file: "chez-menu.pdf", headers: PDF },
};
const chezJob: SiteJob = { siteKey: "chezexample.com", homepage: `${H}/`, websiteMenus: [], names: ["Chez Example"] };

describe("robots.txt (RFC 9309)", () => {
  const txt = fixture("robots.txt").toString();

  it("uses our own group over *", () => {
    const rules = parseRobots(txt, "OpenGFScoreBot");
    expect(isAllowed(rules, "/drafts/x")).toBe(false);
    expect(isAllowed(rules, "/drafts/menu")).toBe(true); // longer Allow with $ wins
    expect(isAllowed(rules, "/drafts/menu/old")).toBe(false);
    expect(isAllowed(rules, "/private/x")).toBe(true); // the * group doesn't apply to us
  });

  it("falls back to * and supports wildcards", () => {
    const rules = parseRobots("User-agent: *\nDisallow: /*.pdf$\nDisallow: /admin\n", "OpenGFScoreBot");
    expect(isAllowed(rules, "/menu.pdf")).toBe(false);
    expect(isAllowed(rules, "/menu.pdf?x=1")).toBe(true);
    expect(isAllowed(rules, "/administrator")).toBe(false);
    expect(isAllowed(rules, "/menu")).toBe(true);
  });

  it("treats 404 as allow-all and 5xx or no response as disallow-all", () => {
    expect(isAllowed(rulesFromResponse(404, "", "x"), "/anything")).toBe(true);
    expect(isAllowed(rulesFromResponse(503, "", "x"), "/anything")).toBe(false);
    expect(isAllowed(rulesFromResponse(null, "", "x"), "/anything")).toBe(false);
  });
});

describe("cleanHtml", () => {
  it("drops scripts, styles and chat widgets but keeps header and footer", () => {
    const page = cleanHtml(fixture("chez-home.html").toString(), `${H}/`);
    expect(page.title).toBe("Chez Example · Berkeley");
    expect(page.text).not.toContain("window.analytics");
    expect(page.text).not.toContain("Ask me about our gluten-free options");
    expect(page.text).toContain("Gluten-Free & Allergies");
    expect(page.text).toContain("We cannot guarantee any item is free of allergens.");
    expect(page.links.map((l) => l.url)).toContain(`${H}/gluten-free`);
  });

  it("separates blocks, keeps alt/abbr text and drops hidden elements", () => {
    const page = cleanHtml(fixture("chez-menu.html").toString(), `${H}/menu`);
    expect(page.text).toMatch(/^Fries$/m);
    expect(page.text).toMatch(/^Salad$/m);
    expect(page.text).toContain("lemon butter GF $28.00");
    expect(page.text).toContain("GF (gluten free) $14.00");
    expect(page.text).not.toContain("Secret staff note");
    expect(page.text).not.toContain("Hidden promo");
  });
});

describe("detection", () => {
  it("spots client-rendered platforms by hostname, not bare words", () => {
    expect(jsPlatform("https://x.example/", "<p>color solo tools</p>")).toBeNull();
    expect(jsPlatform("https://x.example/", fixture("js-shell.html").toString())).toBe("snackpass.co");
    expect(jsPlatform("https://order.toasttab.com/online/x", "")).toBe("toasttab.com");
    expect(needsRender("https://x.example/", "", "short")).toMatch(/only 5 chars/);
  });

  it("flags a website that never mentions the place", () => {
    const mismatch = cleanHtml(fixture("mismatch.html").toString(), "https://x.example/");
    expect(websiteMismatch(["Chez Example"], mismatch.title, mismatch.text)).toBe(true);
    const home = cleanHtml(fixture("chez-home.html").toString(), `${H}/`);
    expect(websiteMismatch(["Chez Example"], home.title, home.text)).toBe(false);
    expect(websiteMismatch(["Thai Kitchen"], mismatch.title, mismatch.text)).toBe(false); // no distinctive token
    expect(websiteMismatch(["Berkeley Bowl"], mismatch.title, mismatch.text, ["Berkeley"])).toBe(true);
  });

  it("doesn't flag accents, near spellings or pages too short to judge", () => {
    const body = "Fresh pastries, espresso and sandwiches made daily in our kitchen. ".repeat(6);
    expect(websiteMismatch(["Gregoire"], "Location Selector | Grégoire", body)).toBe(false);
    expect(websiteMismatch(["Grégoire"], "Location Selector | Gregoire", body)).toBe(false);
    expect(websiteMismatch(["Quargo Coffee"], "Qargo Coffee | Italy's Finest", body)).toBe(false);
    expect(websiteMismatch(["Camille"], "", "")).toBe(false);
    expect(websiteMismatch(["Camille"], "", body)).toBe(true);
    expect(withinOneEdit("quargo", "qargo")).toBe(true);
    expect(withinOneEdit("camille", "camilla")).toBe(true);
    expect(withinOneEdit("camille", "canilla")).toBe(false);
  });

  it("recognizes a menu by its prices", () => {
    expect(looksLikeMenu(cleanHtml(fixture("chez-menu.html").toString(), H).text)).toBe(true);
    expect(looksLikeMenu(cleanHtml(fixture("chez-gf.html").toString(), H).text)).toBe(false);
  });
});

describe("menu discovery", () => {
  it("ranks allergen > menu > PDF and keeps catering aside", () => {
    expect(classifyLink(`${H}/gluten-free`, "GF", `${H}/`, 1)?.priority).toBe(PRIORITY.allergen);
    expect(classifyLink(`${H}/dinner`, "", `${H}/`, 1)).toMatchObject({ role: "menu", priority: PRIORITY.menu });
    expect(classifyLink(`${H}/files/menu.pdf`, "", `${H}/`, 1)?.priority).toBe(PRIORITY.pdf);
    expect(classifyLink(`${H}/catering`, "", `${H}/`, 1)?.role).toBe("catering");
  });

  it("stays on the site or known menu hosts", () => {
    expect(classifyLink("https://www.instagram.com/chezexample/", "menu", `${H}/`, 1)).toBeNull();
    expect(classifyLink("https://other.example/menu", "menu", `${H}/`, 1)).toBeNull();
    expect(classifyLink("https://places.singleplatform.com/chez/menu", "", `${H}/`, 1)?.role).toBe("menu");
    expect(classifyLink(`${H}/about`, "About us", `${H}/`, 1)).toBeNull();
  });
});

describe("Fetcher", () => {
  it("re-checks robots.txt after a cross-host redirect", async () => {
    const { fetchImpl, log } = fakeWeb({
      "https://a.example/menu": { status: 301, headers: { location: "https://b.example/drafts/x" } },
      "https://b.example/robots.txt": { file: "robots.txt" },
    });
    const o = await fetcherFor(fetchImpl).get("https://a.example/menu");
    expect(o.kind).toBe("robots_disallowed");
    expect(log).toEqual(["https://a.example/robots.txt", "https://a.example/menu", "https://b.example/robots.txt"]);
  });

  it("maps certificate failures to tls_error", async () => {
    const err = Object.assign(new TypeError("fetch failed"), { cause: { code: "CERT_HAS_EXPIRED" } });
    const { fetchImpl } = fakeWeb({ "https://tls.example/": { throws: err } });
    expect((await fetcherFor(fetchImpl).get("https://tls.example/")).kind).toBe("tls_error");
  });

  it("detects bot challenges and doesn't retry them for 14 days", async () => {
    const cache = tmpCache();
    const routes = { "https://cf.example/": { status: 403, headers: { ...HTML, "cf-mitigated": "challenge" }, file: "cloudflare.html" } };
    const first = fakeWeb(routes);
    expect((await fetcherFor(first.fetchImpl, cache).get("https://cf.example/")).kind).toBe("blocked");
    const second = fakeWeb(routes);
    expect((await fetcherFor(second.fetchImpl, cache).get("https://cf.example/")).kind).toBe("blocked");
    expect(second.log.filter((u) => !u.endsWith("robots.txt"))).toEqual([]);
  });

  it("sends a conditional GET on the next run and uses the cached body on 304", async () => {
    const cache = tmpCache();
    const routes = { [`${H}/`]: chezRoutes[`${H}/`] };
    const first = fetcherFor(fakeWeb(routes).fetchImpl, cache);
    const a = await first.get(`${H}/`);
    expect(a).toMatchObject({ kind: "ok", cache: "network" });
    const second = fetcherFor(fakeWeb(routes).fetchImpl, cache);
    const b = await second.get(`${H}/`);
    expect(b).toMatchObject({ kind: "ok", cache: "304" });
    expect(second.stats.notModified).toBe(1);
    expect(b.kind === "ok" && b.body.equals(fixture("chez-home.html"))).toBe(true);
  });

  it("waits CRAWL_DELAY_MS between requests to the same host", async () => {
    let now = 0;
    const sleeps: number[] = [];
    const { fetchImpl } = fakeWeb({ "https://d.example/a": { body: "a" }, "https://d.example/b": { body: "b" } });
    const f = new Fetcher({
      userAgent: UA,
      cacheDir: tmpCache(),
      delayMs: 1500,
      fetchImpl,
      clock: () => now,
      sleep: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
    });
    await f.get("https://d.example/a");
    await f.get("https://d.example/b");
    expect(sleeps).toEqual([1500, 1500]); // robots.txt → /a → /b
  });

  it("refuses bodies over the size limit", async () => {
    const { fetchImpl } = fakeWeb({ "https://big.example/": { body: "x".repeat(2000), headers: HTML } });
    expect((await fetcherFor(fetchImpl).get("https://big.example/", 1000)).kind).toBe("error");
  });
});

describe("crawlSite", () => {
  it("finds the menu, allergen page, PDF and a level-2 link; skips catering and social links", async () => {
    const { fetchImpl, log } = fakeWeb(chezRoutes);
    const r = await crawlSite(chezJob, { fetcher: fetcherFor(fetchImpl), render: null });
    expect(r.status).toBe("ok");
    const byUrl = Object.fromEntries(r.docs.map((d) => [d.url, [d.role, d.kind]]));
    expect(byUrl).toEqual({
      [`${H}/`]: ["about", "html"],
      [`${H}/gluten-free`]: ["allergen", "html"],
      [`${H}/menu`]: ["menu", "html"],
      [`${H}/files/menu.pdf`]: ["menu", "pdf_text"],
      [`${H}/menu/lunch`]: ["menu", "html"],
    });
    expect(log.some((u) => u.includes("instagram") || u.includes("catering"))).toBe(false);
    const pdf = r.docs.find((d) => d.kind === "pdf_text")!;
    expect(pdf.text).toContain("Mushroom risotto (GF) 22.00");
  });

  it("uses catering only when there is nothing else", async () => {
    const { fetchImpl } = fakeWeb({
      "https://c.example/": { body: `<title>Chez Example</title><p>${"Welcome to Chez Example. ".repeat(20)}</p><a href="/catering">Catering</a>`, headers: HTML },
      "https://c.example/catering": chezRoutes[`${H}/catering`],
    });
    const r = await crawlSite({ ...chezJob, homepage: "https://c.example/" }, { fetcher: fetcherFor(fetchImpl), render: null });
    expect(r.docs.map((d) => d.role)).toEqual(["about", "catering"]);
  });

  it("stores nothing for a website that belongs to someone else", async () => {
    const { fetchImpl } = fakeWeb({ "https://garden.example/": { file: "mismatch.html", headers: HTML } });
    const r = await crawlSite({ ...chezJob, homepage: "https://garden.example/" }, { fetcher: fetcherFor(fetchImpl), render: null });
    expect(r).toMatchObject({ status: "website_mismatch", docs: [] });
  });

  it("renders JS-only sites with Playwright, or reports js_required without it", async () => {
    const routes = { "https://order.example/": { file: "js-shell.html", headers: HTML } };
    const job = { ...chezJob, homepage: "https://order.example/" };
    const without = await crawlSite(job, { fetcher: fetcherFor(fakeWeb(routes).fetchImpl), render: null });
    expect(without).toMatchObject({ status: "js_required", docs: [] });

    const menuText = "Chez Example online ordering\nGF Salmon $28.00\nFries $6.00\nSalad $9.00\nSoup $8.00\nTart $10.00";
    const render = async (url: string) => ({ url, html: `<title>Chez Example</title><p>${menuText}</p>`, text: menuText });
    const withPw = await crawlSite(job, { fetcher: fetcherFor(fakeWeb(routes).fetchImpl), render });
    expect(withPw.status).toBe("rendered_ok");
    expect(withPw.docs[0]).toMatchObject({ kind: "rendered_html", role: "menu" });
  });

  it("marks a scanned-PDF-only menu for vision extraction", async () => {
    const { fetchImpl } = fakeWeb({
      "https://s.example/": { body: `<title>Chez Example</title><p>${"Chez Example, Berkeley. ".repeat(20)}</p><a href="/menu.pdf">Menu</a>`, headers: HTML },
      "https://s.example/menu.pdf": { file: "scanned-menu.pdf", headers: PDF },
    });
    const r = await crawlSite({ ...chezJob, homepage: "https://s.example/" }, { fetcher: fetcherFor(fetchImpl), render: null });
    expect(r.status).toBe("pdf_scanned");
    expect(r.docs.find((d) => d.kind === "pdf_vision")).toMatchObject({ role: "menu", text: "" });
  });

  it("reports a bot challenge as blocked", async () => {
    const { fetchImpl } = fakeWeb({ "https://cf.example/": { status: 503, headers: { "cf-mitigated": "challenge" }, file: "cloudflare.html" } });
    const r = await crawlSite({ ...chezJob, homepage: "https://cf.example/" }, { fetcher: fetcherFor(fetchImpl), render: null });
    expect(r.status).toBe("blocked");
  });
});

describe("runCrawl", () => {
  const berkeley = getRegion("berkeley-ca");
  const now = "2026-12-02T00:00:00Z";

  async function seed(): Promise<Db> {
    const db = (await openDb(":memory:")).db;
    await migrate(db, { migrationsFolder: "./drizzle" });
    const base = { regionSlug: "berkeley-ca", lat: 37.87, lng: -122.27, status: "active", ingestedAt: now, updatedAt: now };
    await db.insert(restaurants).values([
      { ...base, osmType: "node", osmId: 1, slug: "chez-1", name: "Chez Example", amenity: "restaurant", website: `${H}/`, siteKey: "chezexample.com" },
      { ...base, osmType: "node", osmId: 2, slug: "chez-2", name: "Chez Example", amenity: "restaurant", website: `${H}/locations/2`, siteKey: "chezexample.com" },
      { ...base, osmType: "node", osmId: 3, slug: "insta", name: "Insta Cafe", amenity: "cafe", website: "https://www.instagram.com/instacafe/", siteKey: "instagram.com/instacafe" },
      { ...base, osmType: "node", osmId: 4, slug: "garden", name: "Totoro Ramen", amenity: "restaurant", website: "https://garden.example/", siteKey: "garden.example" },
      { ...base, osmType: "node", osmId: 5, slug: "nosite", name: "No Site Deli", amenity: "restaurant" },
      { ...base, osmType: "node", osmId: 6, slug: "pub", name: "The Pub", amenity: "pub", website: "https://pub.example/", siteKey: "pub.example" },
    ]);
    return db;
  }

  it("records every place, shares chain docs, never fetches social links, and hits the cache on re-run", async () => {
    const db = await seed();
    const cacheDir = tmpCache();
    const routes = { ...chezRoutes, "https://garden.example/": { file: "mismatch.html", headers: HTML } };
    const web = fakeWeb(routes);
    const opts = { userAgent: UA, max: 60, delayMs: 0, cacheDir, render: null, log: () => {} };

    const first = await runCrawl(db, berkeley, { ...opts, fetchImpl: web.fetchImpl });
    expect(first.histogram).toEqual({ ok: 2, social_or_aggregator: 1, website_mismatch: 1, no_website: 1 });
    expect(web.log.some((u) => u.includes("instagram") || u.includes("pub.example"))).toBe(false);

    const docs = await db.select().from(evidenceDocs).where(eq(evidenceDocs.siteKey, "chezexample.com"));
    expect(docs).toHaveLength(5);
    const links = await db.select().from(restaurantDocs);
    expect(links).toHaveLength(10);
    expect(new Set(links.map((l) => l.scope))).toEqual(new Set(["brand"]));
    expect(await db.select().from(evidenceDocs).where(eq(evidenceDocs.siteKey, "garden.example"))).toHaveLength(0);

    const again = fakeWeb(routes);
    const second = await runCrawl(db, berkeley, { ...opts, fetchImpl: again.fetchImpl });
    expect(second.stats.notModified).toBeGreaterThan(0);
    const current = await db
      .select()
      .from(evidenceDocs)
      .where(and(eq(evidenceDocs.siteKey, "chezexample.com"), eq(evidenceDocs.isCurrent, true)));
    expect(current).toHaveLength(5);
    expect(await db.select().from(crawlAttempts)).toHaveLength(10);
  });
});
