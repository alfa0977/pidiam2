/**
 * DEXPI 2.0.1 export (Proteus PID Schema 4.1.1) + engineering validation.
 *
 * `buildDexpiXml` emits a DEXPI/Proteus exchange file that DEXPI-capable
 * tools (DEXPI Studio, P&ID Toolbox, pyDEXPI readers) can open:
 *
 *   PlantModel                                        [no namespace, like the
 *   ├── PlantInformation @Application="DEXPI"          official DEXPI exports]
 *   │     @ApplicationVersion="2.0.1" @SchemaVersion="4.1.1"
 *   ├── Equipment*          (Nozzle connection points + DEXPI tag attributes)
 *   ├── PipingNetworkSystem
 *   │     └── PipingNetworkSegment*
 *   │           (CenterLine geometry, nozzle-to-nozzle Connection,
 *   │            inline PipingComponents: valves, measuring elements)
 *   └── ProcessInstrumentationFunction*   (instrument bubbles + nested
 *         InformationFlow signal links between them and other items)
 *
 * Topology: process-pipe edges are chained through 2-degree inline items
 * (valves etc.) into PipingNetworkSegments between equipment boundaries.
 * Signal/electrical edges become InformationFlows. All IDs are xsd:ID
 * NCNames; Association/ItemID references resolve inside the file. The
 * output validates against `proteus-4.1.1.xsd` (the Proteus PID Schema
 * release DEXPI 2.0.1 is based on).
 */
import type { SymbolType, ValidationReport, ValidationViolation } from "./types";
import type { SeedComponent, SeedConnection } from "./seed-pid";
import type { Point } from "./contracts";

export const DEXPI_SPEC_VERSION = "2.0.1";
export const PROTEUS_SCHEMA_VERSION = "4.1.1";

const POSC_RDL = "http://data.posccaesar.org/rdl/";
const DEXPI_RDL = "http://sandbox.dexpi.org/rdl/";

interface DexpiClass {
  readonly cls: string;
  readonly uri: string;
}
const posc = (cls: string, rds: string): DexpiClass => ({ cls, uri: `${POSC_RDL}${rds}` });
const dexpiClass = (cls: string): DexpiClass => ({ cls, uri: `${DEXPI_RDL}${cls}` });

/** Classes with verified posccaesar URIs (taken from DEXPI reference exports). */
const KNOWN: Readonly<Record<string, DexpiClass>> = {
  CentrifugalPump: posc("CentrifugalPump", "RDS416834"),
  GlobeValve: posc("GlobeValve", "RDS416204"),
  Nozzle: posc("Nozzle", "RDS415214"),
  PipingNetworkSystem: posc("PipingNetworkSystem", "RDS270359"),
  PipingNetworkSegment: posc("PipingNetworkSegment", "RDS267704"),
  EquipmentDescription: posc("EquipmentDescription", "RDS2181987301"),
};

const EQUIPMENT_CLASSES: Partial<Record<SymbolType, DexpiClass>> = {
  centrifugal_pump: KNOWN.CentrifugalPump,
  positive_displacement_pump: dexpiClass("PositiveDisplacementPump"),
  atmospheric_tank: dexpiClass("AtmosphericTank"),
  pressure_vessel: dexpiClass("PressureVessel"),
  reactor: dexpiClass("Reactor"),
  separator: dexpiClass("Separator"),
  heat_exchanger: dexpiClass("HeatExchanger"),
  air_cooler: dexpiClass("AirCooler"),
  centrifugal_compressor: dexpiClass("CentrifugalCompressor"),
  reciprocating_compressor: dexpiClass("ReciprocatingCompressor"),
};

