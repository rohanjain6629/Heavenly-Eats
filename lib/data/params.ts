// zod schemas for query params (§7). Invalid input becomes a 400, never a thrown error.
import { z } from "zod";
import { REGIONS } from "@/lib/regions";
import { LABEL_BANDS } from "@/lib/scoring/constants";

export const RegionSlug = z.string().refine((s) => s in REGIONS, { message: "unknown region" });
export const ProfileParam = z.enum(["strict"]).default("strict");
export const CoverageParam = z.enum(["evidence", "thin", "no_evidence"]);
export const LabelParam = z.enum(LABEL_BANDS.map((b) => b.label) as [string, ...string[]]);

export const ListParams = z.object({
  region: RegionSlug,
  q: z.string().max(100).optional(),
  coverage: CoverageParam.optional(),
  label: LabelParam.optional(),
  min_score: z.coerce.number().int().min(0).max(100).optional(),
  cuisine: z.string().max(40).optional(),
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
    min_score: z.coerce.number().int().min(0).max(100).default(65),
  })
  .refine((b) => b.neLat >= b.swLat && b.neLng >= b.swLng, { message: "bbox corners are swapped" })
  .refine((b) => b.neLat - b.swLat <= MAX_MAP_SPAN_DEG && b.neLng - b.swLng <= MAX_MAP_SPAN_DEG, {
    message: `bbox span must be ≤${MAX_MAP_SPAN_DEG}°`,
  });

export function searchParamsObject(url: string | URL): Record<string, string> {
  return Object.fromEntries(new URL(url).searchParams);
}
