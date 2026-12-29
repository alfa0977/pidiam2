"use client";

/**
 * PIDIAM TanStack Query hooks — the only data-access layer for the views.
 * Endpoint paths come from `EP` (api-client). Response envelopes are
 * normalized defensively so partial backend availability degrades
 * gracefully instead of crashing the UI.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  api,
  apiBlob,
  apiText,
  downloadBlob,
  EP,
  isNotFound,
  unwrapList,
  unwrapObj,
  type RecordRunVars,
  type StateOverrides,
  type UpdateDetectionsVars,
  type OverrideStateVars,
  type WhatIfVars,
} from "@/lib/api-client";
import type {
  AnalyticsDashboard,
  AnimationData,
  ComponentStateValue,
  DetectionResult,
  FlowSolution,
  GraphData,
  PidSummary,
  ScenarioDoc,
  ScenarioRunDoc,
  ValidationReport,
} from "@/lib/pidiam/types";

const STALE = 15_000;

export const pidKeys = {
  pids: ["pids"] as const,
  pid: (id: string) => ["pids", id] as const,
  detections: (id: string) => ["pids", id, "detections"] as const,
  dexpi: (id: string) => ["pids", id, "dexpi"] as const,
  graph: (id: string, level: string) => ["pids", id, "graph", level] as const,
  states: (id: string) => ["pids", id, "states"] as const,
  flow: (id: string) => ["pids", id, "flow"] as const,
  curves: (id: string, overrides?: StateOverrides) =>
    ["pids", id, "curves", overrides ?? null] as const,
  animation: (id: string, overrides?: StateOverrides) =>
    ["pids", id, "animation", overrides ?? null] as const,
  validation: (id: string) => ["pids", id, "validation"] as const,
  analytics: ["analytics"] as const,
  scenarios: ["scenarios"] as const,
  scenario: (id: string) => ["scenarios", id] as const,
  runs: (scenarioId: string) => ["scenarios", scenarioId, "runs"] as const,
};

const notEmpty = (id: string | null | undefined): id is string =>
  typeof id === "string" && id.length > 0;

// ─── Queries ──────────────────────────────────────────────────────

export function usePids() {
  return useQuery({
    queryKey: pidKeys.pids,
    queryFn: async () =>
      unwrapList<PidSummary>(await api<unknown>(EP.pids()), "pids"),
    staleTime: STALE,
  });
}

export function usePid(id: string | null) {
  return useQuery({
    queryKey: pidKeys.pid(id ?? ""),
    queryFn: async () =>
      unwrapObj<PidSummary>(await api<unknown>(EP.pid(id ?? "")), ["pid"]),
    enabled: notEmpty(id),
    staleTime: STALE,
  });
}

export function useDetections(id: string | null) {
  return useQuery({
    queryKey: pidKeys.detections(id ?? ""),
    queryFn: async () =>
      unwrapObj<DetectionResult>(await api<unknown>(EP.detections(id ?? "")), [
        "detection",
        "detections",
      ]),
    enabled: notEmpty(id),
    staleTime: STALE,
  });
}

export function useDexpi(id: string | null) {
  return useQuery({
    queryKey: pidKeys.dexpi(id ?? ""),
    queryFn: async () => apiText(EP.dexpi(id ?? "")),
    enabled: notEmpty(id),
    staleTime: STALE,
  });
}

export function useGraph(id: string | null, level: GraphData["level"]) {
  return useQuery({
    queryKey: pidKeys.graph(id ?? "", level),
    queryFn: async () =>
      unwrapObj<GraphData>(await api<unknown>(EP.graph(id ?? "", level)), [
        "graph",
      ]),
    enabled: notEmpty(id),
    staleTime: STALE,
  });
}

export function useStates(id: string | null) {
  return useQuery({
    queryKey: pidKeys.states(id ?? ""),
    queryFn: async () =>
      unwrapList<ComponentStateValue>(
        await api<unknown>(EP.states(id ?? "")),
        "states",
      ),
    enabled: notEmpty(id),
    staleTime: STALE,
  });
}

export function useFlow(id: string | null) {
  return useQuery({
    queryKey: pidKeys.flow(id ?? ""),
    queryFn: async () =>
      unwrapObj<FlowSolution>(await api<unknown>(EP.flow(id ?? "")), [
        "flow",
        "solution",
      ]),
    enabled: notEmpty(id),
    staleTime: STALE,
  });
}

/** Pump-curve / system-curve samples for the flow chart (T-320d). */
export interface CurvePoint {
  q: number;
  h: number;
}

