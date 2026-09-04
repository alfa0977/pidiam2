/**
 * Detection pipeline orchestrator (agent-source.md Phase 1 Celery task,
 * adapted to a Next.js background job with DB stage updates).
 * TRAINING-DEFERRED: real YOLOv8/PaddleOCR/OpenCV stages are mocked via the
 * synthetic generator; stage timings simulate the real pipeline.
 */

import { db } from "@/lib/db";
import { generateSyntheticPid, type SyntheticModel } from "./synthetic";
import { buildSchematicSvg } from "./schematic";
import { PATHS, saveSvgAsPng } from "./storage";

const PIPELINE_STAGES = [
  { key: "preprocess", label: "Preprocessing (deskew · denoise · CLAHE)", ms: 700 },
  { key: "symbols", label: "Symbol detection (YOLOv8 — mock)", ms: 900 },
  { key: "text", label: "Text recognition (PaddleOCR — mock)", ms: 650 },
  { key: "lines", label: "Line tracing & classification", ms: 800 },
  { key: "merge", label: "Merge & persist DetectionResult", ms: 450 },
];

interface StageState {
  name: string;
  label: string;
  status: "pending" | "running" | "done";
  startedAt?: string;
  ms?: number;
}

const inFlight = new Set<string>();

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function updatePipelineMeta(
  pidId: string,
  stage: string,
  progress: number,
  stages: StageState[],
  extra: Record<string, unknown> = {}
) {
  const drawing = await db.pidDrawing.findUnique({ where: { id: pidId } });
  if (!drawing) return;
  let meta: Record<string, unknown> = {};
  try {
    meta = JSON.parse(drawing.metadataJson || "{}");
  } catch {
    meta = {};
  }
  await db.pidDrawing.update({
    where: { id: pidId },
    data: {
      status: "processing",
      metadataJson: JSON.stringify({
        ...meta,
        pipeline: { stage, progress, stages, ...extra },
      }),
    },
  });
}

/** Persist a synthetic model's components/connections/detection into DB. */
export async function persistModel(pidId: string, model: SyntheticModel, verified: boolean) {
  // wipe previous pipeline outputs (idempotent reprocess)
  await db.pidComponent.deleteMany({ where: { pidId } });
  await db.pidConnection.deleteMany({ where: { pidId } });
  await db.componentState.deleteMany({
    where: { component: { pidId } },
  });

  for (const c of model.components) {
    await db.pidComponent.create({
      data: {
        id: c.id,
        pidId,
        componentType: c.type,
        dexpiClass: undefined,
        tagNumber: c.tag,
        description: c.description,
        bboxX1: c.bbox.x1,
        bboxY1: c.bbox.y1,
        bboxX2: c.bbox.x2,
        bboxY2: c.bbox.y2,
        positionX: c.position.x,
        positionY: c.position.y,
        propertiesJson: JSON.stringify(c.properties),
        confidenceScore: 0.9,
        isVerified: verified,
      },
    });
  }
  for (const conn of model.connections) {
    await db.pidConnection.create({
      data: {
        pidId,
        fromComponentId: conn.fromId,
        toComponentId: conn.toId,
        connectionType: conn.type,
        lineSpec: conn.lineSpec,
        pathJson: JSON.stringify(conn.path),
        propertiesJson: JSON.stringify(conn.properties),
      },
    });
  }
  await db.pidDrawing.update({
    where: { id: pidId },
    data: {
      detectionJson: JSON.stringify(model.detection),
      qualityScore: model.quality,
    },
  });
}

export async function runPipeline(pidId: string, templateSlug: string, seed: string) {
  if (inFlight.has(pidId)) return;
  inFlight.add(pidId);
  const t0 = Date.now();
  try {
    const stages: StageState[] = PIPELINE_STAGES.map((s) => ({
      name: s.key,
      label: s.label,
      status: "pending",
    }));

    // Generate model once; each stage reveals part of it.
    const model = generateSyntheticPid(templateSlug, seed);
    let svg: string | null = null;

    for (let i = 0; i < PIPELINE_STAGES.length; i++) {
      const s = PIPELINE_STAGES[i];
      stages[i] = { ...stages[i], status: "running", startedAt: new Date().toISOString() };
      await updatePipelineMeta(pidId, s.key, Math.round((i / PIPELINE_STAGES.length) * 100), stages);
      await sleep(s.ms);

      if (s.key === "preprocess") {
        svg = buildSchematicSvg(model);
        await saveSvgAsPng(svg, PATHS.original(pidId));
        await saveSvgAsPng(svg, PATHS.processed(pidId));
      }
      stages[i] = { ...stages[i], status: "done", ms: Date.now() - t0 };
    }

    await persistModel(pidId, model, false);

    await db.pidDrawing.update({
      where: { id: pidId },
      data: {
        status: "review",
        processedFilePath: PATHS.processed(pidId),
        originalFilePath: PATHS.original(pidId),
        metadataJson: JSON.stringify({
          pipeline: {
            stage: "complete",
            progress: 100,
            stages: stages.map((st) => ({ ...st, status: "done" })),
            totalMs: Date.now() - t0,
            template: templateSlug,
          },
        }),
      },
    });
  } catch (err) {
    await db.pidDrawing
      .update({
        where: { id: pidId },
        data: {
          status: "uploaded",
          metadataJson: JSON.stringify({ pipeline: { stage: "failed", error: String(err) } }),
        },
      })
      .catch(() => undefined);
  } finally {
    inFlight.delete(pidId);
  }
}

export function pipelineStageSummary() {
  return PIPELINE_STAGES;
}
