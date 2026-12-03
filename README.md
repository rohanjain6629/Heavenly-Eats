# Open GF Score

An open-source gluten-free risk guide for restaurants: dish-level risk by contamination pathway, plus a
restaurant summary where every claim links to verified evidence. Prototype; see `CLAUDE.md` for the spec.

## Quickstart

```bash
pnpm install
cp .env.example .env.local
pnpm db:migrate        # creates data/app.db
pnpm test
pnpm dev               # http://localhost:3000
```

## Scripts

| Script | What it does |
| --- | --- |
| `pnpm dev` | Next.js dev server |
| `pnpm test` | Vitest (offline; no network or API calls) |
| `pnpm db:generate` | Write a new SQL migration from `lib/db/schema.ts` |
| `pnpm db:migrate` | Apply migrations to `DATABASE_URL` |
| `pnpm lint` | ESLint |

## Licenses

Code: MIT. Restaurant data derived from OpenStreetMap is © OpenStreetMap contributors, ODbL. Website gap-fill
uses Overture Maps Places (© Overture Maps Foundation).
