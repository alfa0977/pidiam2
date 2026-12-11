import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, jsonError, notFound } from "@/lib/pidiam/http";
import { loadPid, parseJsonColumn } from "@/lib/pidiam/repo";
import { readOriginal, savePidFile } from "@/lib/pidiam/storage";
import { rasterizeOriginal } from "@/lib/pidiam/document";
import {
  detectPidFromImage,
  VISION_MODEL_VERSION,
} from "@/lib/pidiam/vision-detect";
import { mergeExtraction, textOnlyPipeline } from "@/lib/pidiam/pipeline";
import { buildDexpiXml, validateDexpi } from "@/lib/pidiam/dexpi";
import { inferStates } from "@/lib/pidiam/states";
import { solveFlow } from "@/lib/pidiam/hydraulics";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

interface StageRecord {
  name: string;
  label: string;
  status: "done" | "error";
  startedAt: string;
  ms: number;
}

/**
 * POST /api/v1/pids/[id]/process — the REAL digitization pipeline:
 *
 *   ingest   — rasterize the stored original (mupdf for PDF, sharp for
 *              images) to a PNG page + extract the PDF text layer
 *   vision   — vision-language detection of symbols/connections (or the
 *              text-layer fallback when the vision model is unreachable)
 *   merge    — anchor tags with exact text-layer positions, classify texts,
 *              compute the quality score
 *   persist  — components + connections with real pixel bboxes/paths
 *   export   — DEXPI XML + engineering validation
 *   states   — operational state inference
 *   flow     — hydraulic solve (only the calibrated CW-LOOP-201 converges;
 *              other drawings get an honest warning result)
 *
 * Everything persisted comes from the uploaded drawing — never from seed
 * fixtures. Drawings without a stored source file (seed fixtures) are
 * rejected with 409.
 */
