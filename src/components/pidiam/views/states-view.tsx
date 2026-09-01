"use client";

import * as React from "react";
import {
  Activity,
  ChevronRight,
  Cog,
  Database,
  Lightbulb,
  RefreshCw,
  SlidersHorizontal,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ViewHeader } from "@/components/pidiam/view-header";
import { MethodBadge } from "@/components/pidiam/method-badge";
import { Skeleton } from "@/components/pidiam/skeleton";
import { EmptyState, type PidiamViewProps } from "@/components/pidiam/view-props";
import type {
  ComponentStateValue,
  InferenceMethod,
  PumpState,
  TankState,
  ValveState,
} from "@/lib/pidiam/types";
import { cn, formatNumber } from "@/lib/utils";
import { useOverrideState, useRecalcStates, useStates } from "@/hooks/use-pidiam";
import type { OverrideStateVars } from "@/lib/api-client";

type OverrideFields = Omit<OverrideStateVars, "id" | "component_id">;

export function StatesView({ pidId }: PidiamViewProps) {
  const statesQ = useStates(pidId);
  const recalc = useRecalcStates();
  const override = useOverrideState();
  const [localOverrides, setLocalOverrides] = React.useState<Set<string>>(
    () => new Set(),
  );

  const markOverride = React.useCallback((cid: string) => {
    setLocalOverrides((prev) => {
      if (prev.has(cid)) return prev;
      const next = new Set(prev);
      next.add(cid);
      return next;
    });
  }, []);

  const states = statesQ.data ?? [];

  if (!pidId) {
    return (
      <div className="space-y-6">
        <ViewHeader
          title="State inference"
          description="Explicit / signal / graph / default inference with live operator overrides."
        />
        <EmptyState
          title="No active drawing"
          hint="Select a drawing in the header first."
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ViewHeader
        title="State inference"
        description="Per-component operational state inferred from the drawing, instruments and connectivity — override anything inline."
        actions={
          <Button
            size="sm"
            onClick={() => recalc.mutate({ id: pidId })}
            disabled={recalc.isPending}
          >
            <RefreshCw className={recalc.isPending ? "animate-spin" : undefined} />
            {recalc.isPending ? "Recalculating…" : "Recalculate"}
          </Button>
        }
      />

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">
            Component states
            <Badge variant="slate" className="ml-2">
              {states.length} tracked
            </Badge>
          </CardTitle>
          <CardDescription>
            Toggle a switch or drag a slider to push an override; overridden rows
            are marked amber.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0 pb-2">
          {statesQ.isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : statesQ.isError ? (
            <div className="p-4">
              <EmptyState
                title="States unavailable"
                hint={`${(statesQ.error as Error).message} — states are inferred after the drawing is processed.`}
              />
            </div>
          ) : states.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="No component states"
                hint="Process the drawing and recalculate to infer valve, pump and tank states."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Tag</TableHead>
                    <TableHead>Kind</TableHead>
                    <TableHead>State</TableHead>
                    <TableHead>Value</TableHead>
                    <TableHead>Confidence</TableHead>
                    <TableHead>Method</TableHead>
                    <TableHead>Reasoning</TableHead>
                    <TableHead className="w-64">Override</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {states.map((s) => (
                    <StateRow
                      key={s.data.component_id}
                      pidId={pidId}
                      state={s}
                      pending={override.isPending}
                      locallyOverridden={localOverrides.has(s.data.component_id)}
                      onOverrideSent={markOverride}
                    />
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* inference methods note */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Lightbulb className="h-4 w-4 text-amber-400" aria-hidden />
            How states are inferred
          </CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-2 p-4 pt-0 text-xs text-muted-foreground sm:grid-cols-2 xl:grid-cols-5">
          <MethodNote
            method="explicit"
            text="Read directly from drawing annotations or valve position tables."
          />
          <MethodNote
            method="signal"
            text="Derived from instrument signals wired to the component."
          />
          <MethodNote
            method="graph"
            text="Reasoned from connectivity — e.g. pump stopped upstream ⇒ no flow."
          />
          <MethodNote
            method="type_default"
            text="Type-based assumption when no evidence exists (valves default open)."
          />
          <MethodNote
            method="override"
            text="Operator-set value; wins over every other method."
          />
        </CardContent>
      </Card>
    </div>
  );
}

function MethodNote({
  method,
  text,
}: {
  method: InferenceMethod;
  text: string;
}) {
  return (
    <div className="rounded-md border border-border/60 bg-background/40 p-3">
      <MethodBadge method={method} />
      <p className="mt-1.5 leading-relaxed">{text}</p>
    </div>
  );
}

function StateRow({
  pidId,
  state,
  pending,
  locallyOverridden,
  onOverrideSent,
}: {
  pidId: string;
  state: ComponentStateValue;
  pending: boolean;
  locallyOverridden: boolean;
  onOverrideSent: (componentId: string) => void;
}) {
  const override = useOverrideState();
  const [open, setOpen] = React.useState(false);

  const tag = state.data.tag;
  const cid = state.data.component_id;
  const reasoning = state.data.reasoning ?? [];
  const confidence = state.data.confidence;
  const contractMethod =
    state.kind === "valve" ? state.data.inference_method : null;
  const overridden = contractMethod === "override" || locallyOverridden;

  const kindIcon =
    state.kind === "valve" ? (
      <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
    ) : state.kind === "pump" ? (
      <Cog className="h-3.5 w-3.5" aria-hidden />
    ) : (
      <Database className="h-3.5 w-3.5" aria-hidden />
    );

  function send(vars: OverrideFields): void {
    override.mutate(
      { id: pidId, component_id: cid, ...vars },
      { onSuccess: () => onOverrideSent(cid) },
    );
  }

  return (
    <TableRow className={cn(overridden && "bg-amber-500/5")}>
      <TableCell className="font-mono text-xs font-medium">
        <span className="flex items-center gap-1.5">
          {tag}
          {overridden ? (
            <Badge variant="amber" className="px-1 py-0 text-[9px]">
              OVERRIDE
            </Badge>
          ) : null}
        </span>
      </TableCell>
      <TableCell className="text-muted-foreground">
        <span className="flex items-center gap-1.5 text-xs capitalize">
          {kindIcon}
          {state.kind}
        </span>
      </TableCell>
      <TableCell>
        <StateBadge state={state} />
      </TableCell>
      <TableCell className="font-mono text-xs tabular-nums">
        <StateValue state={state} />
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-2">
          <div
            className="h-1.5 w-16 overflow-hidden rounded-full bg-secondary"
            role="meter"
            aria-valuenow={Math.round(confidence * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`${tag} confidence`}
          >
            <div
              className={cn(
                "h-full rounded-full",
                confidence >= 0.75 ? "bg-emerald-500" : "bg-amber-500",
              )}
              style={{ width: `${Math.round(confidence * 100)}%` }}
            />
          </div>
          <span className="font-mono text-[10px] text-muted-foreground">
            {formatNumber(confidence, 2)}
          </span>
        </div>
      </TableCell>
      <TableCell>
        {contractMethod !== null ? (
          <MethodBadge method={contractMethod} />
        ) : overridden ? (
          <MethodBadge method="override" />
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell>
        {reasoning.length === 0 ? (
          <span className="text-xs text-muted-foreground">—</span>
        ) : (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label={`${tag} reasoning (${reasoning.length} entries)`}
            className="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronRight
              className={cn(
                "h-3.5 w-3.5 transition-transform",
                open && "rotate-90",
              )}
              aria-hidden
            />
            {reasoning.length} step{reasoning.length === 1 ? "" : "s"}
          </button>
        )}
        {open && reasoning.length > 0 ? (
          <ul className="mt-1.5 max-w-72 list-disc space-y-0.5 pl-5 text-[11px] leading-relaxed text-muted-foreground">
            {reasoning.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        ) : null}
      </TableCell>
      <TableCell>
        {state.kind === "valve" ? (
          <ValveControls
            valve={state.data}
            disabled={pending}
            onSwitch={(openNow) =>
              send({
                kind: "valve",
                state: openNow ? "open" : "closed",
                percentage: openNow ? 100 : 0,
              })
            }
            onSlide={(pct) =>
              send({
                kind: "valve",
                state: pct >= 99 ? "open" : pct <= 1 ? "closed" : "partial",
                percentage: pct,
              })
            }
          />
        ) : state.kind === "pump" ? (
          <div className="flex items-center gap-2">
            <Switch
              id={`ovr-pump-${cid}`}
              checked={state.data.status === "running"}
              disabled={pending}
              onCheckedChange={(on) =>
                send({
                  kind: "pump",
                  status: on ? "running" : "stopped",
                })
              }
              aria-label={`${tag} run/stop`}
            />
            <Label
              htmlFor={`ovr-pump-${cid}`}
              className="text-xs text-muted-foreground"
            >
              {state.data.status === "running" ? "Running" : "Stopped"}
            </Label>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Slider
              className="w-32"
              min={0}
              max={100}
              step={5}
              value={[
                state.data.estimated_level_pct !== null
                  ? state.data.estimated_level_pct
                  : 50,
              ]}
              onValueCommit={(v) =>
                send({
                  kind: "tank",
                  level_pct: v[0] ?? 50,
                })
              }
              disabled={pending}
              aria-label={`${tag} level override`}
            />
            <span className="w-9 font-mono text-[10px] text-muted-foreground">
              {state.data.estimated_level_pct !== null
                ? `${Math.round(state.data.estimated_level_pct)}%`
                : "—"}
            </span>
          </div>
        )}
      </TableCell>
    </TableRow>
  );
}

function ValveControls({
  valve,
  disabled,
  onSwitch,
  onSlide,
}: {
  valve: ValveState;
  disabled: boolean;
  onSwitch: (open: boolean) => void;
  onSlide: (pct: number) => void;
}) {
  const isOpen = valve.state === "open" || valve.state === "partial";
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <Switch
          id={`ovr-valve-${valve.component_id}`}
          checked={isOpen}
          disabled={disabled}
          onCheckedChange={onSwitch}
          aria-label={`${valve.tag} open/closed override`}
        />
        <Label
          htmlFor={`ovr-valve-${valve.component_id}`}
          className="w-14 text-xs capitalize text-muted-foreground"
        >
          {valve.state}
        </Label>
        <Slider
          className="w-24"
          min={0}
          max={100}
          step={5}
          value={[Math.round(valve.percentage)]}
          onValueCommit={(v) => onSlide(v[0] ?? 100)}
          disabled={disabled}
          aria-label={`${valve.tag} opening percentage override`}
        />
      </div>
    </div>
  );
}

function StateBadge({ state }: { state: ComponentStateValue }) {
  if (state.kind === "valve") {
    const v = state.data as ValveState;
    const variant =
      v.state === "open"
        ? "emerald"
        : v.state === "closed"
          ? "rose"
          : v.state === "partial"
            ? "amber"
            : "slate";
    return (
      <Badge variant={variant} className="capitalize">
        {v.state}
      </Badge>
    );
  }
  if (state.kind === "pump") {
    const p = state.data as PumpState;
    const variant =
      p.status === "running"
        ? "emerald"
        : p.status === "standby"
          ? "amber"
          : p.status === "stopped"
            ? "rose"
            : "slate";
    return (
      <Badge variant={variant} className="capitalize">
        {p.status}
      </Badge>
    );
  }
  const t = state.data as TankState;
  const variant =
    t.trend === "rising"
      ? "emerald"
      : t.trend === "falling"
        ? "rose"
        : t.trend === "stable"
          ? "slate"
          : "slate";
  return (
    <Badge variant={variant} className="capitalize">
      {t.trend}
    </Badge>
  );
}

function StateValue({ state }: { state: ComponentStateValue }) {
  if (state.kind === "valve") {
    const v = state.data as ValveState;
    return (
      <span>
        {formatNumber(v.percentage, 0)}%
        {v.direction ? (
          <span className="ml-1 text-muted-foreground">→{v.direction}</span>
        ) : null}
      </span>
    );
  }
  if (state.kind === "pump") {
    const p = state.data as PumpState;
    return (
      <span>
        {p.speed_fraction !== null
          ? `${formatNumber(p.speed_fraction * 100, 0)}% speed`
          : "—"}
      </span>
    );
  }
  const t = state.data as TankState;
  return (
    <span>
      {t.estimated_level_pct !== null
        ? `${formatNumber(t.estimated_level_pct, 0)}% level`
        : "—"}
    </span>
  );
}
