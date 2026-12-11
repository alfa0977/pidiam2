/**
 * DEXPI 2.0.1 NATIVE export + engineering validation.
 *
 * `buildDexpiXml` emits the native DEXPI 2.0.1 XML information model (the
 * format pyDEXPI 2.3 / DEXPI Studio read natively):
 *
 *   Model
 *   ├── Import Core/Plant/Process  (profiles @ https://data.dexpi.org 2.0.1)
 *   └── Object Core/EngineeringModel
 *       ├── Components ConceptualModel → Plant/PlantModel
 *       │     ├── ActuatingSystems               (control valves → OperatedValveReference)
 *       │     ├── PipingNetworkSystems           (chain → System → Segment [Pipe + Items])
 *       │     ├── ProcessInstrumentationFunctions (bubbles + nested signal conveyors)
 *       │     └── TaggedPlantItems               (equipment + Nozzles + PipingNodes)
 *       ├── Components Diagram → Core/Diagram.Diagram
 *       │     └── Groups: Border, one RepresentationGroup per conceptual
 *       │        item (ShapeUsage + tag Text + NodePositions), one fallback
 *       │        group (Represents PlantModel) for visual-only symbols, and
 *       │        one group per drawn line (ConnectorLine between the
 *       │        endpoints' NodePositions).
 *       └── Components ShapeCatalogues → "PIDIAM" (ISA-5.1 style geometry)
 *
 * NO PlantModel root element and NO PlantInformation anywhere — that dialect
 * is the discontinued Proteus format which pyDEXPI routes to a legacy
 * serializer (deprecation warning, no visuals in DEXPI Studio).
 *
 * Topology: process-pipe/hydraulic edges are chained through 2-degree inline
 * items (valves, reducers) between boundaries (equipment, ≥3-way junctions,
 * dead-end items); each chain becomes one PipingNetworkSystem with one
 * PipingNetworkSegment — one Pipe connection per chain edge, so the run
 * runs nozzle → middle items → boundary item with every item entered and
 * left exactly once (the Proteus segment convention pyDEXPI's
 * segment_linear_order rule checks), and the segment itself references the
 * first hop's source and the last hop's target. Signal/electrical lines
 * between two instrument functions become SignalConveyingFunctions nested
 * under the source function.
 *
 * All ids match `[A-Za-z_][A-Za-z_0-9]*` (Sym1, Noz1, Pn1, Vlv1, Sys1, Seg1,
 * Pip1, Pif1, Np1, Shp1…); `#id` references resolve inside the file.
 * `validateDexpi` re-builds the native file, structurally checks it (root is
 * Model with an EngineeringModel, PlantModel present, references resolve,
 * ShapeUsage shapes resolve, ConnectorLines end on NodePositions, segment
 * refs match their first/last connection, every type string in KNOWN_CLASSES)
 * and merges those violations with the drawing's engineering product rules.
 */
import type { SymbolType, ValidationReport, ValidationViolation } from "./types";
import type { SeedComponent, SeedConnection } from "./seed-pid";
import type { Point } from "./contracts";

export const DEXPI_SPEC_VERSION = "2.0.1";

// ─── Known DEXPI classes (everything this exporter may emit) ────────────────

/**
 * All DEXPI type strings the exporter may emit. Verified against
 * pyDEXPI 2.3.0 `get_dexpi_package_mapping()` — unknown class strings are
 * discarded by the strict native loader, so validation flags them.
 */
export const KNOWN_CLASSES: ReadonlySet<string> = new Set<string>([
  "Core/EngineeringModel",
  "Plant/PlantModel",
  // Process equipment
  "Plant/ProcessEquipment.CentrifugalPump",
  "Plant/ProcessEquipment.ReciprocatingPump",
  "Plant/ProcessEquipment.Tank",
  "Plant/ProcessEquipment.PressureVessel",
  "Plant/ProcessEquipment.Vessel",
  "Plant/ProcessEquipment.Separator",
  "Plant/ProcessEquipment.TubularHeatExchanger",
  "Plant/ProcessEquipment.CentrifugalCompressor",
  "Plant/ProcessEquipment.ReciprocatingCompressor",
  "Plant/ProcessEquipment.Nozzle",
  // Piping
  "Plant/Piping.PipingNetworkSystem",
  "Plant/Piping.PipingNetworkSegment",
  "Plant/Piping.Pipe",
  "Plant/Piping.GateValve",
  "Plant/Piping.GlobeValve",
  "Plant/Piping.BallValve",
  "Plant/Piping.ButterflyValve",
  "Plant/Piping.SwingCheckValve",
  "Plant/Piping.SpringLoadedGlobeSafetyValve",
  "Plant/Piping.BlindFlange",
  "Plant/Piping.PipeReducer",
  "Plant/Piping.PipeTee",
  "Plant/Piping.PipingNode",
  // Instrumentation
  "Plant/Instrumentation.ProcessInstrumentationFunction",
  "Plant/Instrumentation.SignalConveyingFunction",
  "Plant/Instrumentation.ActuatingSystem",
  "Plant/Instrumentation.OperatedValveReference",
  // Diagram
  "Core/Diagram.Diagram",
  "Core/Diagram.RepresentationGroup",
  "Core/Diagram.Static",
  "Core/Diagram.Border",
  "Core/Diagram.ShapeUsage",
  "Core/Diagram.ConnectorLine",
  "Core/Diagram.Text",
  "Core/Diagram.PolyLine",
  "Core/Diagram.Polygon",
  "Core/Diagram.Ellipse",
  "Core/Diagram.ShapeCatalogue",
  "Core/Diagram.Shape",
  "Plant/Diagram.PipingNodePosition",
  "Plant/Diagram.InstrumentationNodePosition",
]);

/** Inline value object types used inside AggregatedDataValue elements. */
const KNOWN_VALUE_TYPES: ReadonlySet<string> = new Set<string>([
  "Core/Diagram.Point",
  "Core/Diagram.Color",
  "Core/Diagram.Stroke",
]);

/** Enum type prefixes accepted in DataReference elements. */
const KNOWN_ENUM_PREFIXES: readonly string[] = [
  "Core/Diagram.DashStyle.",
  "Core/Diagram.FillStyle.",
  "Core/Diagram.TextAlignment.",
  "Plant/Instrumentation.SignalConveyingTypeClassification.",
];

/** NodePosition classes a ConnectorLine endpoint may reference. */
const NODE_POSITION_CLASSES: ReadonlySet<string> = new Set<string>([
  "Core/Diagram.NodePosition",
  "Plant/Diagram.PipingNodePosition",
  "Plant/Diagram.InstrumentationNodePosition",
]);

// ─── SymbolType → DEXPI class mapping ───────────────────────────────────────

/** Equipment symbols → ProcessEquipment classes under TaggedPlantItems. */
const EQUIPMENT_CLASSES: Readonly<Partial<Record<SymbolType, string>>> = {
  centrifugal_pump: "Plant/ProcessEquipment.CentrifugalPump",
  positive_displacement_pump: "Plant/ProcessEquipment.ReciprocatingPump",
  atmospheric_tank: "Plant/ProcessEquipment.Tank",
  pressure_vessel: "Plant/ProcessEquipment.PressureVessel",
  reactor: "Plant/ProcessEquipment.Vessel", // DEXPI 2.0.1 has no Reactor class
  separator: "Plant/ProcessEquipment.Separator",
  heat_exchanger: "Plant/ProcessEquipment.TubularHeatExchanger",
  air_cooler: "Plant/ProcessEquipment.TubularHeatExchanger", // no AirCooler class
  centrifugal_compressor: "Plant/ProcessEquipment.CentrifugalCompressor",
  reciprocating_compressor: "Plant/ProcessEquipment.ReciprocatingCompressor",
};

/**
 * Inline piping symbols → PipingNetworkSegmentItem classes. Every one of
 * these classes implements PipingSourceItem + PipingTargetItem in pyDEXPI,
 * so a Pipe connection may reference them as segment ends.
 */
const INLINE_CLASSES: Readonly<Partial<Record<SymbolType, string>>> = {
  gate_valve: "Plant/Piping.GateValve",
  globe_valve: "Plant/Piping.GlobeValve",
  ball_valve: "Plant/Piping.BallValve",
  butterfly_valve: "Plant/Piping.ButterflyValve",
  check_valve: "Plant/Piping.SwingCheckValve",
  safety_valve: "Plant/Piping.SpringLoadedGlobeSafetyValve",
  control_valve: "Plant/Piping.GlobeValve", // actuator modeled separately
  reducer: "Plant/Piping.PipeReducer",
  blind_flange: "Plant/Piping.BlindFlange",
  junction: "Plant/Piping.PipeTee", // only with 3+ connections (see inlineClassFor)
};

/** Instrument bubbles → ProcessInstrumentationFunction. */
const INSTRUMENT_TYPES: ReadonlySet<SymbolType> = new Set<SymbolType>([
  "level_transmitter",
  "flow_transmitter",
  "pressure_transmitter",
  "temperature_transmitter",
  "controller",
  "indicator",
  "actuator",
]);

const PROCESS_LINE_TYPES: ReadonlySet<string> = new Set(["process_pipe", "hydraulic"]);
// strainer + unknown symbols are visual-only (no DEXPI class of ours).

