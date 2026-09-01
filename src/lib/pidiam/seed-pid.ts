/**
 * Canonical P&ID fixture "CW-LOOP-201 — Cooling Water Recirculation".
 *
 * Single source of truth for the mock detection pipeline, DEXPI export,
 * graph analysis, state inference, hydraulic solve and animation demo.
 * Coordinate space is 1200×800; `position` is the component centre.
 *
 * R12: contracts are law — field names mirror `@/lib/pidiam/types`.
 */
import type {
  LineType,
  Point,
  PumpStatus,
  ScenarioDoc,
  SymbolType,
  TankTrend,
  ValveStateEnum,
} from "./types";

// ─── Fixture shapes (shared by seed, services and API routes) ─────

/** State hints carried by the fixture; stored in `PidComponent.properties`. */
export interface SeedStateHint {
  valve?: { state: ValveStateEnum; percentage: number };
  pump?: { status: PumpStatus };
  tank?: { trend: TankTrend; levelPct: number | null };
}

/** Domain-level component (fixture shape; DB rows are mapped onto it). */
export interface SeedComponent {
  /** DB id when sourced from the database (absent in the raw fixture). */
  id?: string;
  tag: string;
  type: SymbolType;
  position: Point;
  description: string | null;
  /** Detection confidence 0..1. */
  confidence: number;
  isVerified: boolean;
  seedState?: SeedStateHint;
}

/** Domain-level connection (fixture shape; DB rows are mapped onto it). */
export interface SeedConnection {
  /** DB id when sourced from the database (absent in the raw fixture). */
  id?: string;
  fromTag: string;
  toTag: string;
  type: LineType;
  lineSpec: string | null;
  path: Point[];
  /** DB component ids when sourced from the database. */
  fromId?: string;
  toId?: string;
}

// ─── SEED_PID ─────────────────────────────────────────────────────

