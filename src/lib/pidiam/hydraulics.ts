/**
 * Steady-state hydraulic solver for the CW-LOOP-201 recirculation loop.
 *
 * Real Hardy Cross iteration (NO fake numbers):
 *   Q₀ = 0.02 m³/s; ΔQ = −Σh / Σ(∂h/∂Q); converge when |ΔQ| < 1e-4,
 *   max 100 iterations. Pipe friction is Darcy–Weisbach h_f = f·(L/D)·v²/2g
 *   with the Swamee–Jain friction factor; fixture fitting losses use the
 *   spec's K·v² calibration (see the note on SEED_HYDRAULICS) so the seed
 *   operating point lands at Q ≈ 0.02–0.03 m³/s and v ≈ 1.1–1.7 m/s.
 *
 * Topology: main loop T-201→HV-101→P-101A→CV-102→J-1→FV-201→E-301→T-201;
 * the P-101B standby branch carries zero flow unless P-101B is running,
 * in which case a second Hardy Cross loop is solved for the parallel
 * branch. R12: contracts are law.
 */
import {
  SEED_HYDRAULICS,
  type HydraulicSegmentSpec,
  type SeedComponent,
  type SeedConnection,
} from "./seed-pid";
import type { FlowSolution, SegmentFlow } from "./types";

/** Override payload accepted by the solver (tag-keyed). */
export interface FlowOverride {
  state?: string;
  percentage?: number;
  status?: string;
}

const { rho, mu, epsilon, g } = SEED_HYDRAULICS.fluid;
const K_CLOSED = 1e6;
const NEAR_ZERO_FLOW = 0.002; // m³/s
const TANK_PRESSURE_PA = 101325;
const MAX_ITERATIONS = 100;
const CONVERGENCE_TOL = 1e-4;

interface EffectiveK {
  [segmentId: string]: number;
}

function area(d: number): number {
  return (Math.PI * d * d) / 4;
}

/** Swamee–Jain explicit friction factor. */
function frictionFactor(re: number, d: number): number {
  if (re <= 0) return 0;
  const x = epsilon / (3.7 * d) + 5.74 / Math.pow(re, 0.9);
  const lg = Math.log10(x);
  if (!Number.isFinite(lg) || lg === 0) return 0.03;
  const f = 0.25 / (lg * lg);
  return Number.isFinite(f) && f > 0 ? f : 0.03;
}

/** Head loss [m] for a segment at a given volumetric flow [m³/s]. */
function segmentHead(spec: HydraulicSegmentSpec, kEff: number, flow: number): number {
  const v = Math.abs(flow) / area(spec.diameterM);
  if (v === 0) return 0;
  const re = (rho * v * spec.diameterM) / mu;
  const f = frictionFactor(re, spec.diameterM);
  const friction = f * (spec.lengthM / spec.diameterM) * ((v * v) / (2 * g));
  const fitting = kEff * v * v;
  return friction + fitting;
}

/** ∂h/∂Q for the quadratic loss model (exact for fixed f and K). */
function segmentHeadDerivative(
  spec: HydraulicSegmentSpec,
  kEff: number,
  flow: number,
): number {
  const q = Math.abs(flow);
  if (q < 1e-9) return 0;
  return (2 * segmentHead(spec, kEff, flow)) / q;
}

interface PumpStatuses {
  [tag: string]: boolean; // running?
}

function pumpHead(tag: string, q: number): number {
  const curve = SEED_HYDRAULICS.pumps.find((p) => p.tag === tag);
  if (!curve) return 0;
  return Math.max(0, curve.shutoffHeadM - curve.coefficient * q * q);
}

function pumpCoefficient(tag: string): number {
  return SEED_HYDRAULICS.pumps.find((p) => p.tag === tag)?.coefficient ?? 0;
}

/** Resolve effective K per segment from component states + overrides. */
function effectiveKValues(
  components: readonly SeedComponent[],
  overrides?: Record<string, FlowOverride>,
): EffectiveK {
  const byTag = new Map(components.map((c) => [c.tag, c]));
  const k: EffectiveK = {};
  for (const seg of SEED_HYDRAULICS.segments) {
    let kEff = seg.kDesign;
    if (seg.kComponentTag) {
      const comp = byTag.get(seg.kComponentTag);
      const ov = overrides?.[seg.kComponentTag];
      const seedState = comp?.seedState?.valve;
      const state = ov?.state ?? seedState?.state ?? "open";
      let pct =
        ov?.percentage ??
        (state === "open"
          ? 100
          : state === "closed"
            ? 0
            : (seedState?.percentage ?? 100));
      if (state === "open") pct = 100;
      if (state === "closed") pct = 0;
      if (state === "partial" && ov?.percentage !== undefined) pct = ov.percentage;
      if (state === "closed") {
        kEff = K_CLOSED;
      } else if (state === "partial") {
        const clamped = Math.min(100, Math.max(1, pct));
        kEff = seg.kDesign * Math.pow(100 / clamped, 2);
      } else {
        kEff = seg.kDesign; // open / unknown → design K
      }
    }
    k[seg.id] = kEff;
  }
  return k;
}

