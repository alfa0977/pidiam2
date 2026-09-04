import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await db.pidDrawing.findUnique({ where: { id } });
  if (!d) return NextResponse.json({ error: "not found" }, { status: 404 });
  let pipeline: Record<string, unknown> = {};
  try {
    pipeline = JSON.parse(d.metadataJson || "{}").pipeline ?? {};
  } catch {
    pipeline = {};
  }
  return NextResponse.json({ id: d.id, status: d.status, pipeline, qualityScore: d.qualityScore });
}
