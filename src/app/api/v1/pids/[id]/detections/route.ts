import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  internalError,
  isPlainObject,
  jsonError,
  notFound,
  readJsonBody,
} from "@/lib/pidiam/http";
import { detectionFromRows, loadPid, parseJsonColumn } from "@/lib/pidiam/repo";
import type { DetectionResult, TextDetection } from "@/lib/pidiam/types";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/v1/pids/[id]/detections — the DetectionResult rebuilt from the
 * persisted rows (symbols carry the component id as an extra `id` field).
 * For pipeline-processed drawings the rasterized-canvas info (`canvas`) is
 * attached so the review view can render the page image as an underlay.
 */
export async function GET(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const pid = await loadPid(id);
    if (!pid) return notFound(`drawing ${id} not found`);
    const result: DetectionResult = detectionFromRows(pid);
    const meta = parseJsonColumn<{
      canvas?: { width: number; height: number; source: "pdf" | "image"; pages: number };
    }>(pid.drawing.metadata, {});
    if (meta.canvas && pid.drawing.processedFilePath) {
      result.canvas = {
        ...meta.canvas,
        pageUrl: `/api/v1/pids/${id}/image?variant=page`,
      };
    }
    return NextResponse.json(result);
  } catch (err) {
    return internalError(err);
  }
}

interface SymbolPatch {
  id: string;
  symbol_type?: string;
  tag?: string | null;
  is_verified?: boolean;
  confidence?: number;
  bbox?: { x1?: number; y1?: number; x2?: number; y2?: number };
}

function parseSymbolPatches(raw: unknown): SymbolPatch[] | null {
  if (!Array.isArray(raw)) return null;
  const out: SymbolPatch[] = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) return null;
    const id = typeof entry.id === "string" ? entry.id : null;
    if (!id) return null; // every symbol must reference a component id
    out.push({
      id,
      symbol_type: typeof entry.symbol_type === "string" ? entry.symbol_type : undefined,
      tag:
        typeof entry.tag === "string"
          ? entry.tag
          : entry.tag === null
            ? null
            : undefined,
      is_verified: typeof entry.is_verified === "boolean" ? entry.is_verified : undefined,
      confidence: typeof entry.confidence === "number" ? entry.confidence : undefined,
      bbox: isPlainObject(entry.bbox)
        ? {
            x1: typeof entry.bbox.x1 === "number" ? Math.round(entry.bbox.x1) : undefined,
            y1: typeof entry.bbox.y1 === "number" ? Math.round(entry.bbox.y1) : undefined,
            x2: typeof entry.bbox.x2 === "number" ? Math.round(entry.bbox.x2) : undefined,
            y2: typeof entry.bbox.y2 === "number" ? Math.round(entry.bbox.y2) : undefined,
          }
        : undefined,
    });
  }
  return out;
}

/**
 * PUT /api/v1/pids/[id]/detections — review corrections. The payload is the
 * full symbol list (as returned by GET): symbols with an id are updated in
 * place, symbols without one are created, and components absent from the
 * list are removed (their connections go with them). `texts`, when present,
 * replace the stored detection texts. Every change is audit-logged.
 */
export async function PUT(req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const pid = await loadPid(id);
    if (!pid) return notFound(`drawing ${id} not found`);

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body;
    if (!isPlainObject(body)) {
      return jsonError(400, "bad_request", "expected a JSON object body");
    }
    const patches = parseSymbolPatches(body.symbols);
    if (patches === null) {
      return jsonError(
        400,
        "bad_request",
        "body.symbols must be an array of {id, symbol_type?, tag?, is_verified?}",
      );
    }

    const existingIds = new Set(pid.componentRows.map((c) => c.id));
    const incomingIds = new Set(patches.map((p) => p.id));
    const created = patches.filter((p) => !existingIds.has(p.id));
    const updated = patches.filter((p) => existingIds.has(p.id));
    const removed = pid.componentRows.filter((c) => !incomingIds.has(c.id));

    for (const patch of updated) {
      const data: Record<string, unknown> = {};
      if (patch.symbol_type !== undefined) data.componentType = patch.symbol_type;
      if (patch.tag !== undefined) data.tagNumber = patch.tag;
      if (patch.is_verified !== undefined) data.isVerified = patch.is_verified;
      if (patch.confidence !== undefined) data.confidenceScore = patch.confidence;
      if (patch.bbox) {
        const row = pid.componentRows.find((c) => c.id === patch.id);
        data.bboxX1 = patch.bbox.x1 ?? row?.bboxX1 ?? null;
        data.bboxY1 = patch.bbox.y1 ?? row?.bboxY1 ?? null;
        data.bboxX2 = patch.bbox.x2 ?? row?.bboxX2 ?? null;
        data.bboxY2 = patch.bbox.y2 ?? row?.bboxY2 ?? null;
      }
      if (Object.keys(data).length > 0) {
        await db.pidComponent.update({ where: { id: patch.id }, data });
      }
    }

    for (const patch of created) {
      await db.pidComponent.create({
        data: {
          pidId: id,
          componentType: patch.symbol_type ?? "junction",
          tagNumber: patch.tag ?? null,
          description: "added during review",
          isVerified: patch.is_verified ?? false,
          confidenceScore: patch.confidence ?? null,
          properties: "{}",
        },
      });
    }

    for (const row of removed) {
      await db.pidConnection.deleteMany({
        where: { OR: [{ fromComponentId: row.id }, { toComponentId: row.id }] },
      });
      await db.pidComponent.delete({ where: { id: row.id } });
    }

    // texts, when provided, replace the stored detection texts
    if (Array.isArray(body.texts)) {
      const meta = parseJsonColumn<{ detection?: Record<string, unknown> }>(
        pid.drawing.metadata,
        {},
      );
      const detection = { ...(meta.detection ?? {}), texts: body.texts as TextDetection[] };
      await db.pidDrawing.update({
        where: { id },
        data: {
          metadata: JSON.stringify({ ...meta, detection }),
          status: "review",
        },
      });
    }

    await db.auditLog.create({
      data: {
        action: "update",
        entityType: "PidDrawing",
        entityId: id,
        newValues: JSON.stringify({
          detections: {
            updated: updated.length,
            created: created.length,
            removed: removed.map((r) => r.tagNumber ?? r.id),
          },
        }),
      },
    });

    const fresh = await loadPid(id);
    if (!fresh) return notFound(`drawing ${id} not found`);
    const result: DetectionResult = detectionFromRows(fresh);
    return NextResponse.json(result);
  } catch (err) {
    return internalError(err);
  }
}
