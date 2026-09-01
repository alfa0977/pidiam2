import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, isPlainObject, jsonError, notFound } from "@/lib/pidiam/http";
import { currentStates, parseJsonColumn, loadPid } from "@/lib/pidiam/repo";
import { solveFlow, type FlowOverride } from "@/lib/pidiam/hydraulics";
import { buildAnimationData } from "@/lib/pidiam/animation";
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

/** Parse the ?overrides= JSON parameter into solver overrides. */
function parseOverrides(
  raw: string,
  knownTags: ReadonlySet<string>,
): { overrides: Record<string, FlowOverride>; error: string | null } {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { overrides: {}, error: "overrides parameter is not valid JSON" };
  }
  if (!isPlainObject(data)) {
    return { overrides: {}, error: "overrides parameter must be a JSON object" };
  }
  const overrides: Record<string, FlowOverride> = {};
  for (const [tag, value] of Object.entries(data)) {
    if (!isPlainObject(value)) continue;
    if (!knownTags.has(tag)) continue;
    const o: FlowOverride = {};
    if (typeof value.state === "string") o.state = value.state;
    if (typeof value.percentage === "number") o.percentage = value.percentage;
    if (typeof value.status === "string") o.status = value.status;
    if (Object.keys(o).length > 0) overrides[tag] = o;
  }
  return { overrides, error: null };
}

/**
 * GET /api/v1/pids/[id]/animation?overrides=<urlencoded JSON> —
 * AnimationData for the drawing. With overrides, the flow vectors come
 * from a fresh (non-persisted) what-if solve; without, from the latest
 * persisted FlowSolution (or a fresh baseline solve when none exists).
 */
export async function GET(req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const pid = await loadPid(id);
    if (!pid) return notFound(`drawing ${id} not found`);

    const states = await currentStates(id);
    const knownTags = new Set(pid.components.map((c) => c.tag));
    const overridesRaw = new URL(req.url).searchParams.get("overrides");

    let flow: FlowSolution | null = null;
    if (overridesRaw !== null && overridesRaw !== "") {
      const { overrides, error } = parseOverrides(overridesRaw, knownTags);
      if (error) return jsonError(400, "bad_request", error);
      flow = solveFlow(
        pid.components,
        pid.connections,
        Object.keys(overrides).length > 0 ? overrides : undefined,
      );
    } else {
      const last = await db.flowResult.findFirst({
        where: { pidId: id },
        orderBy: { calculationTimestamp: "desc" },
      });
      flow = last
        ? parseJsonColumn<FlowSolution>(last.results, EMPTY_SOLUTION)
        : solveFlow(pid.components, pid.connections);
    }

    const animation = buildAnimationData(
      id,
      pid.components,
      pid.connections,
      states.map((s) => s.value),
      flow,
    );
    return NextResponse.json(animation);
  } catch (err) {
    return internalError(err);
  }
}
