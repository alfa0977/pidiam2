import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  internalError,
  isPlainObject,
  jsonError,
  notFound,
  readJsonBody,
} from "@/lib/pidiam/http";
import { parseJsonColumn, stateEntries } from "@/lib/pidiam/repo";
import type { ComponentStateValue, PumpStatus, TankTrend, ValveStateEnum } from "@/lib/pidiam/types";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

const VALVE_TYPES: ReadonlySet<string> = new Set([
  "gate_valve",
  "globe_valve",
  "check_valve",
  "ball_valve",
  "butterfly_valve",
  "control_valve",
  "safety_valve",
  "blind_flange",
  "reducer",
  "strainer",
]);
const PUMP_TYPES: ReadonlySet<string> = new Set([
  "centrifugal_pump",
  "positive_displacement_pump",
  "centrifugal_compressor",
  "reciprocating_compressor",
]);
const TANK_TYPES: ReadonlySet<string> = new Set([
  "atmospheric_tank",
  "pressure_vessel",
  "reactor",
  "separator",
]);

const VALVE_STATES: ReadonlySet<string> = new Set(["open", "closed", "partial", "unknown"]);
const PUMP_STATUSES: ReadonlySet<string> = new Set(["running", "stopped", "standby", "unknown"]);
const TANK_TRENDS: ReadonlySet<string> = new Set(["rising", "falling", "stable", "unknown"]);

/** Map a component type (+ optional row hint) onto a stateType column value. */
function stateTypeFor(componentType: string, hint?: string | null): string {
  if (hint === "valve_position" || hint === "pump_status" || hint === "tank_level") {
    return hint;
  }
  if (VALVE_TYPES.has(componentType)) return "valve_position";
  if (PUMP_TYPES.has(componentType)) return "pump_status";
  if (TANK_TYPES.has(componentType)) return "tank_level";
  return "valve_position";
}

const OVERRIDE_REASONING = [
  "Manual override applied via the states API",
  "Automatic inference was superseded by operator/engineer input",
  "Value is consumed as-is by the hydraulic solver and the animation",
] as const;

/**
 * GET /api/v1/pids/[id]/states — current ComponentStateValue list plus
 * component id/type and override flags (StateEntry[]).
 */
export async function GET(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const drawing = await db.pidDrawing.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!drawing) return notFound(`drawing ${id} not found`);
    return NextResponse.json(await stateEntries(id));
  } catch (err) {
    return internalError(err);
  }
}

interface StatePatch {
  state?: string;
  percentage?: number;
  status?: string;
  level_pct?: number;
  trend?: string;
}

interface ParsedPutBody {
  componentId: string;
  patch: StatePatch;
}

/**
 * Accepts both the documented body {componentId, patch} and the flat
 * frontend shape {component_id, kind, state, percentage, status, level_pct}.
 */
function parsePutBody(raw: unknown): ParsedPutBody | null {
  if (!isPlainObject(raw)) return null;
  const componentId =
    typeof raw.componentId === "string"
      ? raw.componentId
      : typeof raw.component_id === "string"
        ? raw.component_id
        : null;
  if (!componentId) return null;

  const patch: StatePatch = {};
  const source = isPlainObject(raw.patch) ? raw.patch : raw;
  if (typeof source.state === "string") patch.state = source.state;
  if (typeof source.percentage === "number") patch.percentage = source.percentage;
  if (typeof source.status === "string") patch.status = source.status;
  if (typeof source.level_pct === "number") patch.level_pct = source.level_pct;
  if (typeof source.trend === "string") patch.trend = source.trend;
  if (Object.keys(patch).length === 0) return null;
  return { componentId, patch };
}

/**
 * PUT /api/v1/pids/[id]/states — apply a manual state override: close the
 * current row (validTo = now) and insert a new row with
 * inference_method "override". Audit-logged.
 */