// ─── Small helpers ──────────────────────────────────────────────────────────

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function unesc(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** xsd:double literal with at least one decimal place. */
function num(n: number): string {
  if (!Number.isFinite(n)) return "0.0";
  const r = Math.round(n * 1000) / 1000;
  const s = String(r);
  return s.includes(".") ? s : `${s}.0`;
}

const ID_RE = /^[A-Za-z_][A-Za-z_0-9]*$/;

/** Sanitize a drawing name into a Model/@name identifier. */
function modelName(raw: string): string {
  let s = raw.replace(/[^A-Za-z_0-9]/g, "_").replace(/^_+/, "");
  if (s.length === 0) s = "PID1AM";
  if (/^[0-9]/.test(s)) s = `PID_${s}`;
  return s;
}

/** Unique, pattern-safe id minting (Sym1, Noz1, Pn1, Sys1, Pip1…). */
class Ids {
  private used = new Set<string>();
  private counters = new Map<string, number>();
  next(base: string): string {
    let n = (this.counters.get(base) ?? 0) + 1;
    let id = `${base}${n}`;
    while (this.used.has(id)) {
      n += 1;
      id = `${base}${n}`;
    }
    this.counters.set(base, n);
    this.used.add(id);
    return id;
  }
}

// ─── XML fragments ──────────────────────────────────────────────────────────

class Xml {
  lines: string[] = [];
  add(depth: number, s: string): void {
    this.lines.push(`${"  ".repeat(depth)}${s}`);
  }
  toString(): string {
    return `${this.lines.join("\n")}\n`;
  }
}

function dataString(prop: string, value: string): string {
  return `<Data property="${prop}"><String>${esc(value)}</String></Data>`;
}

function refLine(prop: string, id: string): string {
  return `<References objects="#${id}" property="${prop}"/>`;
}

function pointValue(x: number, y: number): string {
  return (
    `<AggregatedDataValue type="Core/Diagram.Point">` +
    `<Data property="X"><Double>${num(x)}</Double></Data>` +
    `<Data property="Y"><Double>${num(y)}</Double></Data>` +
    `</AggregatedDataValue>`
  );
}

function colorValue(b: number, g: number, r: number): string {
  return (
    `<AggregatedDataValue type="Core/Diagram.Color">` +
    `<Data property="B"><Integer>${b}</Integer></Data>` +
    `<Data property="G"><Integer>${g}</Integer></Data>` +
    `<Data property="R"><Integer>${r}</Integer></Data>` +
    `</AggregatedDataValue>`
  );
}

type DashStyleName = "Solid" | "Dash";

function strokeValue(dash: DashStyleName, width: number): string {
  return (
    `<Data property="Stroke"><AggregatedDataValue type="Core/Diagram.Stroke">` +
    `<Data property="Color">${colorValue(0, 0, 0)}</Data>` +
    `<Data property="DashStyle"><DataReference data="Core/Diagram.DashStyle.${dash}"/></Data>` +
    `<Data property="Width"><Double>${num(width)}</Double></Data>` +
    `</AggregatedDataValue></Data>`
  );
}

function pointData(prop: string, x: number, y: number): string {
  return `<Data property="${prop}">${pointValue(x, y)}</Data>`;
}

function fillStyleData(solid: boolean): string {
  return (
    `<Data property="FillStyle"><DataReference data="Core/Diagram.FillStyle.${solid ? "Solid" : "Transparent"}"/></Data>`
  );
}

function alignmentData(): string {
  return `<Data property="Alignment"><DataReference data="Core/Diagram.TextAlignment.CenterCenter"/></Data>`;
}

// ─── Shape geometry (ISA-5.1 style, ported from pid-canvas.tsx) ────────────

type ShapePrim =
  | { k: "poly"; pts: readonly (readonly [number, number])[]; dash?: DashStyleName }
  | { k: "pgon"; pts: readonly (readonly [number, number])[]; solid: boolean }
  | { k: "ell"; cx: number; cy: number; rx: number; ry: number; solid: boolean }
  | { k: "text"; x: number; y: number; size: number; text: string };

/** Symbol body size in canvas px (drives tag text placement). */
const EXTENTS: Readonly<Record<SymbolType, { w: number; h: number }>> = {
  centrifugal_pump: { w: 54, h: 60 },
  positive_displacement_pump: { w: 44, h: 44 },
  gate_valve: { w: 36, h: 34 },
  globe_valve: { w: 36, h: 34 },
  check_valve: { w: 36, h: 22 },
  ball_valve: { w: 36, h: 34 },
  butterfly_valve: { w: 36, h: 34 },
  control_valve: { w: 36, h: 42 },
  safety_valve: { w: 36, h: 60 },
  atmospheric_tank: { w: 138, h: 186 },
  pressure_vessel: { w: 76, h: 112 },
  reactor: { w: 76, h: 112 },
  separator: { w: 76, h: 112 },
  heat_exchanger: { w: 126, h: 58 },
  air_cooler: { w: 126, h: 58 },
  centrifugal_compressor: { w: 54, h: 54 },
  reciprocating_compressor: { w: 44, h: 44 },
  level_transmitter: { w: 40, h: 40 },
  flow_transmitter: { w: 40, h: 40 },
  pressure_transmitter: { w: 40, h: 40 },
  temperature_transmitter: { w: 40, h: 40 },
  controller: { w: 40, h: 40 },
  indicator: { w: 40, h: 40 },
  actuator: { w: 18, h: 26 },
  reducer: { w: 32, h: 22 },
  strainer: { w: 26, h: 18 },
  blind_flange: { w: 31, h: 14 },
  junction: { w: 8, h: 8 },
};

/** Instrument bubble letters (ISA-5.1 type letters by symbol type). */
const INSTRUMENT_LETTERS: Readonly<Record<string, string>> = {
  level_transmitter: "LT",
  flow_transmitter: "FT",
  pressure_transmitter: "PT",
  temperature_transmitter: "TT",
  controller: "IC",
  indicator: "FI",
  actuator: "AC",
};

const SHAPE_GEOMETRY: Readonly<Record<SymbolType, readonly ShapePrim[]>> = {
  gate_valve: [
    { k: "pgon", pts: [[-18, -11], [-18, 11], [0, 0]], solid: true },
    { k: "pgon", pts: [[18, -11], [18, 11], [0, 0]], solid: true },
    { k: "poly", pts: [[0, 0], [0, -13]] },
    { k: "poly", pts: [[-7, -13], [7, -13]] },
  ],
  globe_valve: [
    { k: "pgon", pts: [[-18, -11], [-18, 11], [0, 0]], solid: true },
    { k: "pgon", pts: [[18, -11], [18, 11], [0, 0]], solid: true },
    { k: "poly", pts: [[0, 0], [0, -13]] },
    { k: "poly", pts: [[-7, -13], [7, -13]] },
    { k: "ell", cx: 0, cy: 0, rx: 4.5, ry: 4.5, solid: true },
  ],
  ball_valve: [
    { k: "pgon", pts: [[-18, -11], [-18, 11], [0, 0]], solid: true },
    { k: "pgon", pts: [[18, -11], [18, 11], [0, 0]], solid: true },
    { k: "poly", pts: [[0, 0], [0, -13]] },
    { k: "poly", pts: [[-7, -13], [7, -13]] },
    { k: "ell", cx: 0, cy: 0, rx: 5, ry: 5, solid: false },
  ],
  butterfly_valve: [
    { k: "pgon", pts: [[-18, -11], [-18, 11], [0, 0]], solid: true },
    { k: "pgon", pts: [[18, -11], [18, 11], [0, 0]], solid: true },
    { k: "poly", pts: [[0, -9], [0, 9]] },
    { k: "poly", pts: [[0, 0], [0, -13]] },
    { k: "poly", pts: [[-7, -13], [7, -13]] },
  ],
  check_valve: [
    { k: "pgon", pts: [[-18, -11], [-18, 11], [0, 0]], solid: true },
    { k: "pgon", pts: [[18, -11], [18, 11], [0, 0]], solid: true },
    { k: "poly", pts: [[-10, 0], [8, 0]] },
    { k: "pgon", pts: [[8, -4], [14, 0], [8, 4]], solid: true },
  ],
  control_valve: [
    { k: "pgon", pts: [[-18, -11], [-18, 11], [0, 0]], solid: true },
    { k: "pgon", pts: [[18, -11], [18, 11], [0, 0]], solid: true },
    { k: "poly", pts: [[0, 0], [0, -9]] },
    { k: "pgon", pts: [[-9, -21], [9, -21], [9, -9], [-9, -9]], solid: false },
  ],
  safety_valve: [
    { k: "pgon", pts: [[-16, -10], [-16, 10], [0, 0]], solid: true },
    { k: "pgon", pts: [[16, -10], [16, 10], [0, 0]], solid: true },
    { k: "poly", pts: [[0, 0], [0, -14]] },
    { k: "poly", pts: [[-4, -14], [4, -17], [-4, -20], [4, -23], [0, -26]] },
    { k: "poly", pts: [[0, -26], [0, -40]] },
    { k: "pgon", pts: [[-5, -33], [5, -33], [0, -42]], solid: true },
  ],
  centrifugal_pump: [
    { k: "ell", cx: 0, cy: 0, rx: 22, ry: 22, solid: false },
    { k: "pgon", pts: [[0, -11], [9.5, 5.5], [-9.5, 5.5]], solid: false },
    { k: "pgon", pts: [[-14, 21], [14, 21], [20, 30], [-20, 30]], solid: false },
    { k: "poly", pts: [[-25, 30], [25, 30]] },
  ],
  positive_displacement_pump: [
    { k: "ell", cx: 0, cy: 0, rx: 22, ry: 22, solid: false },
    { k: "pgon", pts: [[-9, -9], [9, -9], [9, 9], [-9, 9]], solid: false },
  ],
  centrifugal_compressor: [
    { k: "ell", cx: 0, cy: 0, rx: 22, ry: 22, solid: false },
    { k: "pgon", pts: [[0, -11], [9.5, 5.5], [-9.5, 5.5]], solid: false },
    { k: "poly", pts: [[15, -15], [27, -27]] },
  ],
  reciprocating_compressor: [
    { k: "ell", cx: 0, cy: 0, rx: 22, ry: 22, solid: false },
    { k: "pgon", pts: [[-11, -8], [-5, -8], [-5, 8], [-11, 8]], solid: true },
    { k: "pgon", pts: [[5, -8], [11, -8], [11, 8], [5, 8]], solid: true },
  ],
  atmospheric_tank: [
    { k: "pgon", pts: [[-65, -85], [65, -85], [65, 85], [-65, 85]], solid: false },
    { k: "poly", pts: [[-65, -85], [-36, -98], [36, -98], [65, -85]] },
  ],
  pressure_vessel: [
    { k: "pgon", pts: [[-24, -44], [24, -44], [24, 44], [-24, 44]], solid: false },
    { k: "poly", pts: [[-34, -28], [-24, -28]] },
    { k: "poly", pts: [[24, -28], [34, -28]] },
    { k: "poly", pts: [[0, 44], [0, 54]] },
  ],
  reactor: [
    { k: "pgon", pts: [[-24, -44], [24, -44], [24, 44], [-24, 44]], solid: false },
    { k: "poly", pts: [[-34, -28], [-24, -28]] },
    { k: "poly", pts: [[24, -28], [34, -28]] },
    { k: "poly", pts: [[0, 44], [0, 54]] },
    { k: "poly", pts: [[0, -44], [0, 28]] },
    { k: "poly", pts: [[-9, 28], [9, 28]] },
    { k: "pgon", pts: [[-6, -54], [6, -54], [6, -44], [-6, -44]], solid: false },
  ],
  separator: [
    { k: "pgon", pts: [[-24, -44], [24, -44], [24, 44], [-24, 44]], solid: false },
    { k: "poly", pts: [[-34, -28], [-24, -28]] },
    { k: "poly", pts: [[24, -28], [34, -28]] },
    { k: "poly", pts: [[0, 44], [0, 54]] },
    { k: "poly", pts: [[-24, 0], [24, 0]], dash: "Dash" },
  ],
  heat_exchanger: [
    { k: "pgon", pts: [[-50, -16], [50, -16], [50, 16], [-50, 16]], solid: false },
    { k: "poly", pts: [[-38, -9], [-22.8, 9], [-7.6, -9], [7.6, 9], [22.8, -9], [38, 9]] },
    { k: "poly", pts: [[-62, 0], [-50, 0]] },
    { k: "poly", pts: [[50, 0], [62, 0]] },
  ],
  air_cooler: [
    { k: "pgon", pts: [[-50, -16], [50, -16], [50, 16], [-50, 16]], solid: false },
    { k: "poly", pts: [[-38, -9], [-22.8, 9], [-7.6, -9], [7.6, 9], [22.8, -9], [38, 9]] },
    { k: "poly", pts: [[-62, 0], [-50, 0]] },
    { k: "poly", pts: [[50, 0], [62, 0]] },
    { k: "ell", cx: 0, cy: -25, rx: 7, ry: 7, solid: false },
    { k: "poly", pts: [[-5, -25], [5, -25]] },
    { k: "poly", pts: [[0, -30], [0, -20]] },
  ],
  // instrument bubbles built by instrumentShape()
  level_transmitter: [],
  flow_transmitter: [],
  pressure_transmitter: [],
  temperature_transmitter: [],
  controller: [],
  indicator: [],
  actuator: [
    { k: "pgon", pts: [[-9, -16], [9, -16], [9, -3], [-9, -3]], solid: false },
    { k: "poly", pts: [[0, -3], [0, 10]] },
    { k: "poly", pts: [[-8, -3], [8, -3]] },
  ],
  reducer: [
    { k: "pgon", pts: [[-16, -6], [16, -11], [16, 11], [-16, 6]], solid: false },
  ],
  strainer: [
    { k: "pgon", pts: [[-13, -9], [13, -9], [13, 9], [-13, 9]], solid: false },
    { k: "poly", pts: [[-13, -3], [13, -3]] },
    { k: "poly", pts: [[-13, 3], [13, 3]] },
    { k: "poly", pts: [[0, -9], [0, 9]] },
  ],
  blind_flange: [
    { k: "poly", pts: [[-16, 0], [6, 0]] },
    { k: "pgon", pts: [[6, -7], [15, -7], [15, 7], [6, 7]], solid: true },
  ],
  junction: [{ k: "ell", cx: 0, cy: 0, rx: 4, ry: 4, solid: true }],
};

/** Instrument bubbles: circle + optional marker + type-letter text. */
function instrumentShape(type: SymbolType): ShapePrim[] {
  const prims: ShapePrim[] = [{ k: "ell", cx: 0, cy: 0, rx: 14, ry: 14, solid: false }];
  if (type === "controller") {
    prims.push({ k: "pgon", pts: [[-6.5, -6.5], [6.5, -6.5], [6.5, 6.5], [-6.5, 6.5]], solid: false });
  }
  if (type === "indicator") {
    prims.push({ k: "poly", pts: [[0, 0], [9, -9]] });
  }
  prims.push({
    k: "text",
    x: 0,
    y: 1.5,
    size: 7.5,
    text: INSTRUMENT_LETTERS[type] ?? "XX",
  });
  return prims;
}

// ─── Conceptual planning ────────────────────────────────────────────────────

export interface DexpiMeta {
  drawingNumber: string;
  title: string | null;
  unit: string | null;
  area: string | null;
  revision: string;
  /** Rasterized page size in px (drives the px→mm scale); auto-derived when absent. */
  canvas?: { width: number; height: number };
}

interface EndRef {
  itemId: string;
  nodeId: string;
}

/** One Pipe connection between two consecutive stations of a segment's run. */
interface HopPlan {
  pipeId: string;
  /** underlying process-pipe edge this hop traverses (diagram Represents). */
  edgeIdx: number;
  src: EndRef;
  tgt: EndRef;
}

interface ChainPlan {
  idx: number;
  sysId: string;
  segId: string;
  /** one Pipe per chain edge, in flow order — the segment's linear run. */
  hops: HopPlan[];
  segmentNumber: string;
  lineNumber: string;
  /** segment SourceItem/SourceNode — the first hop's source end. */
  src: EndRef;
  /** segment TargetItem/TargetNode — the last hop's target end. */
  tgt: EndRef;
  items: string[]; // inline item tags, in walk order
}

interface NozzlePlan {
  id: string;
  subTag: string;
  nodeId: string;
}

interface NativePlan {
  plantModelId: string;
  chains: ChainPlan[];
  /** one entry per equipment component (duplicate tags get own objects). */
  equipment: { comp: SeedComponent; klass: string; id: string; nozzles: NozzlePlan[] }[];
  /** tag → conceptual inline piping item (first component with that tag). */
  items: Map<string, { id: string; klass: string; comp: SeedComponent; nodes: string[] }>;
  actuating: { id: string; number: string; valveId: string }[];
  pifs: { comp: SeedComponent; id: string }[];
  /** source PIF id → signal conveying functions. */
  signals: Map<string, { srcId: string; tgtId: string }[]>;
  /** pipe-edge idx → Pipe object id of the hop traversing it. */
  pipeByEdge: Map<number, string>;
  /** connections-array idx → pipe-edge idx (process lines only). */
  edgeIdxByConnIdx: Map<number, number>;
  /** `${equipmentTag}#${edgeIdx}` → nozzle plan. */
  nozzleByEdge: Map<string, NozzlePlan>;
  /** `${itemTag}#${edgeIdx}` → PipingNode id. */
  itemNodeByEdge: Map<string, string>;
  /** tag → equipment object id of the byTag owner. */
  equipIdByTag: Map<string, string>;
  /** tag → inline item object id. */
  itemIdByTag: Map<string, string>;
  /** tag → index of the chain whose segment composes the item. */
  itemHome: Map<string, number>;
  /** tag → process-graph degree. */
  pipeDeg: Map<string, number>;
}

const isEquipmentType = (t: SymbolType): boolean => EQUIPMENT_CLASSES[t] !== undefined;

/**
 * Conceptual class for an inline symbol, or null when the symbol has no
 * legal conceptual piping representation of ours (instruments, strainer,
 * junction with fewer than 3 pipe connections, unknowns).
 */
function inlineClassFor(c: SeedComponent, deg: number): string | null {
  if (INSTRUMENT_TYPES.has(c.type)) return null;
  if (c.type === "junction") return deg >= 3 ? "Plant/Piping.PipeTee" : null;
  return INLINE_CLASSES[c.type] ?? null;
}

function planConceptual(
  components: readonly SeedComponent[],
  connections: readonly SeedConnection[],
): NativePlan {
  const ids = new Ids();
  const byTag = new Map<string, SeedComponent>();
  for (const c of components) {
    if (c.tag && !byTag.has(c.tag)) byTag.set(c.tag, c);
  }

  // ── process-pipe graph ───────────────────────────────────────────────
  const edges: { from: string; to: string; spec: string | null }[] = [];
  const adj = new Map<string, { idx: number; other: string }[]>();
  const edgeIdxByConnIdx = new Map<number, number>();
  connections.forEach((conn, connIdx) => {
    if (!PROCESS_LINE_TYPES.has(conn.type)) return;
    const from = byTag.get(conn.fromTag);
    const to = byTag.get(conn.toTag);
    if (!from || !to || from.tag === to.tag) return;
    const idx = edges.length;
    edges.push({ from: from.tag, to: to.tag, spec: conn.lineSpec });
    edgeIdxByConnIdx.set(connIdx, idx);
    const push = (a: string, b: string): void => {
      const arr = adj.get(a) ?? [];
      arr.push({ idx, other: b });
      adj.set(a, arr);
    };
    push(from.tag, to.tag);
    push(to.tag, from.tag);
  });
  const deg = (tag: string): number => adj.get(tag)?.length ?? 0;
  const pipeDeg = new Map<string, number>();
  for (const tag of adj.keys()) pipeDeg.set(tag, deg(tag));

  // union-find over the pipe graph — components with no equipment are visual-only
  const parent = new Map<string, string>();
  const find = (t: string): string => {
    let root = t;
    while (parent.has(root)) root = parent.get(root) as string;
    let cur = t;
    while (cur !== root) {
      const next = parent.get(cur) ?? root;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  for (const e of edges) {
    const ra = find(e.from);
    const rb = find(e.to);
    if (ra !== rb) parent.set(ra, rb);
  }
  const rootHasEquipment = new Set<string>();
  for (const c of components) {
    if (c.tag && isEquipmentType(c.type)) rootHasEquipment.add(find(c.tag));
  }

  // ── chain walking: pipe edges → maximal paths through 2-degree items ──
  const usedEdge = new Set<number>();
  const isWalkThrough = (tag: string): boolean => {
    const c = byTag.get(tag);
    if (!c || isEquipmentType(c.type)) return false;
    return inlineClassFor(c, deg(tag)) !== null && deg(tag) === 2;
  };
  const otherUnvisitedEdge = (tag: string, exceptIdx: number): number | null => {
    for (const e of adj.get(tag) ?? []) {
      if (e.idx !== exceptIdx && !usedEdge.has(e.idx)) return e.idx;
    }
    return null;
  };

  const chains: { edges: number[]; endA: string; endB: string; spec: string | null }[] = [];
  const guardMax = Math.max(8, edges.length * 4 + components.length * 4);
  for (let i = 0; i < edges.length; i++) {
    if (usedEdge.has(i)) continue;
    usedEdge.add(i);
    const path = [i];
    let endA = edges[i].from;
    for (let guard = 0; guard < guardMax; guard++) {
      if (!isWalkThrough(endA)) break;
      const prev = otherUnvisitedEdge(endA, path[0]);
      if (prev === null) break;
      usedEdge.add(prev);
      path.unshift(prev);
      endA = edges[prev].from === endA ? edges[prev].to : edges[prev].from;
    }
    let endB = edges[i].to;
    for (let guard = 0; guard < guardMax; guard++) {
      if (!isWalkThrough(endB)) break;
      const next = otherUnvisitedEdge(endB, path[path.length - 1]);
      if (next === null) break;
      usedEdge.add(next);
      path.push(next);
      endB = edges[next].from === endB ? edges[next].to : edges[next].from;
    }
    chains.push({ edges: path, endA, endB, spec: edges[path[0]].spec });
  }

  // ── id registries (lazily minted, deterministic) ───────────────────────
  const equipIdByTag = new Map<string, string>();
  const itemIdByTag = new Map<string, string>();
  const nozzleByEdge = new Map<string, NozzlePlan>();
  const nozzleCountByTag = new Map<string, number>();
  const itemNodeByEdge = new Map<string, string>();
  const itemNodesByTag = new Map<string, string[]>();
  const itemHome = new Map<string, number>();

  const ensureEquipId = (tag: string): string => {
    let id = equipIdByTag.get(tag);
    if (!id) {
      id = ids.next("Sym");
      equipIdByTag.set(tag, id);
    }
    return id;
  };
  const ensureItemId = (tag: string): string => {
    let id = itemIdByTag.get(tag);
    if (!id) {
      id = ids.next("Vlv");
      itemIdByTag.set(tag, id);
    }
    return id;
  };
  const ensureNozzle = (tag: string, edgeIdx: number): NozzlePlan => {
    const key = `${tag}#${edgeIdx}`;
    let nz = nozzleByEdge.get(key);
    if (!nz) {
      const n = (nozzleCountByTag.get(tag) ?? 0) + 1;
      nozzleCountByTag.set(tag, n);
      nz = { id: ids.next("Noz"), subTag: `${tag}-N${n}`, nodeId: ids.next("Pn") };
      nozzleByEdge.set(key, nz);
    }
    return nz;
  };
  const ensureItemNode = (tag: string, edgeIdx: number): string => {
    const key = `${tag}#${edgeIdx}`;
    let node = itemNodeByEdge.get(key);
    if (!node) {
      node = ids.next("Pn");
      itemNodeByEdge.set(key, node);
      const arr = itemNodesByTag.get(tag) ?? [];
      arr.push(node);
      itemNodesByTag.set(tag, arr);
    }
    return node;
  };

  // ── decide which chains get a conceptual representation ───────────────
  const endKind = (tag: string): "equipment" | "item" | null => {
    const c = byTag.get(tag);
    if (!c) return null;
    if (isEquipmentType(c.type)) return "equipment";
    return inlineClassFor(c, deg(tag)) !== null ? "item" : null;
  };

  const chainPlans: ChainPlan[] = [];
  const pipeByEdge = new Map<number, string>();

  for (const chain of chains) {
    const kindA = endKind(chain.endA);
    const kindB = endKind(chain.endB);
    if (kindA === null || kindB === null) continue; // non-representable end
    if (!rootHasEquipment.has(find(chain.endA))) continue; // no equipment anywhere

    const firstEdge = chain.edges[0] as number;
    const lastEdge = chain.edges[chain.edges.length - 1] as number;
    const chainIdx = chainPlans.length;

    // stations along the run in flow order: endA, every shared middle, endB
    const stations: string[] = [chain.endA];
    for (let k = 0; k + 1 < chain.edges.length; k++) {
      const a = edges[chain.edges[k] as number];
      const b = edges[chain.edges[k + 1] as number];
      const shared = a.to === b.from || a.to === b.to ? a.to : a.from;
      stations.push(shared);
    }
    stations.push(chain.endB);

    // inline items in flow order: dead-end inline terminator at the start,
    // chain middles, dead-end inline terminator at the end
    const items: string[] = [];
    const addItem = (tag: string, edgeIdxs: readonly number[]): void => {
      ensureItemId(tag);
      if (!items.includes(tag)) items.push(tag);
      if (!itemHome.has(tag)) itemHome.set(tag, chainIdx);
      for (const e of edgeIdxs) ensureItemNode(tag, e);
    };
    if (kindA === "item") addItem(chain.endA, [firstEdge]);
    for (let k = 1; k + 1 < stations.length; k++) {
      addItem(stations[k] as string, [chain.edges[k - 1] as number, chain.edges[k] as number]);
    }
    if (kindB === "item") addItem(chain.endB, [lastEdge]);

    // a run station's end-ref on the hop edge that touches it
    const stationRef = (tag: string, kind: "equipment" | "item", edgeIdx: number): EndRef => {
      if (kind === "equipment") {
        const nz = ensureNozzle(tag, edgeIdx);
        ensureEquipId(tag);
        return { itemId: nz.id, nodeId: nz.nodeId };
      }
      ensureItemId(tag);
      if (!itemHome.has(tag)) itemHome.set(tag, chainIdx);
      return { itemId: itemIdByTag.get(tag) as string, nodeId: ensureItemNode(tag, edgeIdx) };
    };
    const midRef = (tag: string, edgeIdx: number): EndRef => ({
      itemId: itemIdByTag.get(tag) as string,
      nodeId: ensureItemNode(tag, edgeIdx),
    });

    // one Pipe per chain edge — the run flows src → middles… → tgt with every
    // item entered and left exactly once, so the segment is one linear run
    // listed in flow order (pyDEXPI segment_linear_order)
    const hops: HopPlan[] = chain.edges.map((edgeIdx, k) => ({
      pipeId: ids.next("Pip"),
      edgeIdx,
      src: k === 0 ? stationRef(chain.endA, kindA, edgeIdx) : midRef(stations[k] as string, edgeIdx),
      tgt:
        k === chain.edges.length - 1
          ? stationRef(chain.endB, kindB, edgeIdx)
          : midRef(stations[k + 1] as string, edgeIdx),
    }));

    for (const hop of hops) pipeByEdge.set(hop.edgeIdx, hop.pipeId);
    chainPlans.push({
      idx: chainIdx,
      sysId: ids.next("Sys"),
      segId: ids.next("Seg"),
      hops,
      segmentNumber: String(chainIdx + 1).padStart(3, "0"),
      lineNumber: chain.spec ?? `LW-${chainIdx + 1}`,
      src: (hops[0] as HopPlan).src,
      tgt: (hops[hops.length - 1] as HopPlan).tgt,
      items,
    });
  }

  // ── equipment objects (one per component; nozzles only on the owner) ──
  const equipment: NativePlan["equipment"] = [];
  for (const c of components) {
    if (!isEquipmentType(c.type)) continue;
    const isOwner = byTag.get(c.tag) === c;
    const id = isOwner ? ensureEquipId(c.tag) : ids.next("Sym");
    const nozzles: NozzlePlan[] = [];
    if (isOwner) {
      for (const [key, nz] of nozzleByEdge) {
        if (key.startsWith(`${c.tag}#`)) nozzles.push(nz);
      }
    }
    equipment.push({ comp: c, klass: EQUIPMENT_CLASSES[c.type] as string, id, nozzles });
  }

  // ── actuating systems for control valves with a conceptual valve object ─
  const actuating: NativePlan["actuating"] = [];
  for (const c of components) {
    if (c.type !== "control_valve") continue;
    const valveId = itemIdByTag.get(c.tag);
    if (!valveId) continue; // no conceptual valve object — visual only
    actuating.push({ id: ids.next("Act"), number: c.tag, valveId });
  }

  // ── instrument functions ──────────────────────────────────────────────
  const pifs: NativePlan["pifs"] = [];
  const pifIdByTag = new Map<string, string>();
  for (const c of components) {
    if (!INSTRUMENT_TYPES.has(c.type)) continue;
    const id = ids.next("Pif");
    if (!pifIdByTag.has(c.tag)) pifIdByTag.set(c.tag, id);
    pifs.push({ comp: c, id });
  }

  // ── signal conveyors between two instrument functions ─────────────────
  const signals = new Map<string, { srcId: string; tgtId: string }[]>();
  for (const conn of connections) {
    if (conn.type !== "signal" && conn.type !== "electrical") continue;
    const srcId = pifIdByTag.get(conn.fromTag);
    const tgtId = pifIdByTag.get(conn.toTag);
    if (!srcId || !tgtId || srcId === tgtId) continue;
    const arr = signals.get(srcId) ?? [];
    arr.push({ srcId, tgtId });
    signals.set(srcId, arr);
  }

  // ── conceptual inline items (first component per tag) ─────────────────
  const items = new Map<
    string,
    { id: string; klass: string; comp: SeedComponent; nodes: string[] }
  >();
  for (const tag of itemHome.keys()) {
    const comp = byTag.get(tag);
    if (!comp) continue;
    const klass = inlineClassFor(comp, deg(tag));
    if (!klass) continue;
    items.set(tag, {
      id: itemIdByTag.get(tag) as string,
      klass,
      comp,
      nodes: itemNodesByTag.get(tag) ?? [],
    });
  }

  return {
    plantModelId: ids.next("PlantModel"),
    chains: chainPlans,
    equipment,
    items,
    actuating,
    pifs,
    signals,
    pipeByEdge,
    edgeIdxByConnIdx,
    nozzleByEdge,
    itemNodeByEdge,
    equipIdByTag,
    itemIdByTag,
    itemHome,
    pipeDeg,
  };
}

// ─── px→mm scale ────────────────────────────────────────────────────────────

function computeScale(
  components: readonly SeedComponent[],
  connections: readonly SeedConnection[],
  canvas: { width: number; height: number } | undefined,
): { f: number } {
  let w = canvas?.width ?? 0;
  let h = canvas?.height ?? 0;
  if (!(w > 0) || !(h > 0)) {
    let maxX = 0;
    let maxY = 0;
    for (const c of components) {
      maxX = Math.max(maxX, c.position.x + 80);
      maxY = Math.max(maxY, c.position.y + 80);
    }
    for (const conn of connections) {
      for (const p of conn.path) {
        maxX = Math.max(maxX, p.x + 40);
        maxY = Math.max(maxY, p.y + 40);
      }
    }
    w = maxX > 100 ? maxX : 1200;
    h = maxY > 100 ? maxY : 800;
  }
  return { f: Math.min(420 / w, 297 / h) };
}

// ─── plant model emission ──────────────────────────────────────────────────

function emitPlantModel(x: Xml, depth: number, plan: NativePlan): void {
  x.add(depth, `<Object id="${plan.plantModelId}" type="Plant/PlantModel">`);

  if (plan.actuating.length > 0) {
    x.add(depth + 1, `<Components property="ActuatingSystems">`);
    for (const act of plan.actuating) {
      x.add(depth + 2, `<Object id="${act.id}" type="Plant/Instrumentation.ActuatingSystem">`);
      x.add(depth + 3, `<Components property="OperatedValveReference">`);
      x.add(
        depth + 4,
        `<Object type="Plant/Instrumentation.OperatedValveReference">${refLine("Valve", act.valveId)}</Object>`,
      );
      x.add(depth + 3, `</Components>`);
      x.add(depth + 3, dataString("ActuatingSystemNumber", act.number));
      x.add(depth + 2, `</Object>`);
    }
    x.add(depth + 1, `</Components>`);
  }

  if (plan.chains.length > 0) {
    x.add(depth + 1, `<Components property="PipingNetworkSystems">`);
    for (const chain of plan.chains) {
      x.add(depth + 2, `<Object id="${chain.sysId}" type="Plant/Piping.PipingNetworkSystem">`);
      x.add(depth + 3, `<Components property="Segments">`);
      x.add(depth + 4, `<Object id="${chain.segId}" type="Plant/Piping.PipingNetworkSegment">`);
      x.add(depth + 5, `<Components property="Connections">`);
      for (const hop of chain.hops) {
        x.add(depth + 6, `<Object id="${hop.pipeId}" type="Plant/Piping.Pipe">`);
        x.add(depth + 7, refLine("SourceItem", hop.src.itemId));
        x.add(depth + 7, refLine("SourceNode", hop.src.nodeId));
        x.add(depth + 7, refLine("TargetItem", hop.tgt.itemId));
        x.add(depth + 7, refLine("TargetNode", hop.tgt.nodeId));
        x.add(depth + 6, `</Object>`);
      }
      x.add(depth + 5, `</Components>`);
      const ownItems = chain.items.filter(
        (tag) => plan.items.has(tag) && plan.itemHome.get(tag) === chain.idx,
      );
      if (ownItems.length > 0) {
        x.add(depth + 5, `<Components property="Items">`);
        for (const tag of ownItems) {
          const item = plan.items.get(tag) as { id: string; klass: string; comp: SeedComponent; nodes: string[] };
          x.add(depth + 6, `<Object id="${item.id}" type="${item.klass}">`);
          if (item.nodes.length > 0) {
            x.add(depth + 7, `<Components property="Nodes">`);
            for (const node of item.nodes) {
              x.add(depth + 8, `<Object id="${node}" type="Plant/Piping.PipingNode"/>`);
            }
            x.add(depth + 7, `</Components>`);
          }
          // SpringLoadedGlobeSafetyValve has no PipingComponentNumber attribute
          if (item.klass !== "Plant/Piping.SpringLoadedGlobeSafetyValve") {
            x.add(depth + 7, dataString("PipingComponentNumber", item.comp.tag));
          }
          x.add(depth + 6, `</Object>`);
        }
        x.add(depth + 5, `</Components>`);
      }
      x.add(depth + 5, dataString("SegmentNumber", chain.segmentNumber));
      x.add(depth + 5, refLine("SourceItem", chain.src.itemId));
      x.add(depth + 5, refLine("SourceNode", chain.src.nodeId));
      x.add(depth + 5, refLine("TargetItem", chain.tgt.itemId));
      x.add(depth + 5, refLine("TargetNode", chain.tgt.nodeId));
      x.add(depth + 4, `</Object>`);
      x.add(depth + 3, `</Components>`);
      x.add(depth + 2, dataString("LineNumber", chain.lineNumber));
      x.add(depth + 2, `</Object>`);
    }
    x.add(depth + 1, `</Components>`);
  }

  if (plan.pifs.length > 0) {
    x.add(depth + 1, `<Components property="ProcessInstrumentationFunctions">`);
    for (const pif of plan.pifs) {
      x.add(
        depth + 2,
        `<Object id="${pif.id}" type="Plant/Instrumentation.ProcessInstrumentationFunction">`,
      );
      const sigs = plan.signals.get(pif.id) ?? [];
      if (sigs.length > 0) {
        x.add(depth + 3, `<Components property="SignalConveyingFunctions">`);
        for (const sig of sigs) {
          x.add(depth + 4, `<Object type="Plant/Instrumentation.SignalConveyingFunction">`);
          x.add(depth + 5, refLine("Source", sig.srcId));
          x.add(depth + 5, refLine("Target", sig.tgtId));
          x.add(
            depth + 5,
            `<Data property="SignalConveyingType"><DataReference data="Plant/Instrumentation.SignalConveyingTypeClassification.ElectricalSignalConveying"/></Data>`,
          );
          x.add(depth + 4, `</Object>`);
        }
        x.add(depth + 3, `</Components>`);
      }
      x.add(depth + 3, dataString("ProcessInstrumentationFunctionNumber", pif.comp.tag));
      x.add(depth + 2, `</Object>`);
    }
    x.add(depth + 1, `</Components>`);
  }

  if (plan.equipment.length > 0) {
    x.add(depth + 1, `<Components property="TaggedPlantItems">`);
    for (const eq of plan.equipment) {
      x.add(depth + 2, `<Object id="${eq.id}" type="${eq.klass}">`);
      if (eq.nozzles.length > 0) {
        x.add(depth + 3, `<Components property="Nozzles">`);
        for (const nz of eq.nozzles) {
          x.add(depth + 4, `<Object id="${nz.id}" type="Plant/ProcessEquipment.Nozzle">`);
          x.add(depth + 5, `<Components property="Nodes">`);
          x.add(depth + 6, `<Object id="${nz.nodeId}" type="Plant/Piping.PipingNode"/>`);
          x.add(depth + 5, `</Components>`);
          x.add(depth + 5, dataString("SubTagName", nz.subTag));
          x.add(depth + 4, `</Object>`);
        }
        x.add(depth + 3, `</Components>`);
      }
      x.add(depth + 3, dataString("TagName", eq.comp.tag));
      x.add(depth + 2, `</Object>`);
    }
    x.add(depth + 1, `</Components>`);
  }

  x.add(depth, `</Object>`);
}

// ─── diagram emission ──────────────────────────────────────────────────────

interface NpSpec {
  id: string;
  pos: Point;
  node?: string; // optional ref to a conceptual PipingNode
  instrument: boolean;
}

function emitDiagram(
  x: Xml,
  depth: number,
  plan: NativePlan,
  components: readonly SeedComponent[],
  connections: readonly SeedConnection[],
  scale: { f: number },
  shapeIdByType: ReadonlyMap<SymbolType, string>,
  title: string,
): void {
  const f = scale.f;
  const byTag = new Map<string, SeedComponent>();
  for (const c of components) {
    if (c.tag && !byTag.has(c.tag)) byTag.set(c.tag, c);
  }
  const firstInstrumentWithTag = new Map<string, SeedComponent>();
  for (const c of components) {
    if (INSTRUMENT_TYPES.has(c.type) && c.tag && !firstInstrumentWithTag.has(c.tag)) {
      firstInstrumentWithTag.set(c.tag, c);
    }
  }

  // — mint NodePositions per (connection, side), placed on the endpoint symbol —
  const npIds = new Ids();
  const npByLine = new Map<string, string>(); // `${connIdx}:${"from"|"to"}` → np id
  const npsByTag = new Map<string, NpSpec[]>();
  connections.forEach((conn, connIdx) => {
    const from = byTag.get(conn.fromTag);
    const to = byTag.get(conn.toTag);
    if (!from || !to || from === to) return;
    const path = conn.path.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    const isProcess = PROCESS_LINE_TYPES.has(conn.type);
    const edgeIdx = isProcess ? plan.edgeIdxByConnIdx.get(connIdx) : undefined;
    const place = (comp: SeedComponent, pos: Point, side: "from" | "to"): void => {
      const key = `${connIdx}:${side}`;
      if (npByLine.has(key)) return;
      let node: string | undefined;
      const instrument = INSTRUMENT_TYPES.has(comp.type);
      if (isProcess && edgeIdx !== undefined) {
        if (isEquipmentType(comp.type)) {
          node = plan.nozzleByEdge.get(`${comp.tag}#${edgeIdx}`)?.nodeId;
        } else if (!instrument) {
          node = plan.itemNodeByEdge.get(`${comp.tag}#${edgeIdx}`);
        }
      }
      const id = npIds.next("Np");
      npByLine.set(key, id);
      const arr = npsByTag.get(comp.tag) ?? [];
      arr.push({ id, pos, node, instrument });
      npsByTag.set(comp.tag, arr);
    };
    place(from, path.length > 0 ? path[0] : from.position, "from");
    place(to, path.length > 0 ? path[path.length - 1] : to.position, "to");
  });

  // — the conceptual object a component represents (null → visual only) —
  const conceptualId = (c: SeedComponent): string | null => {
    if (isEquipmentType(c.type)) {
      return byTag.get(c.tag) === c ? plan.equipIdByTag.get(c.tag) ?? null : null;
    }
    if (INSTRUMENT_TYPES.has(c.type)) {
      return firstInstrumentWithTag.get(c.tag) === c
        ? plan.pifs.find((p) => p.comp === c)?.id ?? null
        : null;
    }
    return byTag.get(c.tag) === c ? plan.itemIdByTag.get(c.tag) ?? null : null;
  };

  x.add(depth, `<Object type="Core/Diagram.Diagram">`);
  x.add(depth + 1, `<Data property="BackgroundColor">${colorValue(255, 255, 255)}</Data>`);
  x.add(depth + 1, `<Data property="MaxX"><Double>420.0</Double></Data>`);
  x.add(depth + 1, `<Data property="MaxY"><Double>297.0</Double></Data>`);
  x.add(depth + 1, `<Data property="MinX"><Double>0.0</Double></Data>`);
  x.add(depth + 1, `<Data property="MinY"><Double>0.0</Double></Data>`);
  x.add(depth + 1, dataString("Name", title));
  x.add(depth + 1, `<Components property="Groups">`);

  // — Border: A3 frame —
  x.add(depth + 2, `<Object type="Core/Diagram.Border">`);
  x.add(depth + 3, `<Components property="Elements">`);
  x.add(depth + 4, `<Object type="Core/Diagram.PolyLine">`);
  x.add(
    depth + 5,
    `<Data property="Points">${pointValue(0, 0)}${pointValue(420, 0)}${pointValue(420, 297)}${pointValue(0, 297)}${pointValue(0, 0)}</Data>`,
  );
  x.add(depth + 5, strokeValue("Solid", 0.5));
  x.add(depth + 4, `</Object>`);
  x.add(depth + 3, `</Components>`);
  x.add(depth + 2, `</Object>`);

  // — Static for one symbol (ShapeUsage + tag text) —
  const emitStatic = (comp: SeedComponent, d: number): void => {
    x.add(d, `<Object type="Core/Diagram.Static">`);
    x.add(d + 1, `<Components property="Elements">`);
    const shapeId = shapeIdByType.get(comp.type);
    if (shapeId) {
      x.add(d + 2, `<Object type="Core/Diagram.ShapeUsage">`);
      x.add(d + 3, `<Data property="IsMirrored"><Boolean>false</Boolean></Data>`);
      x.add(d + 3, pointData("Position", comp.position.x * f, comp.position.y * f));
      x.add(d + 3, `<Data property="Rotation"><Double>0.0</Double></Data>`);
      x.add(d + 3, `<Data property="ScaleX"><Double>${num(f)}</Double></Data>`);
      x.add(d + 3, `<Data property="ScaleY"><Double>${num(f)}</Double></Data>`);
      x.add(d + 3, refLine("Shape", shapeId));
      x.add(d + 2, `</Object>`);
    }
    if (comp.tag && comp.type !== "junction") {
      const ext = EXTENTS[comp.type];
      x.add(d + 2, `<Object type="Core/Diagram.Text">`);
      x.add(d + 3, alignmentData());
      x.add(d + 3, `<Data property="Color">${colorValue(0, 0, 0)}</Data>`);
      x.add(d + 3, dataString("Font", "Calibri"));
      x.add(
        d + 3,
        pointData("Position", comp.position.x * f, (comp.position.y - ext.h / 2 - 10) * f),
      );
      x.add(d + 3, `<Data property="Rotation"><Double>0.0</Double></Data>`);
      x.add(d + 3, `<Data property="Size"><Double>3.0</Double></Data>`);
      x.add(d + 3, dataString("Text", comp.tag));
      x.add(d + 2, `</Object>`);
    }
    x.add(d + 1, `</Components>`);
    x.add(d, `</Object>`);
  };

  // — NodePositions of one symbol —
  const emitNps = (nps: readonly NpSpec[], d: number): void => {
    if (nps.length === 0) return;
    x.add(d, `<Components property="NodePositions">`);
    for (const np of nps) {
      if (np.instrument) {
        x.add(
          d + 1,
          `<Object id="${np.id}" type="Plant/Diagram.InstrumentationNodePosition">` +
            `${pointData("Position", np.pos.x * f, np.pos.y * f)}</Object>`,
        );
      } else {
        x.add(
          d + 1,
          `<Object id="${np.id}" type="Plant/Diagram.PipingNodePosition">` +
            (np.node ? refLine("Node", np.node) : "") +
            `${pointData("Position", np.pos.x * f, np.pos.y * f)}</Object>`,
        );
      }
    }
    x.add(d, `</Components>`);
  };

  // — one RepresentationGroup per conceptual symbol —
  const fallbackStatics: SeedComponent[] = [];
  const conceptualTags = new Set<string>();
  for (const comp of components) {
    const cid = conceptualId(comp);
    if (!cid) {
      fallbackStatics.push(comp);
      continue;
    }
    conceptualTags.add(comp.tag);
    x.add(depth + 2, `<Object type="Core/Diagram.RepresentationGroup">`);
    emitNps(npsByTag.get(comp.tag) ?? [], depth + 3);
    x.add(depth + 3, `<Components property="Groups">`);
    emitStatic(comp, depth + 4);
    x.add(depth + 3, `</Components>`);
    x.add(depth + 2, refLine("Represents", cid));
    x.add(depth + 2, `</Object>`);
  }

  // — fallback group for visual-only symbols (Represents the PlantModel) —
  if (fallbackStatics.length > 0) {
    // only tags with no conceptual representative also own their node positions
    const fallbackNps: NpSpec[] = [];
    for (const tag of new Set(fallbackStatics.map((c) => c.tag))) {
      if (!conceptualTags.has(tag)) {
        for (const np of npsByTag.get(tag) ?? []) fallbackNps.push(np);
      }
    }
    x.add(depth + 2, `<Object type="Core/Diagram.RepresentationGroup">`);
    emitNps(fallbackNps, depth + 3);
    x.add(depth + 3, `<Components property="Groups">`);
    for (const comp of fallbackStatics) emitStatic(comp, depth + 4);
    x.add(depth + 3, `</Components>`);
    x.add(depth + 2, refLine("Represents", plan.plantModelId));
    x.add(depth + 2, `</Object>`);
  }

  // — one group per drawn line: ConnectorLine between endpoint NodePositions —
  connections.forEach((conn, connIdx) => {
    const srcNp = npByLine.get(`${connIdx}:from`);
    const tgtNp = npByLine.get(`${connIdx}:to`);
    if (!srcNp || !tgtNp) return;
    const isProcess = PROCESS_LINE_TYPES.has(conn.type);
    const edgeIdx = plan.edgeIdxByConnIdx.get(connIdx);
    const represents =
      (edgeIdx !== undefined ? plan.pipeByEdge.get(edgeIdx) : undefined) ?? plan.plantModelId;
    const path = conn.path.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    const inner = path.slice(1, Math.max(1, path.length - 1));
    x.add(depth + 2, `<Object type="Core/Diagram.RepresentationGroup">`);
    x.add(depth + 3, `<Components property="Groups">`);
    x.add(depth + 4, `<Object type="Core/Diagram.Static">`);
    x.add(depth + 5, `<Components property="Elements">`);
    x.add(depth + 6, `<Object type="Core/Diagram.ConnectorLine">`);
    if (inner.length > 0) {
      x.add(
        depth + 7,
        `<Data property="InnerPoints">${inner.map((p) => pointValue(p.x * f, p.y * f)).join("")}</Data>`,
      );
    }
    x.add(depth + 7, strokeValue(isProcess ? "Solid" : "Dash", isProcess ? 0.35 : 0.25));
    x.add(depth + 7, refLine("Source", srcNp));
    x.add(depth + 7, refLine("Target", tgtNp));
    x.add(depth + 6, `</Object>`);
    x.add(depth + 5, `</Components>`);
    x.add(depth + 4, `</Object>`);
    x.add(depth + 3, `</Components>`);
    x.add(depth + 2, refLine("Represents", represents ?? plan.plantModelId));
    x.add(depth + 2, `</Object>`);
  });

  x.add(depth + 1, `</Components>`);
  x.add(depth, refLine("Represents", plan.plantModelId));
  x.add(depth, `</Object>`);
}

// ─── shape catalogue emission ───────────────────────────────────────────────

function emitShapePrim(x: Xml, depth: number, p: ShapePrim): void {
  if (p.k === "poly") {
    x.add(depth, `<Object type="Core/Diagram.PolyLine">`);
    x.add(
      depth + 1,
      `<Data property="Points">${p.pts.map((pt) => pointValue(pt[0], pt[1])).join("")}</Data>`,
    );
    x.add(depth + 1, strokeValue(p.dash ?? "Solid", 1.0));
    x.add(depth, `</Object>`);
  } else if (p.k === "pgon") {
    x.add(depth, `<Object type="Core/Diagram.Polygon">`);
    x.add(
      depth + 1,
      `<Data property="Points">${p.pts.map((pt) => pointValue(pt[0], pt[1])).join("")}</Data>`,
    );
    x.add(depth + 1, fillStyleData(p.solid));
    x.add(depth + 1, strokeValue("Solid", 1.0));
    x.add(depth, `</Object>`);
  } else if (p.k === "ell") {
    x.add(depth, `<Object type="Core/Diagram.Ellipse">`);
    x.add(depth + 1, pointData("Center", p.cx, p.cy));
    x.add(depth + 1, fillStyleData(p.solid));
    x.add(depth + 1, `<Data property="HorizontalSemiAxis"><Double>${num(p.rx)}</Double></Data>`);
    x.add(depth + 1, `<Data property="Rotation"><Double>0.0</Double></Data>`);
    x.add(depth + 1, strokeValue("Solid", 1.0));
    x.add(depth + 1, `<Data property="VerticalSemiAxis"><Double>${num(p.ry)}</Double></Data>`);
    x.add(depth, `</Object>`);
  } else {
    x.add(depth, `<Object type="Core/Diagram.Text">`);
    x.add(depth + 1, alignmentData());
    x.add(depth + 1, `<Data property="Color">${colorValue(0, 0, 0)}</Data>`);
    x.add(depth + 1, dataString("Font", "Calibri"));
    x.add(depth + 1, pointData("Position", p.x, p.y));
    x.add(depth + 1, `<Data property="Rotation"><Double>0.0</Double></Data>`);
    x.add(depth + 1, `<Data property="Size"><Double>${num(p.size)}</Double></Data>`);
    x.add(depth + 1, dataString("Text", p.text));
    x.add(depth, `</Object>`);
  }
}

// ─── buildDexpiXml ──────────────────────────────────────────────────────────

/**
 * Build the native DEXPI 2.0.1 XML for a drawing.
 *
 * @param meta drawing metadata (title/revision; optional canvas size in px)
 * @param components detected/edited symbols (positions in canvas px)
 * @param connections detected/edited lines (paths in canvas px)
 */
export function buildDexpiXml(
  meta: DexpiMeta,
  components: readonly SeedComponent[],
  connections: readonly SeedConnection[],
): string {
  const x = new Xml();
  const name = modelName(meta.title ?? meta.drawingNumber ?? "PID1AM");

  x.add(0, `<?xml version="1.0" encoding="UTF-8"?>`);
  x.add(0, `<!-- Generated with PIDIAM 1.0 - https://dexpi.org -->`);
  x.add(0, `<Model name="${esc(name)}" uri="https://pidiam.example.org/${esc(name)}">`);
  x.add(1, `<Import prefix="Core" source="https://data.dexpi.org/models/2.0.1/Core.xml"/>`);
  x.add(1, `<Import prefix="Plant" source="https://data.dexpi.org/models/2.0.1/Plant.xml"/>`);
  x.add(1, `<Import prefix="Process" source="https://data.dexpi.org/models/2.0.1/Process.xml"/>`);

  const plan = planConceptual(components, connections);
  const scale = computeScale(components, connections, meta.canvas);

  // shape ids for every used SymbolType (before the diagram references them)
  const shapeIds = new Ids();
  const shapeIdByType = new Map<SymbolType, string>();
  const usedTypes: SymbolType[] = [];
  for (const c of components) {
    if (!shapeIdByType.has(c.type)) {
      shapeIdByType.set(c.type, shapeIds.next("Shp"));
      usedTypes.push(c.type);
    }
  }

  x.add(1, `<Object type="Core/EngineeringModel">`);
  x.add(2, `<Components property="ConceptualModel">`);
  emitPlantModel(x, 3, plan);
  x.add(2, `</Components>`);
  x.add(2, `<Components property="Diagram">`);
  emitDiagram(
    x,
    3,
    plan,
    components,
    connections,
    scale,
    shapeIdByType,
    meta.title ?? meta.drawingNumber,
  );
  x.add(2, `</Components>`);
  x.add(2, `<Components property="ShapeCatalogues">`);
  x.add(3, `<Object type="Core/Diagram.ShapeCatalogue">`);
  x.add(4, dataString("Name", "PIDIAM"));
  x.add(4, `<Components property="Shapes">`);
  for (const type of usedTypes) {
    const id = shapeIdByType.get(type);
    if (!id) continue;
    const prims = INSTRUMENT_TYPES.has(type) ? instrumentShape(type) : SHAPE_GEOMETRY[type];
    x.add(5, `<Object id="${id}" type="Core/Diagram.Shape">`);
    x.add(6, dataString("Name", type));
    x.add(6, dataString("SymbolRegistrationNumber", `PIDIAM-${type}`));
    x.add(6, `<Components property="Primitives">`);
    for (const p of prims) emitShapePrim(x, 7, p);
    x.add(6, `</Components>`);
    x.add(5, `</Object>`);
  }
  x.add(4, `</Components>`);
  x.add(3, `</Object>`);
  x.add(2, `</Components>`);
  x.add(2, dataString("OriginatingSystemName", "PIDIAM"));
  x.add(2, dataString("OriginatingSystemVendorName", "PIDIAM"));
  x.add(2, dataString("OriginatingSystemVersion", "1.0"));
  x.add(1, `</Object>`);
  x.add(0, `</Model>`);
  return x.toString();
}

// ─── native structural validation (mini XML parser for our own output) ─────

interface XEl {
  tag: string;
  attrs: Record<string, string>;
  kids: XEl[];
  text: string;
}

/** Parse the XML subset this exporter emits (no CDATA, no namespaces). */
function parseSimpleXml(xml: string): XEl {
  const root: XEl = { tag: "", attrs: {}, kids: [], text: "" };
  const stack: XEl[] = [root];
  let i = 0;
  const attrRe = /([A-Za-z_][A-Za-z_0-9.-]*)="([^"]*)"/g;
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt === -1) break;
    if (xml.startsWith("<?", lt)) {
      const end = xml.indexOf("?>", lt);
      if (end === -1) break;
      i = end + 2;
      continue;
    }
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt);
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    const isClose = xml[lt + 1] === "/";
    const gt = xml.indexOf(">", lt);
    if (gt === -1) break;
    const selfClose = xml[gt - 1] === "/";
    let inner = xml.slice(lt + (isClose ? 2 : 1), selfClose ? gt - 1 : gt);
    inner = inner.trim();
    if (!isClose) {
      const el: XEl = { tag: "", attrs: {}, kids: [], text: "" };
      const sp = inner.indexOf(" ");
      el.tag = sp === -1 ? inner : inner.slice(0, sp);
      let m: RegExpExecArray | null;
      attrRe.lastIndex = 0;
      while ((m = attrRe.exec(sp === -1 ? "" : inner.slice(sp + 1))) !== null) {
        el.attrs[m[1]] = unesc(m[2]);
      }
      stack[stack.length - 1].kids.push(el);
      if (!selfClose) stack.push(el);
    } else {
      const top = stack.pop();
      if (!top || top.tag !== inner) {
        throw new Error(`malformed XML: </${inner}> closes <${top?.tag ?? "?"}>`);
      }
      const contentStart = lt; // text content between the paired tags
      void contentStart;
    }
    i = gt + 1;
  }
  if (stack.length !== 1) throw new Error("malformed XML: unclosed elements remain");
  return root.kids[0] ?? { tag: "", attrs: {}, kids: [], text: "" };
}

