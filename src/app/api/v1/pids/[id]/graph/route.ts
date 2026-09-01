import { NextResponse } from "next/server";
import { internalError, jsonError, notFound } from "@/lib/pidiam/http";
import { loadPid } from "@/lib/pidiam/repo";
import { graphData } from "@/lib/pidiam/graph";
import type { GraphData } from "@/lib/pidiam/types";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

const LEVELS: readonly GraphData["level"][] = ["full", "process", "conceptual"];

/**
 * GET /api/v1/pids/[id]/graph?level=full|process|conceptual — topology
 * graph with node/edge/component/loop/degree statistics.
 */
export async function GET(req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const pid = await loadPid(id);
    if (!pid) return notFound(`drawing ${id} not found`);

    const raw = new URL(req.url).searchParams.get("level") ?? "full";
    const level = (LEVELS as readonly string[]).includes(raw)
      ? (raw as GraphData["level"])
      : null;
    if (!level) {
      return jsonError(
        400,
        "bad_request",
        `level must be one of full|process|conceptual (got "${raw}")`,
      );
    }
    return NextResponse.json(graphData(pid.components, pid.connections, level));
  } catch (err) {
    return internalError(err);
  }
}
