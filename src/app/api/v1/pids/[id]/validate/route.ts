import { NextResponse } from "next/server";
import { internalError, notFound } from "@/lib/pidiam/http";
import { loadPid } from "@/lib/pidiam/repo";
import { validateDexpi } from "@/lib/pidiam/dexpi";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/v1/pids/[id]/validate — rule-based engineering ValidationReport
 * for the drawing's persisted topology.
 */
export async function GET(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const pid = await loadPid(id);
    if (!pid) return notFound(`drawing ${id} not found`);
    return NextResponse.json(validateDexpi(pid.components, pid.connections));
  } catch (err) {
    return internalError(err);
  }
}