function findKids(el: XEl, tag: string): XEl[] {
  return el.kids.filter((k) => k.tag === tag);
}

function kidByProp(el: XEl, tag: string, prop: string): XEl | null {
  for (const k of el.kids) {
    if (k.tag === tag && k.attrs.property === prop) return k;
  }
  return null;
}

function dataPropValue(el: XEl, prop: string): string | null {
  const d = kidByProp(el, "Data", prop);
  if (!d) return null;
  const first = d.kids[0];
  if (!first) return null;
  return first.text;
}

function refTargets(el: XEl, prop: string): string[] {
  const out: string[] = [];
  for (const k of el.kids) {
    if (k.tag === "References" && k.attrs.property === prop) {
      for (const tok of (k.attrs.objects ?? "").split(/\s+/)) {
        if (tok.startsWith("#")) out.push(tok.slice(1));
      }
    }
  }
  return out;
}

function walk(el: XEl, visit: (e: XEl) => void): void {
  visit(el);
  for (const k of el.kids) walk(k, visit);
}

/** Structural checks of the native file (the exporter's own invariants). */
function nativeStructureViolations(xml: string): ValidationViolation[] {
  const out: ValidationViolation[] = [];
  const err = (rule: string, message: string): void => {
    out.push({
      rule,
      severity: "error",
      message,
      suggestion: "This indicates an exporter bug — regenerate the DEXPI model",
    });
  };

  let root: XEl;
  try {
    root = parseSimpleXml(xml);
  } catch (e) {
    err("native_xml_malformed", `native XML does not parse: ${(e as Error).message}`);
    return out;
  }

  if (root.tag !== "Model") {
    err("native_root_not_model", `root element is <${root.tag}>, expected <Model>`);
    return out;
  }
  if (!root.attrs.uri) err("native_model_uri_missing", "Model/@uri is required");
  if (!ID_RE.test(root.attrs.name ?? "")) {
    err("native_model_name_invalid", `Model/@name "${root.attrs.name}" is not [A-Za-z_][A-Za-z_0-9]*`);
  }

  const topObjects = findKids(root, "Object");
  const engineering = topObjects.filter((o) => o.attrs.type === "Core/EngineeringModel");
  if (engineering.length !== 1 || topObjects.length !== 1) {
    err(
      "native_engineering_model",
      `Model must hold exactly one Core/EngineeringModel object (found ${topObjects.length} top-level objects, ${engineering.length} EngineeringModel)`,
    );
    if (engineering.length === 0) return out;
  }
  const em = engineering[0];

  // collect objects: id map + type checks
  const byId = new Map<string, XEl>();
  walk(root, (el) => {
    const id = el.attrs.id;
    if (id !== undefined) {
      if (byId.has(id)) {
        err("native_duplicate_id", `id "${id}" is defined more than once`);
      } else {
        byId.set(id, el);
      }
      if (!ID_RE.test(id)) {
        err("native_id_format", `id "${id}" is not [A-Za-z_][A-Za-z_0-9]*`);
      }
    }
    if (el.tag === "Object" && el.attrs.type && !KNOWN_CLASSES.has(el.attrs.type)) {
      err("native_unknown_class", `object type "${el.attrs.type}" is not a known DEXPI class`);
    }
    if (el.tag === "AggregatedDataValue") {
      const t = el.attrs.type ?? "";
      if (!KNOWN_VALUE_TYPES.has(t)) {
        err("native_unknown_value_type", `aggregated value type "${t}" is not known`);
      }
    }
    if (el.tag === "DataReference") {
      const d = el.attrs.data ?? "";
      if (!KNOWN_ENUM_PREFIXES.some((p) => d.startsWith(p))) {
        err("native_unknown_enum", `data reference "${d}" is not a known enum value`);
      }
    }
  });

  // references resolve
  walk(root, (el) => {
    if (el.tag !== "References") return;
    for (const tok of (el.attrs.objects ?? "").split(/\s+/)) {
      if (!tok) continue;
      if (!tok.startsWith("#")) {
        err("native_reference_format", `reference "${tok}" must start with '#'`);
      } else if (!byId.has(tok.slice(1))) {
        err(
          "native_dangling_reference",
          `${el.attrs.property} references "${tok}" which is not defined in the file`,
        );
      }
    }
  });

  // EngineeringModel → PlantModel present
  const conceptual = kidByProp(em, "Components", "ConceptualModel");
  const plantModels = conceptual ? findKids(conceptual, "Object") : [];
  const plantModel = plantModels.find((o) => o.attrs.type === "Plant/PlantModel");
  if (!plantModel) {
    err("native_plant_model_missing", "EngineeringModel.ConceptualModel holds no Plant/PlantModel");
    return out;
  }

  // Diagram: extent + Represents
  const diagramComp = kidByProp(em, "Components", "Diagram");
  const diagram = diagramComp ? findKids(diagramComp, "Object")[0] : null;
  if (!diagram) {
    err("native_diagram_missing", "EngineeringModel holds no Core/Diagram.Diagram");
  } else {
    for (const p of ["MinX", "MinY", "MaxX", "MaxY"]) {
      if (dataPropValue(diagram, p) === null) {
        err("native_diagram_extent", `Diagram has no ${p} (sheet extent is required)`);
      }
    }
    const rep = refTargets(diagram, "Represents");
    if (rep.length !== 1 || byId.get(rep[0])?.attrs.type !== "Plant/PlantModel") {
      err("native_diagram_represents", "Diagram.Represents must reference the PlantModel");
    }
  }

  // ShapeUsage shapes resolve to Shape objects
  walk(root, (el) => {
    if (el.tag !== "Object" || el.attrs.type !== "Core/Diagram.ShapeUsage") return;
    const shapeRefs = refTargets(el, "Shape");
    if (shapeRefs.length !== 1) {
      err("native_shape_usage_shape", "ShapeUsage must reference exactly one Shape");
      return;
    }
    const shape = byId.get(shapeRefs[0]);
    if (!shape || shape.attrs.type !== "Core/Diagram.Shape") {
      err("native_shape_usage_shape", `ShapeUsage references "${shapeRefs[0]}" which is not a Shape`);
    }
  });

  // ConnectorLine endpoints resolve to NodePositions
  walk(root, (el) => {
    if (el.tag !== "Object" || el.attrs.type !== "Core/Diagram.ConnectorLine") return;
    for (const prop of ["Source", "Target"]) {
      for (const target of refTargets(el, prop)) {
        const np = byId.get(target);
        if (!np || !NODE_POSITION_CLASSES.has(np.attrs.type ?? "")) {
          err(
            "native_connector_endpoint",
            `ConnectorLine.${prop} references "${target}" which is not a NodePosition`,
          );
        }
      }
    }
  });

  // segment refs match its first/last Pipe connection's refs exactly
  walk(root, (el) => {
    if (el.tag !== "Object" || el.attrs.type !== "Plant/Piping.PipingNetworkSegment") return;
    const conns = kidByProp(el, "Components", "Connections");
    const pipes = conns ? findKids(conns, "Object").filter((o) => o.attrs.type === "Plant/Piping.Pipe") : [];
    if (pipes.length === 0) return;
    const first = pipes[0] as XEl;
    const last = pipes[pipes.length - 1] as XEl;
    const check = (prop: string, pipe: XEl, which: string): void => {
      const segRefs = refTargets(el, prop);
      const pipeRefs = refTargets(pipe, prop);
      if (segRefs.length !== 1 || pipeRefs.length !== 1 || segRefs[0] !== pipeRefs[0]) {
        err(
          "native_segment_connection_refs",
          `PipingNetworkSegment ${prop} must match its ${which} Pipe connection's ${prop}`,
        );
      }
    };
    check("SourceItem", first, "first");
    check("SourceNode", first, "first");
    check("TargetItem", last, "last");
    check("TargetNode", last, "last");
  });

  return out;
}

