# Decisions

Choices not covered by CLAUDE.md, or changes to it. Newest first.

## 2026-12-12 · "Not yet rated" for no-evidence places

Rohan: places with no evidence show **"Not yet rated"** and a grey "est. N" instead of a caution label (replaces the
§6.5 label + "Unverified" badge rule; the stored label is unchanged). Home page counts list them separately. The
full Berkeley crawl was resumed (free; no API calls). A plain-English explainer of the formula, the 80+ analysis
and a draft of new caution tiers (Least / Less / Caution / Extra / High / Extreme / Not yet rated) is in Rohan's
"How the Open GF Score is calculated" doc; tier names and cut-offs await his decision.

## 2026-12-11 · Founder answers to the M5 questions

- **`gf_options = few` is worth 9, not 8** (Rohan). Fixes the monotonicity conflict: a Mexican place with `few` alone
  now goes 55 → 58 instead of 54. `few` is back in the monotonicity test for every cuisine. Side effect: the `jin-28`
  golden goes 56 → 58 (still 51–64, High caution); the spec table is updated.
- **Map default is 65+ for now** (was 80). No Berkeley place scores 80+ yet (top: Cha Ya, 79), so the 80+ map was empty.
- **No-evidence places keep the spec's display:** score + label + grey "Unverified: cuisine estimate only" badge.
- **Validation failure, Zachary's:** `separate_grill = no` was extracted from "Prep and cooking surfaces are not
  dairy-free or meat-free", which names no grill and is about dairy and meat. Two fixes:
  - Prompt **`extract.v4`**: a grill fact's quote must name a grill, griddle, flattop or pan; general surface/equipment
    warnings go to `cross_contact` / `separate_prep_area` instead.
  - Code check `offTopic()` (`lib/text/negation.ts`): a `separate_grill` fact (any value) with no verified span naming a
    grill term is downgraded to unknown and flagged `off_topic_quote`. The Zachary's quote is a regression test.
  - Live data still holds the v3 extraction until Berkeley is re-extracted with v4 (asked Rohan first: dry-run upper
    estimate $0.94; the last full run actually cost $0.12).
- **Idea, not implemented (Rohan):** most places may read lower than they should, since a 0 should mean "never eat
  here". Consider re-orienting the scale (e.g. 0–10, or re-anchoring what the bottom means). Revisit before launch;
  it would be a `formula_version` bump with new golden values.
- **Still open:** how to get info on places with no website (Rohan deciding; see OPEN ISSUES).

## 2026-12-04 · M5 risk model (formula v1, spec v4)

