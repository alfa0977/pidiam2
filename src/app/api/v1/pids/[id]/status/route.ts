import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, notFound } from "@/lib/pidiam/http";
import { parseJsonColumn } from "@/lib/pidiam/repo";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/v1/pids/{id}/status — pipeline status for progress polling.
 * `pipeline` is read from the drawing's metadata JSON column (`.pipeline`).
 */
export async function GET(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const d = await db.pidDrawing.findUnique({ where: { id } });
    if (!d) return notFound(`drawing ${id} not found`);

    const meta = parseJsonColumn<Record<string, unknown>>(d.metadata, {});
    const pipeline = isRecord(meta.pipeline) ? meta.pipeline : {};
    const componentCount = await db.pidComponent.count({ where: { pidId: id } });

    return NextResponse.json({
      id: d.id,
      status: d.status,
      pipeline,
      qualityScore: d.qualityScore,
      componentCount,
    });
  } catch (err) {
    return internalError(err);
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