/** Resolve pump running flags from component states + overrides. */
function effectivePumps(
  components: readonly SeedComponent[],
  overrides?: Record<string, FlowOverride>,
): PumpStatuses {
  const running: PumpStatuses = {};
  for (const p of SEED_HYDRAULICS.pumps) {
    const comp = components.find((c) => c.tag === p.tag);
    const ov = overrides?.[p.tag];
    const status = ov?.status ?? comp?.seedState?.pump?.status ?? "stopped";
    running[p.tag] = status === "running";
  }
  return running;
}

const REQUIRED_TAGS = [
  "T-201",
  "HV-101",
  "P-101A",
  "P-101B",
  "CV-102",
  "CV-103",
  "J-1",
  "FV-201",
  "E-301",
] as const;

const SEG = {
  suction: "seg-suction-tank",
  suctionValve: "seg-suction-valve",
  dischPa: "seg-disch-pa",
  checkPa: "seg-check-pa",
  branchHv: "seg-branch-hv",
  branchPb: "seg-branch-pb",
  branchCheck: "seg-branch-check",
  headerFv: "seg-header-fv",
  headerE: "seg-header-e",
  return: "seg-return",
  stub: "seg-relief-stub",
} as const;

const segById = new Map<string, HydraulicSegmentSpec>(
  SEED_HYDRAULICS.segments.map((s) => [s.id, s]),
);

/**
 * Solve the recirculation network. Overrides are tag-keyed and may set
 * valve {state, percentage} or pump {status}; they are NOT persisted here.
 */
