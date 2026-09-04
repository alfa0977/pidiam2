/**
 * Synthetic P&ID generator + mock detection (agent-source.md T-110 "TRAINING-DEFERRED").
 *
 * The generator deep-clones a template, assigns deterministic UUIDs from a seed,
 * and produces a DetectionResult with realistic noise (bbox jitter, confidence
 * spread, one seeded misclassification) so the human review workflow is real.
 * TRAINING-DEFERRED: a trained YOLOv8l + PaddleOCR pipeline replaces
 * `detectMock()`; the rest of the platform (review → DEXPI → graph → states →
 * flow → animation) consumes the identical DetectionResult contract either way.
 */

import type {
  BoundingBox,
  DetectionResult,
  LineDetection,
  Point,
  SymbolDetection,
  TextDetection,
  SymbolType,
} from "./contracts";
import { TEMPLATES, type PidTemplate, type TemplateComponent, type TemplateConnection } from "./templates";
import { hashSeed, mulberry32, uuid4 } from "./rng";
import { classifyText } from "./tag-parser";

export interface SyntheticComponent {
  id: string;
  key: string;
  type: SymbolType;
  tag: string | null;
  description: string | null;
  bbox: BoundingBox;
  position: Point;
  properties: Record<string, unknown>;
}

export interface SyntheticConnection {
  id: string;
  key: string;
  fromId: string;
  toId: string;
  type: string;
  lineSpec: string | null;
  path: Point[];
  properties: Record<string, unknown>;
}

export interface SyntheticModel {
  meta: {
    slug: string;
    drawingNumber: string;
    title: string;
    unit: string;
    area: string;
    revision: string;
  };
  components: SyntheticComponent[];
  connections: SyntheticConnection[];
  detection: DetectionResult;
  quality: number;
}

function bboxFor(position: [number, number], size: [number, number]): BoundingBox {
  return {
    x1: Math.round(position[0] - size[0] / 2),
    y1: Math.round(position[1] - size[1] / 2),
    x2: Math.round(position[0] + size[0] / 2),
    y2: Math.round(position[1] + size[1] / 2),
  };
}

/** Connection point estimation per symbol type (T-114). */
function connectionPointsFor(bbox: BoundingBox): Point[] {
  const cx = (bbox.x1 + bbox.x2) / 2;
  const cy = (bbox.y1 + bbox.y2) / 2;
  return [
    { x: bbox.x1, y: cy }, // west
    { x: bbox.x2, y: cy }, // east
    { x: cx, y: bbox.y1 }, // north
    { x: cx, y: bbox.y2 }, // south
  ];
}

