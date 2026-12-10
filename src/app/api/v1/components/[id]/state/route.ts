/** PUT /api/v1/components/{id}/state — operator override of a component's current state. */

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, notFound, readJsonBody, isPlainObject } from "@/lib/pidiam/http";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * Body: { stateType?: string, value: object }
 * Closes the currently open state row (validTo = now) and inserts an
 * inferenceMethod="override" row (confidence 1). Audited as state_override.
 */
export async function PUT(req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const component = await db.pidComponent.findUnique({ where: { id } });
    if (!component) return notFound(`component ${id} not found`);

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body;
    if (!isPlainObject(body) || !isPlainObject(body.value)) {
      return NextResponse.json({ error: "value object required" }, { status: 400 });
    }
    const stateType =
      typeof body.stateType === "string" && body.stateType.trim()
        ? body.stateType.trim()
        : "valve_position";

    // close the current open row
    const current = await db.componentState.findFirst({
      where: { componentId: id, validTo: null },
      orderBy: { validFrom: "desc" },
    });
    if (current) {
      await db.componentState.update({ where: { id: current.id }, data: { validTo: new Date() } });
    }

    const row = await db.componentState.create({
      data: {
        componentId: id,
        stateType,
        stateValue: JSON.stringify(body.value),
        confidenceScore: 1,
        inferenceMethod: "override",
        reasoning: JSON.stringify([
          "Operator override from state panel.",
          `replaced ${current?.stateType ?? "inferred"} row ${current ? current.id : "(none)"}`,
        ]),
      },
    });

    await db.auditLog.create({
      data: {
        action: "state_override",
        entityType: "pid_component",
        entityId: id,
        oldValues: current?.stateValue ?? null,
        newValues: JSON.stringify(body.value),
      },
    });

    return NextResponse.json({ override: row.id, closed: current?.id ?? null });
  } catch (err) {
    return internalError(err);
  }
}

/**
 * DELETE /api/v1/components/{id}/state — clear operator overrides (closes the
 * open override rows so inferred history remains queryable).
 */
export async function DELETE(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const overrides = await db.componentState.findMany({
      where: { componentId: id, inferenceMethod: "override", validTo: null },
    });
    for (const o of overrides) {
      await db.componentState.update({ where: { id: o.id }, data: { validTo: new Date() } });
    }
    if (overrides.length > 0) {
      await db.auditLog.create({
        data: {
          action: "state_override_clear",
          entityType: "pid_component",
          entityId: id,
          oldValues: JSON.stringify({ cleared: overrides.map((o) => o.id) }),
        },
      });
    }
    return NextResponse.json({ cleared: overrides.length });
  } catch (err) {
    return internalError(err);
  }
}
