/**
 * PIDIAM integration contracts.
 * Shared by backend services, API routes and frontend views.
 * Mirror of agent-source.md Section 4 — field names are law.
 */

// ─── Enums ─────────────────────────────────────────────────────────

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

export const LINE_TYPES = ["process_pipe", "signal", "electrical", "hydraulic"] as const;
export type LineType = (typeof LINE_TYPES)[number];

export type ValveStateEnum = "open" | "closed" | "partial" | "unknown";
export type PumpStatus = "running" | "stopped" | "standby" | "unknown";
export type TankTrend = "rising" | "falling" | "stable" | "unknown";
export type InferenceMethod =
  | "explicit"
  | "signal"
  | "graph"
  | "type_default"
  | "override";

export type DrawingStatus =
  | "uploaded"
  | "processing"
  | "review"
  | "approved"
  | "rejected";

// ─── Detection contracts ───────────────────────────────────────────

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
  symbol_type: SymbolType;
  bbox: BoundingBox;
  confidence: number;
  connection_points: Point[];
  tag: string | null;
  is_verified: boolean;
}

export interface TextDetection {
  text: string;
  bbox: BoundingBox;
  confidence: number;
  text_type:
    | "EQUIPMENT_TAG"
    | "LINE_NUMBER"
    | "INSTRUMENT_TAG"
    | "NOTE"
    | "SPEC"
    | "TITLE"
    | "OTHER";
  associated_symbol_idx: number | null;
}

export interface LineDetection {
  line_type: LineType;
  path: Point[];
  from_symbol_idx: number | null;
  to_symbol_idx: number | null;
  line_spec: string | null;
  /** Editor extras (persisted PidConnection row id + component references). */
  id?: string;
  from_id?: string | null;
  to_id?: string | null;
}

/** Canvas metadata for a drawing (rasterized page or imported DEXPI diagram). */
export interface DrawingCanvas {
  width: number;
  height: number;
  source: "pdf" | "image" | "dexpi";
  pages: number;
  /** API path of the rasterized page image (review-canvas underlay). */
  pageUrl: string | null;
}

export interface DetectionResult {
  symbols: SymbolDetection[];
  texts: TextDetection[];
  lines: LineDetection[];
  processing_time_ms: number;
  model_version: string;
  /** Present for pipeline-processed drawings (absent on seed fixtures). */
  canvas?: DrawingCanvas;
}

// ─── State contracts ─────────────────────────────────────────────

export interface ValveState {
  component_id: string;
  tag: string;
  valve_type: string;
  state: ValveStateEnum;
  percentage: number;
  direction: string | null;
  confidence: number;
  inference_method: InferenceMethod;
  reasoning: string[];
}

export interface PumpState {
  component_id: string;
  tag: string;
  status: PumpStatus;
  speed_fraction: number | null;
  confidence: number;
  reasoning: string[];
}

export interface TankState {
  component_id: string;
  tag: string;
  trend: TankTrend;
  estimated_level_pct: number | null;
  confidence: number;
  reasoning: string[];
}

export type ComponentStateValue =
  | { kind: "valve"; data: ValveState }
  | { kind: "pump"; data: PumpState }
  | { kind: "tank"; data: TankState };

// ─── Flow contracts ────────────────────────────────────────────────

export interface SegmentFlow {
  segment_id: string;
  flow_rate_m3s: number; // signed, + = from→to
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
  // convenience echoes for the UI
  total_flow_m3s?: number;
  pump_head_m?: number;
}

// ─── Animation contracts ───────────────────────────────────────────

export interface AnimationComponent {
  id: string;
  type: SymbolType;
  tag: string;
  position: { x: number; y: number };
  state: ComponentStateValue | null;
}

export interface AnimationConnection {
  id: string;
  fromId: string;
  toId: string;
  path: Point[];
  connectionType: LineType;
  flow: { direction: 1 | -1 | 0; speed: number } | null;
}

export interface AnimationData {
  pid_id: string;
  components: AnimationComponent[];
  connections: AnimationConnection[];
  timeline: {
    duration_s: number;
    events: TimelineEvent[];
  };
}

// ─── Scenario contracts ────────────────────────────────────────────

export type ScenarioEventType =
  | "ValveAction"
  | "PumpAction"
  | "ControllerAction"
  | "Alarm"
  | "Info"
  | "Quiz";

export interface TimelineEvent {
  id: string;
  type: ScenarioEventType;
  at_s: number;
  targetTag?: string;
  payload: Record<string, unknown>;
}

export interface QuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  correct_index: number;
  explanation: string;
  weight: number; // contribution to score
}

export interface ScenarioDoc {
  id: string;
  name: string;
  description: string | null;
  pidId: string | null;
  difficultyLevel: string;
  initialStates: Record<string, unknown>;
  events: TimelineEvent[];
  learningObjectives: string[];
  quizzes: QuizQuestion[];
  createdAt?: string;
  updatedAt?: string;
}

export interface ScenarioRunDoc {
  id: string;
  scenarioId: string;
  traineeName: string;
  startedAt: string;
  completedAt: string | null;
  score: number | null;
  userActions: unknown[];
}

// ─── Validation contracts ──────────────────────────────────────────

export interface ValidationViolation {
  rule: string;
  severity: "error" | "warning" | "info";
  message: string;
  component_tag?: string;
  suggestion: string;
}

export interface ValidationReport {
  valid: boolean;
  violations: ValidationViolation[];
  checked_rules: string[];
}

// ─── Graph contracts ─────────────────────────────────────────────

export interface GraphNode {
  id: string;
  type: SymbolType;
  tag: string;
  degree: number;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  connectionType: LineType;
  lineSpec: string | null;
}

export interface GraphData {
  level: "full" | "process" | "conceptual";
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: {
    node_count: number;
    edge_count: number;
    connected_components: number;
    loops: number;
    avg_degree: number;
  };
}

// ─── API envelope ──────────────────────────────────────────────────

export interface ApiError {
  error: string;
  detail?: string;
}

export interface PidSummary {
  id: string;
  drawingNumber: string;
  title: string | null;
  unit: string | null;
  area: string | null;
  revision: string;
  status: DrawingStatus;
  qualityScore: number | null;
  componentCount: number;
  connectionCount: number;
  hasDexpi: boolean;
  hasFlow: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AnalyticsDashboard {
  digitization: {
    totalPids: number;
    approved: number;
    inReview: number;
    uploaded: number;
    approvalRate: number;
  };
  components: {
    total: number;
    verified: number;
    avgConfidence: number;
    byType: { type: SymbolType; count: number }[];
  };
  learning: {
    totalRuns: number;
    avgScore: number;
    passRate: number;
    recentRuns: ScenarioRunDoc[];
  };
  flow: {
    solvedPids: number;
    convergedPids: number;
    avgIterations: number;
  };
}
