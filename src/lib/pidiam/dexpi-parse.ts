/**
 * DEXPI 2.0.1 NATIVE import — `parseDexpiXml`.
 *
 * The mirror of `buildDexpiXml` (dexpi.ts): reads the native DEXPI 2.0.1 XML
 * information model back into the editor's symbol/connection model, so an
 * uploaded file becomes an editable circuit:
 *
 *   Model
 *   └── Object Core/EngineeringModel
 *       ├── Components ConceptualModel → Plant/PlantModel
 *       │     (class names + TagName / PipingComponentNumber /
 *       │      ProcessInstrumentationFunctionNumber + actuated valves)
 *       ├── Components Diagram → Core/Diagram.Diagram
 *       │     └── Groups: RepresentationGroups — each Static carries a
 *       │        ShapeUsage (Shape ref + Position → symbol) or a
 *       │        ConnectorLine (Source/Target NodePosition refs +
 *       │        InnerPoints → connection)
 *       └── Components ShapeCatalogues (Shape Name → SymbolType)
 *
 * Imported coordinates stay in the diagram's mm space (Diagram Min/Max,
 * default A3 420×297); the import route scales them into editor canvas
 * space. Symbol type resolution order:
 *   1. ShapeUsage → catalogue Shape Name (PIDIAM exports SymbolType strings)
 *   2. Represents → conceptual object class (reverse of the export class map)
 *   3. actuated valve (ActuatingSystem → OperatedValveReference) → control_valve
 *   4. fallback junction
 *
 * ConnectorLine endpoints resolve through the owning RepresentationGroup's
 * NodePositions: each NodePosition maps to the nearest ShapeUsage centre in
 * the same group (exact for single-symbol groups; nearest disambiguates the
 * multi-symbol visual-only fallback group).
 *
 * Line type resolution: ConnectorLine Stroke DashStyle (PIDIAM draws signal
 * and electrical lines dashed, process solid) with an instrument-endpoint
 * fallback; electrical/signal both import as "signal" and stay editable.
 *
 * The discontinued Proteus dialect (PlantModel root + PlantInformation) is
 * rejected with an explicit message — re-export in native 2.0.1 to edit here.
 */
import { SYMBOL_TYPES, type LineType, type SymbolType } from "./types";
import type { Point } from "./contracts";
import { EQUIPMENT_CLASSES, INLINE_CLASSES, INSTRUMENT_TYPES } from "./dexpi";

// ─── Public contracts ───────────────────────────────────────────────────────

/** One imported symbol (diagram mm space). */
export interface DexpiImportSymbol {
  type: SymbolType;
  tag: string | null;
  /** Symbol centre in diagram mm coordinates. */
  position: Point;
}

/** One imported connection (diagram mm space, endpoint symbol indexes). */
export interface DexpiImportLine {
  from: number;
  to: number;
  type: LineType;
  /** Full polyline source→…→target in diagram mm coordinates. */
  path: Point[];
}

/** parseDexpiXml result (everything in diagram mm coordinates). */
export interface DexpiImport {
  /** Model/@name (imported drawing name). */
  modelName: string;
  /** Diagram extents (mm); A3 default when the file omits them. */
  canvas: { width: number; height: number };
  symbols: DexpiImportSymbol[];
  lines: DexpiImportLine[];
}

/** User-facing import failure (message surfaces in the API 422 body). */
export class DexpiParseError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "DexpiParseError";
  }
}

// ─── Minimal DOM-ish XML parser (no external deps) ─────────────────────────

interface XEl {
  tag: string;
  attrs: Record<string, string>;
  children: XEl[];
  text: string;
}

const ENTITIES: Record<string, string> = {
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  amp: "&",
};