export const SEED_PID = {
  drawingNumber: "CW-LOOP-201",
  title: "Cooling Water Recirculation",
  unit: "UNIT-200",
  area: "A",
  revision: "A",
  canvas: { width: 1200, height: 800 },
  components: [
    {
      tag: "T-201",
      type: "atmospheric_tank",
      position: { x: 150, y: 400 },
      description: "Cooling water storage tank, atmospheric",
      confidence: 0.97,
      isVerified: true,
      seedState: { tank: { trend: "stable", levelPct: 62 } },
    },
    {
      tag: "LT-202",
      type: "level_transmitter",
      position: { x: 150, y: 230 },
      description: "Tank level transmitter",
      confidence: 0.91,
      isVerified: true,
    },
    {
      tag: "HV-101",
      type: "gate_valve",
      position: { x: 330, y: 300 },
      description: "Suction block valve, hand operated",
      confidence: 0.93,
      isVerified: true,
      seedState: { valve: { state: "open", percentage: 100 } },
    },
    {
      tag: "P-101A",
      type: "centrifugal_pump",
      position: { x: 450, y: 300 },
      description: "Cooling water circulation pump A",
      confidence: 0.95,
      isVerified: true,
      seedState: { pump: { status: "running" } },
    },
    {
      tag: "P-101B",
      type: "centrifugal_pump",
      position: { x: 450, y: 480 },
      description: "Cooling water circulation pump B (100% spare)",
      confidence: 0.94,
      isVerified: true,
      seedState: { pump: { status: "standby" } },
    },
    {
      tag: "PT-104",
      type: "pressure_transmitter",
      position: { x: 520, y: 210 },
      description: "Pump discharge pressure transmitter",
      confidence: 0.9,
      isVerified: true,
    },
    {
      tag: "CV-102",
      type: "check_valve",
      position: { x: 570, y: 300 },
      description: "P-101A discharge check valve",
      confidence: 0.88,
      isVerified: true,
      seedState: { valve: { state: "open", percentage: 100 } },
    },
    {
      tag: "CV-103",
      type: "check_valve",
      position: { x: 570, y: 480 },
      description: "P-101B discharge check valve",
      confidence: 0.87,
      isVerified: true,
      seedState: { valve: { state: "open", percentage: 100 } },
    },
    {
      tag: "J-1",
      type: "junction",
      position: { x: 640, y: 380 },
      description: "Discharge header junction",
      confidence: 0.79,
      isVerified: true,
    },
    {
      tag: "FT-103",
      type: "flow_transmitter",
      position: { x: 680, y: 300 },
      description: "Header flow transmitter",
      confidence: 0.89,
      isVerified: true,
    },
    {
      tag: "FIC-201",
      type: "controller",
      position: { x: 720, y: 210 },
      description: "Header flow indicating controller",
      confidence: 0.92,
      isVerified: true,
    },
    {
      tag: "FV-201",
      type: "control_valve",
      position: { x: 720, y: 380 },
      description: "Header flow control valve (FIC-201 output)",
      confidence: 0.96,
      isVerified: true,
      seedState: { valve: { state: "partial", percentage: 75 } },
    },
    {
      tag: "SV-301",
      type: "safety_valve",
      position: { x: 845, y: 290 },
      description: "Header relief valve, spring loaded",
      confidence: 0.78,
      isVerified: true,
      seedState: { valve: { state: "closed", percentage: 0 } },
    },
    {
      tag: "E-301",
      type: "heat_exchanger",
      position: { x: 940, y: 380 },
      description: "Cooling water heat exchanger",
      confidence: 0.94,
      isVerified: true,
    },
  ] satisfies SeedComponent[],
  connections: [
    {
      fromTag: "T-201",
      toTag: "HV-101",
      type: "process_pipe",
      lineSpec: "200-CSG-101-B1",
      path: [
        { x: 150, y: 400 },
        { x: 150, y: 300 },
        { x: 330, y: 300 },
      ],
    },
    {
      fromTag: "HV-101",
      toTag: "P-101A",
      type: "process_pipe",
      lineSpec: "200-CSG-101-B1",
      path: [
        { x: 330, y: 300 },
        { x: 450, y: 300 },
      ],
    },
    {
      fromTag: "HV-101",
      toTag: "P-101B",
      type: "process_pipe",
      lineSpec: "200-CSG-101-B1",
      path: [
        { x: 330, y: 300 },
        { x: 330, y: 480 },
        { x: 450, y: 480 },
      ],
    },
    {
      fromTag: "P-101A",
      toTag: "CV-102",
      type: "process_pipe",
      lineSpec: "200-CSG-101-B2",
      path: [
        { x: 450, y: 300 },
        { x: 570, y: 300 },
      ],
    },
    {
      fromTag: "P-101B",
      toTag: "CV-103",
      type: "process_pipe",
      lineSpec: "200-CSG-101-B3",
      path: [
        { x: 450, y: 480 },
        { x: 570, y: 480 },
      ],
    },
    {
      fromTag: "CV-102",
      toTag: "J-1",
      type: "process_pipe",
      lineSpec: "200-CSG-101-B2",
      path: [
        { x: 570, y: 300 },
        { x: 640, y: 300 },
        { x: 640, y: 380 },
      ],
    },
    {
      fromTag: "CV-103",
      toTag: "J-1",
      type: "process_pipe",
      lineSpec: "200-CSG-101-B3",
      path: [
        { x: 570, y: 480 },
        { x: 640, y: 480 },
        { x: 640, y: 380 },
      ],
    },
    {
      fromTag: "J-1",
      toTag: "FV-201",
      type: "process_pipe",
      lineSpec: "200-CSG-101-B2",
      path: [
        { x: 640, y: 380 },
        { x: 720, y: 380 },
      ],
    },
    {
      fromTag: "FV-201",
      toTag: "E-301",
      type: "process_pipe",
      lineSpec: "200-CSG-101-B2",
      path: [
        { x: 720, y: 380 },
        { x: 940, y: 380 },
      ],
    },
    {
      fromTag: "E-301",
      toTag: "T-201",
      type: "process_pipe",
      lineSpec: "200-CSG-101-R1",
      path: [
        { x: 940, y: 470 },
        { x: 940, y: 640 },
        { x: 90, y: 640 },
        { x: 90, y: 400 },
      ],
    },
    {
      fromTag: "FV-201",
      toTag: "SV-301",
      type: "process_pipe",
      lineSpec: "200-REL-301-X1",
      path: [
        { x: 720, y: 380 },
        { x: 845, y: 380 },
        { x: 845, y: 290 },
      ],
    },
    {
      fromTag: "LT-202",
      toTag: "T-201",
      type: "signal",
      lineSpec: null,
      path: [
        { x: 150, y: 230 },
        { x: 150, y: 360 },
      ],
    },
    {
      fromTag: "PT-104",
      toTag: "P-101A",
      type: "signal",
      lineSpec: null,
      path: [
        { x: 520, y: 210 },
        { x: 520, y: 240 },
        { x: 450, y: 240 },
        { x: 450, y: 274 },
      ],
    },
    {
      fromTag: "FT-103",
      toTag: "FIC-201",
      type: "signal",
      lineSpec: null,
      path: [
        { x: 680, y: 300 },
        { x: 680, y: 210 },
        { x: 720, y: 210 },
      ],
    },
    {
      fromTag: "FIC-201",
      toTag: "FV-201",
      type: "signal",
      lineSpec: null,
      path: [
        { x: 720, y: 210 },
        { x: 720, y: 380 },
      ],
    },
  ] satisfies SeedConnection[],
} as const;

