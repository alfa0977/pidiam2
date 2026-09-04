/**
 * POST /api/v1/scenarios/{id}/run — submit a completed run log → score + persist.
 * GET  /api/v1/scenarios/{id}/runs — run history.
 */

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { scoreRun } from "@/lib/pidiam/scenario-engine";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const scenario = await db.scenario.findUnique({ where: { id } });
  if (!scenario) return NextResponse.json({ error: "not found" }, { status: 404 });
  const body = await req.json().catch(() => null);
  if (!body || !body.runLog) {
    return NextResponse.json({ error: "runLog required" }, { status: 400 });
  }

  const events = JSON.parse(scenario.eventsJson || "[]");
  // expectedStates: final targets from action events (ValveAction/PumpAction)
  const expectedStates: Record<string, Record<string, unknown>> = {};
  for (const ev of events) {
    if ((ev.type === "ValveAction" || ev.type === "PumpAction") && ev.target && ev.componentId) {
      expectedStates[ev.componentId] = ev.target;
    }
  }

  const result = scoreRun(events, expectedStates, body.runLog);
  const run = await db.scenarioRun.create({
    data: {
      scenarioId: id,
      userId: body.userId ?? "operator",
      completedAt: new Date(),
      score: result.total,
      userActionsJson: JSON.stringify(body.runLog.interactions ?? []),
      resultsJson: JSON.stringify(result),
    },
  });
  return NextResponse.json({ runId: run.id, score: result.total, result });
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const runs = await db.scenarioRun.findMany({
    where: { scenarioId: id },
    orderBy: { startedAt: "desc" },
    take: 50,
  });
  return NextResponse.json({
    runs: runs.map((r) => ({
      id: r.id,
      userId: r.userId,
      startedAt: r.startedAt,
      completedAt: r.completedAt,
      score: r.score,
      result: r.resultsJson ? JSON.parse(r.resultsJson) : null,
    })),
  });
}
