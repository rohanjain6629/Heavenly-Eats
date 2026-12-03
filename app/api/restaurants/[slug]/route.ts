import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { ProfileParam, searchParamsObject } from "@/lib/data/params";
import { getRestaurant } from "@/lib/data/queries";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const parsed = z.object({ profile: ProfileParam }).safeParse(searchParamsObject(request.url));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues }, { status: 400 });
  const detail = await getRestaurant(await getDb(), slug, parsed.data.profile);
  if (!detail) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json(detail);
}
