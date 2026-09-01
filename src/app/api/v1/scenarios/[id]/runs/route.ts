import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, isPlainObject, jsonError, notFound, readJsonBody } from "@/lib/pidiam/http";
import { parseJsonColumn, runDocFromRow } from "@/lib/pidiam/repo";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/v1/scenarios/[id]/runs — runs newest first. */
export async function GET(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const scenario = await db.scenario.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!scenario) return notFound(`scenario ${id} not found`);

    const rows = await db.scenarioRun.findMany({
      where: { scenarioId: id },
      orderBy: { startedAt: "desc" },
    });
    return NextResponse.json(
      rows.map((row) => ({
        ...runDocFromRow(row),
        ...(row.results !== null
          ? { results: parseJsonColumn<unknown>(row.results, null) }
          : {}),
      })),
    );
  } catch (err) {
    return internalError(err);
  }
}

interface CreateRunInput {
  scenarioId: string;
  traineeName: string;
  score: number | null;
  startedAt: Date;
  completedAt: Date | null;
  userActions: string;
  results: string | null;
}

/**
 * POST /api/v1/scenarios/[id]/runs — record a training run. Accepts the
 * spec shape {traineeName, score, completed, userActions, results} and the
 * frontend shape {traineeName, score, startedAt, completedAt, userActions}.
 */
export async function POST(req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const scenario = await db.scenario.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!scenario) return notFound(`scenario ${id} not found`);

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body;
    if (!isPlainObject(body)) {
      return jsonError(400, "bad_request", "expected a JSON object body");
    }

    const traineeName =
      typeof body.traineeName === "string" && body.traineeName.trim().length > 0
        ? body.traineeName.trim()
        : "anonymous";
    if (body.score !== undefined && body.score !== null && typeof body.score !== "number") {
      return jsonError(400, "bad_request", "score must be a number or null");
    }
    const score =
      typeof body.score === "number" ? Math.min(100, Math.max(0, body.score)) : null;

    // startedAt: ISO string optional
    let startedAt = new Date();
    if (typeof body.startedAt === "string") {
      const t = Date.parse(body.startedAt);
      if (!Number.isNaN(t)) startedAt = new Date(t);
    }

    // completion: completedAt ISO string, or `completed` boolean/string
    let completedAt: Date | null = null;
    if (typeof body.completedAt === "string") {
      const t = Date.parse(body.completedAt);
      if (!Number.isNaN(t)) completedAt = new Date(t);
    } else if (body.completed === true) {
      completedAt = new Date();
    } else if (typeof body.completed === "string") {
      const t = Date.parse(body.completed);
      if (!Number.isNaN(t)) completedAt = new Date(t);
    }

    const userActions = Array.isArray(body.userActions)
      ? body.userActions
      : [];
    if (body.results !== undefined && !isPlainObject(body.results)) {
      return jsonError(400, "bad_request", "results must be an object");
    }

    const input: CreateRunInput = {
      scenarioId: id,
      traineeName,
      score,
      startedAt,
      completedAt,
      userActions: JSON.stringify(userActions),
      results: isPlainObject(body.results) ? JSON.stringify(body.results) : null,
    };

    const row = await db.scenarioRun.create({ data: input });
    await db.auditLog.create({
      data: {
        action: "create",
        entityType: "ScenarioRun",
        entityId: row.id,
        newValues: JSON.stringify({
          scenarioId: id,
          traineeName,
          score,
          completedAt: completedAt ? completedAt.toISOString() : null,
        }),
      },
    });
    return NextResponse.json(
      {
        ...runDocFromRow(row),
        ...(row.results !== null
          ? { results: parseJsonColumn<unknown>(row.results, null) }
          : {}),
      },
      { status: 201 },
    );
  } catch (err) {
    return internalError(err);
  }
}