export function solveFlow(
  components: readonly SeedComponent[],
  _connections: readonly SeedConnection[],
  overrides?: Record<string, FlowOverride>,
): FlowSolution {
  const tags = new Set(components.map((c) => c.tag));
  const missing = REQUIRED_TAGS.filter((t) => !tags.has(t));
  if (missing.length > 0) {
    return {
      converged: false,
      iterations: 0,
      max_residual: 0,
      segments: [],
      node_pressures_pa: {},
      warnings: [
        `Hydraulic model is calibrated for CW-LOOP-201 — missing ${missing.join(
          ", ",
        )}; solve skipped`,
      ],
    };
  }

  const k = effectiveKValues(components, overrides);
  const pumps = effectivePumps(components, overrides);
  const warnings: string[] = [];

  // Branch activation: standby/stopped pumps leave their branch at 0 flow.
  const branchBActive = pumps["P-101B"] === true;
  const pumpAHead = (q: number): number => (pumps["P-101A"] ? pumpHead("P-101A", q) : 0);
  const pumpBHead = (q: number): number => (pumps["P-101B"] ? pumpHead("P-101B", q) : 0);

  const h = (segId: string, flow: number): number => {
    const spec = segById.get(segId);
    return spec ? segmentHead(spec, k[segId], flow) : 0;
  };
  const dh = (segId: string, flow: number): number => {
    const spec = segById.get(segId);
    return spec ? segmentHeadDerivative(spec, k[segId], flow) : 0;
  };

  // shared path (suction + header + return) — traversed by both loops
  const sharedLoss = (q: number): number =>
    h(SEG.suction, q) + h(SEG.headerFv, q) + h(SEG.headerE, q) + h(SEG.return, q);
  const sharedDeriv = (q: number): number =>
    dh(SEG.suction, q) + dh(SEG.headerFv, q) + dh(SEG.headerE, q) + dh(SEG.return, q);
  // per-branch path between HV-101 and J-1
  const branchLoss = (branch: "A" | "B", q: number): number =>
    branch === "A"
      ? h(SEG.suctionValve, q) + h(SEG.dischPa, q) + h(SEG.checkPa, q)
      : h(SEG.branchHv, q) + h(SEG.branchPb, q) + h(SEG.branchCheck, q);
  const branchDeriv = (branch: "A" | "B", q: number): number =>
    branch === "A"
      ? dh(SEG.suctionValve, q) + dh(SEG.dischPa, q) + dh(SEG.checkPa, q)
      : dh(SEG.branchHv, q) + dh(SEG.branchPb, q) + dh(SEG.branchCheck, q);

  // Hardy Cross initial guess Q₀ = 0.02 m³/s per active loop.
  let qA = 0.02;
  let qB = branchBActive ? 0.02 : 0;
  let iterations = 0;
  let converged = false;
  let residualA = 0;
  let residualB = 0;

  for (let iter = 1; iter <= MAX_ITERATIONS; iter += 1) {
    iterations = iter;
    let maxDelta = 0;

    // Loop 1 — through branch A (main loop)
    const qS1 = qA + qB;
    residualA = sharedLoss(qS1) + branchLoss("A", qA) - pumpAHead(qA);
    const derivA =
      sharedDeriv(qS1) +
      branchDeriv("A", qA) +
      (pumps["P-101A"] ? 2 * pumpCoefficient("P-101A") * qA : 0);
    const denomA = Math.max(derivA, 1e-9);
    const dA = -residualA / denomA;
    qA += dA;
    maxDelta = Math.max(maxDelta, Math.abs(dA));

    // Loop 2 — through branch B (only when P-101B is running)
    if (branchBActive) {
      const qS2 = qA + qB;
      residualB = sharedLoss(qS2) + branchLoss("B", qB) - pumpBHead(qB);
      const derivB =
        sharedDeriv(qS2) +
        branchDeriv("B", qB) +
        2 * pumpCoefficient("P-101B") * qB;
      const denomB = Math.max(derivB, 1e-9);
      const dB = -residualB / denomB;
      qB += dB;
      maxDelta = Math.max(maxDelta, Math.abs(dB));
    }

    if (maxDelta < CONVERGENCE_TOL) {
      converged = true;
      break;
    }
  }

  const qTotal = qA + qB;
  // recompute residuals at the final flows for accurate reporting
  residualA = sharedLoss(qTotal) + branchLoss("A", qA) - pumpAHead(qA);
  residualB = branchBActive
    ? sharedLoss(qTotal) + branchLoss("B", qB) - pumpBHead(qB)
    : 0;

  // Assemble per-segment results (signed: + = from→to).
  const flowById: Record<string, number> = {
    [SEG.suction]: qTotal,
    [SEG.suctionValve]: qA,
    [SEG.dischPa]: qA,
    [SEG.checkPa]: qA,
    [SEG.branchHv]: qB,
    [SEG.branchPb]: qB,
    [SEG.branchCheck]: qB,
    [SEG.headerFv]: qTotal,
    [SEG.headerE]: qTotal,
    [SEG.return]: qTotal,
    [SEG.stub]: 0,
  };

  const segments: SegmentFlow[] = SEED_HYDRAULICS.segments.map((spec) => {
    const flow = flowById[spec.id] ?? 0;
    const a = area(spec.diameterM);
    const v = flow / a;
    const re = (rho * Math.abs(v) * spec.diameterM) / mu;
    const f = re > 0 ? frictionFactor(re, spec.diameterM) : 0;
    const head = segmentHead(spec, k[spec.id], flow);
    return {
      segment_id: spec.id,
      flow_rate_m3s: Number(flow.toFixed(6)),
      velocity_ms: Number(v.toFixed(4)),
      reynolds: Number(re.toFixed(0)),
      friction_factor: Number(f.toFixed(5)),
      head_loss_m: Number(head.toFixed(4)),
      pressure_drop_pa: Number((rho * g * head).toFixed(1)),
    };
  });

  // Node pressures: tank is the atmospheric boundary; propagate along the
  // active loop, adding pump head where a running pump sits in the path.
  const nodePressures: Record<string, number> = {};
  const pT = TANK_PRESSURE_PA;
  const pHV = pT - rho * g * h(SEG.suction, qTotal);
  nodePressures["T-201"] = Number(pT.toFixed(1));
  nodePressures["HV-101"] = Number(pHV.toFixed(1));

  let pJ: number;
  const pPA = pHV - rho * g * h(SEG.suctionValve, qA);
  nodePressures["P-101A"] = Number(pPA.toFixed(1));
  const pCVA = pPA + rho * g * pumpAHead(qA) - rho * g * h(SEG.dischPa, qA);
  nodePressures["CV-102"] = Number(pCVA.toFixed(1));
  pJ = pCVA - rho * g * h(SEG.checkPa, qA);

  if (branchBActive) {
    const pPB = pHV - rho * g * h(SEG.branchHv, qB);
    nodePressures["P-101B"] = Number(pPB.toFixed(1));
    const pCVB = pPB + rho * g * pumpBHead(qB) - rho * g * h(SEG.branchPb, qB);
    nodePressures["CV-103"] = Number(pCVB.toFixed(1));
    // J-1 already derived from branch A; keep the branch-A value (both agree
    // at convergence).
  }
  nodePressures["J-1"] = Number(pJ.toFixed(1));
  const pFV = pJ - rho * g * h(SEG.headerFv, qTotal);
  nodePressures["FV-201"] = Number(pFV.toFixed(1));
  const pE = pFV - rho * g * h(SEG.headerE, qTotal);
  nodePressures["E-301"] = Number(pE.toFixed(1));
  nodePressures["SV-301"] = Number(pFV.toFixed(1)); // stagnant relief stub

  // Warnings
  let laminarCount = 0;
  for (const spec of SEED_HYDRAULICS.segments) {
    const flow = flowById[spec.id] ?? 0;
    if (Math.abs(flow) < 1e-9) continue;
    const v = Math.abs(flow) / area(spec.diameterM);
    const re = (rho * v * spec.diameterM) / mu;
    if (v > 4) {
      warnings.push(
        `High velocity ${v.toFixed(2)} m/s in ${spec.id} (${spec.fromTag}→${spec.toTag}) — erosion risk`,
      );
    }
    if (re > 0 && re < 2300) {
      laminarCount += 1;
    }
  }
  if (laminarCount > 0) {
    warnings.push(
      `Laminar flow (Re < 2300) on ${laminarCount} low-flow segment${
        laminarCount === 1 ? "" : "s"
      } — Swamee–Jain friction is approximate`,
    );
  }
  if (Math.abs(qTotal) < NEAR_ZERO_FLOW) {
    warnings.push(
      `Near-zero net flow in main loop (${qTotal.toFixed(4)} m³/s)`,
    );
  }
  if (pumps["P-101A"] && Math.abs(qA) < NEAR_ZERO_FLOW) {
    warnings.push(
      "P-101A running with no net flow — dry-run / cavitation risk",
    );
  }
  if (pumps["P-101B"] && Math.abs(qB) < NEAR_ZERO_FLOW) {
    warnings.push(
      "P-101B running with no net flow — dry-run / cavitation risk",
    );
  }
  if (!branchBActive) {
    warnings.push(
      "Standby branch HV-101→P-101B→CV-103→J-1 is a dead leg (no flow, check-valve protected)",
    );
  }

  const pumpHeadM = pumps["P-101A"]
    ? pumpHead("P-101A", qA)
    : pumps["P-101B"]
      ? pumpHead("P-101B", qB)
      : 0;

  return {
    converged,
    iterations,
    max_residual: Number(
      Math.max(Math.abs(residualA), Math.abs(residualB)).toFixed(6),
    ),
    segments,
    node_pressures_pa: nodePressures,
    warnings,
    total_flow_m3s: Number(qTotal.toFixed(6)),
    pump_head_m: Number(pumpHeadM.toFixed(3)),
  };
}

