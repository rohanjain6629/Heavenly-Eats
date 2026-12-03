# Decisions

Choices not covered by CLAUDE.md, or changes to it. Newest first.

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