function unescapeXml(s: string): string {
  return s.replace(/&(#?[0-9a-zA-Z]+);/g, (m, g: string) => {
    if (g.startsWith("#")) {
      const code = g.startsWith("#x") || g.startsWith("#X")
        ? Number.parseInt(g.slice(2), 16)
        : Number.parseInt(g.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[g] ?? m;
  });
}

/** Parse an XML document into a lightweight element tree. */
export function parseXmlTree(src: string): XEl {
  const stack: XEl[] = [];
  const roots: XEl[] = [];
  let i = 0;
  const n = src.length;
  const top = (): XEl => stack[stack.length - 1];

  const pushEl = (tag: string, attrs: Record<string, string>, selfClose: boolean): void => {
    const el: XEl = { tag, attrs, children: [], text: "" };
    if (stack.length === 0) roots.push(el);
    else top().children.push(el);
    if (!selfClose) stack.push(el);
  };

  while (i < n) {
    const open = src.indexOf("<", i);
    if (open < 0) break;
    if (open > i && stack.length > 0) {
      top().text += unescapeXml(src.slice(i, open));
    }
    if (src.startsWith("<!--", open)) {
      const close = src.indexOf("-->", open);
      if (close < 0) throw new DexpiParseError("unterminated XML comment");
      i = close + 3;
      continue;
    }
    if (src.startsWith("<![CDATA[", open)) {
      const close = src.indexOf("]]>", open);
      if (close < 0) throw new DexpiParseError("unterminated CDATA section");
      if (stack.length > 0) top().text += src.slice(open + 9, close);
      i = close + 3;
      continue;
    }
    if (src.startsWith("<?", open) || src.startsWith("<!", open)) {
      const close = src.indexOf(">", open);
      if (close < 0) throw new DexpiParseError("malformed XML declaration");
      i = close + 1;
      continue;
    }
    // element tag
    const closeLt = src.indexOf(">", open);
    if (closeLt < 0) throw new DexpiParseError("unterminated XML element");
    const inner = src.slice(open + 1, closeLt);
    if (inner.startsWith("/")) {
      const tag = inner.slice(1).trim();
      if (stack.length === 0 || top().tag !== tag) {
        throw new DexpiParseError(`unbalanced closing tag </${tag}>`);
      }
      stack.pop();
      i = closeLt + 1;
      continue;
    }
    const selfClose = inner.endsWith("/");
    const body = selfClose ? inner.slice(0, -1) : inner;
    const m = /^([A-Za-z_][\w.:-]*)\s*([\s\S]*)$/.exec(body);
    if (!m) throw new DexpiParseError(`malformed element <${body}>`);
    const attrs: Record<string, string> = {};
    const rest = m[2] ?? "";
    const attrRe = /([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(rest)) !== null) {
      attrs[am[1]] = unescapeXml(am[3] ?? am[4] ?? "");
    }
    pushEl(m[1], attrs, selfClose);
    i = closeLt + 1;
  }
  if (stack.length > 0) {
    throw new DexpiParseError(`unbalanced XML (unclosed <${top().tag}>)`);
  }
  if (roots.length === 0) throw new DexpiParseError("XML document is empty");
  return roots[0];
}

// ─── tree helpers ───────────────────────────────────────────────────────────

type ElPredicate = (el: XEl) => boolean;

function descendants(root: XEl, pred: ElPredicate, out: XEl[] = []): XEl[] {
  for (const c of root.children) {
    if (pred(c)) out.push(c);
    descendants(c, pred, out);
  }
  return out;
}

function firstDescendant(root: XEl, pred: ElPredicate): XEl | null {
  for (const c of root.children) {
    if (pred(c)) return c;
    const hit = firstDescendant(c, pred);
    if (hit) return hit;
  }
  return null;
}

const withType = (type: string): ElPredicate =>
  (el) => el.tag === "Object" && el.attrs.type === type;

/** All Data children of an element (or [] when absent). */
function dataEls(el: XEl): XEl[] {
  return el.children.filter((c) => c.tag === "Data");
}

/** <Data property="P"><String>text</String></Data> value (null when absent). */
function dataString(el: XEl, prop: string): string | null {
  for (const d of dataEls(el)) {
    if (d.attrs.property !== prop) continue;
    const s = d.children.find((c) => c.tag === "String");
    if (s) return s.text;
  }
  return null;
}

/** <Data property="P"><Double>v</Double></Data> value (null when absent). */
function dataDouble(el: XEl, prop: string): number | null {
  for (const d of dataEls(el)) {
    if (d.attrs.property !== prop) continue;
    const s = d.children.find((c) => c.tag === "Double");
    if (s) {
      const v = Number.parseFloat(s.text);
      if (Number.isFinite(v)) return v;
    }
  }
  return null;
}

/**
 * <Data property="Position"><AggregatedDataValue>…X/Y…</AggregatedDataValue>
 * </Data> — the shape/node coordinate (null when absent).
 */
function positionData(el: XEl): Point | null {
  for (const d of dataEls(el)) {
    if (d.attrs.property !== "Position") continue;
    for (const av of d.children) {
      if (av.tag !== "AggregatedDataValue") continue;
      const x = dataDouble(av, "X");
      const y = dataDouble(av, "Y");
      if (x !== null && y !== null) return { x, y };
    }
  }
  return null;
}

/** <References objects="#id" property="P"/> first target id (null when absent). */
function refId(el: XEl, prop: string): string | null {
  for (const r of el.children) {
    if (r.tag !== "References" || r.attrs.property !== prop) continue;
    const first = (r.attrs.objects ?? "").trim().split(/\s+/)[0] ?? "";
    if (first.startsWith("#") && first.length > 1) return first.slice(1);
  }
  return null;
}

/** Points in a <Data property="Points|InnerPoints"> payload. */
function dataPoints(el: XEl, prop: string): Point[] {
  const out: Point[] = [];
  for (const d of dataEls(el)) {
    if (d.attrs.property !== prop) continue;
    for (const av of d.children) {
      if (av.tag !== "AggregatedDataValue") continue;
      const x = dataDouble(av, "X");
      const y = dataDouble(av, "Y");
      if (x !== null && y !== null) out.push({ x, y });
    }
  }
  return out;
}

// ─── reverse class mapping ──────────────────────────────────────────────────

/** Inverted equipment/inline class maps + instrument fallback. */
const REVERSE_CLASS: Readonly<Record<string, SymbolType>> = (() => {
  const rev = new Map<string, SymbolType>();
  // inline first so shared strings (if any) resolve to the piping class
  for (const [type, klass] of Object.entries(INLINE_CLASSES)) {
    if (!rev.has(klass)) rev.set(klass, type as SymbolType);
  }
  for (const [type, klass] of Object.entries(EQUIPMENT_CLASSES)) {
    if (!rev.has(klass)) rev.set(klass, type as SymbolType);
  }
  rev.set("Plant/Instrumentation.ProcessInstrumentationFunction", "controller");
  return Object.fromEntries(rev) as Record<string, SymbolType>;
})();

const TYPE_BY_NAME = new Map<string, SymbolType>(
  SYMBOL_TYPES.map((t) => [t.toLowerCase(), t]),
);

function symbolTypeFor(shapeName: string | null, conceptualClass: string | null): SymbolType {
  if (shapeName) {
    const hit = TYPE_BY_NAME.get(shapeName.trim().toLowerCase());
    if (hit) return hit;
  }
  if (conceptualClass) {
    const hit = REVERSE_CLASS[conceptualClass];
    if (hit) return hit;
  }
  return "junction";
}

/** DashStyle hint of a ConnectorLine ("solid" | "dash" | null when absent). */
function strokeDashStyle(cl: XEl): "solid" | "dash" | null {
  for (const d of dataEls(cl)) {
    if (d.attrs.property !== "Stroke") continue;
    for (const av of d.children) {
      if (av.tag !== "AggregatedDataValue") continue;
      for (const ds of dataEls(av)) {
        if (ds.attrs.property !== "DashStyle") continue;
        const ref = ds.children.find((c) => c.tag === "DataReference");
        const data = ref?.attrs.data ?? "";
        if (data.endsWith(".Dash")) return "dash";
        if (data.endsWith(".Solid")) return "solid";
      }
    }
  }
  return null;
}

// ─── parseDexpiXml ──────────────────────────────────────────────────────────

export function parseDexpiXml(xml: string): DexpiImport {
  if (!xml.trim()) throw new DexpiParseError("uploaded file is empty");
  const root = parseXmlTree(xml);

  if (root.tag === "PlantModel" || root.tag === "PlantInformation") {
    throw new DexpiParseError(
      "legacy Proteus dialect detected (PlantModel root)",
      "The discontinued Proteus format is not importable. Re-export the drawing as native DEXPI 2.0.1 (Model root) — e.g. from DEXPI Studio — and upload again.",
    );
  }
  if (root.tag !== "Model") {
    throw new DexpiParseError(`expected a DEXPI <Model> root element, found <${root.tag}>`);
  }
  const modelName = root.attrs.name?.trim() || "IMPORTED-PID";

  // ── id index (every element carrying an id) ─────────────────────────────
  const byId = new Map<string, XEl>();
  for (const el of descendants(root, (el) => el.tag === "Object" && !!el.attrs.id)) {
    byId.set(el.attrs.id as string, el);
  }

  // ── shape catalogue: shape id → SymbolType-ish Name ───────────────────
  const shapeNameById = new Map<string, string>();
  for (const shape of descendants(root, withType("Core/Diagram.Shape"))) {
    if (!shape.attrs.id) continue;
    const name = dataString(shape, "Name");
    if (name) shapeNameById.set(shape.attrs.id, name);
  }

  // ── conceptual layer: class + tag + actuated valves by id ──────────────
  const actuatedIds = new Set<string>();
  for (const act of descendants(root, withType("Plant/Instrumentation.ActuatingSystem"))) {
    for (const ovr of descendants(act, withType("Plant/Instrumentation.OperatedValveReference"))) {
      const valveId = refId(ovr, "Valve");
      if (valveId) actuatedIds.add(valveId);
    }
  }
  const conceptualTag = (id: string): string | null => {
    const el = byId.get(id);
    if (!el) return null;
    return (
      dataString(el, "TagName") ??
      dataString(el, "PipingComponentNumber") ??
      dataString(el, "ProcessInstrumentationFunctionNumber") ??
      dataString(el, "ActuatingSystemNumber") ??
      null
    );
  };
  const conceptualClass = (id: string): string | null => byId.get(id)?.attrs.type ?? null;

  // ── diagram layer ──────────────────────────────────────────────────────
  const diagram = firstDescendant(root, withType("Core/Diagram.Diagram"));
  if (!diagram) {
    throw new DexpiParseError(
      "no Core/Diagram.Diagram found",
      "The file carries no visual (diagram) layer, so there is no circuit to show in the editor.",
    );
  }
  const maxX = dataDouble(diagram, "MaxX") ?? 420;
  const maxY = dataDouble(diagram, "MaxY") ?? 297;
  const minX = dataDouble(diagram, "MinX") ?? 0;
  const minY = dataDouble(diagram, "MinY") ?? 0;
  const canvas = {
    width: Math.max(10, maxX - minX),
    height: Math.max(10, maxY - minY),
  };

  const groups = descendants(
    diagram,
    (el) => el.tag === "Object" && el.attrs.type === "Core/Diagram.RepresentationGroup",
  );

  // ── pass 1: symbol groups (RepresentationGroups with ShapeUsages) ──────
  const symbols: DexpiImportSymbol[] = [];
  const symbolByNp = new Map<string, number>(); // np id → symbol index
  interface LineCandidate {
    connector: XEl; // Core/Diagram.ConnectorLine element
  }
  const lineCandidates: LineCandidate[] = [];

  for (const g of groups) {
    // NodePositions of this group: <Components property="NodePositions">
    const npPos = new Map<string, Point>();
    for (const box of g.children) {
      if (box.tag !== "Components" || box.attrs.property !== "NodePositions") continue;
      for (const npObj of box.children) {
        if (npObj.tag !== "Object" || !npObj.attrs.id) continue;
        const pos = positionData(npObj);
        if (pos) npPos.set(npObj.attrs.id, pos);
      }
    }

    // Statics: ShapeUsage (symbol) / Text (tag) / ConnectorLine (line)
    // — collected per Static so a multi-symbol fallback group keeps each
    //   symbol's own tag text
    interface StaticInfo {
      shapeUsages: XEl[];
      texts: string[];
    }
    const statics: StaticInfo[] = [];
    for (const box of g.children) {
      if (box.tag !== "Components" || box.attrs.property !== "Groups") continue;
      for (const staticEl of box.children) {
        if (staticEl.tag !== "Object" || staticEl.attrs.type !== "Core/Diagram.Static") continue;
        const elements = staticEl.children.find(
          (c) => c.tag === "Components" && c.attrs.property === "Elements",
        );
        if (!elements) continue;
        const info: StaticInfo = { shapeUsages: [], texts: [] };
        for (const el of elements.children) {
          if (el.tag !== "Object") continue;
          if (el.attrs.type === "Core/Diagram.ShapeUsage") info.shapeUsages.push(el);
          if (el.attrs.type === "Core/Diagram.ConnectorLine") {
            lineCandidates.push({ connector: el });
          }
          if (el.attrs.type === "Core/Diagram.Text") {
            const t = dataString(el, "Text");
            if (t && t.trim()) info.texts.push(t.trim());
          }
        }
        if (info.shapeUsages.length > 0 || info.texts.length > 0) statics.push(info);
      }
    }

    if (statics.every((s) => s.shapeUsages.length === 0)) continue; // line/fallback-empty group

    const representsId = refId(g, "Represents");
    const conceptualId = representsId && byId.has(representsId) ? representsId : null;

    // import every ShapeUsage as one symbol each, tagged from its own Static
    const addedIdx: number[] = [];
    for (const staticInfo of statics) {
      for (const su of staticInfo.shapeUsages) {
        const pos = positionData(su) ?? { x: 0, y: 0 };
        const shapeRef = refId(su, "Shape");
        const shapeName = shapeRef ? shapeNameById.get(shapeRef) ?? null : null;
        const cClass = conceptualId ? conceptualClass(conceptualId) : null;
        let type = symbolTypeFor(shapeName, cClass);
        // a valve referenced by an ActuatingSystem is a control valve
        if (type === "globe_valve" && conceptualId && actuatedIds.has(conceptualId)) {
          type = "control_valve";
        }
        let tag: string | null = staticInfo.texts.length > 0 ? staticInfo.texts[0] : null;
        if (!tag && conceptualId) tag = conceptualTag(conceptualId);
        symbols.push({ type, tag, position: { x: pos.x, y: pos.y } });
        addedIdx.push(symbols.length - 1);
      }
    }

    // map this group's NodePositions to the nearest symbol centre in the
    // group (exact for single-symbol groups; disambiguates the multi-symbol
    // visual-only fallback group)
    for (const [npId, np] of npPos) {
      let best = -1;
      let bestD = Number.POSITIVE_INFINITY;
      for (const idx of addedIdx) {
        const c = symbols[idx].position;
        const d = (c.x - np.x) ** 2 + (c.y - np.y) ** 2;
        if (d < bestD) {
          bestD = d;
          best = idx;
        }
      }
      if (best >= 0) symbolByNp.set(npId, best);
    }
  }

  // ── pass 2: ConnectorLines → connections ────────────────────────────────
  const npPosById = new Map<string, Point>();
  for (const g of groups) {
    for (const box of g.children) {
      if (box.tag !== "Components" || box.attrs.property !== "NodePositions") continue;
      for (const npObj of box.children) {
        if (npObj.tag !== "Object" || !npObj.attrs.id) continue;
        const pos = positionData(npObj);
        if (pos) npPosById.set(npObj.attrs.id, pos);
      }
    }
  }

  const lines: DexpiImportLine[] = [];
  for (const { connector } of lineCandidates) {
    const srcNp = refId(connector, "Source");
    const tgtNp = refId(connector, "Target");
    if (!srcNp || !tgtNp) continue;
    const from = symbolByNp.get(srcNp);
    const to = symbolByNp.get(tgtNp);
    if (from === undefined || to === undefined || from === to) continue;

    const srcPos = npPosById.get(srcNp) ?? symbols[from].position;
    const tgtPos = npPosById.get(tgtNp) ?? symbols[to].position;
    const inner = dataPoints(connector, "InnerPoints");

    const dash = strokeDashStyle(connector);
    const bothInstrument =
      INSTRUMENT_TYPES.has(symbols[from]?.type ?? "junction") &&
      INSTRUMENT_TYPES.has(symbols[to]?.type ?? "junction");
    const type: LineType =
      dash === "dash" || (dash === null && bothInstrument) ? "signal" : "process_pipe";

    const path: Point[] = [srcPos, ...inner, tgtPos];
    lines.push({ from, to, type, path });
  }

  if (symbols.length === 0) {
    throw new DexpiParseError(
      "no symbols found in the diagram layer",
      "Expected RepresentationGroups with ShapeUsage elements (visuals). A conceptual-only file has nothing to render.",
    );
  }

  return { modelName, canvas, symbols, lines };
}
