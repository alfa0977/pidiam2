/**
 * PIDIAM integration contracts (agent-source.md Section 4 — TypeScript mirror).
 * All components conform to these types. Do not rename fields (R12).
 */

// ─── Symbol types ───────────────────────────────────────────────────────────

export const SYMBOL_TYPES = [
  "centrifugal_pump",
  "positive_displacement_pump",
  "gate_valve",
  "globe_valve",
  "check_valve",
  "ball_valve",
  "butterfly_valve",
  "control_valve",
  "safety_valve",
  "atmospheric_tank",
  "pressure_vessel",
  "reactor",
  "separator",
  "heat_exchanger",
  "air_cooler",
  "centrifugal_compressor",
  "reciprocating_compressor",
  "level_transmitter",
  "flow_transmitter",
  "pressure_transmitter",
  "temperature_transmitter",
  "controller",
  "indicator",
  "actuator",
  "reducer",
  "strainer",
  "blind_flange",
  "junction",
] as const;

export type SymbolType = (typeof SYMBOL_TYPES)[number];

/** Symbol type → DEXPI class mapping (Section 4). */
export const DEXPI_CLASS_MAP: Record<string, string> = {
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
  reducer: "Reducer",
  strainer: "Strainer",
  blind_flange: "BlindFlange",
  junction: "Junction",
};

/** Component categories for UI grouping / abstraction levels. */
export type SymbolCategory = "equipment" | "valve" | "instrument" | "piping";

export function symbolCategory(t: string): SymbolCategory {
  if (t.endsWith("_pump") || t.endsWith("_compressor") || t.endsWith("_tank") ||
      t === "pressure_vessel" || t === "reactor" || t === "separator" ||
      t === "heat_exchanger" || t === "air_cooler") return "equipment";
  if (t.endsWith("_valve")) return "valve";
  if (t.endsWith("_transmitter") || t === "controller" || t === "indicator" ||
      t === "actuator") return "instrument";
  return "piping";
}

// ─── Detection contracts ────────────────────────────────────────────────────

export interface BoundingBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface SymbolDetection {
  id: string;
  symbol_type: SymbolType;
  bbox: BoundingBox;
  confidence: number;
  connection_points: Point[];
  tag: string | null;
  is_verified: boolean;
}

export type TextType =
  | "EQUIPMENT_TAG"
  | "LINE_NUMBER"
  | "INSTRUMENT_TAG"
  | "NOTE"
  | "SPEC"
  | "TITLE"
  | "OTHER";

export interface TextDetection {
  text: string;
  bbox: BoundingBox;
  confidence: number;
  text_type: TextType;
  associated_symbol_idx: number | null;
}

export const LINE_TYPES = ["process_pipe", "signal", "electrical", "hydraulic"] as const;
export type LineType = (typeof LINE_TYPES)[number];

export interface LineDetection {
  line_type: LineType;
  path: Point[];
  from_symbol_idx: number | null;
  to_symbol_idx: number | null;
  line_spec: string | null;
}

export interface DetectionResult {
  symbols: SymbolDetection[];
  texts: TextDetection[];
  lines: LineDetection[];
  processing_time_ms: number;
  model_version: string;
  /** Present for pipeline-processed drawings (absent on seed fixtures). */
  canvas?: {
    width: number;
    height: number;
    source: "pdf" | "image";
    pages: number;
    pageUrl: string | null;
  };
}

// ─── State contracts ────────────────────────────────────────────────────────

export type ValveStateValue = "open" | "closed" | "partial" | "unknown";

export interface ValveState {
  component_id: string;
  tag: string;
  valve_type: string;
  state: ValveStateValue;
  percentage: number;
  direction: string | null;
  confidence: number;
  inference_method: "explicit" | "signal" | "graph" | "type_default" | "override";
  reasoning: string[];
}

export interface PumpState {
  component_id: string;
  tag: string;
  status: "running" | "stopped" | "standby" | "unknown";
  speed_fraction: number | null;
  confidence: number;
  reasoning: string[];
}

export interface TankState {
  component_id: string;
  tag: string;
  trend: "rising" | "falling" | "stable" | "unknown";
  estimated_level_pct: number | null;
  confidence: number;
  reasoning: string[];
}

export type ComponentStateValue = ValveState | PumpState | TankState;

// ─── Flow contracts ─────────────────────────────────────────────────────────

export interface SegmentFlow {
  segment_id: string;
  flow_rate_m3s: number; // signed: + = from→to
  velocity_ms: number;
  reynolds: number;
  friction_factor: number;
  head_loss_m: number;
  pressure_drop_pa: number;
}

export interface FlowSolution {
  converged: boolean;
  iterations: number;
  max_residual: number;
  segments: SegmentFlow[];
  node_pressures_pa: Record<string, number>;
  warnings: string[];
}

/** Water defaults per Section 4. */
export const FLUID_DEFAULTS = {
  density_kg_m3: 1000,
  viscosity_pa_s: 0.001,
  roughness_m: 4.5e-5,
};

// ─── Animation contract (Section 4, extended for rendering) ─────────────────

export interface AnimationComponent {
  id: string;
  type: SymbolType | string;
  tag: string | null;
  position: Point;
  bbox: BoundingBox;
  state: Record<string, unknown>;
  properties: Record<string, unknown>;
}

export interface AnimationConnection {
  id: string;
  fromId: string;
  toId: string;
  path: Point[];
  connectionType: string;
  flow: {
    direction: number; // +1 along path, -1 reverse, 0 = still
    speed: number; // normalized 0..1 for animation pacing
    velocity_ms: number;
    flow_rate_m3s: number;
    diameter_m: number;
  } | null;
}

export interface AnimationData {
  pid_id: string;
  components: AnimationComponent[];
  connections: AnimationConnection[];
  timeline: Record<string, unknown>;
}

// ─── Scenario contracts (Section 4 spirit, T-420) ───────────────────────────

export type ScenarioEventType =
  | "ValveAction"
  | "PumpAction"
  | "ControllerAction"
  | "Alarm"
  | "Info"
  | "Quiz";

export interface ScenarioEvent {
  id: string;
  type: ScenarioEventType;
  at: number; // seconds into the run
  title: string;
  message?: string;
  componentId?: string;
  componentTag?: string;
  /** target value for Valve/Pump/Controller actions */
  target?: Record<string, unknown>;
  severity?: "info" | "warning" | "critical";
  quiz?: {
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string;
  };
}

export interface ScenarioOverrides {
  [componentId: string]: Record<string, unknown>;
}

// ─── Validation ─────────────────────────────────────────────────────────────

export interface ValidationViolation {
  rule: string;
  severity: "error" | "warning" | "info";
  message: string;
  component_id: string | null;
  component_tag: string | null;
  suggestion: string;
}

export interface HydraulicsNodeInput {
  id: string;
  kind: "source" | "sink" | "internal" | "junction" | "pump";
  boundaryPressurePa?: number | null;
}

export interface HydraulicsEdgeInput {
  id: string;
  from: string;
  to: string;
  diameter_m: number;
  length_m: number;
  roughness_m: number;
  minor_k: number;
  pump?: {
    H0_m: number;
    a: number; // H = H0 - a·Q²
    running: boolean;
    tag: string;
  } | null;
  checkValve?: boolean;
  open: boolean;
  tag?: string;
}