/** Inline piping items (emitted as PipingComponent inside a segment). */
const INLINE_CLASSES: Partial<Record<SymbolType, DexpiClass>> = {
  gate_valve: dexpiClass("GateValve"),
  globe_valve: KNOWN.GlobeValve,
  check_valve: dexpiClass("CheckValve"),
  ball_valve: dexpiClass("BallValve"),
  butterfly_valve: dexpiClass("ButterflyValve"),
  control_valve: dexpiClass("ControlValve"),
  safety_valve: dexpiClass("SafetyValve"),
  reducer: dexpiClass("Reducer"),
  strainer: dexpiClass("Strainer"),
  blind_flange: dexpiClass("BlindFlange"),
  junction: dexpiClass("PipingJunction"),
  // instrument bubbles that sit IN the process line become measuring elements
  flow_transmitter: dexpiClass("FlowMeasuringElement"),
  level_transmitter: dexpiClass("LevelMeasuringElement"),
  pressure_transmitter: dexpiClass("PressureMeasuringElement"),
  temperature_transmitter: dexpiClass("TemperatureMeasuringElement"),
  controller: dexpiClass("Controller"),
  indicator: dexpiClass("Indicator"),
  actuator: dexpiClass("Actuator"),
};

/** Instrument bubble types — DEXPI models these as functions, not items. */
const BUBBLE_TYPES: ReadonlySet<SymbolType> = new Set<SymbolType>([
  "level_transmitter",
  "flow_transmitter",
  "pressure_transmitter",
  "temperature_transmitter",
  "controller",
  "indicator",
  "actuator",
]);

const PROCESS_LINE_TYPES: ReadonlySet<string> = new Set(["process_pipe", "hydraulic"]);

// ─── XML helpers ──────────────────────────────────────────────────

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function fmt(n: number): string {
  return Number(n.toFixed(1)).toString();
}

/** NCName-safe fragment for element IDs. */
function ncPart(s: string): string {
  const t = s.replace(/[^A-Za-z0-9_.\-]/g, "");
  return t.length > 0 ? t : "X";
}

/** Unique xsd:ID generator (all bases start with a letter). */
class Ids {
  private used = new Set<string>();
  unique(base: string): string {
    let id = base;
    let k = 2;
    while (this.used.has(id)) id = `${base}-${k++}`;
    this.used.add(id);
    return id;
  }
}

/** ISA-style tag split: "FIC-501A" → { prefix: "FIC", seq: "501", suffix: "A" }. */
const TAG_RE = /^([A-Z]{1,4})-(\d{1,4})([A-Z]?)$/;
function tagParts(tag: string): { prefix: string; seq: string; suffix: string } | null {
  const m = TAG_RE.exec(tag.trim().toUpperCase());
  return m ? { prefix: m[1], seq: m[2], suffix: m[3] } : null;
}

export interface DexpiMeta {
  drawingNumber: string;
  title: string | null;
  unit: string | null;
  area: string | null;
  revision: string;
}

// ─── build planning types ──────────────────────────────────────────

interface Plan {
  equipment: {
    comp: SeedComponent;
    klass: DexpiClass;
    id: string;
    nozzles: { id: string; subTag: string; neighbor: SeedComponent | null }[];
  }[];
  segments: {
    id: string;
    items: SeedComponent[];
    fromNozzle: string | null; // nozzle id when the chain starts at equipment
    toNozzle: string | null;
    path: Point[];
  }[];
  pifs: { comp: SeedComponent; id: string }[];
  /** PipingComponent id per component instance (duplicate tags get their own). */
  inlineIds: Map<SeedComponent, string>;
  /** tag → element id for association targets (tag owner wins). */
  idRef: Map<string, string>;
  signals: {
    fromTag: string;
    toTag: string;
    kind: "SignalLineFunction" | "MeasuringLineFunction";
    nestUnder: string | null; // PIF id to nest the InformationFlow in
  }[];
  lineSpec: string | null;
}

/**
 * Build a pretty-printed, deterministic DEXPI 2.0.1 (Proteus 4.1.1) XML.
 */
