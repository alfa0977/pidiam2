"use client";

/**
 * State Inference (agent-source.md T-301..313): current valve/pump/tank states
 * with method badges, confidence, reasoning chains, operator overrides and the
 * temporal state history. Inference precedence: explicit → signal → graph →
 * type_default (overrides win and are audit-logged).
 */

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type DrawingSummary, type StateHistoryRow } from "@/lib/pidiam-api";
import { usePidiamStore } from "@/lib/pidiam-store";
import type { ValveState } from "@/lib/pidiam/contracts";
import {
  ConfidenceBar,
  EmptyState,
  PidSelector,
  SectionHeader,
  StatusBadge,
  Track,
} from "@/components/pidiam/common/widgets";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Slider } from "@/components/ui/slider";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";
import {
  ArrowRight,
  ChevronDown,
  Droplets,
  Gauge,
  History,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Timer,
} from "lucide-react";

const METHOD_STYLES: Record<string, string> = {
  explicit: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  signal: "border-sky-500/40 bg-sky-500/10 text-sky-300",
  graph: "border-violet-500/40 bg-violet-500/10 text-violet-300",
  type_default: "border-slate-600 bg-slate-800/60 text-slate-400",
  override: "border-amber-500/40 bg-amber-500/10 text-amber-300",
};

function MethodBadge({ method }: { method: string | null }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider",
        METHOD_STYLES[method ?? ""] ?? METHOD_STYLES.type_default
      )}
    >
      {(method ?? "—").replace(/_/g, " ")}
    </span>
  );
}

function StateChip({
  value,
  styles,
  dotClass,
}: {
  value: string;
  styles: Record<string, string>;
  dotClass?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider",
        styles[value] ?? styles.unknown
      )}
    >
      {dotClass && <span className={cn("h-1.5 w-1.5 rounded-full", dotClass)} />}
      {value}
    </span>
  );
}

const VALVE_STATE_STYLES: Record<string, string> = {
  open: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  partial: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  closed: "border-rose-500/40 bg-rose-500/10 text-rose-300",
  unknown: "border-slate-600 bg-slate-800/60 text-slate-400",
};

const PUMP_STATUS_STYLES: Record<string, string> = {
  running: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  standby: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  stopped: "border-slate-600 bg-slate-800/60 text-slate-400",
  unknown: "border-slate-600 bg-slate-800/60 text-slate-400",
};

const TREND_STYLES: Record<string, string> = {
  rising: "border-sky-500/40 bg-sky-500/10 text-sky-300",
  falling: "border-rose-500/40 bg-rose-500/10 text-rose-300",
  stable: "border-slate-600 bg-slate-800/60 text-slate-400",
  unknown: "border-slate-600 bg-slate-800/60 text-slate-400",
};

function ReasoningList({ reasoning }: { reasoning: string[] }) {
  if (!reasoning || reasoning.length === 0) return null;
  return (
    <ul className="mt-2.5 space-y-1">
      {reasoning.map((r, i) => (
        <li
          key={i}
          className="border-l-2 border-slate-700 pl-2 text-[11px] leading-relaxed text-slate-500"
        >
          {r}
        </li>
      ))}
    </ul>
  );
}