export interface CurveSeries {
  label: string;
  kind: "pump" | "pump_combined" | "pump_single_ref" | "system";
  points: CurvePoint[];
}

export interface FlowCurves {
  mode: "single" | "dual" | "none";
  series: CurveSeries[];
  operating_point: { q: number; h: number };
  q_max: number;
  h_max: number;
}

export function useFlowCurves(id: string | null, overrides?: StateOverrides) {
  return useQuery({
    queryKey: pidKeys.curves(id ?? "", overrides),
    queryFn: async () =>
      api<FlowCurves>(EP.flowCurves(id ?? ""), {
        method: "POST",
        body: JSON.stringify({ overrides: overrides ?? {} }),
      }),
    enabled: notEmpty(id),
    staleTime: STALE,
  });
}

export function useAnimation(id: string | null, overrides?: StateOverrides) {
  return useQuery({
    queryKey: pidKeys.animation(id ?? "", overrides),
    queryFn: async () =>
      unwrapObj<AnimationData>(
        await api<unknown>(EP.animation(id ?? "", overrides)),
        ["animation"],
      ),
    enabled: notEmpty(id),
    staleTime: STALE,
  });
}

export function useValidation(id: string | null) {
  return useQuery({
    queryKey: pidKeys.validation(id ?? ""),
    queryFn: async () => {
      const unwrap = (data: unknown): ValidationReport =>
        unwrapObj<ValidationReport>(data, ["report", "validation"]);
      try {
        return unwrap(await api<unknown>(EP.validation(id ?? "")));
      } catch (err) {
        // route alias still settling on the backend — retry the legacy path
        if (isNotFound(err)) {
          return unwrap(await api<unknown>(EP.validationLegacy(id ?? "")));
        }
        throw err;
      }
    },
    enabled: notEmpty(id),
    staleTime: STALE,
  });
}

export function useAnalytics() {
  return useQuery({
    queryKey: pidKeys.analytics,
    queryFn: async () => {
      const unwrap = (data: unknown): AnalyticsDashboard =>
        unwrapObj<AnalyticsDashboard>(data, [
          "analytics",
          "dashboard",
        ]);
      try {
        return unwrap(await api<unknown>(EP.analytics()));
      } catch (err) {
        // route alias still settling on the backend — retry the legacy path
        if (isNotFound(err)) {
          return unwrap(await api<unknown>(EP.analyticsLegacy()));
        }
        throw err;
      }
    },
    staleTime: STALE,
  });
}

export function useScenarios() {
  return useQuery({
    queryKey: pidKeys.scenarios,
    queryFn: async () =>
      unwrapList<ScenarioDoc>(await api<unknown>(EP.scenarios()), "scenarios"),
    staleTime: STALE,
  });
}

export function useScenario(id: string | null) {
  return useQuery({
    queryKey: pidKeys.scenario(id ?? ""),
    queryFn: async () =>
      unwrapObj<ScenarioDoc>(await api<unknown>(EP.scenario(id ?? "")), [
        "scenario",
      ]),
    enabled: notEmpty(id),
    staleTime: STALE,
  });
}

export function useRuns(scenarioId: string | null) {
  return useQuery({
    queryKey: pidKeys.runs(scenarioId ?? ""),
    queryFn: async () =>
      unwrapList<ScenarioRunDoc>(
        await api<unknown>(EP.runs(scenarioId ?? "")),
        "runs",
      ),
    enabled: notEmpty(scenarioId),
    staleTime: STALE,
  });
}

