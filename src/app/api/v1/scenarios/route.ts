import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, jsonError, readJsonBody } from "@/lib/pidiam/http";
import { scenarioDocFromRow } from "@/lib/pidiam/repo";
import { parseScenarioInput } from "@/lib/pidiam/scenario-io";

export const dynamic = "force-dynamic";

type ScenarioRowWithRuns = Parameters<typeof scenarioDocFromRow>[0] & {
  runs: { score: number | null }[];
};

/**
 * GET /api/v1/scenarios — scenario list (parsed JSON fields) with run
 * counts and average scores.
 */
export async function GET() {
  try {
    const rows = (await db.scenario.findMany({
      orderBy: { createdAt: "desc" },
      include: { runs: { select: { score: true } } },
    })) as ScenarioRowWithRuns[];
    const list = rows.map((row) => {
      const doc = scenarioDocFromRow(row);
      const scored = row.runs.filter((r) => r.score !== null);
      const avgScore =
        scored.length > 0
          ? Number(
              (scored.reduce((a, r) => a + (r.score ?? 0), 0) / scored.length).toFixed(1),
            )
          : null;
      return { ...doc, runCount: row.runs.length, avgScore };
    });
    return NextResponse.json(list);
  } catch (err) {
    return internalError(err);
  }
}

/**
 * POST /api/v1/scenarios — create a scenario from a ScenarioDoc body minus
 * id/timestamps. events/learningObjectives/initialStates/quizzes are stored
 * as JSON strings. Returns the full parsed ScenarioDoc (201).
 */
export async function POST(req: Request) {
  try {
    const parsed = await readJsonBody(req);
    if (!parsed.ok) return parsed.response;
    const input = parseScenarioInput(parsed.body, { requireName: true });
    if (!input.ok) return jsonError(400, "bad_request", input.error);
    const value = input.value;
    if (!value.name) return jsonError(400, "bad_request", "name is required");

    if (value.pidId) {
      const pid = await db.pidDrawing.findUnique({
        where: { id: value.pidId },
        select: { id: true },
      });
      if (!pid) {
        return jsonError(400, "bad_request", `pidId ${value.pidId} does not exist`);
      }
    }

    const row = await db.scenario.create({
      data: {
        name: value.name,
        description: value.description ?? null,
        pidId: value.pidId ?? null,
        difficultyLevel: value.difficultyLevel ?? "beginner",
        initialStates: JSON.stringify(value.initialStates ?? {}),
        events: JSON.stringify(value.events ?? []),
        learningObjectives: JSON.stringify(value.learningObjectives ?? []),
        quizzes: JSON.stringify(value.quizzes ?? []),
      },
    });
    await db.auditLog.create({
      data: {
        action: "create",
        entityType: "Scenario",
        entityId: row.id,
        newValues: JSON.stringify({ name: row.name, pidId: row.pidId }),
      },
    });
    return NextResponse.json(scenarioDocFromRow(row), { status: 201 });
  } catch (err) {
    return internalError(err);
  }
}
