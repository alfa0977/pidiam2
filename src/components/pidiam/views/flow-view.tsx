"use client";

import * as React from "react";
import {
  Gauge,
  RefreshCw,
  TriangleAlert,
  Waves,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { KpiCard } from "@/components/pidiam/kpi-card";
import { StatTable, type StatColumn } from "@/components/pidiam/stat-table";
import { ViewHeader } from "@/components/pidiam/view-header";
import { Skeleton } from "@/components/pidiam/skeleton";
import { EmptyState, type PidiamViewProps } from "@/components/pidiam/view-props";
import type { FlowSolution, SegmentFlow } from "@/lib/pidiam/types";
import { cn, formatNumber } from "@/lib/utils";
import type { StateOverrides } from "@/lib/api-client";
import { useFlow, useSolveFlow, useWhatIf } from "@/hooks/use-pidiam";

interface Sandbox {
  hv101: boolean;
  hv101Pct: number;
  p101a: boolean;
  p101b: boolean;
  fv201Pct: number;
  touched: boolean;
}

const DEFAULT_SANDBOX: Sandbox = {
  hv101: true,
  hv101Pct: 100,
  p101a: true,
  p101b: false,
  fv201Pct: 50,
  touched: false,
};

function buildOverrides(s: Sandbox): StateOverrides {
  if (!s.touched) return {};
  return {
    "HV-101": { state: s.hv101 ? "open" : "closed", percentage: s.hv101Pct },
    "P-101A": { status: s.p101a ? "running" : "stopped" },
    "P-101B": { status: s.p101b ? "running" : "stopped" },
    "FV-201": {
      state: s.fv201Pct >= 99 ? "open" : s.fv201Pct <= 1 ? "closed" : "partial",
      percentage: s.fv201Pct,
    },
  };
}

export function FlowView({ pidId }: PidiamViewProps) {
  const baselineQ = useFlow(pidId);
  const whatIf = useWhatIf();
  const solveFlow = useSolveFlow();

  const [sandbox, setSandbox] = React.useState<Sandbox>(DEFAULT_SANDBOX);

  // keep a ref to the mutate fn so the debounce effect only depends on sandbox
  const whatIfMutate = whatIf.mutate;
  const whatIfRef = React.useRef(whatIfMutate);
  React.useEffect(() => {
    whatIfRef.current = whatIfMutate;
  }, [whatIfMutate]);

  // debounce what-if 300ms after sandbox changes
  React.useEffect(() => {
    if (!pidId || !sandbox.touched) return;
    const overrides = buildOverrides(sandbox);
    const t = window.setTimeout(() => {
      whatIfRef.current({ id: pidId, overrides });
    }, 300);
    return () => window.clearTimeout(t);
  }, [sandbox, pidId]);

  const baseline = baselineQ.data;
  const solution: FlowSolution | undefined =
    sandbox.touched ? (whatIf.data ?? undefined) : baseline;
  const usingSandbox = sandbox.touched;

  if (!pidId) {
    return (
      <div className="space-y-6">
        <ViewHeader
          title="Hydraulic flow"
          description="Steady-state network solve with a live what-if sandbox."
        />
        <EmptyState
          title="No active drawing"
          hint="Select a drawing in the header first."
        />
      </div>
    );
  }

  const segments = solution?.segments ?? [];
  const baselineMap = new Map(
    (baseline?.segments ?? []).map((s) => [s.segment_id, s.flow_rate_m3s]),
  );

  const columns: StatColumn<SegmentFlow>[] = [
    {
      key: "id",
      header: "Segment",
      render: (s) => (
        <span className="font-mono text-xs">{s.segment_id}</span>
      ),
    },
    {
      key: "flow",
      header: "Flow (m³/s)",
      align: "right",
      render: (s) => {
        const base = baselineMap.get(s.segment_id);
        const delta =
          usingSandbox && base !== undefined ? s.flow_rate_m3s - base : null;
        const deltaCls =
          delta !== null && Math.abs(delta) > 1e-6
            ? delta > 0
              ? "text-emerald-400"
              : "text-rose-400"
            : "";
        return (
          <span
            className={cn(
              "font-mono text-xs tabular-nums",
              s.flow_rate_m3s > 0
                ? "text-foreground"
                : s.flow_rate_m3s < 0
                  ? "text-amber-400"
                  : "text-muted-foreground",
              deltaCls,
            )}
          >
            {s.flow_rate_m3s >= 0 ? "+" : ""}
            {formatNumber(s.flow_rate_m3s, 4)}
          </span>
        );
      },
    },
    {
      key: "velocity",
      header: "v (m/s)",
      align: "right",
      render: (s) => (
        <span className="font-mono text-xs tabular-nums">
          {formatNumber(s.velocity_ms, 3)}
        </span>
      ),
    },
    {
      key: "re",
      header: "Re",
      align: "right",
      render: (s) => (
        <span className="font-mono text-xs tabular-nums">
          {s.reynolds >= 10000
            ? s.reynolds.toExponential(1)
            : formatNumber(s.reynolds, 0)}
        </span>
      ),
    },
    {
      key: "f",
      header: "f",
      align: "right",
      render: (s) => (
        <span className="font-mono text-xs tabular-nums">
          {formatNumber(s.friction_factor, 4)}
        </span>
      ),
    },
    {
      key: "hl",
      header: "Δh (m)",
      align: "right",
      render: (s) => (
        <span className="font-mono text-xs tabular-nums">
          {formatNumber(s.head_loss_m, 3)}
        </span>
      ),
    },
    {
      key: "dp",
      header: "ΔP (kPa)",
      align: "right",
      render: (s) => (
        <span className="font-mono text-xs tabular-nums">
          {formatNumber(s.pressure_drop_pa / 1000, 2)}
        </span>
      ),
    },
  ];

  const nodeEntries = Object.entries(solution?.node_pressures_pa ?? {});
  const pressures = nodeEntries.map(([, p]) => p);
  const pMin = Math.min(...pressures, 0);
  const pMax = Math.max(...pressures, 1);

  return (
    <div className="space-y-4">
      <ViewHeader
        title="Hydraulic flow"
        description="Steady-state solve of the piping network — flip equipment in the sandbox and watch flows, pressures and warnings react live."
        actions={
          <Button
            size="sm"
            onClick={() => solveFlow.mutate({ id: pidId })}
            disabled={solveFlow.isPending}
          >
            <RefreshCw className={solveFlow.isPending ? "animate-spin" : undefined} />
            {solveFlow.isPending ? "Solving…" : "Regenerate"}
          </Button>
        }
      />

      {/* summary cards */}
      <section
        aria-label="Solution summary"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5"
      >
        <KpiCard
          icon={Zap}
          label="Solver"
          value={
            solution ? (
              <Badge variant={solution.converged ? "emerald" : "rose"}>
                {solution.converged ? "Converged" : "Not converged"}
              </Badge>
            ) : (
              "—"
            )
          }
          sub={
            usingSandbox
              ? "what-if sandbox active"
              : "baseline solution"
          }
          loading={baselineQ.isLoading}
        />
        <KpiCard
          icon={Gauge}
          label="Iterations"
          value={solution ? solution.iterations : "—"}
          loading={baselineQ.isLoading}
        />
        <KpiCard
          icon={Waves}
          label="Total flow"
          value={solution ? formatNumber(solution.total_flow_m3s ?? null, 3) : "—"}
          sub="m³/s"
          loading={baselineQ.isLoading}
        />
        <KpiCard
          icon={Gauge}
          label="Pump head"
          value={solution ? formatNumber(solution.pump_head_m ?? null, 2) : "—"}
          sub="m"
          loading={baselineQ.isLoading}
        />
        <KpiCard
          icon={Gauge}
          label="Max residual"
          value={solution ? formatNumber(solution.max_residual, 5) : "—"}
          loading={baselineQ.isLoading}
        />
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[320px_1fr]">
        {/* sandbox */}
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">What-if sandbox</CardTitle>
            <CardDescription>
              Every change re-solves hydraulics (debounced 300 ms) and diffs
              against the baseline
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5 p-4 pt-0">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="sb-hv101" className="text-xs">
                  HV-101 · block valve
                </Label>
                <Switch
                  id="sb-hv101"
                  checked={sandbox.hv101}
                  onCheckedChange={(v) =>
                    setSandbox((s) => ({ ...s, hv101: v, touched: true }))
                  }
                  aria-label="HV-101 open or closed"
                />
              </div>
              <div className="flex items-center gap-3">
                <Slider
                  className="flex-1"
                  min={0}
                  max={100}
                  step={5}
                  value={[sandbox.hv101Pct]}
                  onValueChange={(v) =>
                    setSandbox((s) => ({
                      ...s,
                      hv101Pct: v[0] ?? s.hv101Pct,
                      touched: true,
                    }))
                  }
                  aria-label="HV-101 opening percentage"
                />
                <span className="w-10 font-mono text-xs tabular-nums text-muted-foreground">
                  {sandbox.hv101Pct}%
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <Label htmlFor="sb-p101a" className="text-xs">
                P-101A · main pump
              </Label>
              <Switch
                id="sb-p101a"
                checked={sandbox.p101a}
                onCheckedChange={(v) =>
                  setSandbox((s) => ({ ...s, p101a: v, touched: true }))
                }
                aria-label="P-101A run or stop"
              />
            </div>

            <div className="flex items-center justify-between">
              <Label htmlFor="sb-p101b" className="text-xs">
                P-101B · standby pump
              </Label>
              <Switch
                id="sb-p101b"
                checked={sandbox.p101b}
                onCheckedChange={(v) =>
                  setSandbox((s) => ({ ...s, p101b: v, touched: true }))
                }
                aria-label="P-101B run or stop"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="sb-fv201" className="text-xs">
                  FV-201 · control valve
                </Label>
                <span className="font-mono text-xs tabular-nums text-primary">
                  {sandbox.fv201Pct}%
                </span>
              </div>
              <Slider
                id="sb-fv201"
                min={0}
                max={100}
                step={5}
                value={[sandbox.fv201Pct]}
                onValueChange={(v) =>
                  setSandbox((s) => ({
                    ...s,
                    fv201Pct: v[0] ?? s.fv201Pct,
                    touched: true,
                  }))
                }
                aria-label="FV-201 opening percentage"
              />
            </div>

            {usingSandbox ? (
              <div className="flex items-center justify-between rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2">
                <span className="text-xs text-amber-400">
                  {whatIf.isPending
                    ? "Re-solving…"
                    : whatIf.isError
                      ? "Solve failed"
                      : "Live what-if results"}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSandbox(DEFAULT_SANDBOX)}
                >
                  Reset
                </Button>
              </div>
            ) : null}
            {whatIf.isError ? (
              <p className="text-xs text-rose-400">
                {(whatIf.error as Error).message}
              </p>
            ) : null}
          </CardContent>
        </Card>

        <div className="space-y-4">
          {/* warnings */}
          {solution && solution.warnings.length > 0 ? (
            <Card className="border-amber-500/30">
              <CardContent className="space-y-1.5 p-4">
                <p className="flex items-center gap-1.5 text-xs font-medium text-amber-400">
                  <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
                  {solution.warnings.length} hydraulic warning
                  {solution.warnings.length === 1 ? "" : "s"}
                </p>
                <ul className="space-y-1">
                  {solution.warnings.map((w, i) => (
                    <li
                      key={i}
                      className={cn(
                        "flex items-start gap-1.5 text-xs",
                        /dry|cavitation|fail|not.?converg/i.test(w)
                          ? "text-rose-400"
                          : "text-amber-400",
                      )}
                    >
                      <TriangleAlert
                        className="mt-0.5 h-3 w-3 shrink-0"
                        aria-hidden
                      />
                      {w}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}

          {/* segments table */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Segment results</CardTitle>
              <CardDescription>
                Signed flow: + = from → to. Green/ red values in the sandbox
                mark increases / decreases vs baseline.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0 pb-2">
              {baselineQ.isLoading ? (
                <div className="space-y-2 p-4">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Skeleton key={i} className="h-8 w-full" />
                  ))}
                </div>
              ) : baselineQ.isError ? (
                <div className="p-4">
                  <EmptyState
                    title="No flow solution"
                    hint={`${(baselineQ.error as Error).message} — solve the network first with the Regenerate button.`}
                  />
                </div>
              ) : segments.length === 0 ? (
                <div className="p-4">
                  <EmptyState
                    title="No segments solved"
                    hint="The solver found no piping segments for this drawing."
                  />
                </div>
              ) : (
                <StatTable
                  columns={columns}
                  rows={segments}
                  rowKey={(s) => s.segment_id}
                  maxHeightClass="max-h-[360px]"
                />
              )}
            </CardContent>
          </Card>

          {/* node pressures */}
          {nodeEntries.length > 0 ? (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Node pressures</CardTitle>
                <CardDescription>
                  Relative bar scale · kPa
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 p-4 pt-0">
                <ul className="max-h-64 space-y-2 overflow-y-auto pr-1">
                  {nodeEntries.map(([node, p]) => {
                    const frac =
                      pMax === pMin ? 0.5 : (p - pMin) / (pMax - pMin);
                    return (
                      <li key={node} className="flex items-center gap-3">
                        <span className="w-28 shrink-0 truncate font-mono text-xs text-muted-foreground">
                          {node}
                        </span>
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-secondary">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{
                              width: `${Math.max(2, Math.round(frac * 100))}%`,
                            }}
                          />
                        </div>
                        <span className="w-20 shrink-0 text-right font-mono text-xs tabular-nums">
                          {formatNumber(p / 1000, 1)} kPa
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
