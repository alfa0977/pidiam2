/** PUT /api/v1/components/{id}/state — operator override of current state. */

import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const component = await db.pidComponent.findUnique({ where: { id } });
  if (!component) return NextResponse.json({ error: "not found" }, { status: 404 });
  const body = await req.json().catch(() => null);
  if (!body || typeof body.value !== "object") {
    return NextResponse.json({ error: "value object required" }, { status: 400 });
  }

  // close current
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
      stateType: body.stateType ?? "valve_position",
      stateValueJson: JSON.stringify(body.value),
      confidenceScore: 1,
      inferenceMethod: "override",
      reasoningJson: JSON.stringify(["Operator override from state panel."]),
    },
  });
  await db.auditLog.create({
    data: {
      action: "state_override",
      entityType: "pid_component",
      entityId: id,
      oldValuesJson: current?.stateValueJson ?? null,
      newValuesJson: JSON.stringify(body.value),
    },
  });
  return NextResponse.json({ override: row.id });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // remove overrides → re-open inference values
  const overrides = await db.componentState.findMany({
    where: { componentId: id, inferenceMethod: "override", validTo: null },
  });
  for (const o of overrides) {
    await db.componentState.update({ where: { id: o.id }, data: { validTo: new Date() } });
  }
  return NextResponse.json({ cleared: overrides.length });
}