export function buildDexpiXml(
  meta: DexpiMeta,
  components: readonly SeedComponent[],
  connections: readonly SeedConnection[],
): string {
  const plan = planModel(components, connections);
  return renderPlantModel(meta, components, plan);
}

// ─── topology planning ─────────────────────────────────────────────

function planModel(
  components: readonly SeedComponent[],
  connections: readonly SeedConnection[],
): Plan {
  const ids = new Ids();

  // tag → component (first occurrence wins; connections reference tags)
  const byTag = new Map<string, SeedComponent>();
  for (const c of components) {
    if (c.tag && !byTag.has(c.tag)) byTag.set(c.tag, c);
  }

  const isEquipment = (c: SeedComponent): boolean =>
    EQUIPMENT_CLASSES[c.type] !== undefined;
  const isBubble = (c: SeedComponent): boolean => BUBBLE_TYPES.has(c.type);

  // ── pipe graph ───────────────────────────────────────────────────
  const pipeEdges: { from: string; to: string; path: Point[]; spec: string | null }[] = [];
  const pipeAdj = new Map<string, { idx: number; other: string }[]>();
  let firstLineSpec: string | null = null;
  for (const conn of connections) {
    if (!PROCESS_LINE_TYPES.has(conn.type)) continue;
    const from = byTag.get(conn.fromTag);
    const to = byTag.get(conn.toTag);
    if (!from || !to || from.tag === to.tag) continue;
    const idx = pipeEdges.length;
    pipeEdges.push({ from: from.tag, to: to.tag, path: conn.path, spec: conn.lineSpec });
    if (firstLineSpec === null && conn.lineSpec) firstLineSpec = conn.lineSpec;
    const push = (a: string, b: string): void => {
      const arr = pipeAdj.get(a) ?? [];
      arr.push({ idx, other: b });
      pipeAdj.set(a, arr);
    };
    push(from.tag, to.tag);
    push(to.tag, from.tag);
  }
  const pipeDeg = (tag: string): number => pipeAdj.get(tag)?.length ?? 0;

  // classification
  const inlineComps: SeedComponent[] = [];
  const pifComps: SeedComponent[] = [];
  for (const c of components) {
    if (isEquipment(c)) continue;
    if (isBubble(c) && pipeDeg(c.tag) === 0) pifComps.push(c);
    else inlineComps.push(c);
  }

  // ── chain walking: pipe edges → segments through 2-degree items ──
  const isWalkThrough = (tag: string): boolean => {
    const c = byTag.get(tag);
    if (!c || isEquipment(c) || isBubble(c)) return false;
    return pipeDeg(tag) === 2 && !claimed.has(tag);
  };

  const usedEdge = new Set<number>();
  const claimed = new Set<string>(); // inline tags already placed in a segment
  const nozzleFor = new Map<string, { id: string; subTag: string; neighbor: SeedComponent | null }>();
  const equipmentNozzle = (
    eqTag: string,
    edgeIdx: number,
  ): { id: string; subTag: string; neighbor: SeedComponent | null } => {
    const key = `${eqTag}#${edgeIdx}`;
    let nz = nozzleFor.get(key);
    if (!nz) {
      const k = equipmentNozzleCount(eqTag) + 1;
      const edge = pipeEdges[edgeIdx];
      const neighborTag = edge.from === eqTag ? edge.to : edge.from;
      nz = {
        id: ids.unique(`Nozzle-${ncPart(eqTag)}-${k}`),
        subTag: `N-${k}`,
        neighbor: byTag.get(neighborTag) ?? null,
      };
      nozzleFor.set(key, nz);
    }
    return nz;
  };
  const nozzleKeysByEq = new Map<string, string[]>();
  const equipmentNozzleCount = (eqTag: string): number => nozzleKeysByEq.get(eqTag)?.length ?? 0;
  const trackNozzle = (eqTag: string, edgeIdx: number): void => {
    const key = `${eqTag}#${edgeIdx}`;
    const arr = nozzleKeysByEq.get(eqTag) ?? [];
    if (!arr.includes(key)) arr.push(key);
    nozzleKeysByEq.set(eqTag, arr);
  };

  const segments: Plan["segments"] = [];
  let segCounter = 0;

  const buildSegment = (
    chainEdges: number[],
    endA: string,
    endB: string,
  ): void => {
    const items: SeedComponent[] = [];
    for (let k = 0; k + 1 < chainEdges.length; k++) {
      const a = pipeEdges[chainEdges[k]];
      const b = pipeEdges[chainEdges[k + 1]];
      const shared = a.to === b.from || a.to === b.to ? a.to : a.from;
      const comp = byTag.get(shared);
      if (comp && !isEquipment(comp) && !claimed.has(shared)) {
        claimed.add(shared);
        items.push(comp);
      }
    }
    // equipment endpoints claim their terminal nozzles
    let fromNozzle: string | null = null;
    let toNozzle: string | null = null;
    const eqA = byTag.get(endA);
    const eqB = byTag.get(endB);
    if (eqA && isEquipment(eqA)) {
      fromNozzle = equipmentNozzle(endA, chainEdges[0]).id;
      trackNozzle(endA, chainEdges[0]);
    }
    if (eqB && isEquipment(eqB)) {
      const last = chainEdges[chainEdges.length - 1];
      toNozzle = equipmentNozzle(endB, last).id;
      trackNozzle(endB, last);
    }
    // dead-end inline terminators join the segment as items
    for (const tag of [endA, endB]) {
      const c = byTag.get(tag);
      if (c && !isEquipment(c) && !isBubble(c) && !claimed.has(tag)) {
        claimed.add(tag);
        items.unshift(c);
      }
    }
    // geometry: concatenate the chain's edge paths
    const path: Point[] = [];
    for (const e of chainEdges) {
      for (const p of pipeEdges[e].path) {
        const last = path[path.length - 1];
        if (!last || Math.hypot(last.x - p.x, last.y - p.y) > 1) path.push(p);
      }
    }
    segCounter += 1;
    segments.push({
      id: ids.unique(`PipingNetworkSegment-${segCounter}`),
      items,
      fromNozzle,
      toNozzle,
      path,
    });
  };

  const otherUnvisitedEdge = (
    tag: string,
    exceptIdx: number,
  ): number | null => {
    const list = pipeAdj.get(tag) ?? [];
    for (const e of list) {
      if (e.idx !== exceptIdx && !usedEdge.has(e.idx)) return e.idx;
    }
    return null;
  };

  const guardMax = Math.max(8, pipeEdges.length * 4 + components.length * 4);
  for (let i = 0; i < pipeEdges.length; i++) {
    if (usedEdge.has(i)) continue;
    usedEdge.add(i);
    const chain = [i];
    // walk backward from the edge's from-tag
    let endA = pipeEdges[i].from;
    for (let guard = 0; guard < guardMax; guard++) {
      if (!isWalkThrough(endA)) break;
      const prev = otherUnvisitedEdge(endA, chain[0]);
      if (prev === null) break;
      usedEdge.add(prev);
      chain.unshift(prev);
      endA = pipeEdges[prev].from === endA ? pipeEdges[prev].to : pipeEdges[prev].from;
    }
    // walk forward from the edge's to-tag
    let endB = pipeEdges[i].to;
    for (let guard = 0; guard < guardMax; guard++) {
      if (!isWalkThrough(endB)) break;
      const next = otherUnvisitedEdge(endB, chain[chain.length - 1]);
      if (next === null) break;
      usedEdge.add(next);
      chain.push(next);
      endB = pipeEdges[next].from === endB ? pipeEdges[next].to : pipeEdges[next].from;
    }
    buildSegment(chain, endA, endB);
  }

  // leftover inline items (isolated or only signal-wired) → catch-all segment
  const leftovers = inlineComps.filter((c) => !claimed.has(c.tag));
  if (leftovers.length > 0) {
    segCounter += 1;
    segments.push({
      id: ids.unique(`PipingNetworkSegment-${segCounter}`),
      items: leftovers,
      fromNozzle: null,
      toNozzle: null,
      path: [],
    });
  }

  // ── equipment + nozzles ─────────────────────────────────────────
  const equipment: Plan["equipment"] = [];
  for (const c of components) {
    if (!isEquipment(c)) continue;
    const klass = EQUIPMENT_CLASSES[c.type] as DexpiClass;
    const eqTag = c.tag;
    const nozzles: Plan["equipment"][number]["nozzles"] = [];
    // duplicate-tag equipment: only the tag owner carries connection points
    if (byTag.get(eqTag) === c) {
      for (const key of nozzleKeysByEq.get(eqTag) ?? []) {
        const edgeIdx = Number(key.split("#")[1]);
        nozzles.push(equipmentNozzle(eqTag, edgeIdx));
      }
    }
    equipment.push({ comp: c, klass, id: ids.unique(`Equipment-${ncPart(eqTag)}`), nozzles });
  }

  // ── instruments as functions ────────────────────────────────────
  const pifs: Plan["pifs"] = pifComps.map((c) => ({
    comp: c,
    id: ids.unique(`ProcessInstrumentationFunction-${ncPart(c.tag)}`),
  }));

  // tag → dexpi element id (for associations)
  const inlineIds = new Map<SeedComponent, string>();
  for (const seg of segments) {
    for (const item of seg.items) {
      if (!inlineIds.has(item)) {
        inlineIds.set(item, ids.unique(`PipingComponent-${ncPart(item.tag)}`));
      }
    }
  }
  const idRef = new Map<string, string>();
  for (const e of equipment) idRef.set(e.comp.tag, e.id);
  for (const [tag, comp] of byTag) {
    const inlineId = inlineIds.get(comp);
    if (inlineId && !idRef.has(tag)) idRef.set(tag, inlineId);
  }
  for (const p of pifs) idRef.set(p.comp.tag, p.id);

  // ── signal links ────────────────────────────────────────────────
  const pifTags = new Set(pifs.map((p) => p.comp.tag));
  const signals: Plan["signals"] = [];
  for (const conn of connections) {
    if (conn.type !== "signal" && conn.type !== "electrical") continue;
    const from = byTag.get(conn.fromTag);
    const to = byTag.get(conn.toTag);
    if (!from || !to || from.tag === to.tag) continue;
    if (!idRef.has(from.tag) || !idRef.has(to.tag)) continue;
    const fromIsPif = pifTags.has(from.tag);
    const toIsPif = pifTags.has(to.tag);
    if (fromIsPif) {
      signals.push({ fromTag: from.tag, toTag: to.tag, kind: "SignalLineFunction", nestUnder: from.tag });
    } else if (toIsPif) {
      signals.push({ fromTag: from.tag, toTag: to.tag, kind: "MeasuringLineFunction", nestUnder: to.tag });
    } else {
      signals.push({ fromTag: from.tag, toTag: to.tag, kind: "SignalLineFunction", nestUnder: null });
    }
  }

  return { equipment, segments, pifs, inlineIds, idRef, signals, lineSpec: firstLineSpec };
}

