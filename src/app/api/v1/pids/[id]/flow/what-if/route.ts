import { NextResponse } from "next/server";
import {
  internalError,
  isPlainObject,
  jsonError,
  notFound,
  readJsonBody,
} from "@/lib/pidiam/http";
import { loadPid } from "@/lib/pidiam/repo";
import { solveFlow, type FlowOverride } from "@/lib/pidiam/hydraulics";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/v1/pids/[id]/flow/what-if — solve with explicit tag-keyed
 * overrides WITHOUT persisting anything. Returns {solution, changed}
 * where `changed` lists the tags actually applied.
 */
export async function POST(req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const pid = await loadPid(id);
    if (!pid) return notFound(`drawing ${id} not found`);

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body;
    if (!isPlainObject(body) || !isPlainObject(body.overrides)) {
      return jsonError(
        400,
        "bad_request",
        "expected {overrides: Record<tag, {state?, percentage?, status?}>}",
      );
    }

    const knownTags = new Set(pid.components.map((c) => c.tag));
    const overrides: Record<string, FlowOverride> = {};
    const changed: string[] = [];
    for (const [tag, raw] of Object.entries(body.overrides)) {
      if (!isPlainObject(raw)) {
        return jsonError(
          400,
          "bad_request",
          `override for ${tag} must be an object ({state?, percentage?, status?})`,
        );
      }
      if (!knownTags.has(tag)) continue; // unknown tags are ignored
      const o: FlowOverride = {};
      if (typeof raw.state === "string") o.state = raw.state;
      if (typeof raw.percentage === "number") o.percentage = raw.percentage;
      if (typeof raw.status === "string") o.status = raw.status;
      if (Object.keys(o).length === 0) continue;
      overrides[tag] = o;
      changed.push(tag);
    }

    const solution = solveFlow(
      pid.components,
      pid.connections,
      changed.length > 0 ? overrides : undefined,
    );
    return NextResponse.json({ solution, changed });
  } catch (err) {
    return internalError(err);
  }
}
