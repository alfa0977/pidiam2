"use client";

/**
 * Hydraulic Flow (agent-source.md T-320..324): latest solver solution with
 * pump operating points, sortable segment table, warnings, assumptions and an
 * interactive what-if study panel (not persisted — for study only).
 *
 * Structure: FlowView resolves the approved drawing; FlowWorkbench holds the
 * per-drawing solver state and is remounted via key on drawing change.
 */

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type DrawingSummary, type PumpSolutionJson } from "@/lib/pidiam-api";
import type { AnimationComponent, AnimationData, FlowSolution } from "@/lib/pidiam/contracts";
import { usePidiamStore } from "@/lib/pidiam-store";
import {
  EmptyState,
  KpiCard,
  MetricRow,
  PidSelector,
  SectionHeader,
  StatusBadge,
  flowColor,
  formatFlow,
} from "@/components/pidiam/common/widgets";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  Cpu,
  FlaskConical,
  Gauge,
  Info,
  Loader2,
  Play,
  RotateCcw,
  Waves,
  XCircle,
} from "lucide-react";

type FlowWithPumps = FlowSolution & {
  pumps?: PumpSolutionJson[];
  assumptions?: Record<string, unknown>;
};

interface WhatIfResult {
  flow: FlowWithPumps;
  animation: AnimationData;
}

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

function classifyWarning(w: string): { Icon: typeof Gauge; cls: string } {
  const s = w.toLowerCase();
  if (s.includes("cavitation") || s.includes("dead-head") || s.includes("deadhead")) {
    return { Icon: AlertTriangle, cls: "border-rose-500/40 bg-rose-500/10 text-rose-400" };
  }
  if (s.includes("velocity") || s.includes("erosion")) {
    return { Icon: Gauge, cls: "border-amber-500/40 bg-amber-500/10 text-amber-400" };
  }
  if (s.includes("dead leg") || s.includes("stagnant")) {
    return { Icon: Info, cls: "border-sky-500/40 bg-sky-500/10 text-sky-400" };
  }
  return { Icon: AlertCircle, cls: "border-slate-700 bg-slate-800/40 text-slate-400" };
}

function fmtVal(v: unknown): string {
  if (typeof v === "number") {
    if (v !== 0 && Math.abs(v) < 0.01) return v.toExponential(2);
    return String(v);
  }
  return String(v);
}