// ─── Pump-curve / system-curve sampling (T-320d visualization) ──────

/** One sampled (Q, H) point. Q in m³/s, H in meters of head. */
export interface CurvePoint {
  q: number;
  h: number;
}

/** A named curve with sampled points. */
export interface CurveSeries {
  label: string;
  kind: "pump" | "pump_combined" | "pump_single_ref" | "system";
  points: CurvePoint[];
}

/** Curves payload for the flow view chart (T-320d). */
export interface FlowCurves {
  mode: "single" | "dual" | "none";
  /** Sampled curves, 2–3 series. */
  series: CurveSeries[];
  /** The solver's operating point (exact, from the Hardy Cross solution). */
  operating_point: { q: number; h: number };
  /** Axis extents for the chart. */
  q_max: number;
  h_max: number;
}

const CURVE_Q_MAX = 0.05;
const CURVE_SAMPLES = 40;

/**
 * Sample pump and system curves under the given overrides.
 *
 * - Single-pump mode: pump A curve H = H₀ − c·Q² and system curve
 *   Σh(shared path + branch A) evaluated at total flow Q.
 * - Dual-pump mode: combined parallel curve H = H₀ − c·(Q/2)² (identical
 *   pumps, each carrying Q/2) plus a dashed single-pump reference; system
 *   curve uses the exact parallel-branch equilibrium (bisection on the
 *   branch head so Q_A(h) + Q_B(h) = Q).
 */
