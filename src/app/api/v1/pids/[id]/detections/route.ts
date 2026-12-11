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
import {
  LINE_TYPES,
  type DetectionResult,
  type LineType,
  type TextDetection,
} from "@/lib/pidiam/types";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/v1/pids/[id]/detections — the DetectionResult rebuilt from the
 * persisted rows (symbols carry the component id as an extra `id` field;
 * lines carry their connection id + `from_id`/`to_id` component refs).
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
  id?: string; // present → update, absent → create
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
    out.push({
      id: typeof entry.id === "string" && entry.id.length > 0 ? entry.id : undefined,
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

interface LinePatch {
  id?: string; // present → update, absent → create
  from_id?: string | null;
  to_id?: string | null;
  from_symbol_idx?: number | null;
  to_symbol_idx?: number | null;
  line_type?: LineType;
  path?: { x: number; y: number }[];
  line_spec?: string | null;
}

function parseLinePatches(raw: unknown): LinePatch[] | null {
  if (!Array.isArray(raw)) return null;
  const out: LinePatch[] = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) return null;
    const lineType = typeof entry.line_type === "string" ? entry.line_type : undefined;
    if (lineType !== undefined && !LINE_TYPES.includes(lineType as LineType)) return null;
    const path = Array.isArray(entry.path)
      ? entry.path.filter(
          (p): p is { x: number; y: number } =>
            isPlainObject(p) &&
            typeof p.x === "number" &&
            typeof p.y === "number",
        ).map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }))
      : undefined;
    out.push({
      id: typeof entry.id === "string" && entry.id.length > 0 ? entry.id : undefined,
      from_id: typeof entry.from_id === "string" ? entry.from_id : undefined,
      to_id: typeof entry.to_id === "string" ? entry.to_id : undefined,
      from_symbol_idx:
        typeof entry.from_symbol_idx === "number" ? entry.from_symbol_idx : undefined,
      to_symbol_idx:
        typeof entry.to_symbol_idx === "number" ? entry.to_symbol_idx : undefined,
      line_type: lineType as LineType | undefined,
      path,
      line_spec:
        typeof entry.line_spec === "string"
          ? entry.line_spec
          : entry.line_spec === null
            ? null
            : undefined,
    });
  }
  return out;
}

/** Center position of a component row (position columns → bbox → 0,0). */
function rowCenter(
  row: { positionX: number | null; positionY: number | null; bboxX1: number | null; bboxY1: number | null; bboxX2: number | null; bboxY2: number | null },
  bbox?: SymbolPatch["bbox"],
): { x: number; y: number } {
  if (bbox && bbox.x1 !== undefined && bbox.y1 !== undefined && bbox.x2 !== undefined && bbox.y2 !== undefined) {
    return {
      x: Math.round((bbox.x1 + bbox.x2) / 2),
      y: Math.round((bbox.y1 + bbox.y2) / 2),
    };
  }
  if (row.positionX !== null && row.positionY !== null) {
    return { x: row.positionX, y: row.positionY };
  }
  const x1 = row.bboxX1 ?? 0;
  const y1 = row.bboxY1 ?? 0;
  const x2 = row.bboxX2 ?? x1;
  const y2 = row.bboxY2 ?? y1;
  return { x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) };
}

