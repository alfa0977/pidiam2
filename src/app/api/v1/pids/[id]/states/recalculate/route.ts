import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, notFound } from "@/lib/pidiam/http";
import { loadPid, stateEntries } from "@/lib/pidiam/repo";
import { inferStates } from "@/lib/pidiam/states";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/v1/pids/[id]/states/recalculate — drop every state row
 * (including overrides) for the drawing, re-run inference from the
 * persisted topology, persist fresh rows and return the new list.
 */
export async function POST(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const pid = await loadPid(id);
    if (!pid) return notFound(`drawing ${id} not found`);

    const deleted = await db.componentState.deleteMany({
      where: { component: { pidId: id } },
    });

    const states = inferStates(pid.components, pid.connections);
    const componentIdByTag = new Map(
      pid.components.map((c) => [c.tag, c.id ?? c.tag]),
    );
    for (const state of states) {
      const componentId = componentIdByTag.get(state.data.tag);
      if (!componentId) continue;
      const inferenceMethod =
        state.kind === "valve"
          ? state.data.inference_method
          : state.kind === "pump"
            ? "graph"
            : "signal";
      await db.componentState.create({
        data: {
          componentId,
          stateType:
            state.kind === "valve"
              ? "valve_position"
              : state.kind === "pump"
                ? "pump_status"
                : "tank_level",
          stateValue: JSON.stringify(state.data),
          confidenceScore: state.data.confidence,
          inferenceMethod,
          reasoning: JSON.stringify(state.data.reasoning),
        },
      });
    }

    await db.auditLog.create({
      data: {
        action: "recalculate",
        entityType: "ComponentState",
        entityId: id,
        oldValues: JSON.stringify({ clearedRows: deleted.count }),
        newValues: JSON.stringify({ inferredStates: states.length }),
      },
    });

    return NextResponse.json(await stateEntries(id));
  } catch (err) {
    return internalError(err);
  }
}
