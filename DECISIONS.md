# Decisions

Choices not covered by CLAUDE.md, or changes to it. Newest first.

## 2026-12-02 · M3 crawl

Live runs (Berkeley, `--max 60`, 50 sites, ~4 min). Second run: 65 responses were 304 Not Modified.
Histogram by restaurant (sites shared by chains count once per location): rendered_ok 23 · ok 22 ·
social_or_aggregator 8 · no_menu_found 6 · http_error 6 · blocked 4 · image_menu 3 · website_mismatch 1 ·
no_website 123. Of 83 menu/allergen docs, 14 mention gluten or GF at all, in line with §0.

- **Website sanity check, tuned on the first live run** (3 of 4 flags were wrong): accents are folded on both
  sides ("Grégoire"), a name word ≥5 letters also matches a page word one edit away ("Quargo" in OSM vs "Qargo"
  on the café's site), and pages under 300 chars are never judged. The remaining flag, camilleberkeley.com, is
  correct: the domain expired and shows a Namecheap parking page.

- **Only food venues are crawled** (restaurant, fast_food, cafe, bakery), the same set the list shows by default.
  Bars, pubs and ice-cream shops stay in the DB uncrawled. Places without a website get a `no_website` row and
  don't count toward `MAX_RESTAURANTS`.
- **Node's built-in `fetch`** (undici under the hood) with `redirect: "manual"`, so robots.txt is re-checked on
  every hop, not just cross-host ones. No separate `undici` dependency.
- **Short pages without Playwright.** §4.2 sends pages under 300 chars to Playwright. When Playwright is off, the
  crawler still uses the static text and links (small homepages and catering pages are common) and reports
  `js_required` only if that yields nothing. With Playwright on, the spec rule applies as written.
- **The website sanity check runs after rendering**, not before: an unrendered JS shell has no text, so it
  would always look like a mismatch. City names (the region's) don't count as distinctive name words.
- **JS platform fingerprints are matched as hostnames** (`olo.com`, `toasttab.com`…) in the URL and page source.
  The spec's bare `olo` would match "color" and "solo".
- **A homepage with ≥5 prices counts as a menu** (`doc_role = menu`). Single-page sites and ordering platforms
  put the whole menu on the homepage. Other homepages are stored as `about`.
- **Vision docs are stored with empty text** and `text_sha256` = hash of the raw bytes until M4 transcribes
  them. The bytes stay in `data/cache/http/`, saved under both the requested and the final URL.
- **pdf-parse gets a fresh `Uint8Array`.** pdf.js 1.10 ignores a Buffer's `byteOffset`, and small Node Buffers
  share a memory pool, so passing a Buffer parsed the wrong bytes ("bad XRef entry").
- **Failed crawls keep the last good docs** (blocked, TLS, robots, HTTP errors). A `website_mismatch` marks the
  site's docs not current, since none of it is about this place.
- **Writes are serialized.** Sites crawl four at a time, but libSQL with one connection rejects a second open
  transaction instead of queuing it, so saves run one after another.
- **Playwright sub-requests** (scripts, XHR) aren't checked against robots.txt; only the page URL is. Images,
  fonts and media are blocked during rendering.

## 2026-12-02 · M2 ingest

First live run (Berkeley, Overpass + Overture release 2026-11-18.0): 770 places stored, **699 active food
places** (restaurant 365, cafe 172, fast_food 131, bakery 31), 4 closed. Website coverage **494/699 (71%) →
577/699 (83%)** after the Overture gap-fill (92 of 230 gaps matched). A re-run produced no duplicates.

- **`pnpm run pipeline`, not `pnpm pipeline`.** pnpm 12 ships a built-in `pipeline` command that shadows the script.
- **New column `restaurants.website_menu`.** §4.1 says to read `website:menu` as a menu candidate, but §3 had
  nowhere to store it. Migration `0001`.
- **`site_key` rules.** Registrable domain (via `tldts`) for ordinary sites, so chain locations share a crawl.
  Social/aggregator links keep host + full path (`yelp.com/biz/<name>`), and multi-tenant platforms (Square,
  SinglePlatform, Toast, Wix…) keep host + first path segment, so unrelated businesses never share a key.
- **Name matching** (Overture gap-fill, OSM remaps): normalized = diacritics folded, `&` → and, punctuation dropped,
  generic words dropped (the, restaurant, cafe, llc, inc, co). Similarity = Sørensen–Dice on character bigrams.
- **Remaps** keep the existing row and update its OSM key in place, so every foreign key still points at it, and
  log the change in `osm_remaps`.
- **Overture** coordinates come from `bbox.xmin/ymin` (points), which avoids loading DuckDB's spatial extension.
  The newest release is found by listing the public S3 bucket; `OVERTURE_RELEASE` overrides it. Places marked
  `permanently_closed` are ignored.
- **Website precedence:** an OSM website always wins; an Overture-filled website is kept until OSM has one.

**Open questions for Rohan (real data vs. common sense):**
- ~~Add citysearch/groupon/hub.biz to the skip list?~~ **Done (Rohan, 2026-12-02):** they're directories with
  nothing to extract, so they're now treated like Yelp (`social_or_aggregator`, never fetched).
- **Manual website overrides (Rohan, 2026-12-02):** `pipeline/overrides.ts`, keyed by OSM `type/id`, wins over
  OSM and Overture (`website_source = 'override'`); the Overture gap-fill skips overridden places. First entry
  removes akiphilly.com from Aki's Japanese Restaurant (Berkeley). The correct site is unknown, so it's null.
- ~~Treat `.edu` as multi-tenant?~~ **Done (Rohan, 2026-12-02):** campus eateries are not a chain. `.edu` sites
  are keyed by host + full path (like aggregator links), since several share one folder
  (`dining.berkeley.edu/campus-restaurants/...`). Rohan notes dining.berkeley.edu shows what each dining hall
  serves, with ingredients per item behind a click. M3 should treat those as menu pages (likely JS-rendered).

## 2026-12-02 · M1 interfaces, taxonomy, text utils

- **Taxonomy contents are drafts** (`TAXONOMY_REVIEWED = false`): `CATEGORY_PATHWAYS`, `METHOD_PATHWAYS`,
  `PATHWAY_EFFECTS` and the negation key terms were written from common sense, for review after the interview.
  `cross_contact=explicit_protocol` mitigates `shared_prep_surface_utensils`; `flour_heavy_kitchen=no` mitigates
  `airborne_flour`. These go beyond the spec's examples.
- **`mislabeling` is never added to a dish automatically.** §5.2's union rule doesn't include it, so it only shows
  up at restaurant level. Rohan confirmed (2026-12-02): don't add it to dishes for now; revisit after the interviews.
- **Pathway status rule:** a confirm plus a mitigate/eliminate on the same pathway → `conflicting`; otherwise
  eliminates > mitigates > confirms; nothing → `unknown`. `restaurant_pathways` always lists all 11 pathways.
- **`inherent_gluten`** on a dish is `confirmed` from the dish's own evidence, unless an establishment-wide fact
  (`dedicated_gf=yes`) eliminates it. Tier is `contains_gluten` only while it stays confirmed.
- **Hyphenation is matched both ways.** Joining `-\n` (as §4.4 says) turns "gluten-\nfree" into "glutenfree", which
  would fail a "gluten-free" quote. `verifyQuote` tries the doc with and without the join.
- **Exact matches must fall on word boundaries** (so "ries" doesn't match "Fries").
- **Fuzzy similarity is Sørensen–Dice on token sets**, windows of n−1, n and n+1 tokens, only for quotes of at
  least 4 tokens. Dice puts one substituted word in a 10-word quote at exactly 0.90; Jaccard would put it at 0.82.
- **Canonical text keeps a map back to the original**, so the UI span is cut from the stored doc. NFKC runs per
  grapheme, which matches whole-string NFKC for real text.

## 2026-12-02 · M0 scaffold

- **Cache Components off.** `create-next-app` (Next.js 16.4.6) enables `cacheComponents`, and under it the
  `dynamic = "force-dynamic"` route config that §1 requires has to be removed. It's off in `next.config.ts` so the
  spec's rendering model works as written. Revisit if a later Next.js major drops the old model.
- **System fonts instead of `next/font/google`.** The template's Geist fonts download at build time, which would
  break the offline quickstart (M7).
- **One libSQL connection for local files.** `@libsql/client` 0.18 pools up to 20 connections per file, and
  `busy_timeout` / `foreign_keys` are per-connection pragmas. `openDb` passes `concurrency: 1` for `file:` and
  `:memory:` URLs so every query runs on the connection that received the startup pragmas.
- **Migrations via a tsx script** (`lib/db/migrate.ts`) rather than `drizzle-kit migrate`: it creates `data/`
  first (libSQL won't create a missing parent directory) and goes through the same `openDb` as the app.
  `drizzle-kit generate` still writes the SQL in `drizzle/`.
- **`dishes` unique index is `(dish_key, is_current)`**, as §3 states. Re-extraction updates rows in place by
  `dish_key`, so in practice there is one row per key.
- **pnpm `allowBuilds: esbuild: true`.** pnpm 12 blocks install scripts by default; tsx and Vitest need esbuild's.