export function useHealth() {
  return useQuery({
    queryKey: ["health"],
    queryFn: async () => api<unknown>(EP.health()),
    refetchInterval: 15_000,
    staleTime: 5_000,
    // The sandbox preview can blip while waking up — one dropped poll
    // must not latch the shell's health dot to red for 30 s. Retry the
    // transient blips (2 × exponential backoff) and re-poll every 15 s.
    retry: 2,
    retryDelay: 2_000,
  });
}

// ─── Mutations ────────────────────────────────────────────────────

export function useProcessPid() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { id: string }) =>
      api<unknown>(EP.process(vars.id), { method: "POST" }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["pids"] });
      qc.invalidateQueries({ queryKey: pidKeys.detections(vars.id) });
      toast.success("Drawing processed", {
        description: "Detection pipeline finished.",
      });
    },
    onError: (err: Error) => toast.error(`Processing failed: ${err.message}`),
  });
}

export function useUpdateDetections() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: UpdateDetectionsVars) =>
      api<unknown>(EP.detections(vars.id), {
        method: "PUT",
        body: JSON.stringify({
          symbols: vars.symbols,
          ...(vars.texts ? { texts: vars.texts } : {}),
          ...(vars.lines ? { lines: vars.lines } : {}),
        }),
      }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: pidKeys.detections(vars.id) });
      qc.invalidateQueries({ queryKey: ["pids"] });
      toast.success("Detections updated");
    },
    onError: (err: Error) => toast.error(`Update failed: ${err.message}`),
  });
}

export function useExportPid() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { id: string }) =>
      api<unknown>(EP.exportPid(vars.id), { method: "POST" }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["pids"] });
      qc.invalidateQueries({ queryKey: pidKeys.pid(vars.id) });
      qc.invalidateQueries({ queryKey: pidKeys.dexpi(vars.id) });
      qc.invalidateQueries({ queryKey: pidKeys.states(vars.id) });
      qc.invalidateQueries({ queryKey: pidKeys.flow(vars.id) });
      qc.invalidateQueries({ queryKey: pidKeys.validation(vars.id) });
      toast.success("Exports regenerated", {
        description: "DEXPI 2.0.1, states and hydraulics rebuilt from the edited drawing.",
      });
    },
    onError: (err: Error) => toast.error(`Export failed: ${err.message}`),
  });
}

export function useOverrideState() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: OverrideStateVars) => {
      // task 2-a PUT contract: {componentId, patch}
      const patch: Record<string, unknown> = {};
      if (vars.state !== undefined) patch.state = vars.state;
      if (vars.percentage !== undefined) patch.percentage = vars.percentage;
      if (vars.status !== undefined) patch.status = vars.status;
      if (vars.level_pct !== undefined) patch.level_pct = vars.level_pct;
      patch.kind = vars.kind;
      return api<unknown>(EP.states(vars.id), {
        method: "PUT",
        body: JSON.stringify({ componentId: vars.component_id, patch }),
      });
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: pidKeys.states(vars.id) });
      qc.invalidateQueries({ queryKey: ["pids", vars.id, "animation"] });
      toast.success(`Override applied — ${vars.component_id}`);
    },
    onError: (err: Error) => toast.error(`Override failed: ${err.message}`),
  });
}

export function useRecalcStates() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { id: string }) =>
      api<unknown>(EP.recalcStates(vars.id), { method: "POST" }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: pidKeys.states(vars.id) });
      qc.invalidateQueries({ queryKey: ["pids", vars.id] });
      toast.success("States recalculated");
    },
    onError: (err: Error) =>
      toast.error(`Recalculation failed: ${err.message}`),
  });
}

export function useSolveFlow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { id: string }) =>
      api<unknown>(EP.solveFlow(vars.id), { method: "POST" }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: pidKeys.flow(vars.id) });
      qc.invalidateQueries({ queryKey: ["pids", vars.id, "animation"] });
      toast.success("Hydraulic solution regenerated");
    },
    onError: (err: Error) => toast.error(`Solve failed: ${err.message}`),
  });
}

/**
 * Live what-if solve. Deliberately silent (no auto-toast): views poll the
 * returned FlowSolution and surface warnings themselves.
 */
