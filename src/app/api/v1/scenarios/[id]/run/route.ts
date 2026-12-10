import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, notFound, readJsonBody, isPlainObject } from "@/lib/pidiam/http";
import { scoreRun, type RunLog } from "@/lib/pidiam/scenario-engine";
import type { ScenarioEvent } from "@/lib/pidiam/contracts";
import { parseJsonColumn } from "@/lib/pidiam/repo";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/v1/scenarios/{id}/run — submit a completed run log → server-side
 * scoring (quizzes 60 / alarms 40 / final states bonus) → persist ScenarioRun.
 * Body: { runLog: RunLog, traineeName?: string, userId?: string, startedAt?: string }
 */
export async function POST(req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const scenario = await db.scenario.findUnique({ where: { id } });
    if (!scenario) return notFound(`scenario ${id} not found`);

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body;
    if (!isPlainObject(body) || !isPlainObject(body.runLog)) {
      return NextResponse.json({ error: "runLog required" }, { status: 400 });
    }
    const runLog = body.runLog as unknown as RunLog;
    if (!Array.isArray(runLog.interactions)) runLog.interactions = [];

    const events = parseJsonColumn<ScenarioEvent[]>(scenario.events, []);
    // Expected terminal states: last target of each ValveAction/PumpAction per component.
    const expectedStates: Record<string, Record<string, unknown>> = {};
    for (const ev of events) {
      if ((ev.type === "ValveAction" || ev.type === "PumpAction") && ev.target && ev.componentId) {
        expectedStates[ev.componentId] = ev.target as Record<string, unknown>;
      }
    }

    const result = scoreRun(events, expectedStates, runLog);

    const startedRaw = typeof body.startedAt === "string" ? Date.parse(body.startedAt) : NaN;
    const startedAt = Number.isFinite(startedRaw) ? new Date(startedRaw) : new Date();
    const traineeName =
      typeof body.traineeName === "string" && body.traineeName.trim()
        ? body.traineeName.trim().slice(0, 80)
        : typeof body.userId === "string" && body.userId.trim()
          ? body.userId.trim().slice(0, 80)
          : "anonymous";

    const run = await db.scenarioRun.create({
      data: {
        scenarioId: id,
        traineeName,
        startedAt,
        completedAt: new Date(),
        score: result.total,
        userActions: JSON.stringify(runLog.interactions ?? []),
        results: JSON.stringify(result),
      },
    });

    await db.auditLog.create({
      data: {
        action: "run_submit",
        entityType: "ScenarioRun",
        entityId: run.id,
        userId: typeof body.userId === "string" ? body.userId : null,
        newValues: JSON.stringify({ scenarioId: id, score: result.total, traineeName }),
      },
    });

    return NextResponse.json({ runId: run.id, score: result.total, result });
  } catch (err) {
    return internalError(err);
  }
}

/** GET /api/v1/scenarios/{id}/run — run history (newest first, max 50). */
export async function GET(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const runs = await db.scenarioRun.findMany({
      where: { scenarioId: id },
      orderBy: { startedAt: "desc" },
      take: 50,
    });
    return NextResponse.json({
      runs: runs.map((r) => ({
        id: r.id,
        traineeName: r.traineeName,
        startedAt: r.startedAt,
        completedAt: r.completedAt,
        score: r.score,
        result: parseJsonColumn<unknown>(r.results, null),
      })),
    });
  } catch (err) {
    return internalError(err);
  }
}
