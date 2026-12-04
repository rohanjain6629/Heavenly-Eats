# Open GF Score

An open-source gluten-free risk guide for restaurants: dish-level risk by contamination pathway, plus a
restaurant summary where every claim links to verified evidence. Prototype; see `CLAUDE.md` for the spec.

## Quickstart

```bash
pnpm install
pnpm exec playwright install chromium   # only needed for crawling JS-heavy sites
cp .env.example .env.local
pnpm db:migrate        # creates data/app.db
pnpm test
pnpm dev               # http://localhost:3000
```

## Scripts

| Script | What it does |
| --- | --- |
| `pnpm dev` | Next.js dev server at http://localhost:3000 (pages: `/`, `/r/berkeley-ca`, `/r/berkeley-ca/map`, `/restaurant/<slug>`, `/methodology`) |
| `pnpm test` | Vitest (offline; no network or API calls) |
| `pnpm db:generate` | Write a new SQL migration from `lib/db/schema.ts` |
| `pnpm db:migrate` | Apply migrations to `DATABASE_URL` |
| `pnpm run pipeline --region berkeley-ca` | Run the data pipeline (`run` is required: pnpm 12 has a built-in `pipeline`). Add `--refresh` to ignore today's cache |
| `pnpm run pipeline:osm` / `pipeline:overture` / `pipeline:crawl` | Run one step. Crawl takes `--max N` (default `MAX_RESTAURANTS`) |
| `pnpm run pipeline:extract --max 5` | Dry run: shows how many restaurants would be sent to Claude and the estimated cost, sends nothing |
| `pnpm run pipeline:extract --max 5 --go` | Real extraction. Needs `ANTHROPIC_API_KEY` in `.env.local`; stops before spend would pass `--budget` (default $1). `pnpm run pipeline` takes `--go`, `--extract-max N` and `--budget` too |
| `pnpm run pipeline:extract --cached-only --max 1000` | Re-apply post-processing to saved model outputs. Never calls the API (free) |
| `pnpm run pipeline:score` | Compute formula v1 scores (0–100, caution label, confidence, dish tiers) for every active place; prints coverage and label counts |
| `pnpm spotcheck` | Writes `spotcheck.md` (5 restaurants, every found fact with its quote and link) for a human to tick ✅/❌ |
| `pnpm lint` | ESLint |

## Licenses

Code: MIT. Restaurant data derived from OpenStreetMap is © OpenStreetMap contributors, ODbL. Website gap-fill
uses Overture Maps Places (© Overture Maps Foundation).
