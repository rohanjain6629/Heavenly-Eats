// Overpass query + parsing (CLAUDE.md §4.1). Pure; the network part lives in overpass.ts.
import type { Region } from "@/lib/regions";
import { normalizeWebsite } from "./site";

export function overpassQuery(region: Region): string {
  const { s, w, n, e } = region.bbox;
  const b = `${s},${w},${n},${e}`;
  return `[out:json][timeout:120];(nwr[amenity~"^(restaurant|cafe|fast_food|ice_cream|pub|bar)$"][name](${b});nwr[shop=bakery][name](${b}););out center tags;`;
}

export interface OverpassElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export interface OverpassResponse {
  elements: OverpassElement[];
  remark?: string;
}

export type OsmGf = "only" | "yes" | "limited" | "no";

export interface OsmPlace {
  osmType: OverpassElement["type"];
  osmId: number;
  name: string;
  lat: number;
  lng: number;
  amenity: string;
  cuisine: string | null;
  address: string | null;
  city: string;
  website: string | null;
  websiteMenu: string | null;
  brandWikidata: string | null;
  phone: string | null;
  openingHours: string | null;
  osmGf: OsmGf | null;
  closed: boolean;
}

const OSM_GF = new Set<string>(["only", "yes", "limited", "no"]);

export function parsePlace(el: OverpassElement, region: Region): OsmPlace | null {
  const t = el.tags ?? {};
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  const name = t.name?.trim();
  const amenity = t.amenity ?? (t.shop === "bakery" ? "bakery" : undefined);
  if (lat === undefined || lng === undefined || !name || !amenity) return null;

  const street = [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" ");
  const gf = t["diet:gluten_free"]?.toLowerCase();
  return {
    osmType: el.type,
    osmId: el.id,
    name,
    lat,
    lng,
    amenity,
    cuisine: t.cuisine ?? null,
    address: street || null,
    city: t["addr:city"] ?? region.name,
    website: normalizeWebsite(t.website ?? t["contact:website"] ?? t.url),
    websiteMenu: normalizeWebsite(t["website:menu"]),
    brandWikidata: t["brand:wikidata"] ?? null,
    phone: t.phone ?? t["contact:phone"] ?? null,
    openingHours: t.opening_hours ?? null,
    osmGf: gf && OSM_GF.has(gf) ? (gf as OsmGf) : null,
    closed: Object.keys(t).some((k) => k.startsWith("disused:")),
  };
}

export function parseOverpass(res: OverpassResponse, region: Region): OsmPlace[] {
  const seen = new Set<string>();
  const out: OsmPlace[] = [];
  for (const el of res.elements) {
    const key = `${el.type}/${el.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const place = parsePlace(el, region);
    if (place) out.push(place);
  }
  return out;
}
