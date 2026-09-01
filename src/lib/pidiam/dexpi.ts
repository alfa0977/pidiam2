/**
 * DEXPI 1.3 export + engineering validation.
 *
 * `buildDexpiXml` emits a deterministic, pretty-printed `<DEXPI:model>`
 * document with Equipment / Piping / Instrumentation elements and a
 * Connections section. `validateDexpi` runs rule-based checks and produces
 * the ValidationReport contract. R12: contracts are law.
 */
import type {
  SymbolType,
  ValidationReport,
  ValidationViolation,
} from "./types";
import type { SeedComponent, SeedConnection } from "./seed-pid";

/** DEXPI class per P&ID symbol type (fallback: PipingComponent). */
const DEXPI_CLASSES: Record<SymbolType, string> = {
  centrifugal_pump: "CentrifugalPump",
  positive_displacement_pump: "PositiveDisplacementPump",
  gate_valve: "GateValve",
  globe_valve: "GlobeValve",
  check_valve: "CheckValve",
  ball_valve: "BallValve",
  butterfly_valve: "ButterflyValve",
  control_valve: "ControlValve",
  safety_valve: "SafetyValve",
  atmospheric_tank: "AtmosphericTank",
  pressure_vessel: "PressureVessel",
  reactor: "Reactor",
  separator: "Separator",
  heat_exchanger: "HeatExchanger",
  air_cooler: "AirCooler",
  centrifugal_compressor: "CentrifugalCompressor",
  reciprocating_compressor: "ReciprocatingCompressor",
  level_transmitter: "LevelTransmitter",
  flow_transmitter: "FlowTransmitter",
  pressure_transmitter: "PressureTransmitter",
  temperature_transmitter: "TemperatureTransmitter",
  controller: "Controller",
  indicator: "Indicator",
  actuator: "Actuator",
  reducer: "PipingComponent",
  strainer: "PipingComponent",
  blind_flange: "PipingComponent",
  junction: "PipingJunction",
};

const EQUIPMENT: ReadonlySet<SymbolType> = new Set<SymbolType>([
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

const INSTRUMENTATION: ReadonlySet<SymbolType> = new Set<SymbolType>([
  "level_transmitter",
  "flow_transmitter",
  "pressure_transmitter",
  "temperature_transmitter",
  "controller",
  "indicator",
  "actuator",
]);

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function round(n: number, digits = 1): string {
  return Number(n.toFixed(digits)).toString();
}

export interface DexpiMeta {
  drawingNumber: string;
  title: string | null;
  unit: string | null;
  area: string | null;
  revision: string;
}

/**
 * Build a pretty-printed, deterministic DEXPI 1.3 XML document.
 */
export function buildDexpiXml(
  meta: DexpiMeta,
  components: readonly SeedComponent[],
  connections: readonly SeedConnection[],
): string {
  const element = (c: SeedComponent): string => {
    const cls = DEXPI_CLASSES[c.type] ?? "PipingComponent";
    const attrs = [
      `ID="${xmlEscape(c.tag)}"`,
      `TagNumber="${xmlEscape(c.tag)}"`,
      `PositionX="${round(c.position.x)}"`,
      `PositionY="${round(c.position.y)}"`,
    ];
    if (c.description) attrs.push(`Description="${xmlEscape(c.description)}"`);
    return `      <DEXPI:${cls} ${attrs.join(" ")}/>`;
  };

  const equipment = components.filter((c) => EQUIPMENT.has(c.type));
  const piping = components.filter(
    (c) => !EQUIPMENT.has(c.type) && !INSTRUMENTATION.has(c.type),
  );
  const instrumentation = components.filter((c) => INSTRUMENTATION.has(c.type));

  const connectionEls = connections.map((conn, i) => {
    const points = conn.path.map((p) => `${round(p.x, 1)},${round(p.y, 1)}`).join(" ");
    const lineSpec = conn.lineSpec
      ? ` LineSpec="${xmlEscape(conn.lineSpec)}"`
      : "";
    return [
      `      <DEXPI:Connection ID="CONN-${i + 1}" From="${xmlEscape(conn.fromTag)}" To="${xmlEscape(
        conn.toTag,
      )}" ConnectionType="${xmlEscape(conn.type)}"${lineSpec}>`,
      `        <DEXPI:Polyline Points="${points}"/>`,
      `      </DEXPI:Connection>`,
    ].join("\n");
  });

  const section = (name: string, items: readonly SeedComponent[]): string[] => {
    if (items.length === 0) return [`  <DEXPI:${name}/>`];
    return [`  <DEXPI:${name}>`, ...items.map(element), `  </DEXPI:${name}>`];
  };

  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<DEXPI:model xmlns:DEXPI="http://www.dexpi.org/model/1.3" dexpiVersion="1.3">`,
    `  <DEXPI:Header>`,
    `    <DEXPI:DrawingNumber>${xmlEscape(meta.drawingNumber)}</DEXPI:DrawingNumber>`,
    `    <DEXPI:Title>${xmlEscape(meta.title ?? "")}</DEXPI:Title>`,
    `    <DEXPI:Unit>${xmlEscape(meta.unit ?? "")}</DEXPI:Unit>`,
    `    <DEXPI:Area>${xmlEscape(meta.area ?? "")}</DEXPI:Area>`,
    `    <DEXPI:Revision>${xmlEscape(meta.revision)}</DEXPI:Revision>`,
    `  </DEXPI:Header>`,
    ...section("Equipment", equipment),
    ...section("Piping", piping),
    ...section("Instrumentation", instrumentation),
    `  <DEXPI:Connections>`,
    ...connectionEls,
    `  </DEXPI:Connections>`,
    `</DEXPI:model>`,
  ];
  return `${lines.join("\n")}\n`;
}

const ISA_TAG_RE = /^[A-Z]{1,2}-\d+[A-Z]?$/;

/**
 * Rule-based DEXPI/engineering validation of a drawing's topology.
 *
 * Rules: no isolated equipment; pumps need suction + discharge (in/out
 * process degree); control valves need a signal connection (warning);
 * ISA-5.1 tag format (warning); dead ends. The seed passes with ≤2 minor
 * warnings (FIC-201 tag length + the SV-301 relief stub info).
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
  const degree = (tag: string): number =>
    (inDeg.get(tag) ?? 0) + (outDeg.get(tag) ?? 0);

  for (const c of components) {
    if (EQUIPMENT.has(c.type)) {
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
    // dead ends: degree-1 piping/valve nodes that are not relief outlets
    if (
      !EQUIPMENT.has(c.type) &&
      !INSTRUMENTATION.has(c.type) &&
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
