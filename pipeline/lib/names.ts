// Name normalization, similarity, distance and slugs for ingest and matching.

// Generic words that differ between sources ("Chez Panisse" vs "Chez Panisse Restaurant").
const GENERIC_WORDS = new Set(["the", "a", "and", "restaurant", "restaurants", "cafe", "llc", "inc", "co"]);

function fold(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function normalizeName(name: string): string {
  const folded = fold(name);
  const kept = folded.split(" ").filter((w) => w && !GENERIC_WORDS.has(w));
  return kept.length ? kept.join(" ") : folded;
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

// Sørensen–Dice on character bigrams of the normalized names (spaces removed). 1 = identical.
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeName(a).replace(/ /g, "");
  const y = normalizeName(b).replace(/ /g, "");
  if (x === y) return 1;
  if (x.length < 2 || y.length < 2) return 0;
  const bx = bigrams(x);
  const by = bigrams(y);
  let inter = 0;
  for (const [g, n] of bx) inter += Math.min(n, by.get(g) ?? 0);
  return (2 * inter) / (x.length - 1 + (y.length - 1));
}

export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371008.8;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function slugify(s: string): string {
  return fold(s).replace(/ /g, "-").slice(0, 80).replace(/-+$/, "");
}

// `name-city`, then `-2`, `-3`… on collision. `taken` is updated so a batch stays unique.
export function uniqueSlug(name: string, city: string, taken: Set<string>): string {
  const base = slugify(`${name} ${city}`) || "place";
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  taken.add(slug);
  return slug;
}
