// Regions the pipeline can ingest (CLAUDE.md §4.1). Bboxes are approximate.
export interface Region {
  slug: string;
  name: string; // city name, also the fallback for restaurants.city
  state: string;
  bbox: { s: number; w: number; n: number; e: number };
  tz: string;
}

export const REGIONS: Record<string, Region> = {
  "berkeley-ca": {
    slug: "berkeley-ca",
    name: "Berkeley",
    state: "CA",
    bbox: { s: 37.845, w: -122.325, n: 37.905, e: -122.235 },
    tz: "America/Los_Angeles",
  },
  "naperville-il": {
    slug: "naperville-il",
    name: "Naperville",
    state: "IL",
    bbox: { s: 41.7, w: -88.25, n: 41.82, e: -88.08 },
    tz: "America/Chicago",
  },
};

export function getRegion(slug: string): Region {
  const region = REGIONS[slug];
  if (!region) throw new Error(`Unknown region "${slug}". Known: ${Object.keys(REGIONS).join(", ")}`);
  return region;
}

// YYYY-MM-DD in the region's time zone.
export function localDate(tz: string, at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

// Shown by default; bars, pubs and ice-cream shops are stored but filtered out (§4.1).
export const FOOD_AMENITIES = ["restaurant", "fast_food", "cafe", "bakery"] as const;
