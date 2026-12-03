# Decisions

Choices not covered by CLAUDE.md, or changes to it. Newest first.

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
