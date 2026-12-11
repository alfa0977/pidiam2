/**
 * Digitization pipeline — merges the vision detection with the PDF text
 * layer into domain components/connections (the SeedComponent shape the
 * rest of the system already speaks), classifies text lines, computes the
 * quality score, and provides a text-only fallback when the vision model
 * is unavailable.
 */

import type { BoundingBox, Point, SymbolType, TextDetection, TextType } from "./contracts";
import type { SeedComponent, SeedConnection } from "./seed-pid";
import type { TextLine } from "./document";
import type { VisionDetection } from "./vision-detect";

/** Tag shape: 1-4 letters, dash, 1-4 digits, optional single-letter suffix. */
const TAG_RE = /^([A-Z]{1,4})-(\d{1,4})([A-Z]?)$/;

function normTag(t: string): string {
  return t.trim().toUpperCase();
}

function isTagLike(text: string): boolean {
  return TAG_RE.test(normTag(text));
}

/** Instrument bubbles: prefix length ≥ 2 and 2nd letter in the ISA set. */
function isInstrumentTag(text: string): boolean {
  const m = TAG_RE.exec(normTag(text));
  if (!m) return false;
  const prefix = m[1];
  if (!prefix || prefix.length < 2) return false;
  const second = prefix[1];
  return second === "V" ? false : "TICASDG".includes(second);
}

/** Heuristic symbol type from a tag prefix (text-only fallback / typing). */
export function tagToSymbolType(text: string): SymbolType {
  const m = TAG_RE.exec(normTag(text));
  const prefix = m?.[1] ?? "";
  switch (prefix) {
    case "P":
      return "centrifugal_pump";
    case "T":
    case "TK":
      return "atmospheric_tank";
    case "V":
    case "D":
      return "pressure_vessel";
    case "E":
      return "heat_exchanger";
    case "AC":
      return "air_cooler";
    case "C":
      return "centrifugal_compressor";
    case "K":
      return "reciprocating_compressor";
    case "HV":
    case "GV":
      return "gate_valve";
    case "BV":
      return "ball_valve";
    case "FV":
    case "LV":
    case "TV":
      return "control_valve";
    case "CV":
    case "NRV":
      return "check_valve";
    case "SV":
    case "PSV":
      return "safety_valve";
    case "FT":
      return "flow_transmitter";
    case "PT":
      return "pressure_transmitter";
    case "LT":
      return "level_transmitter";
    case "TT":
      return "temperature_transmitter";
    case "LA":
    case "LI":
    case "PA":
    case "PI":
    case "PG":
    case "DI":
    case "GI":
    case "AI":
      return "indicator";
    default:
      if (prefix.endsWith("IC")) return "controller"; // FIC/TIC/PIC/LIC/AIC
      return "junction";
  }
}