export async function PUT(req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const drawing = await db.pidDrawing.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!drawing) return notFound(`drawing ${id} not found`);

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return parsed.response;
    const body = parsePutBody(parsed.body);
    if (!body) {
      return jsonError(
        400,
        "bad_request",
        "expected {componentId, patch: {state?, percentage?, status?, level_pct?}} or the flat frontend shape",
      );
    }
    const { componentId, patch } = body;

    const component = await db.pidComponent.findUnique({
      where: { id: componentId },
    });
    if (!component || component.pidId !== id) {
      return notFound(`component ${componentId} not found on drawing ${id}`);
    }

    const current = await db.componentState.findFirst({
      where: { componentId, validTo: null },
      orderBy: { validFrom: "desc" },
    });
    const stateType = stateTypeFor(component.componentType, current?.stateType);
    const prev = current
      ? parseJsonColumn<Record<string, unknown>>(current.stateValue, {})
      : {};
    const tag = component.tagNumber ?? componentId;

    let value: ComponentStateValue;
    if (stateType === "pump_status") {
      const rawStatus =
        patch.status ?? (typeof prev.status === "string" ? prev.status : "unknown");
      const status: PumpStatus = PUMP_STATUSES.has(rawStatus)
        ? (rawStatus as PumpStatus)
        : "unknown";
      value = {
        kind: "pump",
        data: {
          component_id: componentId,
          tag,
          status,
          speed_fraction: status === "running" ? 1 : 0,
          confidence: 1,
          reasoning: [...OVERRIDE_REASONING],
        },
      };
    } else if (stateType === "tank_level") {
      const levelPct =
        patch.level_pct ??
        (typeof prev.estimated_level_pct === "number" ? prev.estimated_level_pct : null);
      const rawTrend =
        patch.trend ?? (typeof prev.trend === "string" ? prev.trend : "unknown");
      const trend: TankTrend = TANK_TRENDS.has(rawTrend)
        ? (rawTrend as TankTrend)
        : "unknown";
      value = {
        kind: "tank",
        data: {
          component_id: componentId,
          tag,
          trend,
          estimated_level_pct: levelPct,
          confidence: 1,
          reasoning: [...OVERRIDE_REASONING],
        },
      };
    } else {
      const rawState =
        patch.state ?? (typeof prev.state === "string" ? prev.state : "unknown");
      const state: ValveStateEnum = VALVE_STATES.has(rawState)
        ? (rawState as ValveStateEnum)
        : "unknown";
      const percentage =
        state === "open"
          ? 100
          : state === "closed"
            ? 0
            : (patch.percentage ??
              (typeof prev.percentage === "number" ? prev.percentage : 50));
      value = {
        kind: "valve",
        data: {
          component_id: componentId,
          tag,
          valve_type:
            typeof prev.valve_type === "string" ? prev.valve_type : component.componentType,
          state,
          percentage,
          direction: typeof prev.direction === "string" ? prev.direction : null,
          confidence: 1,
          inference_method: "override",
          reasoning: [...OVERRIDE_REASONING],
        },
      };
    }

    if (current) {
      await db.componentState.update({
        where: { id: current.id },
        data: { validTo: new Date() },
      });
    }
    await db.componentState.create({
      data: {
        componentId,
        stateType,
        stateValue: JSON.stringify(value.data),
        confidenceScore: value.data.confidence,
        inferenceMethod: "override",
        reasoning: JSON.stringify(value.data.reasoning),
      },
    });
    await db.auditLog.create({
      data: {
        action: "update",
        entityType: "ComponentState",
        entityId: componentId,
        oldValues: current ? current.stateValue : null,
        newValues: JSON.stringify(value.data),
      },
    });

    return NextResponse.json({
      ok: true,
      componentId,
      tag,
      state: value,
    });
  } catch (err) {
    return internalError(err);
  }
}

/**
 * DELETE /api/v1/pids/[id]/states?componentId=… — clear that component's
 * override row and reopen the previous (closed) inference.
 */
export async function DELETE(req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const url = new URL(req.url);
    const componentId =
      url.searchParams.get("componentId") ?? url.searchParams.get("component_id");
    if (!componentId) {
      return jsonError(400, "bad_request", "query parameter componentId is required");
    }
    const component = await db.pidComponent.findUnique({
      where: { id: componentId },
      select: { id: true, pidId: true },
    });
    if (!component || component.pidId !== id) {
      return notFound(`component ${componentId} not found on drawing ${id}`);
    }

    const override = await db.componentState.findFirst({
      where: { componentId, validTo: null, inferenceMethod: "override" },
      orderBy: { validFrom: "desc" },
    });
    if (!override) {
      return NextResponse.json({ ok: true, cleared: componentId, reverted: false });
    }
    await db.componentState.delete({ where: { id: override.id } });

    // reopen the most recent closed row so the inferred state is current again
    const closed = await db.componentState.findFirst({
      where: { componentId, validTo: { not: null } },
      orderBy: { validTo: "desc" },
    });
    if (closed) {
      await db.componentState.update({
        where: { id: closed.id },
        data: { validTo: null },
      });
    }
    await db.auditLog.create({
      data: {
        action: "delete",
        entityType: "ComponentState",
        entityId: componentId,
        oldValues: override.stateValue,
        newValues: JSON.stringify({ reverted: closed !== null }),
      },
    });
    return NextResponse.json({
      ok: true,
      cleared: componentId,
      reverted: closed !== null,
    });
  } catch (err) {
    return internalError(err);
  }
}
