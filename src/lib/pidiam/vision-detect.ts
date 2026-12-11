/**
 * Vision detection — the "detection engine" of the digitization pipeline.
 *
 * A vision-language model (z-ai-web-dev-sdk, BACKEND ONLY — never import
 * this module from client code) reads the rasterized drawing page and
 * returns strict JSON: P&ID symbols with pixel bounding boxes + tags, and
 * connections between them. The exact text-layer lines from the PDF are
 * passed in as position hints so the model can anchor tags precisely.
 */

import ZAI from "z-ai-web-dev-sdk";
import { SYMBOL_TYPES } from "./contracts";
import type { BoundingBox, Point, SymbolType } from "./contracts";
import type { TextLine } from "./document";

export const VISION_MODEL_VERSION = "glm-vision-v1";

export type VisionLineType = "process_pipe" | "signal" | "electrical" | "hydraulic";

export interface VisionSymbol {
  symbol_type: SymbolType;
  tag: string | null;
  bbox: BoundingBox;
  confidence: number;
}

export interface VisionConnection {
  from_tag: string | null;
  to_tag: string | null;
  line_type: VisionLineType;
  path: Point[];
}

export interface VisionDetection {
  symbols: VisionSymbol[];
  connections: VisionConnection[];
  elapsedMs: number;
}

/** Max text hints handed to the model (keeps the prompt bounded). */
const MAX_TEXT_HINTS = 80;

let zaiPromise: Promise<Awaited<ReturnType<typeof ZAI.create>>> | null = null;

