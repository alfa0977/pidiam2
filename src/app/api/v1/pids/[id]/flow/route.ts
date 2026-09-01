import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, notFound } from "@/lib/pidiam/http";
import { parseJsonColumn } from "@/lib/pidiam/repo";
import type { FlowSolution } from "@/lib/pidiam/types";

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
 * GET /api/v1/pids/[id]/flow — the latest persisted FlowSolution (parsed
 * from the results JSON column).
 */
export async function GET(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const drawing = await db.pidDrawing.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!drawing) return notFound(`drawing ${id} not found`);

    const row = await db.flowResult.findFirst({
      where: { pidId: id },
      orderBy: { calculationTimestamp: "desc" },
    });
    if (!row) {
      return notFound(`no flow result for drawing ${id} — run POST /flow/solve first`);
    }
    return NextResponse.json(parseJsonColumn<FlowSolution>(row.results, EMPTY_SOLUTION));
  } catch (err) {
    return internalError(err);
  }
}
