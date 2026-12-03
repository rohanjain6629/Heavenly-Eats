import type { NextConfig } from "next";

// Cache Components is off so data routes can use `dynamic = "force-dynamic"` as CLAUDE.md §1 requires.
// See DECISIONS.md (2026-12-02).
const nextConfig: NextConfig = {
  serverExternalPackages: ["@libsql/client", "libsql"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