function getZai() {
  if (!zaiPromise) zaiPromise = ZAI.create();
  return zaiPromise;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function buildPrompt(width: number, height: number, hints: TextLine[]): string {
  const hintLines = hints.slice(0, MAX_TEXT_HINTS).map(
    (t) => `${t.text} @ (${Math.round(t.x)}, ${Math.round(t.y)})`,
  );
  return `You are the detection engine of a P&ID digitization system. The image is a Piping & Instrumentation Diagram rendered at ${width}x${height} pixels (origin top-left).

TASK: detect every process/mechanical symbol and instrument bubble, and every connection line between them (process pipes and dashed instrument signals).

Return STRICT JSON only, no markdown fences, no commentary:
{"symbols":[{"symbol_type":"...","tag":"...","bbox":{"x1":0,"y1":0,"x2":0,"y2":0},"confidence":0.9}],
 "connections":[{"from_tag":"...","to_tag":"...","line_type":"process_pipe","path":[[0,0],[0,0]]}]}

symbol_type must be one of: ${SYMBOL_TYPES.join("|")}

Rules:
- bbox must enclose the SYMBOL GRAPHIC only (not its tag text), in image pixel coordinates.
- Attach the tag from the text label next to the symbol (use the known labels list below; copy them exactly).
- connection path: 2-8 waypoints along the actually drawn line, in draw order from→to. Dashed instrument wires use line_type "signal".
- Instrument circles: FIC/TIC/PIC/LIC → controller; FT/PT/LT/TT → *_transmitter; LA/LI/PA/GI → indicator. A square (FO/FI) on a valve stem → actuator.
- Circle with a triangle inside = centrifugal_pump. Bowtie = valve (control_valve when it has a square actuator on top, check_valve when one triangle is filled/clapped). Rectangle with a zigzag tube = heat_exchanger.
- confidence: 0..1 certainty of type+tag. Detect ALL symbols, including small ones.

Known text labels in the drawing (text @ (x, y) pixels, top-left origin):
${hintLines.length > 0 ? hintLines.join("\n") : "(no text layer — read tags from the image)"}`;
}

/** Extract the first JSON object from a model reply, tolerating fences/prose. */
function extractJson(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : trimmed;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("vision model returned no JSON object");
  }
  return JSON.parse(body.slice(start, end + 1));
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Parse + strictly validate the model reply against the contract. */
export function parseVisionReply(
  raw: string,
  width: number,
  height: number,
): { symbols: VisionSymbol[]; connections: VisionConnection[] } {
  const parsed = extractJson(raw);
  if (!isRecord(parsed)) throw new Error("vision reply is not an object");

  const symbols: VisionSymbol[] = [];
  if (Array.isArray(parsed.symbols)) {
    for (const s of parsed.symbols) {
      if (!isRecord(s)) continue;
      const type = typeof s.symbol_type === "string" ? s.symbol_type : "";
      if (!(SYMBOL_TYPES as readonly string[]).includes(type)) continue;
      const b = s.bbox;
      if (!isRecord(b)) continue;
      const nums = [b.x1, b.y1, b.x2, b.y2];
      if (!nums.every((n) => typeof n === "number" && Number.isFinite(n))) continue;
      const [x1, y1, x2, y2] = nums as number[];
      const bx1 = clamp(Math.round(Math.min(x1, x2)), 0, width);
      const by1 = clamp(Math.round(Math.min(y1, y2)), 0, height);
      const bx2 = clamp(Math.round(Math.max(x1, x2)), 0, width);
      const by2 = clamp(Math.round(Math.max(y1, y2)), 0, height);
      if (bx2 - bx1 < 4 || by2 - by1 < 4) continue; // degenerate
      const tag =
        typeof s.tag === "string" && s.tag.trim() !== "" ? s.tag.trim() : null;
      const confidence =
        typeof s.confidence === "number" && Number.isFinite(s.confidence)
          ? clamp(s.confidence, 0, 1)
          : 0.5;
      symbols.push({ symbol_type: type as SymbolType, tag, bbox: { x1: bx1, y1: by1, x2: bx2, y2: by2 }, confidence });
    }
  }

  const validLineTypes: VisionLineType[] = ["process_pipe", "signal", "electrical", "hydraulic"];
  const connections: VisionConnection[] = [];
  if (Array.isArray(parsed.connections)) {
    for (const c of parsed.connections) {
      if (!isRecord(c)) continue;
      const lt = typeof c.line_type === "string" && validLineTypes.includes(c.line_type as VisionLineType)
        ? (c.line_type as VisionLineType)
        : "process_pipe";
      const path: Point[] = [];
      if (Array.isArray(c.path)) {
        for (const p of c.path) {
          if (!Array.isArray(p) || p.length < 2) continue;
          const x = p[0];
          const y = p[1];
          if (typeof x !== "number" || typeof y !== "number") continue;
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          path.push({
            x: clamp(Math.round(x), 0, width),
            y: clamp(Math.round(y), 0, height),
          });
        }
      }
      const from = typeof c.from_tag === "string" && c.from_tag.trim() ? c.from_tag.trim() : null;
      const to = typeof c.to_tag === "string" && c.to_tag.trim() ? c.to_tag.trim() : null;
      connections.push({ from_tag: from, to_tag: to, line_type: lt, path });
    }
  }

  return { symbols, connections };
}

/**
 * Run the vision detection on a rasterized page.
 * PNG → base64 data URL (per the VLM skill recommendation: base64 is more
 * reliable than URLs for local files).
 *
 * The model occasionally returns a degenerate reply (e.g. a single symbol on
 * a dense drawing). When that happens the call is retried once and the
 * better result wins — observed variance on real scanned drawings is high
 * (1 symbol on a bad pass vs 26 on a good one).
 */
const MIN_SYMBOLS = 8;

export async function detectPidFromImage(
  png: Buffer,
  width: number,
  height: number,
  hints: TextLine[],
): Promise<VisionDetection> {
  const zai = await getZai();
  const prompt = buildPrompt(width, height, hints);
  const t0 = Date.now();
  const run = async (): Promise<{
    symbols: VisionSymbol[];
    connections: VisionConnection[];
  }> => {
    const res = await zai.chat.completions.createVision({
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            {
              type: "image_url",
              image_url: { url: `data:image/png;base64,${png.toString("base64")}` },
            },
          ],
        },
      ],
      thinking: { type: "disabled" },
    });
    const content = res.choices?.[0]?.message?.content ?? "";
    if (!content) throw new Error("vision model returned an empty reply");
    return parseVisionReply(content, width, height);
  };

  let best: { symbols: VisionSymbol[]; connections: VisionConnection[] } | null = null;
  const MAX_ATTEMPTS = 3;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let out: { symbols: VisionSymbol[]; connections: VisionConnection[] };
    try {
      out = await run();
    } catch (err) {
      if (attempt === 1) throw err; // total failure → text-layer fallback
      break; // keep the best attempt so far
    }
    if (best === null || out.symbols.length > best.symbols.length) best = out;
    if (best.symbols.length >= MIN_SYMBOLS) break;
  }
  const out = best as { symbols: VisionSymbol[]; connections: VisionConnection[] };
  return { ...out, elapsedMs: Date.now() - t0 };
}
