import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, schema, type Db } from "./index";

// In-memory DB only: no test touches data/app.db or the network.
let db: Db;
let close: () => void;

beforeAll(async () => {
  const opened = await openDb(":memory:");
  db = opened.db;
  close = () => opened.client.close();
  await migrate(db, { migrationsFolder: "./drizzle" });
});

afterAll(() => close());

const now = "2026-12-02T00:00:00Z";

describe("db", () => {
  it("applies migrations and round-trips a restaurant", async () => {
    await db.insert(schema.restaurants).values({
      osmType: "node",
      osmId: 1,
      slug: "test-cafe-berkeley",
      name: "Test Cafe",
      lat: 37.87,
      lng: -122.27,
      regionSlug: "berkeley-ca",
      ingestedAt: now,
      updatedAt: now,
    });
    const rows = await db.select().from(schema.restaurants);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("active");
  });

  it("enforces the unique (osm_type, osm_id) pair", async () => {
    await expect(
      db.insert(schema.restaurants).values({
        osmType: "node",
        osmId: 1,
        slug: "test-cafe-berkeley-2",
        name: "Test Cafe",
        lat: 37.87,
        lng: -122.27,
        regionSlug: "berkeley-ca",
        ingestedAt: now,
        updatedAt: now,
      }),
    ).rejects.toThrow();
  });

  it("enforces foreign keys", async () => {
    await expect(
      db.insert(schema.crawlAttempts).values({ restaurantId: 9999, runId: "r1", status: "ok", at: now }),
    ).rejects.toThrow();
  });
});
