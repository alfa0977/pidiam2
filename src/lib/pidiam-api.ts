"use client";

/**
 * Typed API client for /api/v1 (fetch wrappers + shared view-model types).
 */

import type {
  AnimationData,
  DetectionResult,
  FlowSolution,
  ScenarioEvent,
  ValidationViolation,
  ValveState,
  PumpState,
  TankState,
} from "@/lib/pidiam/contracts";

export interface DrawingSummary {
  id: string;
  drawingNumber: string;
  title: string | null;
  unit: string | null;
  area: string | null;
  revision: string | null;
  status: "uploaded" | "processing" | "review" | "approved" | "rejected";
  qualityScore: number | null;
  createdAt: string;
  updatedAt: string;
  componentCount: number;
  connectionCount: number;
  scenarioCount: number;
  pipeline: { stage?: string; progress?: number; stages?: PipelineStage[]; totalMs?: number };
}

export interface PipelineStage {
  name: string;
  label: string;
  status: "pending" | "running" | "done";
  startedAt?: string;
  ms?: number;
}

export interface ComponentRow {
  id: string;
  componentType: string;
  tagNumber: string | null;
  description: string | null;
  bboxX1: number | null;
  bboxY1: number | null;
  bboxX2: number | null;
  bboxY2: number | null;
  positionX: number | null;
  positionY: number | null;
  isVerified: boolean;
  confidenceScore: number | null;
}

export interface ConnectionRow {
  id: string;
  fromComponentId: string | null;
  toComponentId: string | null;
  connectionType: string;
  lineSpec: string | null;
  pathJson: string | null;
}

export interface GraphNodeJson {
  id: string;
  tag: string | null;
  type: string;
  category: string;
  degree: number;
  position: { x: number; y: number };
  collapsed: boolean;
}

export interface GraphEdgeJson {
  id: string;
  from: string;
  to: string;
  type: string;
  lineSpec: string | null;
}

export interface GraphPayload {
  graph: {
    level: string;
    nodes: GraphNodeJson[];
    edges: GraphEdgeJson[];
    stats: Record<string, number>;
  };
  loops: { nodes: string[]; edgeCount: number }[];
  path: string[] | null;
}

export interface StatesPayload {
  states: { valves: ValveState[]; pumps: PumpState[]; tanks: TankState[] };
  historyCount: number;
  history: StateHistoryRow[];
}

export interface StateHistoryRow {
  id: string;
  componentId: string;
  tag: string | null;
  stateType: string;
  inferenceMethod: string | null;
  confidence: number | null;
  validFrom: string;
  validTo: string | null;
}

export interface FlowPayload {
  flow: (FlowSolution & { pumps?: PumpSolutionJson[]; assumptions?: Record<string, unknown> }) | null;
  segmentMeta: Record<string, { lineSpec: string | null; from: string; to: string; diameter_m: number; length_m: number }>;
  runCount: number;
}

export interface PumpSolutionJson {
  tag: string;
  flow_rate_m3s: number;
  head_m: number;
  npsh_available_m: number | null;
  deadheaded: boolean;
}

export interface ScenarioSummary {
  id: string;
  name: string;
  description: string | null;
  difficultyLevel: string;
  pid: { id: string; drawingNumber: string; title: string | null } | null;
  events: ScenarioEvent[];
  initialStates: Record<string, Record<string, unknown>>;
  learningObjectives: string[];
  runCount: number;
  avgScore: number | null;
  createdAt: string;
}

export interface AnalyticsPayload {
  overview: {
    drawings: number;
    components: number;
    connections: number;
    scenarios: number;
    runs: number;
    avgScore: number | null;
    avgQuality: number | null;
    verifiedRatio: number | null;
  };
  digitization: {
    statusCounts: Record<string, number>;
    componentsByType: { type: string; count: number }[];
    drawings: {
      id: string;
      drawingNumber: string;
      title: string | null;
      status: string;
      quality: number | null;
      components: number;
      connections: number;
      scenarios: number;
    }[];
  };
  learning: {
    learningSeries: { date: string; runs: number; avgScore: number }[];
    scenarioStats: { name: string; runs: number; avg: number; best: number; worst: number }[];
    scoreBuckets: Record<string, number>;
  };
  usage: {
    recentAudit: { id: string; action: string; entityType: string; entityId: string; timestamp: string }[];
    auditCount: number;
  };
}

export interface DexpiPayload {
  pidId: string;
  dexpiVersion: string;
  validationStatus: string;
  violations: ValidationViolation[];
  xml: string;
}

export interface DetectionsPayload {
  detection: DetectionResult | null;
  components: ComponentRow[];
  connections: ConnectionRow[];
}

export interface ScoreResultJson {
  total: number;
  breakdown: {
    quizzes: { earned: number; possible: number; detail: string[] };
    alarms: { earned: number; possible: number; detail: string[] };
    finalStates: { earned: number; possible: number; detail: string[] };
  };
  feedback: string[];
}