// ─── Hydraulics fixture ───────────────────────────────────────────
//
// Segment K factors follow the task spec's fixture values. Note on units:
// the spec fixture expresses fitting losses as Δh = K·v² (velocity-squared
// units, K = 2× the classical v²/2g coefficient) so the loop balances inside
// the required operating band (Q ≈ 0.02–0.03 m³/s, v ≈ 1.1–1.7 m/s at
// D = 0.15). Darcy pipe friction keeps h_f = f·(L/D)·v²/2g as specified.
// Dividing the fixture K by 2g instead would push the operating point to
// ~0.063 m³/s (v ≈ 3.5 m/s), outside the mandated band.

/** One hydraulic pipe run between two components (fixture spec). */
export interface HydraulicSegmentSpec {
  id: string;
  fromTag: string;
  toTag: string;
  lengthM: number;
  diameterM: number;
  /** Fitting + pipe K at the fully-open design state (units: Δh = K·v²). */
  kDesign: number;
  /** Component whose position/valve state scales this K (null = pure pipe). */
  kComponentTag: string | null;
}

/** Centrifugal pump curve H(Q) = shutoffHeadM − coefficient·Q² [m]. */
export interface PumpCurveSpec {
  tag: string;
  shutoffHeadM: number;
  coefficient: number;
}

