import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, notFound } from "@/lib/pidiam/http";
import { currentStates, loadPid, parseJsonColumn, toSummary } from "@/lib/pidiam/repo";
import { removePidDir } from "@/lib/pidiam/storage";
import type { FlowSolution, TextDetection } from "@/lib/pidiam/types";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

const EMPTY_SOLUTION: FlowSolution = {
  converged: false,
  iterations: 0,
  max_residual: 0,
  segments: [],
  node_pressures_pa: {},
  warnings: [],
};

/**
 * GET /api/v1/pids/[id] — drawing detail: PidSummary fields + detection
 * summary + current states + last flow result.
 */
export async function GET(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const pid = await loadPid(id);
    if (!pid) return notFound(`drawing ${id} not found`);

    const states = await currentStates(id);
    const lastFlowRow = await db.flowResult.findFirst({
      where: { pidId: id },
      orderBy: { calculationTimestamp: "desc" },
    });
    const dexpiRow = await db.dexpiModel.findUnique({
      where: { pidId: id },
      select: { id: true },
    });
    const meta = parseJsonColumn<{
      detection?: {
        texts?: TextDetection[];
        processing_time_ms?: number;
        model_version?: string;
      };
    }>(pid.drawing.metadata, {});

    const confidences = pid.componentRows
      .map((c) => c.confidenceScore)
      .filter((c): c is number => c !== null);
    const summary = toSummary(pid.drawing, {
      components: pid.componentRows.length,
      connections: pid.connectionRows.length,
      hasDexpi: dexpiRow !== null,
      hasFlow: lastFlowRow !== null,
    });

    return NextResponse.json({
      ...summary,
      detection: {
        symbol_count: pid.componentRows.length,
        text_count: meta.detection?.texts?.length ?? 0,
        line_count: pid.connectionRows.length,
        model_version: meta.detection?.model_version ?? "mock-detector-v1.2",
        processing_time_ms: meta.detection?.processing_time_ms ?? 0,
        avg_confidence:
          confidences.length > 0
            ? Number(
                (confidences.reduce((a, b) => a + b, 0) / confidences.length).toFixed(3),
              )
            : 0,
      },
      states: states.map((s) => s.value),
      lastFlow: lastFlowRow
        ? parseJsonColumn<FlowSolution>(lastFlowRow.results, EMPTY_SOLUTION)
        : null,
      flowTimestamp: lastFlowRow
        ? lastFlowRow.calculationTimestamp.toISOString()
        : null,
    });
  } catch (err) {
    return internalError(err);
  }
}

/** DELETE /api/v1/pids/[id] — remove the row (cascade) + storage directory. */
export async function DELETE(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const drawing = await db.pidDrawing.findUnique({
      where: { id },
      select: { id: true, drawingNumber: true },
    });
    if (!drawing) return notFound(`drawing ${id} not found`);

    await removePidDir(id);
    await db.pidDrawing.delete({ where: { id } });
    await db.auditLog.create({
      data: {
        action: "delete",
        entityType: "PidDrawing",
        entityId: id,
        oldValues: JSON.stringify({ drawingNumber: drawing.drawingNumber }),
      },
    });
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return internalError(err);
  }
}
