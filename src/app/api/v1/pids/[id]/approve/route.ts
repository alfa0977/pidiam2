/**
 * POST /api/v1/pids/{id}/approve — golden path: verify all components →
 * infer states (keeping operator overrides) → export + validate DEXPI →
 * solve hydraulics → mark drawing approved. Audited.
 */

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, jsonError, notFound } from "@/lib/pidiam/http";
import { currentStates, effectiveFlowOverrides, loadPid, parseJsonColumn } from "@/lib/pidiam/repo";
import { inferStates } from "@/lib/pidiam/states";
import { buildDexpiXml, validateDexpi } from "@/lib/pidiam/dexpi";
import { solveFlow } from "@/lib/pidiam/hydraulics";
import { savePidFile } from "@/lib/pidiam/storage";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

export async function POST(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const pid = await loadPid(id);
    if (!pid) return notFound(`drawing ${id} not found`);
    if (pid.drawing.status === "processing") {
      return jsonError(409, "conflict", "drawing is still processing");
    }

    // 1) every component becomes verified
    const verified = await db.pidComponent.updateMany({
      where: { pidId: id },
      data: { isVerified: true },
    });

    // 2) states: infer for components that have no open row (overrides survive)
    const openRows = await db.componentState.findMany({
      where: { component: { pidId: id }, validTo: null },
      select: { componentId: true },
    });
    const covered = new Set(openRows.map((r) => r.componentId));
    const componentIdByTag = new Map(pid.components.map((c) => [c.tag, c.id ?? c.tag]));
    const states = inferStates(pid.components, pid.connections);
    let inferred = 0;
    for (const state of states) {
      const componentId = componentIdByTag.get(state.data.tag);
      if (!componentId || covered.has(componentId)) continue;
      const inferenceMethod =
        state.kind === "valve"
          ? state.data.inference_method
          : state.kind === "pump"
            ? "graph"
            : "signal";
      await db.componentState.create({
        data: {
          componentId,
          stateType:
            state.kind === "valve" ? "valve_position" : state.kind === "pump" ? "pump_status" : "tank_level",
          stateValue: JSON.stringify(state.data),
          confidenceScore: state.data.confidence,
          inferenceMethod,
          reasoning: JSON.stringify(state.data.reasoning),
        },
      });
      inferred += 1;
    }

    // 3) DEXPI export + validation (regenerated deterministically)
    const canvas = parseJsonColumn<{ canvas?: { width: number; height: number } }>(
      pid.drawing.metadata,
      {},
    ).canvas;
    const dexpiXml = buildDexpiXml(
      {
        drawingNumber: pid.drawing.drawingNumber,
        title: pid.drawing.title,
        unit: pid.drawing.unit,
        area: pid.drawing.area,
        revision: pid.drawing.revision,
        canvas,
      },
      pid.components,
      pid.connections,
    );
    const dexpiPath = await savePidFile(id, "dexpi.xml", dexpiXml);
    const report = validateDexpi(pid.components, pid.connections);
    await db.dexpiModel.deleteMany({ where: { pidId: id } });
    await db.dexpiModel.create({
      data: {
        pidId: id,
        dexpiXmlPath: dexpiPath,
        dexpiVersion: "2.0.1",
        validationStatus: report.valid ? "valid" : "invalid",
        validationErrors: JSON.stringify(report.violations),
      },
    });

    // 4) hydraulics against the effective (override-aware) states
    const statesNow = await currentStates(id);
    const overrides = effectiveFlowOverrides(statesNow);
    const flow = solveFlow(pid.components, pid.connections, overrides);
    await db.flowResult.create({
      data: {
        pidId: id,
        solverVersion: "hardy-cross-1.0",
        convergenceAchieved: flow.converged,
        iterations: flow.iterations,
        results: JSON.stringify(flow),
        assumptions: JSON.stringify({
          fluid: "water @ 25°C",
          rho: 1000,
          mu: 0.001,
          epsilon: 4.5e-5,
          boundary: "T-201 atmospheric 101325 Pa",
          effectiveStates: overrides,
          approvedAt: new Date().toISOString(),
        }),
      },
    });

    // 5) status transition + audit
    await db.pidDrawing.update({ where: { id }, data: { status: "approved" } });
    await db.auditLog.create({
      data: {
        action: "approve",
        entityType: "PidDrawing",
        entityId: id,
        oldValues: JSON.stringify({ status: pid.drawing.status }),
        newValues: JSON.stringify({
          verified: verified.count,
          inferredStates: inferred,
          dexpiValid: report.valid,
          converged: flow.converged,
        }),
      },
    });

    return NextResponse.json({
      approved: true,
      flow: {
        converged: flow.converged,
        iterations: flow.iterations,
        warnings: flow.warnings,
      },
      dexpi: { valid: report.valid, violations: report.violations.length },
      statesInferred: inferred,
    });
  } catch (err) {
    return internalError(err);
  }
}
