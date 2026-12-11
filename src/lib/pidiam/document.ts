/**
 * Document ingestion — rasterize an uploaded drawing original to PNG and
 * extract its text layer (when present).
 *
 * - PDF (mupdf WASM, pure WASM — no native deps): page 1 is rendered at a
 *   scale that puts the longest page edge near TARGET_MAX_DIM px, and the
 *   structured text (tags, line numbers, title block) comes out with exact
 *   per-line bounding boxes in PAGE POINTS with a top-left origin — we
 *   convert to rendered-image pixels by multiplying with the same scale.
 * - Raster images (png/jpg/webp/gif/tif/svg): converted to PNG via sharp,
 *   downscaled to TARGET_MAX_DIM when larger. No text layer — the vision
 *   model reads the text.
 */

import * as mupdf from "mupdf";
import sharp from "sharp";

/** Longest rendered page edge, in pixels (vision model input sweet spot). */
const TARGET_MAX_DIM = 2400;

export interface TextLine {
  text: string;
  /** Bounding box in rendered-image pixels, origin top-left. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Font size in points (0 when unknown — raster sources). */
  fontSize: number;
}

export interface RasterizedDoc {
  png: Buffer;
  width: number;
  height: number;
  pages: number;
  source: "pdf" | "image";
  textLines: TextLine[];
  title: string | null;
}

interface STextBlock {
  type?: string;
  lines?: Array<{
    text?: string;
    bbox?: { x: number; y: number; w: number; h: number };
    font?: { size?: number };
  }>;
}

/**
 * Rasterize a stored original. `ext` is the stored file extension.
 * Throws an Error with a user-presentable message on failure.
 */
export async function rasterizeOriginal(
  data: Buffer,
  ext: string,
): Promise<RasterizedDoc> {
  if (ext === "pdf") return rasterizePdf(data);
  if (["png", "jpg", "jpeg", "webp", "gif", "tif", "tiff", "svg"].includes(ext)) {
    return rasterizeImage(data);
  }
  if (ext === "dwg" || ext === "dxf") {
    throw new Error(
      "DWG/DXF processing is not supported yet — export the drawing to PDF or PNG and upload that.",
    );
  }
  throw new Error(`unsupported drawing format ".${ext}"`);
}

async function rasterizePdf(data: Buffer): Promise<RasterizedDoc> {
  let doc: mupdf.Document;
  try {
    doc = mupdf.Document.openDocument(new Uint8Array(data), "application/pdf");
  } catch (err) {
    throw new Error(
      `cannot open PDF — the file may be corrupt or password-protected (${(err as Error).message})`,
    );
  }
  try {
    const pages = doc.countPages();
    if (pages < 1) throw new Error("PDF has no pages");
    const page = doc.loadPage(0);
    // getBounds() returns [x0, y0, x1, y1] as a plain array at runtime
    // (the .d.ts Rect shape is aspirational) — accept both forms.
    const raw = page.getBounds() as unknown as
      | [number, number, number, number]
      | { x0: number; y0: number; x1: number; y1: number };
    const x0 = Array.isArray(raw) ? raw[0] : raw.x0;
    const y0 = Array.isArray(raw) ? raw[1] : raw.y0;
    const x1 = Array.isArray(raw) ? raw[2] : raw.x1;
    const y1 = Array.isArray(raw) ? raw[3] : raw.y1;
    const pageW = x1 - x0;
    const pageH = y1 - y0;
    if (!Number.isFinite(pageW) || !Number.isFinite(pageH) || pageW <= 1 || pageH <= 1) {
      throw new Error(
        `PDF page has an unusable size (${pageW}×${pageH}pt) — it may be corrupt`,
      );
    }
    const scale = Math.min(
      TARGET_MAX_DIM / Math.max(pageW, pageH),
      4, // cap: no need beyond ~288 dpi for A-series sheets
    );
    if (!Number.isFinite(scale) || scale <= 0) {
      throw new Error(`PDF raster scale resolved to ${scale}`);
    }
    const matrix = mupdf.Matrix.scale(scale, scale);
    const pix = page.toPixmap(
      matrix,
      mupdf.ColorSpace.DeviceRGB,
      false,
      true,
    );
    const png = Buffer.from(pix.asPNG());
    if (png.byteLength === 0 || pix.getWidth() < 2 || pix.getHeight() < 2) {
      throw new Error("PDF rasterization produced an empty image");
    }
    const width = pix.getWidth();
    const height = pix.getHeight();

    // text layer → pixel-space lines
    const textLines: TextLine[] = [];
    try {
      const parsed = JSON.parse(
        page.toStructuredText({}).asJSON(),
      ) as { blocks?: STextBlock[] };
      for (const block of parsed.blocks ?? []) {
        if (block.type && block.type !== "text") continue;
        for (const line of block.lines ?? []) {
          const text = (line.text ?? "").trim();
          const b = line.bbox;
          if (!text || !b) continue;
          if (
            !Number.isFinite(b.x) || !Number.isFinite(b.y) ||
            !Number.isFinite(b.w) || !Number.isFinite(b.h)
          ) {
            continue;
          }
          textLines.push({
            text,
            x: b.x * scale,
            y: b.y * scale,
            w: b.w * scale,
            h: b.h * scale,
            fontSize: line.font?.size ?? 0,
          });
        }
      }
    } catch {
      // structured text is best-effort — scanned PDFs simply carry none
    }

    let title: string | null = null;
    try {
      title = doc.getMetaData(mupdf.Document.META_INFO_TITLE) || null;
      if (title && title.length > 120) title = title.slice(0, 120);
    } catch {
      title = null;
    }

    return { png, width, height, pages, source: "pdf", textLines, title };
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("cannot open")) throw err;
    throw new Error(`PDF rasterization failed: ${(err as Error).message}`);
  }
}

async function rasterizeImage(data: Buffer): Promise<RasterizedDoc> {
  try {
    const { data: png, info } = await sharp(data, { failOn: "none" })
      .rotate() // respect EXIF orientation
      .resize({
        width: TARGET_MAX_DIM,
        height: TARGET_MAX_DIM,
        fit: "inside",
        withoutEnlargement: true,
      })
      .png({ compressionLevel: 9 })
      .toBuffer({ resolveWithObject: true });
    return {
      png,
      width: info.width,
      height: info.height,
      pages: 1,
      source: "image",
      textLines: [],
      title: null,
    };
  } catch (err) {
    throw new Error(`image rasterization failed: ${(err as Error).message}`);
  }
}