export const SEED_HYDRAULICS = {
  fluid: { rho: 1000, mu: 0.001, epsilon: 4.5e-5, g: 9.81 },
  pumps: [
    { tag: "P-101A", shutoffHeadM: 32, coefficient: 4800 },
    { tag: "P-101B", shutoffHeadM: 32, coefficient: 4800 },
  ] satisfies PumpCurveSpec[],
  // Main loop: T-201→HV-101→P-101A→CV-102→J-1→FV-201→E-301→T-201.
  // Standby branch: HV-101→P-101B→CV-103→J-1 (flow 0 when P-101B standby).
  // SV-301 stub off the header after FV-201 (dead end, SV closed).
  segments: [
    {
      id: "seg-suction-tank",
      fromTag: "T-201",
      toTag: "HV-101",
      lengthM: 4.5,
      diameterM: 0.2,
      kDesign: 0,
      kComponentTag: null,
    },
    {
      id: "seg-suction-valve",
      fromTag: "HV-101",
      toTag: "P-101A",
      lengthM: 3.5,
      diameterM: 0.2,
      kDesign: 0.2, // HV-101 gate valve, fully open
      kComponentTag: "HV-101",
    },
    {
      id: "seg-disch-pa",
      fromTag: "P-101A",
      toTag: "CV-102",
      lengthM: 2,
      diameterM: 0.15,
      kDesign: 0,
      kComponentTag: null,
    },
    {
      id: "seg-check-pa",
      fromTag: "CV-102",
      toTag: "J-1",
      lengthM: 3,
      diameterM: 0.15,
      kDesign: 2, // CV-102 check valve, forward
      kComponentTag: "CV-102",
    },
    {
      id: "seg-branch-hv",
      fromTag: "HV-101",
      toTag: "P-101B",
      lengthM: 2.5,
      diameterM: 0.15,
      kDesign: 0,
      kComponentTag: null,
    },
    {
      id: "seg-branch-pb",
      fromTag: "P-101B",
      toTag: "CV-103",
      lengthM: 2,
      diameterM: 0.15,
      kDesign: 0,
      kComponentTag: null,
    },
    {
      id: "seg-branch-check",
      fromTag: "CV-103",
      toTag: "J-1",
      lengthM: 1.5,
      diameterM: 0.15,
      kDesign: 2, // CV-103 check valve, forward
      kComponentTag: "CV-103",
    },
    {
      id: "seg-header-fv",
      fromTag: "J-1",
      toTag: "FV-201",
      lengthM: 5,
      diameterM: 0.15,
      kDesign: 0,
      kComponentTag: null,
    },
    {
      id: "seg-header-e",
      fromTag: "FV-201",
      toTag: "E-301",
      lengthM: 9,
      diameterM: 0.15,
      // FV-201 design (fully open) K; at 75% travel K = 3.375·(100/75)² = 6.0.
      kDesign: 3.375,
      kComponentTag: "FV-201",
    },
    {
      id: "seg-return",
      fromTag: "E-301",
      toTag: "T-201",
      lengthM: 18,
      diameterM: 0.15,
      kDesign: 8, // E-301 tube bundle + return line
      kComponentTag: "E-301",
    },
    {
      id: "seg-relief-stub",
      fromTag: "FV-201",
      toTag: "SV-301",
      lengthM: 1,
      diameterM: 0.05,
      kDesign: 0,
      kComponentTag: null,
    },
  ] satisfies HydraulicSegmentSpec[],
} as const;

// ─── SEED_SCENARIOS ───────────────────────────────────────────────

/** Scenario pass mark (percent) shared by the runner and SCORM packages. */
export const SCENARIO_PASS_MARK = 60;