/**
 * PUT /api/v1/pids/[id]/detections — review corrections + P&ID editor
 * saves. Full-replace semantics for both collections:
 *
 *   symbols — entries with an existing component id are updated in place,
 *   entries without one are created, and rows absent from the list are
 *   removed (their connections go with them). A moved bbox also updates
 *   the stored center position.
 *
 *   lines   — same semantics for connections, referenced by component ids
 *   (`from_id`/`to_id`; the legacy `*_symbol_idx` form is also resolved).
 *   `texts`, when present, replaces the stored detection texts.
 *
 * Every change is audit-logged.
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
        "body.symbols must be an array of {id?, symbol_type?, tag?, is_verified?, bbox?}",
      );
    }

    const existingIds = new Set(pid.componentRows.map((c) => c.id));
    const created = patches.filter((p) => !p.id || !existingIds.has(p.id));
    const updated = patches.filter((p) => p.id && existingIds.has(p.id));
    const incomingIds = new Set(patches.map((p) => p.id).filter((v): v is string => !!v));
    const removed = pid.componentRows.filter((c) => !incomingIds.has(c.id));

    for (const patch of updated) {
      const data: Record<string, unknown> = {};
      if (patch.symbol_type !== undefined) data.componentType = patch.symbol_type;
      if (patch.tag !== undefined) data.tagNumber = patch.tag;
      if (patch.is_verified !== undefined) data.isVerified = patch.is_verified;
      if (patch.confidence !== undefined) data.confidenceScore = patch.confidence;
      if (patch.bbox) {
        const row = pid.componentRows.find((c) => c.id === patch.id);
        const x1 = patch.bbox.x1 ?? row?.bboxX1 ?? null;
        const y1 = patch.bbox.y1 ?? row?.bboxY1 ?? null;
        const x2 = patch.bbox.x2 ?? row?.bboxX2 ?? null;
        const y2 = patch.bbox.y2 ?? row?.bboxY2 ?? null;
        data.bboxX1 = x1;
        data.bboxY1 = y1;
        data.bboxX2 = x2;
        data.bboxY2 = y2;
        if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
          // keep the stored center position in sync with a moved bbox
          data.positionX = Math.round((x1 + x2) / 2);
          data.positionY = Math.round((y1 + y2) / 2);
        }
      }
      if (Object.keys(data).length > 0) {
        await db.pidComponent.update({ where: { id: patch.id as string }, data });
      }
    }

    const idByTag = new Map<string, string>();
    for (const c of pid.componentRows) {
      if (c.tagNumber) idByTag.set(c.tagNumber, c.id);
    }

    for (const patch of created) {
      const bbox = patch.bbox ?? {};
      const x1 = bbox.x1 ?? -32;
      const y1 = bbox.y1 ?? -32;
      const x2 = bbox.x2 ?? x1 + 64;
      const y2 = bbox.y2 ?? y1 + 64;
      const cx = Math.round((x1 + x2) / 2);
      const cy = Math.round((y1 + y2) / 2);
      const row = await db.pidComponent.create({
        data: {
          pidId: id,
          componentType: patch.symbol_type ?? "junction",
          tagNumber: patch.tag ?? null,
          description: "added in P&ID editor",
          isVerified: patch.is_verified ?? false,
          confidenceScore: patch.confidence ?? null,
          bboxX1: x1,
          bboxY1: y1,
          bboxX2: x2,
          bboxY2: y2,
          positionX: cx,
          positionY: cy,
          properties: JSON.stringify({
            position: { x: cx, y: cy },
            connection_points: [
              { x: cx - 32, y: cy },
              { x: cx + 32, y: cy },
              { x: cx, y: cy - 32 },
              { x: cx, y: cy + 32 },
            ],
            source: "editor",
          }),
        },
      });
      if (patch.tag) idByTag.set(patch.tag, row.id);
    }

    for (const row of removed) {
      await db.pidConnection.deleteMany({
        where: { OR: [{ fromComponentId: row.id }, { toComponentId: row.id }] },
      });
      await db.pidComponent.delete({ where: { id: row.id } });
    }

    // ── connections (editor `lines`) ───────────────────────────────
    let linesTouched = 0;
    if (body.lines !== undefined) {
      const linePatches = parseLinePatches(body.lines);
      if (linePatches === null) {
        return jsonError(
          400,
          "bad_request",
          "body.lines must be an array of {id?, from_id, to_id, line_type}",
        );
      }
      // resolve component references (ids directly, or symbol indexes/tags)
      const freshRows = removed.length > 0 || created.length > 0
        ? (await loadPid(id))?.componentRows ?? pid.componentRows
        : pid.componentRows;
      const compIds = new Set(freshRows.map((c) => c.id));
      const resolve = (patch: LinePatch, key: "from" | "to"): string | null => {
        const byId = key === "from" ? patch.from_id : patch.to_id;
        if (byId && compIds.has(byId)) return byId;
        const idx = key === "from" ? patch.from_symbol_idx : patch.to_symbol_idx;
        if (typeof idx === "number" && freshRows[idx]) return freshRows[idx].id;
        return null;
      };

      const existingLineIds = new Set(pid.connectionRows.map((c) => c.id));
      const incomingLineIds = new Set(
        linePatches.map((p) => p.id).filter((v): v is string => !!v),
      );

      for (const patch of linePatches) {
        const fromId = resolve(patch, "from");
        const toId = resolve(patch, "to");
        if (!fromId || !toId || fromId === toId) continue;
        const data = {
          fromComponentId: fromId,
          toComponentId: toId,
          connectionType: patch.line_type ?? ("process_pipe" as LineType),
          lineSpec: patch.line_spec ?? null,
          pathData: JSON.stringify(patch.path ?? []),
        };
        if (patch.id && existingLineIds.has(patch.id)) {
          await db.pidConnection.update({ where: { id: patch.id }, data });
        } else {
          await db.pidConnection.create({ data: { pidId: id, ...data } });
        }
        linesTouched += 1;
      }
      for (const row of pid.connectionRows) {
        if (!incomingLineIds.has(row.id)) {
          await db.pidConnection.delete({ where: { id: row.id } });
        }
      }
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
            lines: linesTouched,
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