// ─── engineering product rules (unchanged semantics) ─────────────────────────

const ISA_TAG_RE = /^[A-Z]{1,2}-\d+[A-Z]?$/;

const VALIDATION_EQUIPMENT: ReadonlySet<SymbolType> = new Set<SymbolType>([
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

const VALIDATION_INSTRUMENTATION: ReadonlySet<SymbolType> = new Set<SymbolType>([
  "level_transmitter",
  "flow_transmitter",
  "pressure_transmitter",
  "temperature_transmitter",
  "controller",
  "indicator",
  "actuator",
]);

function productRuleViolations(
  components: readonly SeedComponent[],
  connections: readonly SeedConnection[],
): ValidationViolation[] {
  const violations: ValidationViolation[] = [];

  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  const signalDeg = new Map<string, number>();
  for (const conn of connections) {
    outDeg.set(conn.fromTag, (outDeg.get(conn.fromTag) ?? 0) + 1);
    inDeg.set(conn.toTag, (inDeg.get(conn.toTag) ?? 0) + 1);
    if (conn.type === "signal") {
      signalDeg.set(conn.toTag, (signalDeg.get(conn.toTag) ?? 0) + 1);
      signalDeg.set(conn.fromTag, (signalDeg.get(conn.fromTag) ?? 0) + 1);
    }
  }
  const degree = (tag: string): number => (inDeg.get(tag) ?? 0) + (outDeg.get(tag) ?? 0);

  for (const c of components) {
    if (VALIDATION_EQUIPMENT.has(c.type)) {
      if (degree(c.tag) === 0) {
        violations.push({
          rule: "no_isolated_equipment",
          severity: "error",
          message: `${c.tag} has no process or signal connections — isolated equipment`,
          component_tag: c.tag,
          suggestion: "Connect the equipment to the piping network or remove it",
        });
      }
    }
    if (c.type === "centrifugal_pump" || c.type === "positive_displacement_pump") {
      const inD = inDeg.get(c.tag) ?? 0;
      const outD = outDeg.get(c.tag) ?? 0;
      if (inD === 0) {
        violations.push({
          rule: "pump_suction_discharge",
          severity: "error",
          message: `Pump ${c.tag} has no suction (inlet) connection`,
          component_tag: c.tag,
          suggestion: "Add a suction line from the source vessel",
        });
      }
      if (outD === 0) {
        violations.push({
          rule: "pump_suction_discharge",
          severity: "error",
          message: `Pump ${c.tag} has no discharge (outlet) connection`,
          component_tag: c.tag,
          suggestion: "Add a discharge line toward the header or consumer",
        });
      }
    }
    if (c.type === "control_valve" && (signalDeg.get(c.tag) ?? 0) === 0) {
      violations.push({
        rule: "control_valve_signal",
        severity: "warning",
        message: `Control valve ${c.tag} has no controller signal connection`,
        component_tag: c.tag,
        suggestion: "Wire a controller output (signal line) to the valve actuator",
      });
    }
    if (c.tag && !ISA_TAG_RE.test(c.tag)) {
      violations.push({
        rule: "isa_5_1_tag_format",
        severity: "warning",
        message: `Tag "${c.tag}" does not match ISA-5.1 format ^[A-Z]{1,2}-\\d+[A-Z]?$`,
        component_tag: c.tag,
        suggestion: "Rename the tag (e.g. loop type ≤2 letters + number)",
      });
    }
    if (
      !VALIDATION_EQUIPMENT.has(c.type) &&
      !VALIDATION_INSTRUMENTATION.has(c.type) &&
      degree(c.tag) === 1 &&
      c.type !== "safety_valve"
    ) {
      violations.push({
        rule: "no_dead_ends",
        severity: "warning",
        message: `${c.tag} is a dead end (single connection)`,
        component_tag: c.tag,
        suggestion: "Terminate the line on a vessel or blind flange",
      });
    }
    if (c.type === "safety_valve" && degree(c.tag) === 1) {
      violations.push({
        rule: "no_dead_ends",
        severity: "info",
        message: `Safety valve ${c.tag} is a stub — discharge must route to a safe location`,
        component_tag: c.tag,
        suggestion: "Confirm the relief outlet target in the follow-up P&ID",
      });
    }
  }

  return violations;
}

const NATIVE_RULES = [
  "native_xml_malformed",
  "native_root_not_model",
  "native_engineering_model",
  "native_plant_model_missing",
  "native_model_uri_missing",
  "native_model_name_invalid",
  "native_duplicate_id",
  "native_id_format",
  "native_unknown_class",
  "native_unknown_value_type",
  "native_unknown_enum",
  "native_reference_format",
  "native_dangling_reference",
  "native_diagram_missing",
  "native_diagram_extent",
  "native_diagram_represents",
  "native_shape_usage_shape",
  "native_connector_endpoint",
  "native_segment_connection_refs",
];

const VALIDATION_META: DexpiMeta = {
  drawingNumber: "VALIDATION",
  title: null,
  unit: null,
  area: null,
  revision: "0",
};

/**
 * Rule-based DEXPI/engineering validation of a drawing.
 *
 * Two layers, one ValidationReport:
 *  1. engineering product rules on the drawing topology (isolated equipment,
 *     pump suction/discharge, control-valve signal, ISA-5.1 tag format,
 *     dead ends);
 *  2. structural rules on the native DEXPI 2.0.1 file that the same topology
 *     produces (root is Model with EngineeringModel, PlantModel present, all
 *     #id references resolve, ShapeUsage shapes resolve, ConnectorLines end
 *     on NodePositions, Diagram has extent + Represents, segment refs match
 *     their first/last connection refs, type strings are in KNOWN_CLASSES).
 */
export function validateDexpi(
  components: readonly SeedComponent[],
  connections: readonly SeedConnection[],
): ValidationReport {
  const violations: ValidationViolation[] = productRuleViolations(components, connections);
  try {
    const xml = buildDexpiXml(VALIDATION_META, components, connections);
    violations.push(...nativeStructureViolations(xml));
  } catch (err) {
    violations.push({
      rule: "native_build_failed",
      severity: "error",
      message: `native DEXPI build failed: ${(err as Error).message}`,
      suggestion: "This indicates an exporter bug — regenerate the DEXPI model",
    });
  }
  return {
    valid: violations.every((v) => v.severity !== "error"),
    violations,
    checked_rules: [
      "no_isolated_equipment",
      "pump_suction_discharge",
      "control_valve_signal",
      "isa_5_1_tag_format",
      "no_dead_ends",
      ...NATIVE_RULES,
      "native_build_failed",
    ],
  };
}