export const SEED_SCENARIOS: ScenarioDoc[] = [
  {
    id: "scn-cw-drill",
    name: "CW-LOOP Response Drill",
    description:
      "Multi-event response drill on the CW-LOOP-201 cooling water loop — level, header flow and control valve response under rising cooling demand.",
    pidId: "pid-cwloop-201",
    difficultyLevel: "intermediate",
    initialStates: {
      "HV-101": { state: "open", percentage: 100 },
      "P-101A": { status: "running" },
      "P-101B": { status: "standby" },
      "FV-201": { state: "partial", percentage: 75 },
      "T-201": { level_pct: 62 },
    },
    events: [
      {
        id: "evt-01",
        type: "Info",
        at_s: 3,
        payload: {
          message: "Inlet temperature rising on E-301 — cooling demand increased",
        },
      },
      {
        id: "evt-02",
        type: "Alarm",
        at_s: 7,
        targetTag: "LT-202",
        payload: {
          message: "Tank T-201 level falling below 45%",
          severity: "warning",
        },
      },
      {
        id: "evt-03",
        type: "ValveAction",
        at_s: 12,
        targetTag: "FV-201",
        payload: { to: 40 },
      },
      {
        id: "evt-04",
        type: "Alarm",
        at_s: 16,
        targetTag: "FT-103",
        payload: {
          message: "Header flow dropped below 60% of setpoint",
          severity: "critical",
        },
      },
      {
        id: "evt-05",
        type: "Info",
        at_s: 20,
        payload: { message: "System stabilized" },
      },
      {
        id: "evt-q1",
        type: "Quiz",
        at_s: 10,
        targetTag: "T-201",
        payload: {
          quiz_id: "q-drill-1",
          message:
            "The tank level is falling while the pump runs. What is the FIRST correct operator action?",
        },
      },
      {
        id: "evt-q2",
        type: "Quiz",
        at_s: 22,
        payload: {
          quiz_id: "q-drill-2",
          message: "Why does closing FV-201 increase pump discharge pressure?",
        },
      },
    ],
    learningObjectives: [
      "Read tank level, header flow and discharge pressure trends in parallel",
      "Anticipate the effect of control valve travel on the pump operating point",
      "Apply the 1oo2 pump policy: start the standby before tripping the unit",
      "Acknowledge and respond to low-flow and low-level alarms within 60 s",
    ],
    quizzes: [
      {
        id: "q-drill-1",
        prompt:
          "The tank level is falling while the pump runs. What is the FIRST correct operator action?",
        options: [
          "Close HV-101 to save the pump",
          "Open FV-201 to increase cooling flow",
          "Start standby pump P-101B",
          "Trip the unit",
        ],
        correct_index: 2,
        explanation:
          "Starting the standby pump P-101B doubles the pumping capacity and holds tank level while the loop rebalances. Closing HV-101 would starve the running pump, and opening FV-201 alone would drain the tank faster.",
        weight: 60,
      },
      {
        id: "q-drill-2",
        prompt: "Why does closing FV-201 increase pump discharge pressure?",
        options: [
          "Flow decreases so friction losses drop",
          "The pump speeds up automatically",
          "The tank level rises",
          "The check valve blocks reverse flow",
        ],
        correct_index: 0,
        explanation:
          "Throttling FV-201 reduces flow; friction and fitting losses fall with the square of flow, so the pump rides up its curve to a higher discharge pressure at the lower flow.",
        weight: 40,
      },
    ],
  },
  {
    id: "scn-suction-fault",
    name: "Suction Valve Fault Diagnosis",
    description:
      "Beginner fault-finding exercise — diagnose a blocked suction valve on P-101A from low discharge pressure symptoms, then restore the flow path.",
    pidId: "pid-cwloop-201",
    difficultyLevel: "beginner",
    initialStates: {
      "HV-101": { state: "open", percentage: 100 },
      "P-101A": { status: "running" },
      "P-101B": { status: "standby" },
      "FV-201": { state: "partial", percentage: 75 },
    },
    events: [
      {
        id: "evt-11",
        type: "Alarm",
        at_s: 4,
        targetTag: "PT-104",
        payload: { message: "P-101A discharge pressure low", severity: "critical" },
      },
      {
        id: "evt-12",
        type: "Info",
        at_s: 8,
        targetTag: "HV-101",
        payload: { message: "Investigate suction path: HV-101 reported closed" },
      },
      {
        id: "evt-13",
        type: "ValveAction",
        at_s: 12,
        targetTag: "HV-101",
        payload: { to: "open" },
      },
      {
        id: "evt-q3",
        type: "Quiz",
        at_s: 14,
        targetTag: "HV-101",
        payload: {
          quiz_id: "q-suction-1",
          message: "Closing HV-101 with P-101A running causes…",
        },
      },
    ],
    learningObjectives: [
      "Trace low discharge pressure symptoms back to the suction path",
      "Recognize dry-run and cavitation risk from a blocked suction",
      "Verify valve position before tripping rotating equipment",
    ],
    quizzes: [
      {
        id: "q-suction-1",
        prompt: "Closing HV-101 with P-101A running causes…",
        options: [
          "Nothing changes",
          "Near-zero flow and dry-run risk",
          "The tank overflows",
          "Higher cooling flow",
        ],
        correct_index: 1,
        explanation:
          "With the suction blocked the pump cannot move water — flow collapses toward zero, discharge pressure falls and the impeller churns the trapped liquid toward vapour: classic dry-run / cavitation conditions.",
        weight: 100,
      },
    ],
  },
];

/** Stable ids used by prisma/seed.ts so curl verification is reproducible. */
export const SEED_PID_IDS = {
  approved: "pid-cwloop-201",
  review: "pid-cwloop-202",
  uploaded: "pid-airdry-301",
} as const;
