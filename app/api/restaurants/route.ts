import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { ListParams, searchParamsObject } from "@/lib/data/params";
import { listRestaurants } from "@/lib/data/queries";
import type { Label } from "@/lib/scoring/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const parsed = ListParams.safeParse(searchParamsObject(request.url));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues }, { status: 400 });
  const p = parsed.data;
  const result = await listRestaurants(await getDb(), {
    region: p.region,
    q: p.q,
    coverage: p.coverage,
    label: p.label as Label | undefined,
    minScore: p.min_score,
    cuisine: p.cuisine,
    chip: p.chip,
    includeBars: p.bars === "1",
    limit: p.limit,
    offset: p.offset,
  });
  return NextResponse.json(result);
}
