// zod schemas for query params (§7). Invalid input becomes a 400, never a thrown error.
import { z } from "zod";
import { REGIONS } from "@/lib/regions";

export const RegionSlug = z.string().refine((s) => s in REGIONS, { message: "unknown region" });
export const ProfileParam = z.enum(["celiac", "sensitive", "preference"]).default("celiac");
export const CoverageParam = z.enum(["evidence", "thin", "no_evidence"]);

export const ListParams = z.object({
  region: RegionSlug,
  q: z.string().max(100).optional(),
  coverage: CoverageParam.optional(),
  chip: z.string().max(40).optional(),
  bars: z.enum(["1", "0"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const MAX_MAP_SPAN_DEG = 0.5;

export const MapParams = z
  .object({
    region: RegionSlug,
    swLat: z.coerce.number().min(-90).max(90),
    swLng: z.coerce.number().min(-180).max(180),
    neLat: z.coerce.number().min(-90).max(90),
    neLng: z.coerce.number().min(-180).max(180),
  })
  .refine((b) => b.neLat >= b.swLat && b.neLng >= b.swLng, { message: "bbox corners are swapped" })
  .refine((b) => b.neLat - b.swLat <= MAX_MAP_SPAN_DEG && b.neLng - b.swLng <= MAX_MAP_SPAN_DEG, {
    message: `bbox span must be ≤${MAX_MAP_SPAN_DEG}°`,
  });

export function searchParamsObject(url: string | URL): Record<string, string> {
  return Object.fromEntries(new URL(url).searchParams);
}
