import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError, internalError } from "@/lib/pidiam/http";
import { toSummary } from "@/lib/pidiam/repo";
import { saveOriginal } from "@/lib/pidiam/storage";
import type { PidSummary } from "@/lib/pidiam/types";

export const dynamic = "force-dynamic";

/** GET /api/v1/pids — list drawings (newest first) as PidSummary[]. */
export async function GET() {
  try {
    const drawings = await db.pidDrawing.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        _count: { select: { components: true, connections: true } },
        dexpiModel: { select: { id: true } },
        flowResults: { select: { id: true } },
      },
    });
    const list: PidSummary[] = drawings.map((d) =>
      toSummary(
        {
          id: d.id,
          drawingNumber: d.drawingNumber,
          title: d.title,
          unit: d.unit,
          area: d.area,
          revision: d.revision,
          status: d.status,
          qualityScore: d.qualityScore,
          metadata: d.metadata,
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
        },
        {
          components: d._count.components,
          connections: d._count.connections,
          hasDexpi: d.dexpiModel !== null,
          hasFlow: d.flowResults.length > 0,
        },
      ),
    );
    return NextResponse.json(list);
  } catch (err) {
    return internalError(err);
  }
}

/** Guess the file extension for the stored original. */
function extensionOf(file: File): string {
  const match = /\.([a-z0-9]{1,5})$/i.exec(file.name ?? "");
  if (match) return match[1].toLowerCase();
  const ct = file.type ?? "";
  if (ct.includes("svg")) return "svg";
  if (ct.includes("png")) return "png";
  if (ct.includes("jpeg")) return "jpg";
  if (ct.includes("pdf")) return "pdf";
  return "bin";
}

/** POST /api/v1/pids — multipart upload (field "file", optional drawingNumber). */
export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return jsonError(400, "bad_request", "multipart field 'file' is required");
    }
    const drawingNumberRaw = form.get("drawingNumber");
    const drawingNumber =
      typeof drawingNumberRaw === "string" ? drawingNumberRaw.trim() : "";
    if (!drawingNumber) {
      return jsonError(400, "bad_request", "drawingNumber is required");
    }
    const existing = await db.pidDrawing.findUnique({
      where: { drawingNumber },
      select: { id: true },
    });
    if (existing) {
      return jsonError(
        409,
        "conflict",
        `drawingNumber ${drawingNumber} already exists (${existing.id})`,
      );
    }

    const ext = extensionOf(file);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const id = `pid-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const storedPath = await saveOriginal(id, ext, bytes);

    const drawing = await db.pidDrawing.create({
      data: {
        id,
        drawingNumber,
        title: null,
        unit: null,
        area: null,
        revision: "A",
        status: "uploaded",
        originalFilePath: storedPath,
        metadata: JSON.stringify({
          originalName: file.name,
          sizeBytes: bytes.byteLength,
          contentType: file.type || "application/octet-stream",
        }),
      },
    });
    await db.auditLog.create({
      data: {
        action: "create",
        entityType: "PidDrawing",
        entityId: id,
        newValues: JSON.stringify({ drawingNumber, status: "uploaded", ext }),
      },
    });
    return NextResponse.json(
      toSummary(
        {
          id: drawing.id,
          drawingNumber: drawing.drawingNumber,
          title: drawing.title,
          unit: drawing.unit,
          area: drawing.area,
          revision: drawing.revision,
          status: drawing.status,
          qualityScore: drawing.qualityScore,
          metadata: drawing.metadata,
          createdAt: drawing.createdAt,
          updatedAt: drawing.updatedAt,
        },
        { components: 0, connections: 0, hasDexpi: false, hasFlow: false },
      ),
      { status: 201 },
    );
  } catch (err) {
    return internalError(err);
  }
}