export function buildFlowCurves(
  components: readonly SeedComponent[],
  overrides?: Record<string, FlowOverride>,
): FlowCurves {
  const tags = new Set(components.map((c) => c.tag));
  if (REQUIRED_TAGS.some((t) => !tags.has(t))) {
    return {
      mode: "none",
      series: [],
      operating_point: { q: 0, h: 0 },
      q_max: CURVE_Q_MAX,
      h_max: 34,
    };
  }

  const k = effectiveKValues(components, overrides);
  const pumps = effectivePumps(components, overrides);
  const solution = solveFlow(components, [], overrides);

  const pumpA = SEED_HYDRAULICS.pumps.find((p) => p.tag === "P-101A");
  const pumpB = SEED_HYDRAULICS.pumps.find((p) => p.tag === "P-101B");
  const h0 = pumpA?.shutoffHeadM ?? 32;
  const cA = pumpA?.coefficient ?? 4800;
  const cB = pumpB?.coefficient ?? 4800;
  const dual = pumps["P-101A"] === true && pumps["P-101B"] === true;
  const anyPump = pumps["P-101A"] || pumps["P-101B"];

  // head loss helpers bound to current effective K (override-aware)
  const h = (segId: string, flow: number): number => {
    const spec = segById.get(segId);
    return spec ? segmentHead(spec, k[segId], flow) : 0;
  };
  const shared = (q: number): number =>
    h(SEG.suction, q) + h(SEG.headerFv, q) + h(SEG.headerE, q) + h(SEG.return, q);
  const branchA = (q: number): number =>
    h(SEG.suctionValve, q) + h(SEG.dischPa, q) + h(SEG.checkPa, q);
  const branchB = (q: number): number =>
    h(SEG.branchHv, q) + h(SEG.branchPb, q) + h(SEG.branchCheck, q);

  // invert a branch: given head h_x, find flow q where branchLoss(q) = h_x
  const branchFlow = (
    loss: (q: number) => number,
    hX: number,
  ): number => {
    let lo = 0;
    let hi = CURVE_Q_MAX * 2;
    for (let i = 0; i < 40; i += 1) {
      const mid = (lo + hi) / 2;
      if (loss(mid) < hX) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };

  const series: CurveSeries[] = [];

  if (dual) {
    // combined parallel pump curve: each pump carries Q/2
    series.push({
      label: "2 pumps in parallel (combined)",
      kind: "pump_combined",
      points: sampleCurve((q) => Math.max(0, h0 - cA * (q / 2) * (q / 2))),
    });
    series.push({
      label: "Single pump (reference)",
      kind: "pump_single_ref",
      points: sampleCurve((q) => Math.max(0, h0 - cA * q * q)),
    });
    series.push({
      label: "System curve (parallel branches)",
      kind: "system",
      points: sampleCurve((q) => {
        // find branch head h_x such that Q_A(h_x) + Q_B(h_x) = q
        let lo = 0;
        let hi = 200;
        for (let i = 0; i < 50; i += 1) {
          const mid = (lo + hi) / 2;
          const total =
            branchFlow(branchA, mid) + branchFlow(branchB, mid);
          if (total < q) lo = mid;
          else hi = mid;
        }
        const hX = (lo + hi) / 2;
        return shared(q) + hX;
      }),
    });
  } else if (anyPump) {
    series.push({
      label: "Pump curve (running pump)",
      kind: "pump",
      points: sampleCurve((q) =>
        Math.max(0, h0 - (pumps["P-101A"] ? cA : cB) * q * q),
      ),
    });
    series.push({
      label: "System curve (branch line-up)",
      kind: "system",
      points: sampleCurve((q) => {
        if (pumps["P-101A"]) return shared(q) + branchA(q);
        return shared(q) + branchB(q);
      }),
    });
  }

  return {
    mode: dual ? "dual" : anyPump ? "single" : "none",
    series,
    operating_point: {
      q: solution.total_flow_m3s ?? 0,
      h: solution.pump_head_m ?? 0,
    },
    q_max: CURVE_Q_MAX,
    h_max: Math.ceil((h0 + 2) / 2) * 2,
  };
}

function sampleCurve(fn: (q: number) => number): CurvePoint[] {
  const pts: CurvePoint[] = [];
  for (let i = 0; i <= CURVE_SAMPLES; i += 1) {
    const q = (CURVE_Q_MAX * i) / CURVE_SAMPLES;
    const hv = fn(q);
    pts.push({ q: Number(q.toFixed(6)), h: Number(hv.toFixed(3)) });
  }
  return pts;
}
