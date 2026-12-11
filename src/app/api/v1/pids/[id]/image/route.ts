import { db } from "@/lib/db";
import { internalError, notFound } from "@/lib/pidiam/http";
import { readOriginal, readPidFile } from "@/lib/pidiam/storage";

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

function binaryResponse(data: Buffer, contentType: string): Response {
  const bytes = new Uint8Array(data);
  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": "no-store",
    },
  });
}

/**
 * GET /api/v1/pids/[id]/image — serve the stored original file with the
 * correct content type (image/svg+xml, image/png, …). 404 when missing.
 *
 * `?variant=page` serves the rasterized page image (page-1.png) produced by
 * the digitization pipeline — used as the review-canvas underlay so PDFs
 * (which <img> cannot display) still render as a drawing backdrop.
 */
export async function GET(req: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const drawing = await db.pidDrawing.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!drawing) return notFound(`drawing ${id} not found`);

    const variant = new URL(req.url).searchParams.get("variant");
    if (variant === "page") {
      const page = await readPidFile(id, "page-1.png");
      if (!page) {
        return notFound(
          `rasterized page for drawing ${id} not found — process the drawing first`,
        );
      }
      return binaryResponse(page, "image/png");
    }

    const file = await readOriginal(id);
    if (!file) return notFound(`original file for drawing ${id} not found`);

    const contentType =
      CONTENT_TYPES[file.ext.toLowerCase()] ?? "application/octet-stream";
    return binaryResponse(file.data, contentType);
  } catch (err) {
    return internalError(err);
  }
}
