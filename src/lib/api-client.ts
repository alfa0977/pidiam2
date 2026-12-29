/**
 * PIDIAM API client — single place where endpoint URLs are defined.
 * If the backend route table changes, this is the only file to adjust.
 */

import type {
  ComponentStateValue,
  DetectionResult,
  PumpStatus,
  ValveStateEnum,
} from "@/lib/pidiam/types";

export type StateOverrides = Record<string, Record<string, unknown>>;

/** Endpoint map — adjust here if backend paths drift. */
export const EP = {
  health: () => "/api/v1/health",
  pids: () => "/api/v1/pids",
  pid: (id: string) => `/api/v1/pids/${id}`,
  importDexpi: () => "/api/v1/pids/import-dexpi",
  process: (id: string) => `/api/v1/pids/${id}/process`,
  detections: (id: string) => `/api/v1/pids/${id}/detections`,
  exportPid: (id: string) => `/api/v1/pids/${id}/export`,
  dexpi: (id: string, download = false) =>
    `/api/v1/pids/${id}/dexpi${download ? "?download=1" : ""}`,
  graph: (id: string, level: string) =>
    `/api/v1/pids/${id}/graph?level=${encodeURIComponent(level)}`,
  states: (id: string) => `/api/v1/pids/${id}/states`,
  recalcStates: (id: string) => `/api/v1/pids/${id}/states/recalculate`,
  flow: (id: string) => `/api/v1/pids/${id}/flow`,
  solveFlow: (id: string) => `/api/v1/pids/${id}/flow/solve`,
  whatIf: (id: string) => `/api/v1/pids/${id}/flow/what-if`,
  flowCurves: (id: string) => `/api/v1/pids/${id}/flow/curves`,
  animation: (id: string, overrides?: StateOverrides) =>
    `/api/v1/pids/${id}/animation${
      overrides && Object.keys(overrides).length > 0
        ? `?overrides=${encodeURIComponent(JSON.stringify(overrides))}`
        : ""
    }`,
  // backend spec (task 2-a §10) ships `/validate`; `/validation` kept as a
  // fallback alias while the route settles — useValidation tries both.
  validation: (id: string) => `/api/v1/pids/${id}/validate`,
  validationLegacy: (id: string) => `/api/v1/pids/${id}/validation`,
  // backend route lives at `/api/v1/analytics/dashboard` (task 2-a §10);
  // bare `/api/v1/analytics` kept as fallback alias.
  analytics: () => "/api/v1/analytics/dashboard",
  analyticsLegacy: () => "/api/v1/analytics",
  scenarios: () => "/api/v1/scenarios",
  scenario: (id: string) => `/api/v1/scenarios/${id}`,
  runs: (scenarioId: string) => `/api/v1/scenarios/${scenarioId}/runs`,
  scorm: (scenarioId: string) => `/api/v1/scenarios/${scenarioId}/scorm`,
} as const;

/** Error carrying the HTTP status so callers can branch on 404 etc. */
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function toApiError(res: Response): Promise<ApiError> {
  const ct = res.headers.get("content-type") ?? "";
  if (!ct.includes("json")) {
    // non-JSON error body (e.g. Next.js HTML 404 page for a missing route)
    return new ApiError(
      res.status === 404
        ? `Endpoint not found (${res.status})`
        : `API request failed (${res.status})`,
      res.status,
    );
  }
  let message = "";
  try {
    const raw = await res.text();
    try {
      const data: unknown = raw ? JSON.parse(raw) : null;
      if (data && typeof data === "object") {
        const obj = data as Record<string, unknown>;
        const err = typeof obj.error === "string" ? obj.error : "";
        const detail = typeof obj.detail === "string" ? obj.detail : "";
        message = detail || err;
      }
    } catch {
      message = raw.slice(0, 200);
    }
  } catch {
    // body unreadable — fall through to status message
  }
  return new ApiError(message || `API request failed (${res.status})`, res.status);
}

/** True when an api() failure is a missing endpoint (route not shipped yet). */
export function isNotFound(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 404 || err.status === 405);
}

/** JSON fetch. Throws Error(detail || error) when !ok. */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const isForm =
    typeof FormData !== "undefined" && init?.body instanceof FormData;
  const headers = new Headers(init?.headers);
  if (!isForm && init?.body != null && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  const res = await fetch(path, { ...init, headers });
  if (!res.ok) throw await toApiError(res);
  const raw = await res.text();
  if (!raw) return undefined as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return raw as unknown as T;
  }
}

/** Text fetch (DEXPI XML). Tolerates JSON envelopes {xml|content|data}. */
export async function apiText(path: string, init?: RequestInit): Promise<string> {
  const res = await fetch(path, init);
  if (!res.ok) throw await toApiError(res);
  const raw = await res.text();
  const ct = res.headers.get("content-type") ?? "";
  if (ct.includes("json")) {
    try {
      const data: unknown = JSON.parse(raw);
      if (data && typeof data === "object") {
        const obj = data as Record<string, unknown>;
        for (const key of ["xml", "content", "data"]) {
          if (typeof obj[key] === "string") return obj[key] as string;
        }
      }
    } catch {
      // fall through to raw text
    }
  }
  return raw;
}

/** Blob fetch (downloads: DEXPI, SCORM). */
export async function apiBlob(path: string, init?: RequestInit): Promise<Blob> {
  const res = await fetch(path, init);
  if (!res.ok) throw await toApiError(res);
  return res.blob();
}

/** Trigger a browser download for a blob URL. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ─── Tolerant response normalizers ────────────────────────────────

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Unwrap an object payload: returns `data[key]` when the response is an
 * envelope `{ key: {...} }`, otherwise returns data itself.
 */
export function unwrapObj<T>(data: unknown, keys: string[]): T {
  if (isRecord(data)) {
    for (const key of keys) {
      if (key in data && isRecord(data[key])) return data[key] as T;
    }
  }
  return data as T;
}

/** Unwrap a list payload: direct array, or `{ key: [...] }` envelope. */
export function unwrapList<T>(data: unknown, key: string): T[] {
  if (Array.isArray(data)) return data as T[];
  if (isRecord(data) && Array.isArray(data[key])) return data[key] as T[];
  return [];
}

// ─── Mutation payload types (frontend-owned) ──────────────────────

export interface OverrideStateVars {
  id: string;
  component_id: string;
  kind: "valve" | "pump" | "tank";
  state?: ValveStateEnum;
  percentage?: number;
  status?: PumpStatus;
  level_pct?: number;
}

export interface UpdateDetectionsVars {
  id: string;
  symbols: DetectionResult["symbols"];
  texts?: DetectionResult["texts"];
  lines?: DetectionResult["lines"];
}

export interface RecordRunVars {
  scenarioId: string;
  traineeName: string;
  score: number;
  userActions: unknown[];
  /** Score breakdown persisted alongside the run (task 2-a POST contract). */
  results: {
    quizScore: number | null;
    alarmScore: number | null;
    answeredCount: number;
    quizCount: number;
    ackCount: number;
    alarmCount: number;
  };
}

export interface WhatIfVars {
  id: string;
  overrides: StateOverrides;
}

export type { ComponentStateValue };