export function generateSyntheticPid(templateSlug: string, seed: string): SyntheticModel {
  const template: PidTemplate = TEMPLATES[templateSlug] ?? TEMPLATES["crude-transfer"];
  const rng = mulberry32(hashSeed(`${templateSlug}:${seed}`));

  // Deterministic ids: key → uuid
  const idMap = new Map<string, string>();
  for (const c of template.components) idMap.set(c.key, uuid4(rng));

  // One seeded misclassification to make review meaningful: swap a gate valve
  // type at low confidence.
  const gateKeys = template.components
    .filter((c) => c.type === "gate_valve")
    .map((c) => c.key);
  const misKey =
    gateKeys.length > 0 ? gateKeys[Math.floor(rng() * gateKeys.length)] : null;

  const components: SyntheticComponent[] = template.components.map((c: TemplateComponent) => {
    const jitter = (n: number) => Math.round((rng() - 0.5) * n);
    const bbox = bboxFor(c.position, c.size);
    const jittered: BoundingBox = {
      x1: bbox.x1 + jitter(4),
      y1: bbox.y1 + jitter(4),
      x2: bbox.x2 + jitter(4),
      y2: bbox.y2 + jitter(4),
    };
    const baseConf = 0.9 + rng() * 0.09;
    const confidence = c.key === misKey ? 0.52 + rng() * 0.08 : baseConf;
    const type: SymbolType =
      c.key === misKey ? ("globe_valve" as SymbolType) : c.type;
    return {
      id: idMap.get(c.key)!,
      key: c.key,
      type,
      tag: c.tag,
      description: c.description ?? null,
      bbox: jittered,
      position: { x: c.position[0], y: c.position[1] },
      properties: { ...c.properties, true_type: c.type, misclassified: c.key === misKey },
    };
  });

  const connections: SyntheticConnection[] = template.connections.map((c: TemplateConnection) => ({
    id: uuid4(rng),
    key: c.key,
    fromId: idMap.get(c.from)!,
    toId: idMap.get(c.to)!,
    type: c.type,
    lineSpec: c.lineSpec ?? null,
    path: c.path.map(([x, y]) => ({ x, y })),
    properties: { ...c.properties },
  }));

  // ─── Build DetectionResult (the contract the review UI consumes) ──────────
  const symbols: SymbolDetection[] = components.map((c) => ({
    id: c.id,
    symbol_type: c.type,
    bbox: c.bbox,
    confidence: Number(c.properties.det_conf ?? 0.9 + rng() * 0.09),
    connection_points: connectionPointsFor(c.bbox),
    tag: c.tag,
    is_verified: false,
  }));

  const texts: TextDetection[] = [];
  components.forEach((c, idx) => {
    if (!c.tag) return;
    texts.push({
      text: c.tag,
      bbox: {
        x1: c.bbox.x1 - 10,
        y1: c.bbox.y1 - 24,
        x2: c.bbox.x1 + 58,
        y2: c.bbox.y1 - 4,
      },
      confidence: 0.88 + rng() * 0.11,
      text_type: classifyText(c.tag) as TextDetection["text_type"],
      associated_symbol_idx: idx,
    });
  });
  // Line numbers along a few process paths
  for (const conn of connections) {
    if (conn.type !== "process_pipe" || !conn.lineSpec) continue;
    if (rng() > 0.45) continue;
    const mid = conn.path[Math.floor(conn.path.length / 2)] ?? conn.path[0];
    texts.push({
      text: conn.lineSpec,
      bbox: { x1: Math.round(mid.x) - 10, y1: Math.round(mid.y) - 30, x2: Math.round(mid.x) + 90, y2: Math.round(mid.y) - 10 },
      confidence: 0.75 + rng() * 0.2,
      text_type: "LINE_NUMBER" as const,
      associated_symbol_idx: null,
    });
  }
  // Title block
  texts.push(
    { text: template.title, bbox: { x1: 1160, y1: 920, x2: 1560, y2: 946 }, confidence: 0.99, text_type: "TITLE" as const, associated_symbol_idx: null },
    { text: `DWG ${template.drawingNumber} REV ${template.revision}`, bbox: { x1: 1160, y1: 948, x2: 1560, y2: 972 }, confidence: 0.99, text_type: "SPEC" as const, associated_symbol_idx: null },
    { text: `${template.unit} — ${template.area}`, bbox: { x1: 1160, y1: 972, x2: 1560, y2: 992 }, confidence: 0.98, text_type: "NOTE" as const, associated_symbol_idx: null },
  );

  const lines: LineDetection[] = connections.map((c) => {
    const fromIdx = components.findIndex((x) => x.id === c.fromId);
    const toIdx = components.findIndex((x) => x.id === c.toId);
    return {
      line_type: c.type as LineDetection["line_type"],
      path: c.path,
      from_symbol_idx: fromIdx >= 0 ? fromIdx : null,
      to_symbol_idx: toIdx >= 0 ? toIdx : null,
      line_spec: c.lineSpec,
    };
  });

  const detection: DetectionResult = {
    symbols,
    texts,
    lines,
    processing_time_ms: 800 + Math.floor(rng() * 2200),
    model_version: "mock-detector-1.0 (TRAINING-DEFERRED: yolov8l pending)",
  };

  const quality = Number((0.86 + rng() * 0.11).toFixed(3));

  return {
    meta: {
      slug: template.slug,
      drawingNumber: template.drawingNumber,
      title: template.title,
      unit: template.unit,
      area: template.area,
      revision: template.revision,
    },
    components,
    connections,
    detection,
    quality,
  };
}
