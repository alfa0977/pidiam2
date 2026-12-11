import { readFile } from "node:fs/promises";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { internalError, notFound } from "@/lib/pidiam/http";
import { loadPid, parseJsonColumn } from "@/lib/pidiam/repo";
import { validateDexpi } from "@/lib/pidiam/dexpi";
import { buildDexpiXml } from "@/lib/pidiam/dexpi";
import { SEED_PID } from "@/lib/pidiam/seed-pid";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/v1/pids/[id]/dexpi — DEXPI 2.0.1 model (native XML).
 * `?download=1` → XML attachment; default → {xml, validation, version}.
 */
export async function GET(req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const pid = await loadPid(id);
    if (!pid) return notFound(`drawing ${id} not found`);

    const dexpi = await db.dexpiModel.findUnique({ where: { pidId: id } });
    if (!dexpi) {
      return notFound(`DEXPI model for drawing ${id} not generated — process it first`);
    }

    let xml: string;
    try {
      xml = await readFile(dexpi.dexpiXmlPath, "utf-8");
    } catch {
      // stored file vanished — regenerate deterministically from the rows
      const canvas = parseJsonColumn<{ canvas?: { width: number; height: number } }>(
        pid.drawing.metadata,
        {},
      ).canvas;
      xml = buildDexpiXml(
        {
          drawingNumber: pid.drawing.drawingNumber,
          title: pid.drawing.title,
          unit: pid.drawing.unit,
          area: pid.drawing.area,
          revision: pid.drawing.revision,
          canvas: canvas ?? { width: SEED_PID.canvas.width, height: SEED_PID.canvas.height },
        },
        pid.components.length > 0 ? pid.components : SEED_PID.components.map((c) => ({ ...c })),
        pid.connections.length > 0 ? pid.connections : SEED_PID.connections.map((c) => ({ ...c })),
      );
    }

    const validation = validateDexpi(
      pid.components.length > 0 ? pid.components : SEED_PID.components.map((c) => ({ ...c })),
      pid.connections.length > 0 ? pid.connections : SEED_PID.connections.map((c) => ({ ...c })),
    );

    const download = new URL(req.url).searchParams.get("download");
    if (download === "1") {
      return new Response(xml, {
        status: 200,
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          "Content-Disposition": `attachment; filename="${pid.drawing.drawingNumber}-dexpi.xml"`,
        },
      });
    }
    return NextResponse.json({
      xml,
      validation,
      version: dexpi.dexpiVersion,
      validationStatus: dexpi.validationStatus,
    });
  } catch (err) {
    return internalError(err);
  }
}
