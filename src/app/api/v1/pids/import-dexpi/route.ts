import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, jsonError } from "@/lib/pidiam/http";
import { toSummary } from "@/lib/pidiam/repo";
import { saveOriginal } from "@/lib/pidiam/storage";
import { EXTENTS } from "@/lib/pidiam/dexpi";
import { DexpiParseError, parseDexpiXml, type DexpiImport } from "@/lib/pidiam/dexpi-parse";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/pids/import-dexpi — upload a native DEXPI 2.0.1 XML and get
 * an editable circuit: the file parses into symbols + connections (diagram
 * layer ShapeUsages + ConnectorLines), persists as a drawing in "review"
 * status, and lands in the SVG editor ready to be edited and re-exported
 * (POST /pids/[id]/export regenerates the DEXPI XML with visuals).
 */
export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return jsonError(400, "bad_request", "multipart field 'file' is required");
    }
    const drawingNumberRaw = form.get("drawingNumber");
    const requested =
      typeof drawingNumberRaw === "string" ? drawingNumberRaw.trim() : "";

    const xml = await file.text();
    if (!xml.trim()) {
      return jsonError(422, "empty_file", "the uploaded XML file is empty");
    }

    // ── parse (user-facing errors become 422) ──────────────────────────────
    let parsed: DexpiImport;
    try {
      parsed = parseDexpiXml(xml);
    } catch (err) {
      if (err instanceof DexpiParseError) {
        const detail = err.detail ? `${err.message} — ${err.detail}` : err.message;
        return jsonError(422, "parse_error", detail);
      }
      throw err;
    }

    // ── unique drawing number: requested > Model name > fallback ──────────
    const slug = (s: string): string =>
      s.replace(/[^A-Za-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").toUpperCase().slice(0, 24) || "IMPORTED-PID";
    let drawingNumber = requested || slug(parsed.modelName);
    for (let suffix = 2; ; suffix += 1) {
      const existing = await db.pidDrawing.findUnique({
        where: { drawingNumber },
        select: { id: true },
      });
      if (!existing) break;
      drawingNumber = `${slug(parsed.modelName)}-${suffix}`;
    }

    // ── persist the drawing + the original XML ─────────────────────────────
    const id = `pid-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const storedPath = await saveOriginal(id, "xml", xml);

    // imported coordinates are in diagram mm — scale ×2 into editor canvas
    // space so the editor grid matches the seed drawings' granularity and
    // re-export (canvas → 420×297 mm) reproduces the original coordinates
    const k = 2;
    const canvasW = Math.round(parsed.canvas.width * k);
    const canvasH = Math.round(parsed.canvas.height * k);

    await db.pidDrawing.create({
      data: {
        id,
        drawingNumber,
        title: parsed.modelName,
        unit: null,
        area: null,
        revision: "A",
        // imported circuits are already digitized — straight into review
        status: "review",
        originalFilePath: storedPath,
        metadata: JSON.stringify({
          originalName: file.name,
          sizeBytes: xml.length,
          contentType: file.type || "application/xml",
          source: "dexpi-import",
          canvas: { width: canvasW, height: canvasH, source: "dexpi", pages: 1 },
          import: {
            symbols: parsed.symbols.length,
            lines: parsed.lines.length,
            diagram: { width: parsed.canvas.width, height: parsed.canvas.height },
          },
        }),
      },
    });

    // ── components (symbols) ───────────────────────────────────────────────
    const compIds: string[] = [];
    for (const sym of parsed.symbols) {
      const cx = Math.round(sym.position.x * k);
      const cy = Math.round(sym.position.y * k);
      const ext = EXTENTS[sym.type];
      const row = await db.pidComponent.create({
        data: {
          pidId: id,
          componentType: sym.type,
          tagNumber: sym.tag,
          description: "imported from DEXPI XML",
          bboxX1: Math.round(cx - ext.w / 2),
          bboxY1: Math.round(cy - ext.h / 2),
          bboxX2: Math.round(cx + ext.w / 2),
          bboxY2: Math.round(cy + ext.h / 2),
          positionX: cx,
          positionY: cy,
          properties: JSON.stringify({
            position: { x: cx, y: cy },
            connection_points: [
              { x: cx - ext.w / 2, y: cy },
              { x: cx + ext.w / 2, y: cy },
              { x: cx, y: cy - ext.h / 2 },
              { x: cx, y: cy + ext.h / 2 },
            ],
            source: "dexpi-import",
          }),
          // imported geometry is authoritative
          confidenceScore: 1,
          isVerified: true,
        },
      });
      compIds.push(row.id);
    }

    // ── connections (lines) ────────────────────────────────────────────────
    let lineCount = 0;
    for (const line of parsed.lines) {
      const fromId = compIds[line.from];
      const toId = compIds[line.to];
      if (!fromId || !toId || fromId === toId) continue;
      const path = line.path
        .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
        .map((p) => ({ x: Math.round(p.x * k), y: Math.round(p.y * k) }));
      await db.pidConnection.create({
        data: {
          pidId: id,
          fromComponentId: fromId,
          toComponentId: toId,
          connectionType: line.type,
          pathData: JSON.stringify(path),
          properties: JSON.stringify({ source: "dexpi-import" }),
        },
      });
      lineCount += 1;
    }

    await db.auditLog.create({
      data: {
        action: "create",
        entityType: "PidDrawing",
        entityId: id,
        newValues: JSON.stringify({
          drawingNumber,
          status: "review",
          source: "dexpi-import",
          symbols: parsed.symbols.length,
          lines: lineCount,
        }),
      },
    });

    const drawing = await db.pidDrawing.findUnique({ where: { id } });
    if (!drawing) return internalError(new Error("drawing vanished after create"));
    return NextResponse.json(
      {
        pid: toSummary(drawing, {
          components: parsed.symbols.length,
          connections: lineCount,
          hasDexpi: false,
          hasFlow: false,
        }),
        import: { symbols: parsed.symbols.length, lines: lineCount },
      },
      { status: 201 },
    );
  } catch (err) {
    return internalError(err);
  }
}