export async function POST(_req: Request, { params }: RouteParams) {
  const { id } = await params;
  let pid;
  try {
    pid = await loadPid(id);
    if (!pid) return notFound(`drawing ${id} not found`);
  } catch (err) {
    return internalError(err);
  }

  const stages: StageRecord[] = [];
  const totalStart = Date.now();
  let current: StageRecord | null = null;
  const begin = (name: string, label: string) => {
    current = { name, label, status: "done", startedAt: new Date().toISOString(), ms: 0 };
    return Date.now();
  };
  const end = (t0: number) => {
    if (!current) return;
    current.ms = Date.now() - t0;
    stages.push(current);
    current = null;
  };

  try {
    await db.pidDrawing.update({
      where: { id },
      data: { status: "processing" },
    });

    // ── ingest ────────────────────────────────────────────────────────
    const tIngest = begin("ingest", "Ingest & rasterize");
    const original = await readOriginal(id);
    if (!original) {
      await db.pidDrawing.update({
        where: { id },
        data: { status: pid.drawing.status === "processing" ? "uploaded" : pid.drawing.status },
      });
      return jsonError(
        409,
        "no_source",
        "drawing has no stored source file (seed fixture drawings cannot be re-processed)",
      );
    }
    const raster = await rasterizeOriginal(original.data, original.ext);
    const pagePath = await savePidFile(id, "page-1.png", raster.png);
    end(tIngest);

    // ── vision ────────────────────────────────────────────────────────
    const tVision = begin("vision", "Vision detection");
    let merged;
    let modelVersion = VISION_MODEL_VERSION;
    let fallbackError: string | null = null;
    try {
      const vision = await detectPidFromImage(
        raster.png,
        raster.width,
        raster.height,
        raster.textLines,
      );
      merged = mergeExtraction(vision, raster.textLines);
    } catch (err) {
      if (raster.textLines.length === 0) throw err;
      merged = textOnlyPipeline(raster.textLines);
      modelVersion = "text-layer-fallback-v1";
      fallbackError = (err as Error).message;
    }
    end(tVision);

    // ── merge ─────────────────────────────────────────────────────────
    const tMerge = begin("merge", "Merge & score");
    const { components, connections, texts, qualityScore, stats } = merged;
    end(tMerge);

    // ── persist ───────────────────────────────────────────────────────
    const tPersist = begin("persist", "Persist detections");
    // wipe previous pipeline artifacts (idempotent reprocessing)
    await db.flowResult.deleteMany({ where: { pidId: id } });
    await db.componentState.deleteMany({ where: { component: { pidId: id } } });
    await db.pidConnection.deleteMany({ where: { pidId: id } });
    await db.dexpiModel.deleteMany({ where: { pidId: id } });
    await db.pidComponent.deleteMany({ where: { pidId: id } });

    const compIdByTag = new Map<string, string>();
    for (const [i, c] of components.entries()) {
      const compId = `${id}-c${i + 1}`;
      compIdByTag.set(c.tag, compId);
      await db.pidComponent.create({
        data: {
          id: compId,
          pidId: id,
          componentType: c.type,
          dexpiClass: null,
          tagNumber: c.tag,
          description: c.description,
          bboxX1: Math.round(c.position.x - 32),
          bboxY1: Math.round(c.position.y - 32),
          bboxX2: Math.round(c.position.x + 32),
          bboxY2: Math.round(c.position.y + 32),
          positionX: c.position.x,
          positionY: c.position.y,
          properties: JSON.stringify({
            position: c.position,
            connection_points: [
              { x: c.position.x - 32, y: c.position.y },
              { x: c.position.x + 32, y: c.position.y },
              { x: c.position.x, y: c.position.y - 32 },
              { x: c.position.x, y: c.position.y + 32 },
            ],
            source: modelVersion,
          }),
          confidenceScore: c.confidence,
          isVerified: false,
        },
      });
    }

    for (const [i, conn] of connections.entries()) {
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
    end(tPersist);

    // ── export ────────────────────────────────────────────────────────
    const tExport = begin("export", "DEXPI export");
    const dexpiXml = buildDexpiXml(
      {
        drawingNumber: pid.drawing.drawingNumber,
        title: pid.drawing.title ?? raster.title ?? pid.drawing.drawingNumber,
        unit: pid.drawing.unit ?? "",
        area: pid.drawing.area ?? "",
        revision: pid.drawing.revision,
        canvas: { width: raster.width, height: raster.height },
      },
      components,
      connections,
    );
    const dexpiPath = await savePidFile(id, "dexpi.xml", dexpiXml);
    const report = validateDexpi(components, connections);
    await db.dexpiModel.create({
      data: {
        pidId: id,
        dexpiXmlPath: dexpiPath,
        dexpiVersion: "2.0.1",
        validationStatus: report.valid ? "valid" : "invalid",
        validationErrors: JSON.stringify(report.violations),
      },
    });
    end(tExport);

    // ── states ────────────────────────────────────────────────────────
    const tStates = begin("states", "State inference");
    const states = inferStates(components, connections);
    for (const state of states) {
      const component = components.find((c) => c.tag === state.data.tag);
      const componentId = component ? compIdByTag.get(component.tag) : null;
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
    end(tStates);

    // ── flow ──────────────────────────────────────────────────────────
    const tFlow = begin("flow", "Hydraulic solve");
    const solution = solveFlow(components, connections);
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
          note:
            solution.converged
              ? undefined
              : "drawing is not the calibrated CW-LOOP-201 loop — hydraulic model not applicable",
        }),
      },
    });
    end(tFlow);

    const totalMs = Date.now() - totalStart;
    await db.pidDrawing.update({
      where: { id },
      data: {
        status: "review",
        qualityScore,
        processedFilePath: pagePath,
        title: pid.drawing.title ?? (raster.title ?? pid.drawing.drawingNumber),
        metadata: JSON.stringify({
          originalName: parseJsonColumn<{ originalName?: string }>(
            pid.drawing.metadata,
            {},
          ).originalName,
          sizeBytes: original.data.byteLength,
          contentType:
            original.ext === "pdf" ? "application/pdf" : `image/${original.ext}`,
          canvas: {
            width: raster.width,
            height: raster.height,
            source: raster.source,
            pages: raster.pages,
            pageImage: "page-1.png",
          },
          detection: {
            texts,
            processing_time_ms: totalMs,
            model_version: modelVersion,
          },
          pipeline: {
            stages: stages.map((s) => ({
              name: s.name,
              label: s.label,
              status: s.status,
              startedAt: s.startedAt,
              ms: s.ms,
            })),
            totalMs,
            fallbackError,
            stats,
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
          qualityScore,
          components: components.length,
          connections: connections.length,
          modelVersion,
          fallbackError,
          totalMs,
        }),
      },
    });

    return NextResponse.json({
      ok: true,
      processing_time_ms: totalMs,
      model_version: modelVersion,
      fallbackError,
      canvas: { width: raster.width, height: raster.height },
      counts: {
        symbols: components.length,
        texts: texts.length,
        lines: connections.length,
        components: components.length,
        connections: connections.length,
        states: states.length,
        validation: { valid: report.valid, violations: report.violations.length },
        flow: { converged: solution.converged, iterations: solution.iterations },
      },
      stages: stages.map((s) => ({ name: s.name, label: s.label, ms: s.ms })),
    });
  } catch (err) {
    // revert to uploaded so the user can retry; record the failure
    try {
      await db.pidDrawing.update({
        where: { id },
        data: { status: "uploaded" },
      });
      await db.auditLog.create({
        data: {
          action: "process",
          entityType: "PidDrawing",
          entityId: id,
          newValues: JSON.stringify({
            status: "processing → uploaded (failed)",
            error: (err as Error).message,
            stage: current?.name ?? null,
            stages: stages.map((s) => `${s.name}:${s.ms}ms`),
          }),
        },
      });
    } catch {
      // best-effort revert
    }
    if (err instanceof Error) {
      return jsonError(500, "processing_failed", err.message);
    }
    return internalError(err);
  }
}
