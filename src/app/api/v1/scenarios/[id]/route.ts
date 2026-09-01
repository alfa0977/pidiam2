import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, jsonError, notFound, readJsonBody } from "@/lib/pidiam/http";
import { scenarioDocFromRow } from "@/lib/pidiam/repo";
import { parseScenarioInput } from "@/lib/pidiam/scenario-io";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/v1/scenarios/[id] — full parsed ScenarioDoc incl. quizzes. */
export async function GET(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const row = await db.scenario.findUnique({ where: { id } });
    if (!row) return notFound(`scenario ${id} not found`);
    return NextResponse.json(scenarioDocFromRow(row));
  } catch (err) {
    return internalError(err);
  }
}

/** PUT /api/v1/scenarios/[id] — partial update; returns the updated doc. */
export async function PUT(req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const row = await db.scenario.findUnique({ where: { id } });
    if (!row) return notFound(`scenario ${id} not found`);

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return parsed.response;
    const input = parseScenarioInput(parsed.body, { requireName: false });
    if (!input.ok) return jsonError(400, "bad_request", input.error);
    const value = input.value;

    if (value.pidId) {
      const pid = await db.pidDrawing.findUnique({
        where: { id: value.pidId },
        select: { id: true },
      });
      if (!pid) {
        return jsonError(400, "bad_request", `pidId ${value.pidId} does not exist`);
      }
    }

    const updated = await db.scenario.update({
      where: { id },
      data: {
        ...(value.name !== undefined ? { name: value.name } : {}),
        ...(value.description !== undefined ? { description: value.description } : {}),
        ...(value.pidId !== undefined ? { pidId: value.pidId } : {}),
        ...(value.difficultyLevel !== undefined
          ? { difficultyLevel: value.difficultyLevel }
          : {}),
        ...(value.initialStates !== undefined
          ? { initialStates: JSON.stringify(value.initialStates) }
          : {}),
        ...(value.events !== undefined ? { events: JSON.stringify(value.events) } : {}),
        ...(value.learningObjectives !== undefined
          ? { learningObjectives: JSON.stringify(value.learningObjectives) }
          : {}),
        ...(value.quizzes !== undefined
          ? { quizzes: JSON.stringify(value.quizzes) }
          : {}),
      },
    });
    await db.auditLog.create({
      data: {
        action: "update",
        entityType: "Scenario",
        entityId: id,
        oldValues: JSON.stringify({ name: row.name }),
        newValues: JSON.stringify({ updatedFields: Object.keys(value) }),
      },
    });
    return NextResponse.json(scenarioDocFromRow(updated));
  } catch (err) {
    return internalError(err);
  }
}

/** DELETE /api/v1/scenarios/[id] — remove the scenario (runs cascade). */
export async function DELETE(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const row = await db.scenario.findUnique({
      where: { id },
      select: { id: true, name: true },
    });
    if (!row) return notFound(`scenario ${id} not found`);
    await db.scenario.delete({ where: { id } });
    await db.auditLog.create({
      data: {
        action: "delete",
        entityType: "Scenario",
        entityId: id,
        oldValues: JSON.stringify({ name: row.name }),
      },
    });
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return internalError(err);
  }
}