Spec v4 (`CLAUDE(formualspecs).md`, from Rohan's interview) replaced CLAUDE.md on 2026-12-03: §6 is FINAL and the
milestones renumber (M5 = risk model, M6 = UI). All §6.8 golden tests pass at the spec's hand-computed values
(mariposa 92, chipotle 81, five-tacos 71, mia-francesca 67, jin-28 56, kung-fu-malatang 40, kimchi-garden 40), with the
rank order and the dish-tier cases.

**Founder decisions added to the spec (Rohan, 2026-12-03):** explicit in-house dough/bread → −3 before the gates
(`minus_3_in_house_dough`); map shows 80+ by default (kept as written); restaurant pages link the restaurant's own site
and a Find Me Gluten Free *search* (FMGF itself is never fetched, so its exact page URL isn't looked up).

**Open, asked Rohan:** the monotonicity rule ("adding `partial`, `few` or better never drops a place below its
no-evidence score") fails for Mexican places with `gf_options = few` alone: 8/15 = 53 < the Mexican prior of 55, so the
score goes 55 → 54. Fixing it needs a constant change (e.g. `few` = 9), so it is left as written and pinned by a test
named KNOWN CONFLICT. Every other cuisine/fact combination passes.

Interpretations of the spec (no new numbers):
- **The 79 cap skips dedicated GF places.** §6.4 lists it after the dedicated floor; applied literally, a 100% GF kitchen
  with no item labels would go 92 → 79. A dedicated kitchen doesn't need item labels, so the cap applies only to
  non-dedicated places.
- **Gates are recorded in `caps_applied` only when they change the score** ("explains every capped score").
- **The dedicated-GF floor needs document evidence with w ≥ 0.8** after the chain-wide multiplier (a chain-wide quote,
  0.81, qualifies; an OSM `only` tag, 0.5, doesn't).
- **A fact's w·r is its best single piece of evidence.** Recency uses age = today − `observed_at` in years of 365.25 days.
- **Cuisine priors:** OSM `cuisine` can hold several values (`pizza;italian`); a rule matches if any value is in its
  list, rules checked in the spec's order. `fast_food` is matched on the amenity.
- **Coverage counts known facts after the OSM fallback**, with `certification = none_found` treated as unknown
  everywhere. Facts without points (`dedicated_gf`, `flour_heavy_kitchen`) still count toward coverage.
- **Hidden-gluten priors** match dish names (and the `stir_fried` method for soy sauce). "Seared" only counts for fish.
  Imitation crab also matches its usual menu names (krab, surimi, crab stick).
- **`ask_about`** lists the question for every pathway on the dish that isn't mitigated or eliminated, plus the
  hidden-gluten notes. "Questions to ask your server" is the union over GF-marked and on-request dishes.
- **Prompt `extract.v3`**, not v2 as the spec names it: our v2 already existed (the dough rule) without `separate_grill`.
  v3 adds `separate_grill`, counts allergen charts and full ingredient lists as `clear_marks`, and says a warning that
  food is exposed to gluten is not a cross-contact practice (the Zachary's misread).
- **`scores` gets `tags_json` and `caps_json`** (migration `0003`), and `profile` is now `strict`. Old pending rows stay
  in the table; `current_score_ids` points at the new ones.
- **Live run (Berkeley, `extract.v3`, 82 restaurants, $0.12, 0 quote failures):** evidence 16 · thin 31 · no_evidence
  719. Labels: Extra caution 3 · High caution 64 · Not recommended 699. Top score is 79 (Cha Ya), so **the map's 80+
  default shows nothing in Berkeley today.** Coverage dropped from the pending stub's 42/41 because v4 counts known facts
  (a place read with 0 facts is now no_evidence). v3 asserts "no GF labeling" less often (scored 0 anyway), but
  `gf_labeling` flipped clear_marks → partial at Zachary's, Mẹ Và Con and Tigerlily, which triggers the 79 cap: the
  model wavers between the two on the same page. For the spot check.
- **No-evidence display follows §6.5 for now:** score, label and a gray "Unverified: cuisine estimate only" badge. The
  mockup shows the alternative (gray "est." with no label) for Rohan to choose.

## 2026-12-03 · M5 UI on pending scores (now M6 groundwork)

All §8 pages and §7 routes run on real Berkeley data: 766 active places, 11 with evidence, 9 thin, 746 with none
(only 19 restaurants extracted so far). All 32 displayed facts have a matched span and a link; no score, label or
points value is non-null anywhere.

- **`scores` gets `coverage` and `pathways_json` columns** (migration `0002`). §3 had nowhere to store the coverage
  state that drives the pending UI, or the restaurant-level pathways the page shows.
- **OSM `diet:gluten_free` fallback mapping** (draft, review with §6.3): `only` → `dedicated_gf = yes`; `yes` →
  `gf_options = some`; `limited` → `few`; `no` → `none`. Evidence is `kind: "osm_tag"` with the OSM link, dated by
  `last_seen_at`.
- **`gf_options = none` cites the menu pages** as `absence` evidence ("no dishes marked gluten-free…"), so every
  displayed fact links somewhere. `pipeline:extract --cached-only` re-applies post-processing to the cached model
  outputs without calling the API; used once to update the 19 existing extractions ($0).
- **Lists filter and sort in memory** (≈800 rows per region): simpler than SQL over JSON columns, fast enough here.
  Revisit for large regions.
- **Map:** MapLibre 6 loads its web worker from a URL next to its own module, which the bundler doesn't preserve.
  `scripts/copy-map-worker.mjs` (postinstall/predev/prebuild) copies it to `public/maplibre/` (gitignored, not
  linted) and the map calls `setWorkerUrl`. Cluster counts use the style's own "Noto Sans Regular" (OpenFreeMap has
  no Open Sans). OpenFreeMap positron style verified 2026-12-03. The map clamps its request box to the API's 0.5° limit.
- **"Restaurant owner? Tell us"** is a `mailto:` with only a subject (no address yet), per §8's "placeholder".
- **Pages:** dates are shown as "checked Dec 2026" in the region's time zone; facts not mentioned are listed in one
  dated line ("Not mentioned on their website (checked Dec 2026): …"), never as negative labels (§6.2.6).

**Noticed for the spot check (not changed):** Zachary's `cross_contact = explicit_protocol` is based on "Prep and
cooking surfaces are not dairy-free or meat-free" and "exposure to wheat flour". Those are warnings, not practices, so
it should be `acknowledged`. That also makes "shared prep surfaces" show as "sources disagree" on its page. The
negation check doesn't catch it because neither quote contains a cross-contact key term.

## 2026-12-03 · M4 extract

First live runs (Berkeley, Claude Haiku 5.5): 9 restaurants extracted from 10 API calls (2 Zachary's locations share
one call; 2 calls returned malformed output and succeeded on a later run), **about $0.02 in total**. 47 dishes stored.
No dish quote failed verification; 1 fact quote did. A run with `strict: true` failed with a 400 before any tokens were
billed. A dry run over all 54 crawled restaurants estimates ~$0.57 (output tokens estimated high).

- **Spend controls (Rohan asked for these).** `03-extract` is a dry run unless `--go` is passed: it prints the
  restaurants, estimated tokens and estimated cost, and calls nothing. `--max` defaults to 5 and `--budget` to $1; a
  call is skipped if its estimate would push spend past the budget. A model with no entry in `pipeline/pricing.ts`
  can't be used for paid calls at all.
- **`pipeline/pricing.ts` has real prices**, not TODOs: Haiku 5.5 is $0.10 / $0.50 per million input / output tokens
  (prompts ≤100K tokens; $0.50 / $2.50 above), from Anthropic's published pricing as of 2026-12-02. The spec said to
  leave TODOs so nothing is invented; these are published figures, and the budget cap needs them.
- **No `temperature: 0`.** Haiku 5.5 rejects any non-default `temperature`/`top_p` with a 400. The forced tool call
  plus the enum schema keeps output constrained instead. A forced `tool_choice` is allowed on Haiku 5.5 and skips
  thinking, which also keeps output tokens low.
- **No `strict: true` on the tool.** The API rejected the schema as "compiled grammar too large". Instead, zod
  decodes `facts`/`dishes`/`transcriptions` if they arrive as a JSON string (seen live), the retry message says to
  send objects, and invalid outputs are saved to `data/cache/llm/invalid/` for inspection. A restaurant that fails gets
  an `extraction_errors` row and is retried on the next run.
- **Chains share one call.** Restaurants whose current docs have the same `input_hash` are extracted once; the
  output is post-processed per restaurant (dish keys include the restaurant id). Raw outputs are cached in
  `data/cache/llm/<sha256(input_hash + extractor_hash)>.json`, so re-runs and crashes never pay twice.
- **Doc order:** allergen pages, then any doc mentioning gluten/GF/celiac, then menu, about, other, catering.
  Labels `d1…` are assigned once per restaurant, so a `max_tokens` split keeps the same ids. Tokens are estimated as
  chars ÷ 3.5 (estimates only; actual usage comes from the API).
- **Vision docs:** scanned PDFs over 10 pages and images over 5 MB are skipped (input marked truncated). The model
  returns a `transcriptions` entry per file; it's stored as the doc's `text` (the hash stays the hash of the bytes),
  and quotes from it are `quote_match: "vision"`.
- **Post-processing choices:** `dedicated_gf = yes` must be quoted from a menu, about or allergen page; absence is
  only accepted for `gf_labeling = none` / `dedicated_fryer = no_fryer` with `menu_complete`; `short_summary` is
  blanked whenever any fact the model reported was downgraded, since it might restate the dropped claim; every fact
  gets `truncated_input` when docs were dropped. `gf_options` evidence is the first few counted dishes' quotes.
- **Spans end at the last word** ("…gluten-free fries", no full stop): `verifyQuote` cuts spans on canonical token
  boundaries. Fine for display.
- **`spotcheck.md` is gitignored** (it holds quoted restaurant text). Chain locations with the same extraction are
  shown once.

**`flour_heavy_kitchen` tightened (Rohan, 2026-12-03) → prompt `extract.v2`.** v1 returned `yes` for 4 of 5
spot-checked places on weak evidence (a bánh mì on the menu, "Homemade Curry Croquettes", "Freshly baked daily" at
Sweetgreen). Now `yes` needs an explicit statement that dough, bread, pasta or pastry is made on site; serving bread
or words like "homemade"/"fresh" aren't enough. Re-run: 1 `yes` in 17 restaurants (Sconehenge, "The wholesale bakery
bakes fresh daily"). CLAUDE.md still names `extract.v1.md`; the file was renamed to `extract.v2.md` per §5.1's "bump
prompt_version".

**Scoring input from Rohan, for §6.3 (2026-12-03, not implemented while §6 is on hold):** an explicit in-house
bread/dough statement (`flour_heavy_kitchen = yes`) should **lower the score slightly** for airborne-flour
cross-contact risk. Today it already marks the `airborne_flour` pathway as confirmed (structure only, no points).

**Malformed output, salvaged in code.** Haiku 5.5 sometimes serializes the rest of the tool input into the `facts`
string (`'{…}, "dishes": […], "transcriptions": []'`). `salvageFactsString` re-wraps it as `{"facts": …}`; both saved
failures recovered fully. 2 of 9 calls hit this on the v2 re-run before the fix.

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