async function j<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(text || `API ${res.status}`);
  }
  return res.json() as Promise<T>;
}

const BASE = "/api/v1";

export const api = {
  health: () => fetch(`${BASE}/health`).then((r) => j<{ status: string; version: string }>(r)),
  seed: () => fetch(`${BASE}/seed`, { method: "POST" }).then((r) => j<{ created: boolean; drawings: DrawingSummary[] }>(r)),

  listPids: () => fetch(`${BASE}/pids`).then((r) => j<{ drawings: DrawingSummary[] }>(r)),
  getPid: (id: string) => fetch(`${BASE}/pids/${id}`).then((r) => j<DrawingSummary & { counts: Record<string, number> }>(r)),
  deletePid: (id: string) => fetch(`${BASE}/pids/${id}`, { method: "DELETE" }).then((r) => j<{ deleted: boolean }>(r)),
  createTemplatePid: (template: string) =>
    fetch(`${BASE}/pids`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ template, autoProcess: true }),
    }).then((r) => j<{ id: string; drawingNumber: string }>(r)),
  uploadPid: (file: File, template: string, autoProcess: boolean) => {
    const form = new FormData();
    form.append("file", file);
    form.append("template", template);
    form.append("autoProcess", String(autoProcess));
    return fetch(`${BASE}/pids`, { method: "POST", body: form }).then((r) =>
      j<{ id: string; drawingNumber: string }>(r)
    );
  },
  processPid: (id: string) => fetch(`${BASE}/pids/${id}/process`, { method: "POST" }).then((r) => j<{ status: string }>(r)),
  getPipelineStatus: (id: string) => fetch(`${BASE}/pids/${id}/status`).then((r) => j<{ id: string; status: string; pipeline: DrawingSummary["pipeline"]; qualityScore: number | null; componentCount?: number }>(r)),
  approvePid: (id: string) => fetch(`${BASE}/pids/${id}/approve`, { method: "POST" }).then((r) => j<{ approved: boolean; flow: { converged: boolean; iterations: number; warnings: string[] } }>(r)),

  getDetections: (id: string) => fetch(`${BASE}/pids/${id}/detections`).then((r) => j<DetectionsPayload>(r)),
  putCorrections: (id: string, corrections: unknown[], approve: boolean) =>
    fetch(`${BASE}/pids/${id}/detections`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ corrections, approve }),
    }).then((r) => j<{ applied: number; deleted: number; approved: boolean }>(r)),

  getDexpi: (id: string) => fetch(`${BASE}/pids/${id}/dexpi`).then((r) => j<DexpiPayload>(r)),
  getGraph: (id: string, level: string, from?: string, to?: string) =>
    fetch(`${BASE}/pids/${id}/graph?level=${level}${from ? `&from=${encodeURIComponent(from)}` : ""}${to ? `&to=${encodeURIComponent(to)}` : ""}`).then((r) => j<GraphPayload>(r)),

  getStates: (id: string) => fetch(`${BASE}/pids/${id}/states`).then((r) => j<StatesPayload>(r)),
  recalculateStates: (id: string) => fetch(`${BASE}/pids/${id}/states/recalculate`, { method: "POST" }).then((r) => j<{ recalculated: boolean }>(r)),
  overrideState: (componentId: string, stateType: string, value: unknown) =>
    fetch(`${BASE}/components/${componentId}/state`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stateType, value }),
    }).then((r) => j<{ override: string }>(r)),

  getFlow: (id: string) => fetch(`${BASE}/pids/${id}/flow`).then((r) => j<FlowPayload>(r)),
  solveFlow: (id: string) => fetch(`${BASE}/pids/${id}/flow/solve`, { method: "POST" }).then((r) => j<{ flow: FlowSolution }>(r)),
  whatIf: (id: string, overrides: Record<string, Record<string, unknown>>) =>
    fetch(`${BASE}/pids/${id}/flow/what-if`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ overrides }),
    }).then((r) => j<{ flow: FlowSolution; animation: AnimationData }>(r)),

  getAnimation: (id: string) => fetch(`${BASE}/pids/${id}/animation`).then((r) => j<{ animation: AnimationData }>(r)),

  listScenarios: () => fetch(`${BASE}/scenarios`).then((r) => j<{ scenarios: ScenarioSummary[] }>(r)),
  getScenario: (id: string) => fetch(`${BASE}/scenarios/${id}`).then((r) => j<ScenarioSummary>(r)),
  submitRun: (id: string, runLog: unknown) =>
    fetch(`${BASE}/scenarios/${id}/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runLog }),
    }).then((r) => j<{ runId: string; score: number; result: ScoreResultJson }>(r)),

  getAnalytics: (range = 14) => fetch(`${BASE}/analytics?range=${range}`).then((r) => j<AnalyticsPayload>(r)),
};