// ─── rendering ────────────────────────────────────────────────────

function genericAttribute(name: string, uri: string, value: string): string {
  return `<GenericAttribute Name="${esc(name)}" AttributeURI="${esc(uri)}" Format="string" Value="${esc(value)}"/>`;
}

function genericAttributes(list: string[], indent: string): string[] {
  if (list.length === 0) return [];
  return [
    `${indent}<GenericAttributes Set="DexpiAttributes" Number="${list.length}">`,
    ...list.map((a) => `${indent}  ${a}`),
    `${indent}</GenericAttributes>`,
  ];
}

function positionXml(indent: string, x: number, y: number): string[] {
  return [
    `${indent}<Position>`,
    `${indent}  <Location X="${fmt(x)}" Y="${fmt(y)}"/>`,
    `${indent}  <Axis X="0" Y="0" Z="1"/>`,
    `${indent}  <Reference X="1" Y="0" Z="0"/>`,
    `${indent}</Position>`,
  ];
}

function renderPlantModel(
  meta: DexpiMeta,
  _components: readonly SeedComponent[],
  plan: Plan,
): string {
  const ids = new Ids();
  const now = new Date();
  const pad = (n: number): string => String(n).padStart(2, "0");
  const date = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}`;
  const time = `${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}`;

  const L: string[] = [];
  L.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  L.push(`<PlantModel>`);
  L.push(
    `  <PlantInformation Application="DEXPI" ApplicationVersion="${DEXPI_SPEC_VERSION}" Date="${date}" Discipline="PID" Is3D="no"` +
      ` ModelName="${esc(meta.title ?? meta.drawingNumber)}" OriginatingSystem="PIDIAM" OriginatingSystemVendor="PIDIAM"` +
      ` OriginatingSystemVersion="1.0.0" ProjectName="${esc(meta.drawingNumber)}" SchemaVersion="${PROTEUS_SCHEMA_VERSION}"` +
      ` Time="${time}" Units="mm">`,
  );
  L.push(`    <UnitsOfMeasure/>`);
  L.push(`  </PlantInformation>`);

  // ── Equipment with nozzles ──────────────────────────────────────
  for (const eq of plan.equipment) {
    const tag = eq.comp.tag;
    const attrs: string[] = [
      genericAttribute("TagNameAssignmentClass", `${DEXPI_RDL}TagNameAssignmentClass`, tag),
    ];
    const parts = tagParts(tag);
    if (parts) {
      attrs.push(
        genericAttribute("TagNamePrefixAssignmentClass", `${DEXPI_RDL}TagNamePrefixAssignmentClass`, parts.prefix),
        genericAttribute("TagNameSequenceNumberAssignmentClass", `${DEXPI_RDL}TagNameSequenceNumberAssignmentClass`, parts.seq),
      );
      if (parts.suffix) {
        attrs.push(
          genericAttribute("TagNameSuffixAssignmentClass", `${DEXPI_RDL}TagNameSuffixAssignmentClass`, parts.suffix),
        );
      }
    }
    if (eq.comp.description) {
      attrs.push(
        genericAttribute(
          "EquipmentDescriptionAssignmentClass",
          KNOWN.EquipmentDescription.uri,
          eq.comp.description,
        ),
      );
    }
    L.push(
      `  <Equipment ID="${esc(eq.id)}" TagName="${esc(tag)}" ComponentClass="${esc(eq.klass.cls)}" ComponentClassURI="${esc(eq.klass.uri)}">`,
    );
    L.push(...genericAttributes(attrs, "    "));
    for (const nz of eq.nozzles) {
      const cx = eq.comp.position.x;
      const cy = eq.comp.position.y;
      let nx = cx + 40;
      let ny = cy;
      if (nz.neighbor) {
        const dx = nz.neighbor.position.x - cx;
        const dy = nz.neighbor.position.y - cy;
        const d = Math.hypot(dx, dy);
        if (d > 1) {
          nx = cx + (dx / d) * 40;
          ny = cy + (dy / d) * 40;
        }
      }
      L.push(
        `    <Nozzle ID="${esc(nz.id)}" ComponentClass="${KNOWN.Nozzle.cls}" ComponentClassURI="${KNOWN.Nozzle.uri}">`,
      );
      L.push(`      <ConnectionPoints NumPoints="2">`);
      L.push(`        <Node ID="${esc(ids.unique(`${nz.id}-Node0`))}">`);
      L.push(...positionXml("          ", cx, cy));
      L.push(`        </Node>`);
      L.push(`        <Node Type="process" ID="${esc(ids.unique(`${nz.id}-Node1`))}">`);
      L.push(...positionXml("          ", nx, ny));
      L.push(`        </Node>`);
      L.push(`      </ConnectionPoints>`);
      L.push(
        ...genericAttributes(
          [genericAttribute("SubTagNameAssignmentClass", `${DEXPI_RDL}SubTagNameAssignmentClass`, nz.subTag)],
          "      ",
        ),
      );
      L.push(`    </Nozzle>`);
    }
    L.push(`  </Equipment>`);
  }

  // ── PipingNetworkSystem with segments ──────────────────────────
  if (plan.segments.length > 0) {
    L.push(
      `  <PipingNetworkSystem ID="PipingNetworkSystem-1" ComponentClass="${KNOWN.PipingNetworkSystem.cls}" ComponentClassURI="${KNOWN.PipingNetworkSystem.uri}">`,
    );
    if (plan.lineSpec) {
      L.push(
        ...genericAttributes(
          [genericAttribute("LineNumberAssignmentClass", `${DEXPI_RDL}LineNumberAssignmentClass`, plan.lineSpec)],
          "    ",
        ),
      );
    }
    for (const seg of plan.segments) {
      L.push(
        `    <PipingNetworkSegment ID="${esc(seg.id)}" ComponentClass="${KNOWN.PipingNetworkSegment.cls}" ComponentClassURI="${KNOWN.PipingNetworkSegment.uri}">`,
      );
      if (seg.path.length >= 2) {
        L.push(`      <CenterLine NumPoints="${seg.path.length}">`);
        for (const p of seg.path) {
          L.push(`        <Coordinate X="${fmt(p.x)}" Y="${fmt(p.y)}"/>`);
        }
        L.push(`      </CenterLine>`);
      } else {
        L.push(`      <CenterLine NumPoints="0"/>`);
      }
      if (seg.fromNozzle && seg.toNozzle) {
        L.push(
          `      <Connection FromID="${esc(seg.fromNozzle)}" FromNode="1" ToID="${esc(seg.toNozzle)}" ToNode="1"/>`,
        );
      }
      for (const item of seg.items) {
        const klass = INLINE_CLASSES[item.type] ?? dexpiClass("PipingComponent");
        const id = plan.inlineIds.get(item) as string;
        const x = item.position.x;
        const y = item.position.y;
        L.push(
          `      <PipingComponent ID="${esc(id)}" TagName="${esc(item.tag)}" ComponentClass="${esc(klass.cls)}" ComponentClassURI="${esc(klass.uri)}">`,
        );
        L.push(`        <ConnectionPoints FlowIn="1" FlowOut="2" NumPoints="3">`);
        L.push(`          <Node ID="${esc(ids.unique(`${id}-Node0`))}">`);
        L.push(...positionXml("            ", x, y));
        L.push(`          </Node>`);
        L.push(`          <Node Type="process" ID="${esc(ids.unique(`${id}-Node1`))}">`);
        L.push(...positionXml("            ", x - 32, y));
        L.push(`          </Node>`);
        L.push(`          <Node Type="process" ID="${esc(ids.unique(`${id}-Node2`))}">`);
        L.push(...positionXml("            ", x + 32, y));
        L.push(`          </Node>`);
        L.push(`        </ConnectionPoints>`);
        L.push(
          ...genericAttributes(
            [
              genericAttribute(
                "PipingComponentNumberAssignmentClass",
                `${DEXPI_RDL}PipingComponentNumberAssignmentClass`,
                item.tag,
              ),
            ],
            "        ",
          ),
        );
        L.push(`      </PipingComponent>`);
      }
      L.push(`    </PipingNetworkSegment>`);
    }
    L.push(`  </PipingNetworkSystem>`);
  }

  // ── instrument functions + signal links ────────────────────────
  const flowIdFor = new Map<string, string>(); // "from>to>kind" → InformationFlow id
  const renderedSignals = new Map<string | null, Plan["signals"]>();
  const dexpiIdRef = (tag: string): string => plan.idRef.get(tag) ?? tag;
  for (const s of plan.signals) {
    const arr = renderedSignals.get(s.nestUnder) ?? [];
    arr.push(s);
    renderedSignals.set(s.nestUnder, arr);
  }
  const informationFlowXml = (s: Plan["signals"][number], indent: string): string[] => {
    const key = `${s.fromTag}>${s.toTag}>${s.kind}`;
    let flowId = flowIdFor.get(key);
    if (!flowId) {
      flowId = ids.unique(`InformationFlow-${ncPart(s.kind)}`);
      flowIdFor.set(key, flowId);
    }
    return [
      `${indent}<InformationFlow ID="${esc(flowId)}" ComponentClass="${esc(s.kind)}" ComponentClassURI="${esc(DEXPI_RDL + s.kind)}">`,
      `${indent}  <Association Type="has logical start" ItemID="${esc(dexpiIdRef(s.fromTag))}"/>`,
      `${indent}  <Association Type="has logical end" ItemID="${esc(dexpiIdRef(s.toTag))}"/>`,
      `${indent}</InformationFlow>`,
    ];
  };

  for (const pif of plan.pifs) {
    const tag = pif.comp.tag;
    const parts = tagParts(tag);
    const attrs: string[] = [];
    if (parts) {
      attrs.push(
        genericAttribute(
          "ProcessInstrumentationFunctionCategoryAssignmentClass",
          `${DEXPI_RDL}ProcessInstrumentationFunctionCategoryAssignmentClass`,
          parts.prefix[0] ?? "X",
        ),
        genericAttribute(
          "ProcessInstrumentationFunctionNumberAssignmentClass",
          `${DEXPI_RDL}ProcessInstrumentationFunctionNumberAssignmentClass`,
          parts.seq,
        ),
        genericAttribute(
          "ProcessInstrumentationFunctionsAssignmentClass",
          `${DEXPI_RDL}ProcessInstrumentationFunctionsAssignmentClass`,
          parts.prefix.length > 1 ? parts.prefix.slice(1) : parts.prefix,
        ),
      );
    }
    attrs.push(
      genericAttribute("TagNameAssignmentClass", `${DEXPI_RDL}TagNameAssignmentClass`, tag),
    );
    L.push(
      `  <ProcessInstrumentationFunction ID="${esc(pif.id)}" TagName="${esc(tag)}" ComponentClass="ProcessInstrumentationFunction" ComponentClassURI="${esc(DEXPI_RDL + "ProcessInstrumentationFunction")}">`,
    );
    L.push(...genericAttributes(attrs, "    "));
    for (const s of renderedSignals.get(tag) ?? []) {
      L.push(...informationFlowXml(s, "    "));
    }
    L.push(`  </ProcessInstrumentationFunction>`);
  }

  // signal links with no PIF on either side → standalone InformationFlows
  for (const s of renderedSignals.get(null) ?? []) {
    L.push(...informationFlowXml(s, "  "));
  }

  L.push(`</PlantModel>`);
  return `${L.join("\n")}\n`;
}

// ─── engineering validation (product rules, unchanged) ────────────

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

/**
 * Rule-based DEXPI/engineering validation of a drawing's topology.
 *
 * Rules: no isolated equipment; pumps need suction + discharge; control
 * valves need a signal connection (warning); ISA-5.1 tag format (warning);
 * dead ends.
 */
export function validateDexpi(
  components: readonly SeedComponent[],
  connections: readonly SeedConnection[],
): ValidationReport {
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

  return {
    valid: violations.every((v) => v.severity !== "error"),
    violations,
    checked_rules: [
      "no_isolated_equipment",
      "pump_suction_discharge",
      "control_valve_signal",
      "isa_5_1_tag_format",
      "no_dead_ends",
    ],
  };
}
