import { db } from "@/lib/db";
import { internalError, notFound } from "@/lib/pidiam/http";
import { readOriginal } from "@/lib/pidiam/storage";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

const CONTENT_TYPES: Record<string, string> = {
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
};

/**
 * GET /api/v1/pids/[id]/image — serve the stored original file with the
 * correct content type (image/svg+xml, image/png, …). 404 when missing.
 */
export async function GET(_req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const drawing = await db.pidDrawing.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!drawing) return notFound(`drawing ${id} not found`);

    const file = await readOriginal(id);
    if (!file) return notFound(`original file for drawing ${id} not found`);

    const contentType =
      CONTENT_TYPES[file.ext.toLowerCase()] ?? "application/octet-stream";
    const bytes = new Uint8Array(file.data);
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return internalError(err);
  }
}
