import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, notFound } from "@/lib/pidiam/http";
import { loadPid } from "@/lib/pidiam/repo";
import { savePidFile } from "@/lib/pidiam/storage";
import { SEED_PID } from "@/lib/pidiam/seed-pid";
import { buildDetectionResult } from "@/lib/pidiam/detection";
import { buildDexpiXml, validateDexpi } from "@/lib/pidiam/dexpi";
import { inferStates } from "@/lib/pidiam/states";
import { solveFlow } from "@/lib/pidiam/hydraulics";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/v1/pids/[id]/process — run the (mock) digitization pipeline:
 * detection → persist components/connections → DEXPI export + validation →
 * state inference → hydraulic solve. Drawing ends in "review" with
 * qualityScore 0.88.
 */
export async function POST(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const pid = await loadPid(id);
    if (!pid) return notFound(`drawing ${id} not found`);

    await db.pidDrawing.update({
      where: { id },
      data: { status: "processing" },
    });

    const detection = buildDetectionResult(SEED_PID);

    // wipe previous pipeline artifacts (idempotent reprocessing)
    await db.flowResult.deleteMany({ where: { pidId: id } });
    await db.componentState.deleteMany({ where: { component: { pidId: id } } });
    await db.pidConnection.deleteMany({ where: { pidId: id } });
    await db.dexpiModel.deleteMany({ where: { pidId: id } });
    await db.pidComponent.deleteMany({ where: { pidId: id } });

    // components (fresh detections are unverified until reviewed)
    const compIdByTag = new Map<string, string>();
    for (const [i, c] of SEED_PID.components.entries()) {
      const compId = `${id}-c${i + 1}`;
      compIdByTag.set(c.tag, compId);
      const symbol = detection.symbols[i];
      await db.pidComponent.create({
        data: {
          id: compId,
          pidId: id,
          componentType: c.type,
          dexpiClass: null,
          tagNumber: c.tag,
          description: c.description,
          bboxX1: Math.round(symbol.bbox.x1),
          bboxY1: Math.round(symbol.bbox.y1),
          bboxX2: Math.round(symbol.bbox.x2),
          bboxY2: Math.round(symbol.bbox.y2),
          positionX: c.position.x,
          positionY: c.position.y,
          properties: JSON.stringify({
            position: c.position,
            connection_points: symbol.connection_points,
            seedState: c.seedState ?? {},
          }),
          confidenceScore: c.confidence,
          isVerified: false,
        },
      });
    }

    // connections
    for (const [i, conn] of SEED_PID.connections.entries()) {
      await db.pidConnection.create({
        data: {
          id: `${id}-k${i + 1}`,
          pidId: id,
          fromComponentId: compIdByTag.get(conn.fromTag) as string,
          toComponentId: compIdByTag.get(conn.toTag) as string,
          connectionType: conn.type,
          lineSpec: conn.lineSpec,
          pathData: JSON.stringify(conn.path),
          properties: "{}",
        },
      });
    }

    // DEXPI export + validation
    const domainComponents = SEED_PID.components.map((c) => ({ ...c }));
    const dexpiXml = buildDexpiXml(
      {
        drawingNumber: pid.drawing.drawingNumber,
        title: pid.drawing.title,
        unit: pid.drawing.unit,
        area: pid.drawing.area,
        revision: pid.drawing.revision,
      },
      domainComponents,
      SEED_PID.connections,
    );
    const dexpiPath = await savePidFile(id, "dexpi.xml", dexpiXml);
    const report = validateDexpi(domainComponents, SEED_PID.connections);
    await db.dexpiModel.create({
      data: {
        pidId: id,
        dexpiXmlPath: dexpiPath,
        dexpiVersion: "1.3",
        validationStatus: report.valid ? "valid" : "invalid",
        validationErrors: JSON.stringify(report.violations),
      },
    });

    // state inference
    const states = inferStates(domainComponents, SEED_PID.connections);
    for (const state of states) {
      const component = SEED_PID.components.find((c) => c.tag === state.data.tag);
      const componentId = compIdByTag.get(component?.tag ?? "");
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

    // hydraulic solve
    const solution = solveFlow(domainComponents, SEED_PID.connections);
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
          boundary: "T-201 atmospheric 101325 Pa",
        }),
      },
    });

    await db.pidDrawing.update({
      where: { id },
      data: {
        status: "review",
        qualityScore: 0.88,
        metadata: JSON.stringify({
          canvas: SEED_PID.canvas,
          detection: {
            texts: detection.texts,
            processing_time_ms: detection.processing_time_ms,
            model_version: detection.model_version,
          },
        }),
      },
    });

    await db.auditLog.create({
      data: {
        action: "process",
        entityType: "PidDrawing",
        entityId: id,
        newValues: JSON.stringify({
          status: "processing → review",
          qualityScore: 0.88,
          components: SEED_PID.components.length,
          connections: SEED_PID.connections.length,
          modelVersion: detection.model_version,
        }),
      },
    });

    return NextResponse.json({
      ok: true,
      processing_time_ms: detection.processing_time_ms,
      counts: {
        symbols: detection.symbols.length,
        texts: detection.texts.length,
        lines: detection.lines.length,
        components: SEED_PID.components.length,
        connections: SEED_PID.connections.length,
        states: states.length,
        validation: { valid: report.valid, violations: report.violations.length },
        flow: { converged: solution.converged, iterations: solution.iterations },
      },
    });
  } catch (err) {
    return internalError(err);
  }
}