export function FlowView() {
  const storePidId = usePidiamStore((s) => s.pidId);
  const setPid = usePidiamStore((s) => s.setPid);

  const drawingsQuery = useQuery({
    queryKey: ["pids"],
    queryFn: api.listPids,
    refetchInterval: 8000,
  });

  const pool: DrawingSummary[] = useMemo(
    () => (drawingsQuery.data?.drawings ?? []).filter((d) => d.status === "approved"),
    [drawingsQuery.data]
  );

  const pidId = useMemo(() => {
    if (storePidId && pool.some((d) => d.id === storePidId)) return storePidId;
    return pool[0]?.id ?? null;
  }, [storePidId, pool]);

  const drawing = pool.find((d) => d.id === pidId);

  if (drawingsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 animate-pulse rounded-lg bg-slate-900/70" />
        <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
          ))}
        </div>
      </div>
    );
  }

  if (!pidId || !drawing) {
    return (
      <div className="space-y-4">
        <SectionHeader
          title="Hydraulic Flow"
          description="Path-decomposition solver with Hardy-Cross polish — pressures, flows, friction"
        />
        <EmptyState
          title="No approved drawings"
          description="The hydraulic network is solved when a drawing is approved (or on demand). Approve one in the Review view first."
          action={
            <Button
              onClick={() => usePidiamStore.getState().setView("review")}
              className="gap-2 bg-amber-500 text-slate-950 hover:bg-amber-400"
            >
              Go to Review
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Hydraulic Flow"
        description={`${drawing.drawingNumber} — ${drawing.title ?? "untitled"} · path-decomposition solver with Hardy-Cross polish`}
        right={
          <>
            <PidSelector onSelect={setPid} filter={(d) => d.status === "approved"} value={pidId} />
            <StatusBadge status={drawing.status} />
          </>
        }
      />
      <FlowWorkbench key={pidId} pidId={pidId} drawing={drawing} />
    </div>
  );
}

// ═══ Per-drawing workbench (remounts on drawing change) ═══════════════════════

function FlowWorkbench({ pidId, drawing }: { pidId: string; drawing: DrawingSummary }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const flowQuery = useQuery({
    queryKey: ["flow", pidId],
    queryFn: () => api.getFlow(pidId),
  });

  const animationQuery = useQuery({
    queryKey: ["animation", pidId],
    queryFn: () => api.getAnimation(pidId),
    staleTime: 60_000,
  });

  // ── what-if state ──────────────────────────────────────────────────────────
  const [overrides, setOverrides] = useState<Record<string, Record<string, unknown>>>({});
  const [whatIfResult, setWhatIfResult] = useState<WhatIfResult | null>(null);
  const [whatIfOpen, setWhatIfOpen] = useState(false);
  const [qSort, setQSort] = useState<"desc" | "asc">("desc");

  const solveMutation = useMutation({
    mutationFn: () => api.solveFlow(pidId),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["flow", pidId] });
      toast({
        title: res.flow.converged ? "Network solved" : "Solver did not converge",
        description: `${res.flow.iterations} iterations · ${res.flow.warnings.length} warning(s).`,
        variant: res.flow.converged ? undefined : "destructive",
      });
    },
    onError: (e) => {
      toast({ title: "Flow solve failed", description: String(e), variant: "destructive" });
    },
  });

  const whatIfMutation = useMutation({
    mutationFn: () => api.whatIf(pidId, overrides),
    onSuccess: (res) => {
      setWhatIfResult({
        flow: res.flow as FlowWithPumps,
        animation: res.animation,
      });
      setWhatIfOpen(true);
    },
    onError: (e) => {
      toast({ title: "What-if failed", description: String(e), variant: "destructive" });
    },
  });

  const flow = flowQuery.data?.flow ?? null;
  const segmentMeta = flowQuery.data?.segmentMeta ?? {};
  const runCount = flowQuery.data?.runCount ?? 0;
  const pumps = flow?.pumps ?? [];
  const assumptions = flow?.assumptions ?? {};
  const warnings = flow?.warnings ?? [];

  const rows = useMemo(() => {
    const list = (flow?.segments ?? []).map((s) => ({ s, meta: segmentMeta[s.segment_id] }));
    list.sort((a, b) =>
      qSort === "desc"
        ? Math.abs(b.s.flow_rate_m3s) - Math.abs(a.s.flow_rate_m3s)
        : Math.abs(a.s.flow_rate_m3s) - Math.abs(b.s.flow_rate_m3s)
    );
    return list;
  }, [flow, segmentMeta, qSort]);

  // what-if item list from animation components (valves + pumps)
  const wiItems = useMemo(() => {
    const comps: AnimationComponent[] = animationQuery.data?.animation.components ?? [];
    return comps
      .filter((c) => c.type.endsWith("_valve") || c.type.endsWith("_pump"))
      .sort((a, b) => (a.tag ?? "").localeCompare(b.tag ?? ""))
      .map((c) => {
        const st = c.state as { valve?: { percentage?: number }; pump?: { status?: string } };
        return {
          comp: c,
          kind: (c.type.endsWith("_valve") ? "valve" : "pump") as "valve" | "pump",
          defaultPct: typeof st.valve?.percentage === "number" ? st.valve.percentage : 100,
          defaultRunning: st.pump?.status ? st.pump.status === "running" : true,
        };
      });
  }, [animationQuery.data]);

  const overrideCount = Object.keys(overrides).length;

  // ΔQ comparison (base solution vs what-if)
  const deltaQ = useMemo(() => {
    if (!whatIfResult) return [];
    const base = new Map((flow?.segments ?? []).map((s) => [s.segment_id, s.flow_rate_m3s]));
    return whatIfResult.flow.segments
      .map((s) => {
        const oldQ = base.get(s.segment_id);
        if (oldQ === undefined) return null;
        return { s, meta: segmentMeta[s.segment_id], oldQ, dQ: s.flow_rate_m3s - oldQ };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => Math.abs(b.dQ) - Math.abs(a.dQ))
      .slice(0, 5);
  }, [whatIfResult, flow, segmentMeta]);

  return (
    <>
      {flowQuery.isLoading && (
        <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
          ))}
        </div>
      )}

      {flowQuery.isError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-300">
          Failed to load flow solution: {String(flowQuery.error)}
        </div>
      )}

      {!flowQuery.isLoading && !flowQuery.isError && !flow && (
        <EmptyState
          title="No solved network for this drawing"
          description="Run the solver to compute segment flows, velocities, Reynolds numbers, friction factors and pressure drops from the current component states."
          action={
            <Button
              onClick={() => solveMutation.mutate()}
              disabled={solveMutation.isPending}
              className="gap-2 bg-amber-500 text-slate-950 hover:bg-amber-400"
            >
              {solveMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Waves className="h-4 w-4" />
              )}
              {solveMutation.isPending ? "Solving…" : "Solve network"}
            </Button>
          }
        />
      )}

      {flow && (
        <>
          {/* KPI row */}
          <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
            <KpiCard
              label="Converged"
              value={flow.converged ? "yes" : "no"}
              accent={flow.converged ? "emerald" : "rose"}
              icon={flow.converged ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
              sub="Hardy-Cross residual check"
            />
            <KpiCard
              label="Iterations"
              value={flow.iterations}
              icon={<RotateCcw className="h-4 w-4" />}
              sub="polish passes"
            />
            <KpiCard
              label="Max residual"
              value={flow.max_residual.toExponential(1)}
              accent="sky"
              icon={<Gauge className="h-4 w-4" />}
              sub="m³/s mass balance"
            />
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Solver
                </div>
                <Cpu className="h-4 w-4 text-violet-400 opacity-80" />
              </div>
              <div className="mt-2 font-mono text-xs font-semibold leading-snug text-violet-300">
                {String(assumptions.solver ?? "path-decomposition v1.1")}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                tol {fmtVal(assumptions.convergence_tolerance_m3s)} m³/s
              </div>
            </div>
            <KpiCard
              label="Segments"
              value={flow.segments.length}
              accent="sky"
              icon={<Waves className="h-4 w-4" />}
              sub={`${pumps.length} pump${pumps.length === 1 ? "" : "s"} · ${runCount} run${
                runCount === 1 ? "" : "s"
              }`}
            />
            <KpiCard
              label="Warnings"
              value={warnings.length}
              accent={warnings.length > 0 ? "amber" : "emerald"}
              icon={<AlertTriangle className="h-4 w-4" />}
              sub={warnings.length > 0 ? "see solver warnings below" : "within design envelope"}
            />
          </div>

          <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
            {/* ─── left column ─── */}
            <div className="min-w-0 space-y-4">
              {/* pump cards */}
              {pumps.length > 0 && (
                <section aria-label="Pump operating points">
                  <div className="mb-3 flex items-center gap-2">
                    <Gauge className="h-4 w-4 text-amber-400" />
                    <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
                      Pump operating points
                    </h3>
                    <Badge
                      variant="secondary"
                      className="border border-slate-700 bg-slate-900 font-mono text-[10px] text-slate-400"
                    >
                      {pumps.length}
                    </Badge>
                  </div>
                  <div className="grid gap-4 md:grid-cols-2">
                    {pumps.map((p) => (
                      <div key={p.tag} className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-mono text-sm font-semibold text-slate-100">
                            {p.tag}
                          </div>
                          {p.deadheaded && (
                            <span className="rounded border border-rose-500/40 bg-rose-500/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-rose-300">
                              deadheaded
                            </span>
                          )}
                        </div>
                        <div className="mt-2">
                          <MetricRow
                            label="flow"
                            value={`${p.flow_rate_m3s.toFixed(3)} m³/s · ${formatFlow(p.flow_rate_m3s)}`}
                          />
                          <MetricRow label="head" value={`${p.head_m.toFixed(1)} m`} />
                          <MetricRow
                            label="NPSHa"
                            value={
                              p.npsh_available_m != null ? (
                                <span className="flex items-center gap-1.5">
                                  {p.npsh_available_m.toFixed(1)} m
                                  {p.npsh_available_m < 4 && (
                                    <AlertTriangle
                                      className="h-3.5 w-3.5 text-rose-400"
                                      aria-label="NPSHa below 4 m — cavitation risk"
                                    />
                                  )}
                                </span>
                              ) : (
                                "—"
                              )
                            }
                          />
                        </div>
                        {p.deadheaded && (
                          <p className="mt-2 text-[11px] text-rose-400">
                            Running at ≈0 flow — discharge path blocked.
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* segments table */}
              <div className="rounded-xl border border-slate-800 bg-slate-900/70">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Waves className="h-4 w-4 text-sky-400" />
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Segment results
                    </span>
                    <Badge
                      variant="secondary"
                      className="border border-slate-700 bg-slate-900 font-mono text-[10px] text-slate-400"
                    >
                      {rows.length}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-slate-500">
                    <span>0 m/s</span>
                    <div
                      className="h-2 w-32 rounded-full"
                      style={{
                        background: `linear-gradient(to right, ${flowColor(0)}, ${flowColor(0.33)}, ${flowColor(0.66)}, ${flowColor(1)})`,
                      }}
                    />
                    <span>3.5 m/s</span>
                  </div>
                </div>
                <div className="pidiam-scroll max-h-[420px] overflow-auto">
                  <Table>
                    <TableHeader className="sticky top-0 z-10 bg-slate-900/95 text-[10px] uppercase tracking-wider text-slate-500 backdrop-blur">
                      <TableRow className="border-slate-800 hover:bg-transparent">
                        <TableHead className="px-3 py-2 font-medium">Segment</TableHead>
                        <TableHead className="px-3 py-2 font-medium">From → To</TableHead>
                        <TableHead className="px-3 py-2 text-right font-medium">D (m)</TableHead>
                        <TableHead className="px-3 py-2 text-right font-medium">L (m)</TableHead>
                        <TableHead className="px-3 py-2 text-right font-medium">
                          <button
                            className="inline-flex items-center gap-1 uppercase tracking-wider hover:text-slate-200"
                            onClick={() => setQSort((d) => (d === "desc" ? "asc" : "desc"))}
                            aria-label="Toggle sort by flow magnitude"
                          >
                            Q (m³/h)
                            {qSort === "desc" ? (
                              <ArrowDown className="h-3 w-3" />
                            ) : (
                              <ArrowUp className="h-3 w-3" />
                            )}
                          </button>
                        </TableHead>
                        <TableHead className="px-3 py-2 text-right font-medium">v (m/s)</TableHead>
                        <TableHead className="px-3 py-2 text-right font-medium">Re</TableHead>
                        <TableHead className="px-3 py-2 text-right font-medium">f</TableHead>
                        <TableHead className="px-3 py-2 text-right font-medium">
                          h<sub>loss</sub> (m)
                        </TableHead>
                        <TableHead className="px-3 py-2 text-right font-medium">ΔP (kPa)</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map(({ s, meta }) => {
                        const speed01 = Math.min(1, Math.abs(s.velocity_ms) / 3.5);
                        const vHigh = Math.abs(s.velocity_ms) > 4;
                        return (
                          <TableRow
                            key={s.segment_id}
                            className="border-slate-800/60 hover:bg-slate-800/40"
                          >
                            <TableCell className="px-3 py-2 font-mono text-[11px] text-slate-300">
                              {meta?.lineSpec ?? s.segment_id.slice(0, 10)}
                            </TableCell>
                            <TableCell className="px-3 py-2 font-mono text-[11px] text-slate-400">
                              {meta ? `${meta.from} → ${meta.to}` : "—"}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-slate-400">
                              {(meta?.diameter_m ?? 0).toFixed(3)}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-slate-400">
                              {(meta?.length_m ?? 0).toFixed(0)}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right font-mono text-[11px] tabular-nums font-semibold">
                              <span style={{ color: flowColor(speed01) }}>
                                {formatFlow(s.flow_rate_m3s)}
                              </span>
                              <span className="ml-1.5 text-[10px] font-normal text-slate-600">
                                {s.flow_rate_m3s.toFixed(3)}
                              </span>
                            </TableCell>
                            <TableCell
                              className={cn(
                                "px-3 py-2 text-right font-mono text-[11px] tabular-nums",
                                vHigh ? "text-rose-400" : "text-slate-400"
                              )}
                            >
                              {s.velocity_ms.toFixed(2)}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-slate-400">
                              {compact.format(s.reynolds)}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-slate-400">
                              {s.friction_factor.toFixed(4)}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-slate-400">
                              {s.head_loss_m.toFixed(2)}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-slate-400">
                              {(s.pressure_drop_pa / 1000).toFixed(2)}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </div>

              {/* warnings */}
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-400" /> Solver warnings
                  <Badge
                    variant="secondary"
                    className="border border-slate-700 bg-slate-900 font-mono text-[10px] text-slate-400"
                  >
                    {warnings.length}
                  </Badge>
                </div>
                {warnings.length === 0 ? (
                  <div className="mt-2.5 flex items-center gap-2 text-xs text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    No warnings — all segments within the design envelope.
                  </div>
                ) : (
                  <div className="mt-2 space-y-2">
                    {warnings.map((w, i) => {
                      const { Icon, cls } = classifyWarning(w);
                      return (
                        <div
                          key={i}
                          className={cn("flex items-start gap-2.5 rounded-lg border p-2.5", cls)}
                        >
                          <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                          <span className="text-xs text-slate-300">{w}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* ─── right column ─── */}
            <div className="space-y-4">
              {/* what-if panel */}
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <FlaskConical className="h-3.5 w-3.5 text-amber-400" /> What-if study
                  </div>
                  {overrideCount > 0 && (
                    <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                      {overrideCount} modified
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                  Adjust valve positions or pump statuses, then re-run the solver to compare.
                  Results are shown for study only and are not persisted as the operating state.
                </p>

                {animationQuery.isLoading && (
                  <div className="mt-3 h-28 animate-pulse rounded-lg border border-slate-800 bg-slate-950/60" />
                )}
                {animationQuery.isError && (
                  <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-[11px] text-slate-500">
                    Component list unavailable — animation data failed to load.
                  </div>
                )}
                {wiItems.length > 0 && (
                  <div className="pidiam-scroll mt-3 max-h-80 space-y-2 overflow-y-auto pr-1">
                    {wiItems.map((item) => {
                      const cid = item.comp.id;
                      const ov = overrides[cid];
                      const pct = typeof ov?.percentage === "number" ? ov.percentage : item.defaultPct;
                      const running =
                        typeof ov?.status === "string"
                          ? ov.status === "running"
                          : item.defaultRunning;
                      return (
                        <div
                          key={cid}
                          className={cn(
                            "flex items-center gap-3 rounded-lg border bg-slate-950/60 px-3 py-2",
                            ov ? "border-amber-500/40" : "border-slate-800"
                          )}
                        >
                          <span className="w-20 shrink-0 truncate font-mono text-xs text-slate-200">
                            {item.comp.tag ?? "—"}
                          </span>
                          {item.kind === "valve" ? (
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <Slider
                                value={[pct]}
                                min={0}
                                max={100}
                                step={5}
                                onValueChange={(x) =>
                                  setOverrides((prev) => ({ ...prev, [cid]: { percentage: x[0] } }))
                                }
                                className="min-w-0 flex-1"
                                aria-label={`What-if valve position for ${item.comp.tag ?? cid}`}
                              />
                              <span className="w-10 shrink-0 text-right font-mono text-[11px] tabular-nums text-slate-400">
                                {pct}%
                              </span>
                            </div>
                          ) : (
                            <div className="flex flex-1 items-center justify-end gap-2">
                              <span className="text-[11px] text-slate-500">
                                {running ? "running" : "stopped"}
                              </span>
                              <Switch
                                checked={running}
                                onCheckedChange={(v) =>
                                  setOverrides((prev) => ({
                                    ...prev,
                                    [cid]: { status: v ? "running" : "stopped" },
                                  }))
                                }
                                aria-label={`What-if pump status for ${item.comp.tag ?? cid}`}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="mt-3 flex gap-2">
                  <Button
                    className="flex-1 gap-2 bg-amber-500 text-slate-950 hover:bg-amber-400"
                    disabled={overrideCount === 0 || whatIfMutation.isPending}
                    onClick={() => whatIfMutation.mutate()}
                  >
                    {whatIfMutation.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Play className="h-4 w-4" />
                    )}
                    Run what-if
                  </Button>
                  {overrideCount > 0 && (
                    <Button
                      variant="outline"
                      className="gap-1.5 border-slate-700 bg-slate-900 text-xs text-slate-300 hover:bg-slate-800"
                      onClick={() => setOverrides({})}
                      aria-label="Reset what-if overrides"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>

              {/* assumptions */}
              <Collapsible>
                <div className="rounded-xl border border-slate-800 bg-slate-900/70">
                  <CollapsibleTrigger className="group flex w-full items-center justify-between px-4 py-3">
                    <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <Info className="h-3.5 w-3.5 text-sky-400" /> Solver assumptions
                    </span>
                    <ChevronDown className="h-4 w-4 text-slate-500 transition-transform group-data-[state=open]:rotate-180" />
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div className="border-t border-slate-800 p-3">
                      {Object.entries(assumptions).map(([k, v]) => (
                        <MetricRow key={k} label={k.replace(/_/g, " ")} value={fmtVal(v)} />
                      ))}
                    </div>
                  </CollapsibleContent>
                </div>
              </Collapsible>
            </div>
          </div>
        </>
      )}

      {/* what-if result dialog */}
      <Dialog open={whatIfOpen} onOpenChange={setWhatIfOpen}>
        <DialogContent className="pidiam-scroll max-h-[85vh] max-w-2xl overflow-y-auto border-slate-800 bg-slate-900 text-slate-200">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-100">
              <FlaskConical className="h-4 w-4 text-amber-400" />
              What-if result — {whatIfResult?.flow.converged ? "converged" : "not converged"}
            </DialogTitle>
            <DialogDescription className="text-slate-400">
              {overrideCount} override{overrideCount === 1 ? "" : "s"} applied ·{" "}
              {whatIfResult?.flow.iterations} iterations. Not persisted — for study only.
            </DialogDescription>
          </DialogHeader>

          {whatIfResult && (
            <div className="space-y-4">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  New pump operating points
                </div>
                <div className="mt-2 space-y-1.5">
                  {(whatIfResult.flow.pumps ?? []).map((p) => (
                    <div
                      key={p.tag}
                      className="flex flex-wrap items-baseline gap-x-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 font-mono text-xs"
                    >
                      <span className="text-slate-200">{p.tag}</span>
                      <span className="text-amber-300">{formatFlow(p.flow_rate_m3s)}</span>
                      <span className="text-slate-500">{p.flow_rate_m3s.toFixed(3)} m³/s</span>
                      <span className="ml-auto text-sky-300">{p.head_m.toFixed(1)} m head</span>
                      {p.deadheaded && (
                        <span className="rounded border border-rose-500/40 bg-rose-500/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-rose-300">
                          deadheaded
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Largest branch changes (ΔQ)
                </div>
                <div className="pidiam-scroll mt-2 max-h-64 overflow-y-auto">
                  <Table>
                    <TableHeader className="sticky top-0 bg-slate-900/95 text-[10px] uppercase tracking-wider text-slate-500 backdrop-blur">
                      <TableRow className="border-slate-800 hover:bg-transparent">
                        <TableHead className="px-3 py-2 font-medium">Segment</TableHead>
                        <TableHead className="px-3 py-2 font-medium">From → To</TableHead>
                        <TableHead className="px-3 py-2 text-right font-medium">Q before</TableHead>
                        <TableHead className="px-3 py-2 text-right font-medium">Q after</TableHead>
                        <TableHead className="px-3 py-2 text-right font-medium">ΔQ</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {deltaQ.map(({ s, meta, oldQ, dQ }) => (
                        <TableRow key={s.segment_id} className="border-slate-800/60 hover:bg-slate-800/40">
                          <TableCell className="px-3 py-2 font-mono text-[11px] text-slate-300">
                            {meta?.lineSpec ?? s.segment_id.slice(0, 10)}
                          </TableCell>
                          <TableCell className="px-3 py-2 font-mono text-[11px] text-slate-400">
                            {meta ? `${meta.from} → ${meta.to}` : "—"}
                          </TableCell>
                          <TableCell className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-slate-400">
                            {formatFlow(oldQ)}
                          </TableCell>
                          <TableCell className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-slate-300">
                            {formatFlow(s.flow_rate_m3s)}
                          </TableCell>
                          <TableCell
                            className={cn(
                              "px-3 py-2 text-right font-mono text-[11px] tabular-nums font-semibold",
                              dQ > 0.0005
                                ? "text-emerald-400"
                                : dQ < -0.0005
                                  ? "text-rose-400"
                                  : "text-slate-500"
                            )}
                          >
                            {dQ >= 0 ? "+" : ""}
                            {(dQ * 3600).toFixed(1)} m³/h
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>

              <p className="text-[11px] text-slate-500">
                Comparison against the last persisted solution for {drawing.drawingNumber}. Apply
                changes permanently via state overrides in the States view (audit-logged).
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