export function StatesView() {
  const storePidId = usePidiamStore((s) => s.pidId);
  const setPid = usePidiamStore((s) => s.setPid);
  const setView = usePidiamStore((s) => s.setView);
  const role = usePidiamStore((s) => s.role);
  const { toast } = useToast();
  const queryClient = useQueryClient();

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

  const statesQuery = useQuery({
    queryKey: ["states", pidId],
    queryFn: () => api.getStates(pidId!),
    enabled: !!pidId,
  });

  const [overrideValues, setOverrideValues] = useState<Record<string, number>>({});

  const recalcMutation = useMutation({
    mutationFn: () => api.recalculateStates(pidId!),
    onSuccess: () => {
      setOverrideValues({});
      queryClient.invalidateQueries({ queryKey: ["states", pidId] });
      toast({
        title: "States recalculated",
        description: "Inference re-run from the current model — overrides replaced.",
      });
    },
    onError: (e) => {
      toast({ title: "Recalculation failed", description: String(e), variant: "destructive" });
    },
  });

  const overrideMutation = useMutation({
    mutationFn: (vars: { componentId: string; value: ValveState }) =>
      api.overrideState(vars.componentId, "valve_position", vars.value),
    onSuccess: (_res, vars) => {
      queryClient.invalidateQueries({ queryKey: ["states", pidId] });
      toast({
        title: "Override applied",
        description: `${vars.value.tag} → ${vars.value.percentage}% (${vars.value.state}). Audit-logged.`,
      });
    },
    onError: (e) => {
      toast({ title: "Override failed", description: String(e), variant: "destructive" });
    },
  });

  const canOverride = role === "operator" || role === "engineer" || role === "admin";

  const states = statesQuery.data?.states;
  const valves = states?.valves ?? [];
  const pumps = states?.pumps ?? [];
  const tanks = states?.tanks ?? [];
  const history = statesQuery.data?.history ?? [];

  if (drawingsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 animate-pulse rounded-lg bg-slate-900/70" />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-48 animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
          ))}
        </div>
      </div>
    );
  }

  if (!pidId) {
    return (
      <div className="space-y-4">
        <SectionHeader
          title="State Inference"
          description="Valve positions, pump statuses and tank levels inferred from the digitized model"
        />
        <EmptyState
          title="No approved drawings"
          description="States are inferred for approved drawings — approve one in the Review view first."
          action={
            <Button
              onClick={() => setView("review")}
              className="gap-2 bg-amber-500 text-slate-950 hover:bg-amber-400"
            >
              Go to Review
            </Button>
          }
        />
      </div>
    );
  }

  const applyOverride = (v: ValveState, pct: number) => {
    const value: ValveState = {
      component_id: v.component_id,
      tag: v.tag,
      valve_type: v.valve_type,
      state: pct <= 0 ? "closed" : pct >= 100 ? "open" : "partial",
      percentage: pct,
      direction: v.direction,
      confidence: 1,
      inference_method: "override",
      reasoning: ["Operator override from state panel."],
    };
    overrideMutation.mutate({ componentId: v.component_id, value });
  };

  return (
    <div className="space-y-4">
      <SectionHeader
        title="State Inference"
        description={
          drawing
            ? `${drawing.drawingNumber} — ${drawing.title ?? "untitled"} · ${valves.length} valves · ${pumps.length} pumps · ${tanks.length} tanks`
            : "Current valve/pump/tank states with reasoning chains"
        }
        right={
          <>
            <PidSelector onSelect={setPid} filter={(d) => d.status === "approved"} value={pidId} />
            <StatusBadge status={drawing?.status ?? "approved"} />
            <Button
              size="sm"
              onClick={() => recalcMutation.mutate()}
              disabled={recalcMutation.isPending}
              variant="outline"
              className="gap-2 border-slate-700 bg-slate-900 text-xs text-slate-300 hover:bg-slate-800"
            >
              {recalcMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 text-amber-400" />
              )}
              Recalculate
            </Button>
          </>
        }
      />

      {/* method precedence legend */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Inference precedence
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <MethodBadge method="explicit" />
          <ArrowRight className="h-3 w-3 text-slate-600" />
          <MethodBadge method="signal" />
          <ArrowRight className="h-3 w-3 text-slate-600" />
          <MethodBadge method="graph" />
          <ArrowRight className="h-3 w-3 text-slate-600" />
          <MethodBadge method="type_default" />
        </div>
        <span className="text-[11px] text-slate-500">
          The first method that yields a value wins; confidence decreases down the chain.{" "}
          <MethodBadge method="override" /> overrides take precedence and are audit-logged.
        </span>
      </div>

      {statesQuery.isLoading && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-44 animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
          ))}
        </div>
      )}

      {statesQuery.isError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-300">
          Failed to load states: {String(statesQuery.error)}
        </div>
      )}

      {/* ─── VALVES ─── */}
      <section aria-label="Valve states">
        <div className="mb-3 flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-emerald-400" />
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400">Valves</h3>
          <Badge
            variant="secondary"
            className="border border-slate-700 bg-slate-900 font-mono text-[10px] text-slate-400"
          >
            {valves.length}
          </Badge>
        </div>
        {valves.length === 0 && !statesQuery.isLoading && (
          <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-4 text-xs text-slate-500">
            No valves detected in this drawing.
          </div>
        )}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {valves.map((v) => {
            const pct = overrideValues[v.component_id] ?? v.percentage;
            return (
              <div key={v.component_id} className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-mono text-sm font-semibold text-slate-100">
                      {v.tag}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {v.valve_type.replace(/_/g, " ")}
                      {v.direction ? ` · ${v.direction}` : ""}
                    </div>
                  </div>
                  <StateChip value={v.state} styles={VALVE_STATE_STYLES} />
                </div>

                <div className="mt-3 flex items-center gap-2">
                  <Track
                    value={v.percentage}
                    color={
                      v.state === "open"
                        ? "bg-emerald-500"
                        : v.state === "partial"
                          ? "bg-amber-500"
                          : "bg-rose-500"
                    }
                    className="flex-1"
                  />
                  <span className="font-mono text-[11px] tabular-nums text-slate-300">
                    {v.percentage}%
                  </span>
                </div>

                <div className="mt-2.5 flex items-center justify-between">
                  <MethodBadge method={v.inference_method} />
                  <ConfidenceBar value={v.confidence} />
                </div>

                <ReasoningList reasoning={v.reasoning} />

                {canOverride && (
                  <div className="mt-3 space-y-2 rounded-lg border border-amber-500/25 bg-amber-500/5 p-2.5">
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-amber-400/90">
                      <span>Operator override</span>
                      <span className="font-mono tabular-nums text-amber-300">{pct}%</span>
                    </div>
                    <Slider
                      value={[pct]}
                      min={0}
                      max={100}
                      step={5}
                      onValueChange={(x) =>
                        setOverrideValues((prev) => ({ ...prev, [v.component_id]: x[0] }))
                      }
                      aria-label={`Override position for valve ${v.tag}`}
                    />
                    <Button
                      size="sm"
                      className="h-7 w-full gap-1.5 bg-amber-500 text-[11px] text-slate-950 hover:bg-amber-400"
                      disabled={overrideMutation.isPending}
                      onClick={() => applyOverride(v, pct)}
                    >
                      {overrideMutation.isPending ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <SlidersHorizontal className="h-3 w-3" />
                      )}
                      Apply override
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* ─── PUMPS ─── */}
      <section aria-label="Pump states">
        <div className="mb-3 flex items-center gap-2">
          <Gauge className="h-4 w-4 text-amber-400" />
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400">Pumps</h3>
          <Badge
            variant="secondary"
            className="border border-slate-700 bg-slate-900 font-mono text-[10px] text-slate-400"
          >
            {pumps.length}
          </Badge>
        </div>
        {pumps.length === 0 && !statesQuery.isLoading && (
          <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-4 text-xs text-slate-500">
            No pumps detected in this drawing.
          </div>
        )}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {pumps.map((p) => (
            <div key={p.component_id} className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-mono text-sm font-semibold text-slate-100">
                    {p.tag}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    speed{" "}
                    <span className="font-mono tabular-nums text-slate-300">
                      {p.speed_fraction != null ? `${(p.speed_fraction * 100).toFixed(0)}%` : "—"}
                    </span>
                  </div>
                </div>
                <StateChip
                  value={p.status}
                  styles={PUMP_STATUS_STYLES}
                  dotClass={p.status === "running" ? "bg-emerald-400 animate-pulse" : undefined}
                />
              </div>
              <div className="mt-3 flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wider text-slate-600">inferred</span>
                <ConfidenceBar value={p.confidence} />
              </div>
              <ReasoningList reasoning={p.reasoning} />
            </div>
          ))}
        </div>
      </section>

      {/* ─── TANKS ─── */}
      <section aria-label="Tank states">
        <div className="mb-3 flex items-center gap-2">
          <Droplets className="h-4 w-4 text-sky-400" />
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400">Tanks</h3>
          <Badge
            variant="secondary"
            className="border border-slate-700 bg-slate-900 font-mono text-[10px] text-slate-400"
          >
            {tanks.length}
          </Badge>
        </div>
        {tanks.length === 0 && !statesQuery.isLoading && (
          <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-4 text-xs text-slate-500">
            No tanks detected in this drawing.
          </div>
        )}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {tanks.map((t) => (
            <div key={t.component_id} className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-mono text-sm font-semibold text-slate-100">
                    {t.tag}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">estimated level</div>
                </div>
                <StateChip value={t.trend} styles={TREND_STYLES} />
              </div>
              <div className="mt-3 flex items-center gap-2">
                <Track
                  value={t.estimated_level_pct ?? 0}
                  color={t.trend === "rising" ? "bg-sky-500" : t.trend === "falling" ? "bg-rose-500" : "bg-slate-500"}
                  className="flex-1"
                />
                <span className="font-mono text-[11px] tabular-nums text-slate-300">
                  {t.estimated_level_pct != null ? `${t.estimated_level_pct.toFixed(0)}%` : "—"}
                </span>
              </div>
              <div className="mt-2.5 flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wider text-slate-600">inferred</span>
                <ConfidenceBar value={t.confidence} />
              </div>
              <ReasoningList reasoning={t.reasoning} />
            </div>
          ))}
        </div>
      </section>

      {/* ─── TEMPORAL HISTORY ─── */}
      <Collapsible>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70">
          <CollapsibleTrigger className="group flex w-full items-center justify-between px-4 py-3">
            <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <History className="h-3.5 w-3.5 text-sky-400" />
              State history (temporal)
              <Badge
                variant="secondary"
                className="border border-slate-700 bg-slate-900 font-mono text-[10px] text-slate-400"
              >
                {history.length}
              </Badge>
            </span>
            <ChevronDown className="h-4 w-4 text-slate-500 transition-transform group-data-[state=open]:rotate-180" />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="pidiam-scroll max-h-72 space-y-1 overflow-y-auto border-t border-slate-800 p-3">
              {history.length === 0 && (
                <div className="py-4 text-center text-xs text-slate-500">
                  No state history recorded yet — recalculate or override to create rows.
                </div>
              )}
              {history.map((h: StateHistoryRow) => (
                <div
                  key={h.id}
                  className={cn(
                    "flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-2.5 py-1.5 text-[11px]",
                    h.validTo
                      ? "border-transparent bg-slate-950/40"
                      : "border-emerald-500/40 bg-emerald-500/10"
                  )}
                >
                  <span className="font-mono text-slate-200">{h.tag ?? h.componentId.slice(0, 8)}</span>
                  <MethodBadge method={h.inferenceMethod} />
                  <span className="font-mono tabular-nums text-slate-500">
                    {Math.round((h.confidence ?? 0) * 100)}%
                  </span>
                  <span className="ml-auto flex items-center gap-1.5 text-slate-500">
                    <Timer className="h-3 w-3" />
                    {formatDistanceToNow(new Date(h.validFrom), { addSuffix: true })}
                    <span className="text-slate-600">→</span>
                    {h.validTo ? (
                      formatDistanceToNow(new Date(h.validTo), { addSuffix: true })
                    ) : (
                      <span className="font-semibold uppercase tracking-wider text-emerald-400">
                        current
                      </span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </CollapsibleContent>
        </div>
      </Collapsible>
    </div>
  );
}
