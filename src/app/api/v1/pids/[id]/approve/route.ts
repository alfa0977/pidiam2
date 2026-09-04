/** POST /api/v1/pids/{id}/approve — golden path: verify all → DEXPI → states → flow. */

import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const drawing = await db.pidDrawing.findUnique({ where: { id } });
  if (!drawing) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (drawing.status === "processing") {
    return NextResponse.json({ error: "drawing is still processing" }, { status: 409 });
  }
  const { approveDrawing } = await import("@/lib/pidiam/services");
  const { flow } = await approveDrawing(id);
  return NextResponse.json({
    approved: true,
    flow: { converged: flow.converged, iterations: flow.iterations, warnings: flow.warnings },
  });
}