/** Classify one text line for the texts[] detection list. */
export function classifyText(text: string, fontSize: number): TextType {
  const t = text.trim();
  if (fontSize >= 12) return "TITLE";
  if (/P&ID|REV|SHEET|DWG|DRAWING|SCALE/i.test(t)) return "TITLE";
  if (isTagLike(t)) {
    return isInstrumentTag(t) ? "INSTRUMENT_TAG" : "EQUIPMENT_TAG";
  }
  if (/(?:DN|PN|NPS|SDR)\s?-?\d/i.test(t) || /[″"]/.test(t)) return "LINE_NUMBER";
  if (/^[A-Z]{2,3}$/.test(normTag(t))) return "INSTRUMENT_TAG"; // in-bubble label (FT, FIC)
  return "NOTE";
}

export interface PipelineOutput {
  components: SeedComponent[];
  connections: SeedConnection[];
  texts: TextDetection[];
  qualityScore: number;
  stats: {
    symbols: number;
    tagged: number;
    connections: number;
    droppedConnections: number;
    textLines: number;
  };
}

function center(b: BoundingBox): Point {
  return { x: Math.round((b.x1 + b.x2) / 2), y: Math.round((b.y1 + b.y2) / 2) };
}

/** Merge vision detections + PDF text lines into domain objects. */
export function mergeExtraction(
  vision: VisionDetection,
  textLines: TextLine[],
): PipelineOutput {
  // index text lines by normalized text
  const linesByTag = new Map<string, TextLine>();
  const unclaimed: TextLine[] = [];
  for (const line of textLines) {
    const key = normTag(line.text);
    if (isTagLike(line.text)) {
      if (!linesByTag.has(key)) linesByTag.set(key, line);
    }
    unclaimed.push(line);
  }
  const claimed = new Set<TextLine>();

  const symbols = vision.symbols;
  const tagBboxByIndex = new Map<number, BoundingBox>();

  // pass 1: exact tag matches claim their text line
  symbols.forEach((s, i) => {
    if (!s.tag) return;
    const line = linesByTag.get(normTag(s.tag));
    if (line) {
      claimed.add(line);
      tagBboxByIndex.set(i, {
        x1: Math.round(line.x),
        y1: Math.round(line.y),
        x2: Math.round(line.x + line.w),
        y2: Math.round(line.y + line.h),
      });
    }
  });

  // pass 2: untagged symbols snap to the nearest unclaimed tag-like line
  symbols.forEach((s, i) => {
    if (s.tag) return;
    const c = center(s.bbox);
    let best: TextLine | null = null;
    let bestD = 160; // px
    for (const line of unclaimed) {
      if (claimed.has(line) || !isTagLike(line.text)) continue;
      const lx = line.x + line.w / 2;
      const ly = line.y + line.h / 2;
      const d = Math.hypot(lx - c.x, ly - c.y);
      if (d < bestD) {
        bestD = d;
        best = line;
      }
    }
    if (best) {
      claimed.add(best);
      s.tag = normTag(best.text);
      tagBboxByIndex.set(i, {
        x1: Math.round(best.x),
        y1: Math.round(best.y),
        x2: Math.round(best.x + best.w),
        y2: Math.round(best.y + best.h),
      });
      s.confidence = Math.min(1, s.confidence + 0.05);
    }
  });

  // dedupe repeated tags (VLMs occasionally double-report): keep highest conf
  const seen = new Map<string, number>();
  const kept: typeof symbols = [];
  const indexMap = new Map<number, number>(); // old → new index
  symbols.forEach((s, i) => {
    const key = s.tag ? normTag(s.tag) : null;
    if (key !== null && seen.has(key)) {
      const prev = seen.get(key) as number;
      const prevSym = kept[prev];
      if (s.confidence > prevSym.confidence) {
        indexMap.set(i, prev);
        indexMap.set(prev, -1);
        kept[prev] = s;
      } else {
        return;
      }
    } else {
      if (key !== null) seen.set(key, kept.length);
      indexMap.set(i, kept.length);
      kept.push(s);
    }
  });

  // domain components
  const components: SeedComponent[] = kept.map((s, i) => ({
    tag: s.tag ?? `SYM-${String(i + 1).padStart(2, "0")}`,
    type: s.symbol_type,
    position: center(s.bbox),
    description: `detected by vision model (${s.symbol_type.replace(/_/g, " ")})`,
    confidence: s.confidence,
    isVerified: false,
  }));

  // connections: resolve tags → components, dedupe, default paths
  const idxByTag = new Map<string, number>();
  components.forEach((c, i) => idxByTag.set(normTag(c.tag), i));
  const seenConn = new Set<string>();
  const connections: SeedConnection[] = [];
  let dropped = 0;
  for (const conn of vision.connections) {
    const fromTag = conn.from_tag ? normTag(conn.from_tag) : null;
    const toTag = conn.to_tag ? normTag(conn.to_tag) : null;
    if (!fromTag || !toTag || !idxByTag.has(fromTag) || !idxByTag.has(toTag)) {
      dropped += 1;
      continue;
    }
    if (fromTag === toTag) {
      dropped += 1;
      continue;
    }
    const key = `${fromTag}|${toTag}|${conn.line_type}`;
    if (seenConn.has(key)) {
      dropped += 1;
      continue;
    }
    seenConn.add(key);
    const from = kept[idxByTag.get(fromTag) as number];
    const to = kept[idxByTag.get(toTag) as number];
    let path: Point[] = conn.path;
    if (path.length < 2) {
      const a = center(from.bbox);
      const b = center(to.bbox);
      path = [a, { x: b.x, y: a.y }, b];
    }
    connections.push({
      fromTag: components[idxByTag.get(fromTag) as number].tag,
      toTag: components[idxByTag.get(toTag) as number].tag,
      type: conn.line_type,
      lineSpec: null,
      path,
    });
  }

  // texts: every PDF text line, classified + linked to its symbol
  const texts: TextDetection[] = unclaimed.map((line) => {
    let associated: number | null = null;
    for (const [oldIdx, newIdx] of indexMap) {
      if (newIdx === -1) continue;
      const sym = kept[newIdx];
      const tb = tagBboxByIndex.get(oldIdx);
      if (sym?.tag && tb && isSameLine(tb, line)) {
        associated = newIdx;
        break;
      }
    }
    return {
      text: line.text,
      bbox: {
        x1: Math.round(line.x),
        y1: Math.round(line.y),
        x2: Math.round(line.x + line.w),
        y2: Math.round(line.y + line.h),
      },
      confidence: associated !== null ? kept[associated].confidence : 0.9,
      text_type: classifyText(line.text, line.fontSize),
      associated_symbol_idx: associated,
    };
  });

  // quality score: confidence + tag coverage + connectivity
  const avgConf =
    kept.length > 0 ? kept.reduce((a, s) => a + s.confidence, 0) / kept.length : 0;
  const tagged = kept.filter((s) => s.tag !== null).length;
  const tagCov = kept.length > 0 ? tagged / kept.length : 0;
  const connCov =
    kept.length > 1 ? Math.min(1, connections.length / (kept.length - 1)) : 1;
  const qualityScore = Number((0.6 * avgConf + 0.25 * tagCov + 0.15 * connCov).toFixed(3));

  return {
    components,
    connections,
    texts,
    qualityScore,
    stats: {
      symbols: kept.length,
      tagged,
      connections: connections.length,
      droppedConnections: dropped,
      textLines: textLines.length,
    },
  };
}

function isSameLine(a: BoundingBox, line: TextLine): boolean {
  return (
    Math.abs(a.x1 - Math.round(line.x)) < 2 &&
    Math.abs(a.y1 - Math.round(line.y)) < 2
  );
}

/**
 * Text-only fallback (vision model unavailable): tag-like text lines become
 * low-confidence components typed by their tag prefix. No connections can
 * be derived from text alone — review remains the place to add them.
 */
export function textOnlyPipeline(textLines: TextLine[]): PipelineOutput {
  const components: SeedComponent[] = [];
  const texts: TextDetection[] = [];
  let n = 0;
  for (const line of textLines) {
    const idx = isTagLike(line.text) ? n : null;
    texts.push({
      text: line.text,
      bbox: {
        x1: Math.round(line.x),
        y1: Math.round(line.y),
        x2: Math.round(line.x + line.w),
        y2: Math.round(line.y + line.h),
      },
      confidence: 0.9,
      text_type: classifyText(line.text, line.fontSize),
      associated_symbol_idx: idx,
    });
    if (idx !== null) {
      const type = tagToSymbolType(line.text);
      components.push({
        tag: normTag(line.text),
        type,
        position: {
          x: Math.round(line.x + line.w / 2),
          y: Math.round(line.y + line.h / 2),
        },
        description: `derived from drawing text layer (${type.replace(/_/g, " ")})`,
        confidence: 0.35,
        isVerified: false,
      });
      n += 1;
    }
  }
  const qualityScore = Number((components.length > 0 ? 0.25 : 0.1).toFixed(3));
  return {
    components,
    connections: [],
    texts,
    qualityScore,
    stats: {
      symbols: components.length,
      tagged: components.length,
      connections: 0,
      droppedConnections: 0,
      textLines: texts.length,
    },
  };
}
