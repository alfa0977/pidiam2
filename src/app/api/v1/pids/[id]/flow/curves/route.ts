import { NextResponse } from "next/server";
import {
  internalError,
  isPlainObject,
  jsonError,
  notFound,
  readJsonBody,
} from "@/lib/pidiam/http";
import { loadPid } from "@/lib/pidiam/repo";
import { buildFlowCurves, type FlowOverride } from "@/lib/pidiam/hydraulics";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/v1/pids/[id]/flow/curves — sample pump-curve vs system-curve
 * data for the flow view chart (T-320d). Accepts the same tag-keyed
 * overrides as /flow/what-if; nothing is persisted.
 *
 * Body: { overrides?: Record<tag, {state?, percentage?, status?}> }
 * Response: FlowCurves { mode, series, operating_point, q_max, h_max }
 */
export async function POST(req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const pid = await loadPid(id);
    if (!pid) return notFound(`drawing ${id} not found`);

    let overrides: Record<string, FlowOverride> | undefined;
    const parsed = await readJsonBody(req);
    if (parsed.ok) {
      const body = parsed.body;
      if (!isPlainObject(body)) {
        return jsonError(400, "bad_request", "expected {overrides?: {...}}");
      }
      if (body.overrides !== undefined) {
        if (!isPlainObject(body.overrides)) {
          return jsonError(
            400,
            "bad_request",
            "overrides must be an object ({state?, percentage?, status?})",
          );
        }
        const knownTags = new Set(pid.components.map((c) => c.tag));
        const collected: Record<string, FlowOverride> = {};
        for (const [tag, raw] of Object.entries(body.overrides)) {
          if (!isPlainObject(raw) || !knownTags.has(tag)) continue;
          const o: FlowOverride = {};
          if (typeof raw.state === "string") o.state = raw.state;
          if (typeof raw.percentage === "number") o.percentage = raw.percentage;
          if (typeof raw.status === "string") o.status = raw.status;
          collected[tag] = o;
        }
        overrides = collected;
      }
    }

    const curves = buildFlowCurves(pid.components, overrides);
    return NextResponse.json(curves);
  } catch (err) {
    return internalError(err);
  }
}
