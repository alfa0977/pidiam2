"use client";

import * as React from "react";
import {
  CircleDot,
  Cog,
  Film,
  Info,
  Pause,
  Play,
  Siren,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PidCanvas } from "@/components/pidiam/pid-canvas";
import { ViewHeader } from "@/components/pidiam/view-header";
import { Skeleton } from "@/components/pidiam/skeleton";
import { MethodBadge } from "@/components/pidiam/method-badge";
import { EmptyState, type PidiamViewProps } from "@/components/pidiam/view-props";
import type { ComponentStateValue, TimelineEvent } from "@/lib/pidiam/types";
import { cn, formatNumber } from "@/lib/utils";
import { useAnimation } from "@/hooks/use-pidiam";

const SPEED_OPTIONS = [0.5, 1, 2, 4] as const;

export function AnimationView({ pidId }: PidiamViewProps) {
  const animQ = useAnimation(pidId);

  const [playing, setPlaying] = React.useState(true);
  const [speed, setSpeed] = React.useState<number>(1);
  const [t, setT] = React.useState(0);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);

  const anim = animQ.data;
  const duration = anim?.timeline.duration_s ?? 30;
  const events = anim?.timeline.events ?? [];

  // rAF playback clock (flushed ~20 fps for scrubber/feed updates)
  React.useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let prev = performance.now();
    let acc = 0;
    const tick = (now: number) => {
      const dt = (now - prev) / 1000;
      prev = now;
      acc += dt * speed;
      if (acc >= 0.05) {
        setT((prevT) => Math.min(prevT + acc, duration));
        acc = 0;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, duration]);

  // stop at the end
  React.useEffect(() => {
    if (t >= duration) setPlaying(false);
  }, [t, duration]);

  const canvasOptions = React.useMemo(
    () => ({
      showLabels: true,
      flowAnimation: true,
      interactive: true,
      selectedId,
      onSelect: (id: string | null) => setSelectedId(id),
      speedMultiplier: speed,
      paused: !playing,
    }),
    [selectedId, speed, playing],
  );

  const selected = anim?.components.find((c) => c.id === selectedId) ?? null;

  const fired = React.useMemo(
    () =>
      events
        .filter((e) => e.at_s <= t)
        .sort((a, b) => b.at_s - a.at_s)
        .slice(0, 40),
    [events, t],
  );

  if (!pidId) {
    return (
      <div className="space-y-6">
        <ViewHeader
          title="Animation"
          description="Animated playback of the drawing with live flow and timeline events."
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
        title="Animation"
        description="Timeline playback drives flow animation, equipment states and scenario events on the live canvas."
        actions={
          <>
            <Button
              size="sm"
              onClick={() => {
                if (t >= duration) setT(0);
                setPlaying((p) => !p);
              }}
              aria-label={playing ? "Pause playback" : "Play playback"}
            >
              {playing ? <Pause /> : <Play />}
              {playing ? "Pause" : "Play"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setT(0);
                setPlaying(true);
              }}
              aria-label="Restart playback"
            >
              <Play /> Restart
            </Button>
            <div className="flex items-center gap-2">
              <Label htmlFor="anim-speed" className="text-xs text-muted-foreground">
                Speed
              </Label>
              <Select
                value={String(speed)}
                onValueChange={(v) => setSpeed(Number(v) || 1)}
              >
                <SelectTrigger
                  id="anim-speed"
                  className="h-8 w-20"
                  aria-label="Playback speed"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SPEED_OPTIONS.map((s) => (
                    <SelectItem key={s} value={String(s)}>
                      {s}×
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <CardContent className="p-2">
              {animQ.isLoading ? (
                <Skeleton className="h-[560px] w-full" />
              ) : animQ.isError ? (
                <div className="p-4">
                  <EmptyState
                    title="Animation unavailable"
                    hint={`${(animQ.error as Error).message} — animation needs states and a flow solution; solve the drawing first.`}
                  />
                </div>
              ) : !anim || anim.components.length === 0 ? (
                <div className="p-4">
                  <EmptyState
                    title="No animation data"
                    hint="Animation is generated from components, states and flow — process and solve the drawing first."
                  />
                </div>
              ) : (
                <PidCanvas
                  components={anim.components}
                  connections={anim.connections}
                  options={canvasOptions}
                />
              )}
            </CardContent>
          </Card>

          {/* timeline scrubber */}
          <Card>
            <CardContent className="space-y-3 p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="font-mono text-primary">
                  t = {t.toFixed(1)}s
                </span>
                <span>
                  duration {duration}s · {events.length} events
                </span>
              </div>
              <div className="relative">
                <input
                  type="range"
                  min={0}
                  max={Math.max(duration, 1)}
                  step={0.1}
                  value={t}
                  onChange={(e) => {
                    setT(Number(e.target.value));
                  }}
                  aria-label="Timeline scrubber"
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-secondary accent-amber-500"
                />
                {events.map((ev) => {
                  const left = (ev.at_s / Math.max(duration, 1)) * 100;
                  return (
                    <span
                      key={ev.id}
                      title={`${ev.type} @ ${ev.at_s}s${
                        ev.targetTag ? ` — ${ev.targetTag}` : ""
                      }`}
                      className={cn(
                        "absolute top-1/2 h-2.5 w-1 -translate-y-1/2 rounded-full",
                        ev.type === "Alarm"
                          ? "bg-rose-400"
                          : ev.type === "ValveAction" || ev.type === "PumpAction" || ev.type === "ControllerAction"
                            ? "bg-amber-400"
                            : ev.type === "Quiz"
                              ? "bg-emerald-400"
                              : "bg-slate-400",
                      )}
                      style={{ left: `${Math.min(99, left)}%` }}
                      aria-hidden
                    />
                  );
                })}
              </div>
              {/* legend */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <span className="h-1 w-6 rounded-full bg-slate-400" /> slow
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-1 w-6 rounded-full bg-amber-300" /> medium
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-1 w-6 rounded-full bg-amber-500" /> fast
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" /> valve open
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-rose-500" /> valve closed
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-amber-500" /> pump running
                </span>
                <span className="flex items-center gap-1.5">
                  <Cog className="h-3 w-3 animate-spin [animation-duration:2s]" /> impeller
                </span>
              </div>
            </CardContent>
          </Card>

          {/* event feed */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Film className="h-4 w-4 text-primary" aria-hidden />
                Event feed
              </CardTitle>
              <CardDescription>
                Info / alarm chips appear as playback time crosses each event
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              {fired.length === 0 ? (
                <p className="py-3 text-center text-xs text-muted-foreground">
                  No events fired yet — play the timeline
                </p>
              ) : (
                <ul className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
                  {fired.map((ev) => (
                    <EventChip key={ev.id} ev={ev} />
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        {/* info panel */}
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Component inspector</CardTitle>
            <CardDescription>
              {selected ? "Click another symbol to switch" : "Click a symbol on the canvas"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 p-4 pt-0">
            {!selected ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center text-xs text-muted-foreground">
                <CircleDot className="h-8 w-8 opacity-40" aria-hidden />
                <p>Valves, pumps, tanks and instruments report their live state here.</p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <p className="font-mono text-sm font-semibold text-primary">
                    {selected.tag}
                  </p>
                  <Badge variant="slate" className="capitalize">
                    {selected.type.replace(/_/g, " ")}
                  </Badge>
                </div>
                {selected.state ? (
                  <StateDetails state={selected.state} />
                ) : (
                  <p className="text-xs text-muted-foreground">
                    No state inferred for this component.
                  </p>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function EventChip({ ev }: { ev: TimelineEvent }) {
  const isAlarm = ev.type === "Alarm";
  const isAction =
    ev.type === "ValveAction" ||
    ev.type === "PumpAction" ||
    ev.type === "ControllerAction";
  return (
    <li
      className={cn(
        "flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]",
        isAlarm
          ? "border-rose-500/40 bg-rose-500/10 text-rose-300 animate-pulse"
          : isAction
            ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
            : "border-slate-500/30 bg-slate-500/10 text-slate-300",
      )}
    >
      {isAlarm ? (
        <Siren className="h-3 w-3" aria-hidden />
      ) : isAction ? (
        <SlidersHorizontal className="h-3 w-3" aria-hidden />
      ) : (
        <Info className="h-3 w-3" aria-hidden />
      )}
      <span className="font-mono">{ev.at_s.toFixed(1)}s</span>
      <span className="font-medium">{ev.type}</span>
      {ev.targetTag ? (
        <span className="font-mono opacity-80">{ev.targetTag}</span>
      ) : null}
    </li>
  );
}

function StateDetails({ state }: { state: ComponentStateValue }) {
  if (!state) return null;
  if (state.kind === "valve") {
    const v = state.data;
    return (
      <div className="space-y-1.5 text-xs">
        <Row label="State">
          <Badge
            variant={
              v.state === "open"
                ? "emerald"
                : v.state === "closed"
                  ? "rose"
                  : v.state === "partial"
                    ? "amber"
                    : "slate"
            }
          >
            {v.state}
          </Badge>
        </Row>
        <Row label="Opening">{formatNumber(v.percentage, 0)}%</Row>
        {v.direction ? <Row label="Direction">{v.direction}</Row> : null}
        <Row label="Confidence">{formatNumber(v.confidence, 2)}</Row>
        <Row label="Method">
          <MethodBadge method={v.inference_method} />
        </Row>
        {v.reasoning.length > 0 ? <Reasoning items={v.reasoning} /> : null}
      </div>
    );
  }
  if (state.kind === "pump") {
    const p = state.data;
    return (
      <div className="space-y-1.5 text-xs">
        <Row label="Status">
          <Badge
            variant={
              p.status === "running"
                ? "emerald"
                : p.status === "standby"
                  ? "amber"
                  : "rose"
            }
          >
            {p.status}
          </Badge>
        </Row>
        <Row label="Speed">
          {p.speed_fraction !== null
            ? `${formatNumber(p.speed_fraction * 100, 0)}%`
            : "—"}
        </Row>
        <Row label="Confidence">{formatNumber(p.confidence, 2)}</Row>
        {p.reasoning.length > 0 ? <Reasoning items={p.reasoning} /> : null}
      </div>
    );
  }
  const tk = state.data;
  return (
    <div className="space-y-1.5 text-xs">
      <Row label="Trend">
        <Badge variant="slate">{tk.trend}</Badge>
      </Row>
      <Row label="Level">
        {tk.estimated_level_pct !== null
          ? `${formatNumber(tk.estimated_level_pct, 0)}%`
          : "—"}
      </Row>
      <Row label="Confidence">{formatNumber(tk.confidence, 2)}</Row>
      {tk.reasoning.length > 0 ? <Reasoning items={tk.reasoning} /> : null}
    </div>
  );
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{children}</span>
    </div>
  );
}

function Reasoning({ items }: { items: string[] }) {
  return (
    <div className="rounded-md border border-border/60 bg-background/40 p-2">
      <p className="mb-1 text-[10px] uppercase tracking-wider text-muted-foreground">
        Reasoning
      </p>
      <ul className="list-disc space-y-0.5 pl-4 text-[11px] leading-relaxed text-muted-foreground">
        {items.map((r, i) => (
          <li key={i}>{r}</li>
        ))}
      </ul>
    </div>
  );
}