export function useWhatIf() {
  return useMutation({
    mutationFn: async (vars: WhatIfVars) =>
      unwrapObj<FlowSolution>(
        await api<unknown>(EP.whatIf(vars.id), {
          method: "POST",
          body: JSON.stringify({ overrides: vars.overrides }),
        }),
        ["flow", "solution"],
      ),
  });
}

export function useRecordRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: RecordRunVars) =>
      api<unknown>(EP.runs(vars.scenarioId), {
        method: "POST",
        body: JSON.stringify({
          traineeName: vars.traineeName,
          score: vars.score,
          completed: true,
          userActions: vars.userActions,
          results: vars.results,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: pidKeys.scenarios });
      qc.invalidateQueries({ queryKey: pidKeys.analytics });
      toast.success("Run recorded");
    },
    onError: (err: Error) => toast.error(`Save run failed: ${err.message}`),
  });
}

export function useUploadPid() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { file: File; drawingNumber: string }) => {
      const form = new FormData();
      form.append("file", vars.file);
      form.append("drawingNumber", vars.drawingNumber);
      return unwrapObj<PidSummary>(
        await api<unknown>(EP.pids(), { method: "POST", body: form }),
        ["pid"],
      );
    },
    onSuccess: (pid) => {
      qc.invalidateQueries({ queryKey: ["pids"] });
      toast.success("Drawing uploaded", {
        description: `Started processing ${pid?.drawingNumber ?? ""}.`,
      });
    },
    onError: (err: Error) => toast.error(`Upload failed: ${err.message}`),
  });
}

/** Import a native DEXPI 2.0.1 XML → editable circuit (no vision pass). */
export function useImportDexpi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { file: File; drawingNumber?: string }) => {
      const form = new FormData();
      form.append("file", vars.file);
      if (vars.drawingNumber) form.append("drawingNumber", vars.drawingNumber);
      const res = await api<{
        pid?: unknown;
        import?: { symbols?: number; lines?: number };
      }>(EP.importDexpi(), { method: "POST", body: form });
      const body = (res ?? {}) as { pid?: unknown; import?: { symbols?: number; lines?: number } };
      const pid = unwrapObj<PidSummary>(body.pid, ["pid"]);
      return { pid, counts: body.import ?? {} };
    },
    onSuccess: ({ pid, counts }) => {
      qc.invalidateQueries({ queryKey: ["pids"] });
      const s = typeof counts.symbols === "number" ? counts.symbols : "?";
      const l = typeof counts.lines === "number" ? counts.lines : "?";
      toast.success("DEXPI XML imported", {
        description: `${s} symbols and ${l} connections ready to edit in the editor.`,
      });
    },
    onError: (err: Error) => toast.error(`DEXPI import failed: ${err.message}`),
  });
}

export function useDeletePid() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { id: string }) =>
      api<unknown>(EP.pid(vars.id), { method: "DELETE" }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["pids"] });
      qc.removeQueries({ queryKey: ["pids", vars.id] });
      toast.success("Drawing deleted");
    },
    onError: (err: Error) => toast.error(`Delete failed: ${err.message}`),
  });
}

/** SCORM package download for a scenario. */
export async function downloadScorm(scenario: ScenarioDoc): Promise<void> {
  try {
    const blob = await apiBlob(EP.scorm(scenario.id));
    downloadBlob(blob, `${scenario.name.replace(/\s+/g, "-")}-scorm.zip`);
    toast.success("SCORM package exported");
  } catch (err) {
    toast.error(`SCORM export failed: ${(err as Error).message}`);
  }
}

/** DEXPI XML download for a drawing. */
export async function downloadDexpi(
  id: string,
  drawingNumber: string,
): Promise<void> {
  try {
    const blob = await apiBlob(EP.dexpi(id, true));
    downloadBlob(blob, `${drawingNumber}-dexpi.xml`);
    toast.success("DEXPI XML downloaded");
  } catch (err) {
    toast.error(`Download failed: ${(err as Error).message}`);
  }
}
