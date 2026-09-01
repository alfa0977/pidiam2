import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, notFound } from "@/lib/pidiam/http";
import { currentStates, effectiveFlowOverrides, loadPid } from "@/lib/pidiam/repo";
import { solveFlow } from "@/lib/pidiam/hydraulics";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/v1/pids/[id]/flow/solve — run the Hardy Cross solver against
 * the drawing's effective (override-aware) current states, persist a new
 * FlowResult row and return the FlowSolution.
 */
export async function POST(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const pid = await loadPid(id);
    if (!pid) return notFound(`drawing ${id} not found`);

    const states = await currentStates(id);
    const overrides = effectiveFlowOverrides(states);
    const solution = solveFlow(pid.components, pid.connections, overrides);

    await db.flowResult.create({
      data: {
        pidId: id,
        solverVersion: "hardy-cross-1.0",
        convergenceAchieved: solution.converged,
        iterations: solution.iterations,
        results: JSON.stringify(solution),
        assumptions: JSON.stringify({
          fluid: "water @ 25°C",
          rho: 1000,
          mu: 0.001,
          epsilon: 4.5e-5,
          boundary: "T-201 atmospheric 101325 Pa",
          effectiveStates: overrides,
        }),
      },
    });
    await db.auditLog.create({
      data: {
        action: "solve",
        entityType: "FlowResult",
        entityId: id,
        newValues: JSON.stringify({
          converged: solution.converged,
          iterations: solution.iterations,
          total_flow_m3s: solution.total_flow_m3s,
          pump_head_m: solution.pump_head_m,
        }),
      },
    });

    return NextResponse.json(solution);
  } catch (err) {
    return internalError(err);
  }
}
