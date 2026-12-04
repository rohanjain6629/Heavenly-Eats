import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { MapParams, searchParamsObject } from "@/lib/data/params";
import { mapPoints } from "@/lib/data/queries";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const parsed = MapParams.safeParse(searchParamsObject(request.url));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues }, { status: 400 });
  const { region, min_score, ...bbox } = parsed.data;
  return NextResponse.json(await mapPoints(await getDb(), region, bbox, min_score));
}
