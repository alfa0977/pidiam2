import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, jsonError, notFound } from "@/lib/pidiam/http";
import { loadPid, parseJsonColumn } from "@/lib/pidiam/repo";
import { savePidFile } from "@/lib/pidiam/storage";
import {
  buildDexpiXml,
  DEXPI_SPEC_VERSION,
  validateDexpi,
} from "@/lib/pidiam/dexpi";
import { inferStates } from "@/lib/pidiam/states";
import { solveFlow } from "@/lib/pidiam/hydraulics";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/v1/pids/[id]/export — regenerate the derived artifacts
 * (DEXPI 2.0.1 export + validation, state inference, hydraulic solve)
 * from the CURRENT rows, without re-running vision detection.
 *
 * This is what the editor calls after the user is done fixing symbols,
 * positions and connections, so an edit never costs another VLM pass.
 */
export async function POST(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const pid = await loadPid(id);
    if (!pid) return notFound(`drawing ${id} not found`);
    if (pid.components.length === 0) {
      return jsonError(
        409,
        "no_detections",
        "drawing has no components — run detection first (POST /process)",
      );
    }

    // ── DEXPI 2.0.1 (native) export from the current rows ─────────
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
        dexpiVersion: DEXPI_SPEC_VERSION,
        validationStatus: report.valid ? "valid" : "invalid",
        validationErrors: JSON.stringify(report.violations),
      },
    });

    // ── state inference on the current topology ─────────────────────
    await db.componentState.deleteMany({ where: { component: { pidId: id } } });
    const compIdByTag = new Map(pid.components.map((c) => [c.tag, c.id]));
    const states = inferStates(pid.components, pid.connections);
    for (const state of states) {
      const componentId = compIdByTag.get(state.data.tag);
      if (!componentId) continue;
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
            state.kind === "valve"
              ? "valve_position"
              : state.kind === "pump"
                ? "pump_status"
                : "tank_level",
          stateValue: JSON.stringify(state.data),
          confidenceScore: state.data.confidence,
          inferenceMethod,
          reasoning: JSON.stringify(state.data.reasoning),
        },
      });
    }

    // ── hydraulic solve (honest result: warns when not the calibrated loop) ──
    await db.flowResult.deleteMany({ where: { pidId: id } });
    const solution = solveFlow(pid.components, pid.connections);
    await db.flowResult.create({
      data: {
        pidId: id,
        solverVersion: "hardy-cross-1.0",
        convergenceAchieved: solution.converged,
        iterations: solution.iterations,
        results: JSON.stringify(solution),
        assumptions: JSON.stringify({
          fluid: "water @ 25°C",
          rho: 1000,
          mu: 0.001,
          epsilon: 4.5e-5,
          boundary: "atmospheric tank at 101325 Pa when present",
          note: solution.converged
            ? undefined
            : "drawing is not the calibrated CW-LOOP-201 loop — hydraulic model not applicable",
        }),
      },
    });

    await db.pidDrawing.update({
      where: { id },
      data: { status: pid.drawing.status },
    });

    await db.auditLog.create({
      data: {
        action: "export",
        entityType: "PidDrawing",
        entityId: id,
        newValues: JSON.stringify({
          symbols: pid.components.length,
          connections: pid.connections.length,
          states: states.length,
          validation: { valid: report.valid, violations: report.violations.length },
          dexpiVersion: DEXPI_SPEC_VERSION,
        }),
      },
    });

    return NextResponse.json({
      ok: true,
      dexpi_version: DEXPI_SPEC_VERSION,
      counts: {
        symbols: pid.components.length,
        connections: pid.connections.length,
        states: states.length,
      },
      validation: { valid: report.valid, violations: report.violations.length },
      flow: { converged: solution.converged, iterations: solution.iterations },
    });
  } catch (err) {
    return internalError(err);
  }
}
