/**
 * Mock symbol/text/line detection (TRAINING-DEFERRED stub).
 *
 * Produces a deterministic DetectionResult for a fixture drawing: symbols
 * as 64×64 bounding boxes centred on the fixture positions, tag/line-number/
 * title texts, and line detections straight from the connection paths.
 * R12: contracts are law — field names mirror `@/lib/pidiam/types`.
 */
import type {
  BoundingBox,
  DetectionResult,
  Point,
  SymbolType,
  TextDetection,
} from "./types";
import type { SeedComponent, SeedConnection } from "./seed-pid";

const MODEL_VERSION = "mock-detector-v1.2";
const PROCESSING_TIME_MS = 1837;

const INSTRUMENT_TYPES: ReadonlySet<SymbolType> = new Set<SymbolType>([
  "level_transmitter",
  "flow_transmitter",
  "pressure_transmitter",
  "temperature_transmitter",
  "controller",
  "indicator",
  "actuator",
]);

const EQUIPMENT_TYPES: ReadonlySet<SymbolType> = new Set<SymbolType>([
  "centrifugal_pump",
  "positive_displacement_pump",
  "atmospheric_tank",
  "pressure_vessel",
  "reactor",
  "separator",
  "heat_exchanger",
  "air_cooler",
  "centrifugal_compressor",
  "reciprocating_compressor",
]);

/** 64×64 box centred on a position. */
function centeredBox(p: Point): BoundingBox {
  return { x1: p.x - 32, y1: p.y - 32, x2: p.x + 32, y2: p.y + 32 };
}

/** Connection points at bbox edge midpoints (instruments: top+bottom only). */
function connectionPoints(c: SeedComponent): Point[] {
  const { x, y } = c.position;
  if (INSTRUMENT_TYPES.has(c.type)) {
    return [
      { x, y: y - 32 },
      { x, y: y + 32 },
    ];
  }
  return [
    { x, y: y - 32 },
    { x: x + 32, y },
    { x, y: y + 32 },
    { x: x - 32, y },
  ];
}

/** Tag texts below each symbol, line numbers along runs, one title. */
function buildTexts(components: readonly SeedComponent[]): TextDetection[] {
  const texts: TextDetection[] = [];
  components.forEach((c, idx) => {
    texts.push({
      text: c.tag,
      bbox: {
        x1: Math.round(c.position.x - 44),
        y1: Math.round(c.position.y + 34),
        x2: Math.round(c.position.x + 44),
        y2: Math.round(c.position.y + 50),
      },
      confidence: Math.min(0.98, c.confidence + 0.02),
      text_type: EQUIPMENT_TYPES.has(c.type) ? "EQUIPMENT_TAG" : "INSTRUMENT_TAG",
      associated_symbol_idx: idx,
    });
  });
  const lineNumbers: { text: string; p: Point }[] = [
    { text: "200-CSG-101-B1", p: { x: 240, y: 285 } },
    { text: "200-CSG-101-B2", p: { x: 660, y: 362 } },
    { text: "200-CSG-101-R1", p: { x: 510, y: 625 } },
  ];
  for (const ln of lineNumbers) {
    texts.push({
      text: ln.text,
      bbox: {
        x1: Math.round(ln.p.x - 55),
        y1: Math.round(ln.p.y - 11),
        x2: Math.round(ln.p.x + 55),
        y2: Math.round(ln.p.y + 4),
      },
      confidence: 0.84,
      text_type: "LINE_NUMBER",
      associated_symbol_idx: null,
    });
  }
  texts.push({
    text: "CW-LOOP-201",
    bbox: { x1: 30, y1: 20, x2: 260, y2: 48 },
    confidence: 0.96,
    text_type: "TITLE",
    associated_symbol_idx: null,
  });
  return texts;
}

/**
 * Build the mock DetectionResult for a fixture drawing.
 * @param seed fixture components + connections
 */
export function buildDetectionResult(seed: {
  components: readonly SeedComponent[];
  connections: readonly SeedConnection[];
}): DetectionResult {
  const indexByTag = new Map<string, number>();
  seed.components.forEach((c, i) => indexByTag.set(c.tag, i));

  const symbols = seed.components.map((c) => ({
    symbol_type: c.type,
    bbox: centeredBox(c.position),
    confidence: c.confidence,
    connection_points: connectionPoints(c),
    tag: c.tag,
    // fresh detections are unverified until reviewed
    is_verified: false,
  }));

  const lines = seed.connections.map((conn) => ({
    line_type: conn.type,
    path: conn.path.map((p) => ({ x: p.x, y: p.y })),
    from_symbol_idx: indexByTag.get(conn.fromTag) ?? null,
    to_symbol_idx: indexByTag.get(conn.toTag) ?? null,
    line_spec: conn.lineSpec,
  }));

  return {
    symbols,
    texts: buildTexts(seed.components),
    lines,
    processing_time_ms: PROCESSING_TIME_MS,
    model_version: MODEL_VERSION,
  };
}
