"use client";

/**
 * Training Scenarios (agent-source.md T-420..424): scenario library + live
 * trainee runner. The runner replays scripted events (actions, alarms,
 * quizzes) against the animated P&ID while the trainee operates pumps and
 * valves; the run log is scored server-side (60% quizzes / 25% alarm
 * response / 15% final states).
 *
 * Structure: ScenariosView switches between LIBRARY and RUNNER modes via
 * local state (no router changes). ScenarioRunner resolves the animation
 * payload + a fresh scenario copy; RunnerSession holds all per-run state
 * and is remounted via key for a fresh run (no reset effects needed).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ScenarioSummary, type ScoreResultJson } from "@/lib/pidiam-api";
import type { AnimationComponent, AnimationConnection, AnimationData, ScenarioEvent, ScenarioEventType, SegmentFlow } from "@/lib/pidiam/contracts";
import { EmptyState, KpiCard, SectionHeader, Track } from "@/components/pidiam/common/widgets";
import { PidSymbol } from "@/components/pidiam/symbols/pid-symbols";
import { FlowConnection } from "@/components/pidiam/symbols/flow-connection";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { useLiveTags, tagHash, type TagSeed } from "@/lib/pidiam/live-tags";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  Bell,
  CheckCircle2,
  ChevronRight,
  Cog,
  GraduationCap,
  HelpCircle,
  Hourglass,
  Info,
  Lightbulb,
  ListOrdered,
  Loader2,
  Lock,
  Package,
  Play,
  RotateCcw,
  Settings2,
  Sliders,
  Target,
  Timer,
  Trophy,
  Waves,
  X,
  XCircle,
} from "lucide-react";

// ─── constants & helpers ─────────────────────────────────────────────────────

const TICK_S = 0.1; // clock advance per 100 ms interval
const END_TAIL_S = 5; // run ends once clock > lastEvent.at + 5
const TOTAL_TAIL_S = 6; // nominal duration = lastEvent.at + 6 (progress bar)

const DIFFICULTY_STYLES: Record<string, string> = {
  beginner: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
  intermediate: "bg-amber-500/15 text-amber-300 border-amber-500/40",
  advanced: "bg-rose-500/15 text-rose-300 border-rose-500/40",
};

const EVENT_META: Record<ScenarioEventType, { icon: LucideIcon; color: string; chip: string }> = {
  Info: { icon: Info, color: "text-sky-400", chip: "border-sky-500/40 bg-sky-500/10 text-sky-300" },
  Alarm: { icon: Bell, color: "text-rose-400", chip: "border-rose-500/40 bg-rose-500/10 text-rose-300" },
  PumpAction: { icon: Cog, color: "text-amber-400", chip: "border-amber-500/40 bg-amber-500/10 text-amber-300" },
  ValveAction: { icon: Settings2, color: "text-emerald-400", chip: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" },
  Quiz: { icon: HelpCircle, color: "text-violet-400", chip: "border-violet-500/40 bg-violet-500/10 text-violet-300" },
  ControllerAction: { icon: Sliders, color: "text-violet-400", chip: "border-violet-500/40 bg-violet-500/10 text-violet-300" },
};

type LiveOverlay = Record<string, Record<string, unknown>>;

interface QuizAnswerLog {
  eventId: string;
  selectedIndex: number;
  correct: boolean;
  timeMs: number;
}
interface AlarmAckLog {
  eventId: string;
  timeMs: number;
}
interface InteractionLog {
  componentId: string;
  componentTag: string | null;
  action: string;
  timeMs: number;
}
interface RunLog {
  quizAnswers: QuizAnswerLog[];
  alarmAck: AlarmAckLog[];
  finalStates: Record<string, Record<string, unknown>>;
  interactions: InteractionLog[];
}

function isPumpType(t: string): boolean {
  return t.endsWith("_pump") || t.endsWith("_compressor");
}
function isValveType(t: string): boolean {
  return t.endsWith("_valve");
}
function valveStateFromPct(pct: number): { state: string; percentage: number } {
  return { state: pct === 0 ? "closed" : pct >= 100 ? "open" : "partial", percentage: pct };
}
function formatDurationSec(s: number): string {
  if (s < 60) return `${s.toFixed(1)} s`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.round(s - m * 60)}s`;
}
function detailLineClass(line: string): string {
  if (line.startsWith("✓")) return "text-emerald-300";
  if (line.startsWith("✗")) return "text-rose-300";
  if (line.startsWith("△")) return "text-amber-300";
  return "text-slate-400";
}

/** Scenario initialStates (raw target-shaped values) → renderer-friendly
 *  live overlay ({ valve: {…} } / { pump: {…} } / { tank: {…} }). */
function normalizeInitialStates(
  animation: AnimationData,
  initial: Record<string, Record<string, unknown>>
): LiveOverlay {
  const out: LiveOverlay = {};
  for (const [id, st] of Object.entries(initial ?? {})) {
    if (!st) continue;
    const comp = animation.components.find((c) => c.id === id);
    if (!comp) {
      out[id] = st;
      continue;
    }
    if (isValveType(comp.type) && typeof st.percentage === "number") {
      out[id] = { valve: valveStateFromPct(st.percentage) };
    } else if (isPumpType(comp.type) && typeof st.status === "string") {
      out[id] = { pump: { status: st.status, speed: st.status === "running" ? 1 : 0 } };
    } else if (
      (comp.type.endsWith("_tank") || comp.type === "pressure_vessel" || comp.type === "separator") &&
      typeof st.level_pct === "number"
    ) {
      out[id] = { tank: { level: st.level_pct, trend: "stable" } };
    } else {
      out[id] = st;
    }
  }
  return out;
}

function DifficultyBadge({ level }: { level: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider",
        DIFFICULTY_STYLES[level] ?? "bg-slate-700/60 text-slate-300 border-slate-600"
      )}
    >
      {level}
    </span>
  );
}

// ─── ScenariosView (library ⇄ runner) ────────────────────────────────────────

export function ScenariosView() {
  const [mode, setMode] = useState<"library" | "runner">("library");
  const [active, setActive] = useState<ScenarioSummary | null>(null);
  const [runKey, setRunKey] = useState(0);
  const [timeline, setTimeline] = useState<ScenarioSummary | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const { toast } = useToast();

  const scenariosQuery = useQuery({
    queryKey: ["scenarios"],
    queryFn: api.listScenarios,
    refetchInterval: 8000,
  });
  const scenarios = scenariosQuery.data?.scenarios ?? [];

  // SCORM 1.2 export (T-424): fetch package → blob download, with toast feedback.
  const exportScorm = useCallback(
    async (s: ScenarioSummary) => {
      if (exportingId) return;
      setExportingId(s.id);
      try {
        const res = await fetch(`/api/v1/scenarios/${s.id}/scorm`);
        if (!res.ok) throw new Error(`API ${res.status}`);
        const blob = await res.blob();
        const filename =
          "pidiam-scorm12-" +
          s.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") +
          ".zip";
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        toast({
          title: "SCORM package exported",
          description: `${s.name} — SCORM 1.2 manifest + self-contained SCO player (LMS adapter with standalone fallback).`,
        });
      } catch (e) {
        toast({ title: "SCORM export failed", description: String(e), variant: "destructive" });
      } finally {
        setExportingId(null);
      }
    },
    [exportingId, toast]
  );

  if (mode === "runner" && active) {
    return (
      <ScenarioRunner
        key={`${active.id}:${runKey}`}
        scenario={active}
        onExit={() => {
          setMode("library");
          setActive(null);
        }}
        onRestart={() => setRunKey((k) => k + 1)}
      />
    );
  }

  const totalRuns = scenarios.reduce((n, s) => n + s.runCount, 0);
  const weighted = scenarios.reduce(
    (n, s) => n + (s.avgScore != null ? (s.avgScore ?? 0) * s.runCount : 0),
    0
  );
  const avgScore = totalRuns > 0 ? weighted / totalRuns : null;

  if (scenariosQuery.isLoading) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-64 animate-pulse rounded-lg bg-slate-900/70" />
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
          ))}
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-72 animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
          ))}
        </div>
      </div>
    );
  }

  if (scenariosQuery.isError || scenarios.length === 0) {
    return (
      <div className="space-y-6">
        <SectionHeader
          title="Training Scenarios"
          description="Guided operating-school runs — scripted events, alarms, quizzes and scored objectives on live P&IDs"
        />
        <EmptyState
          title={scenariosQuery.isError ? "Failed to load scenarios" : "No training scenarios yet"}
          description={
            scenariosQuery.isError
              ? String(scenariosQuery.error ?? "API error")
              : "Scenarios are authored by engineers on approved drawings. Approve a drawing first, then create a scenario for it."
          }
          action={
            <Button
              variant="outline"
              className="gap-2 border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
              onClick={() => scenariosQuery.refetch()}
            >
              <RotateCcw className="h-4 w-4" /> Retry
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Training Scenarios"
        description="Guided operating-school runs — scripted events, alarms, quizzes and scored objectives on live P&IDs"
      />

      {/* KPI row */}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-3">
        <KpiCard label="Scenarios" value={scenarios.length} sub="authored training exercises" icon={<GraduationCap className="h-4 w-4" />} />
        <KpiCard label="Total runs" value={totalRuns} sub="completed by all trainees" icon={<Play className="h-4 w-4" />} accent="sky" />
        <KpiCard
          label="Avg score"
          value={avgScore != null ? avgScore.toFixed(1) : "—"}
          sub={avgScore != null ? "weighted across all runs / 100" : "no runs recorded yet"}
          icon={<Trophy className="h-4 w-4" />}
          accent="emerald"
        />
      </div>

      {/* Scenario cards */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {scenarios.map((s) => {
          const ev = s.events ?? [];
          const actions = ev.filter((e) => e.type === "ValveAction" || e.type === "PumpAction" || e.type === "ControllerAction").length;
          const alarms = ev.filter((e) => e.type === "Alarm").length;
          const quizzes = ev.filter((e) => e.type === "Quiz").length;
          return (
            <div key={s.id} className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-slate-100">{s.name}</div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                    {s.pid ? `${s.pid.drawingNumber} · ${s.pid.title ?? "P&ID"}` : "no drawing linked"}
                  </div>
                </div>
                <DifficultyBadge level={s.difficultyLevel} />
              </div>

              {s.description && <p className="mt-2 line-clamp-2 text-xs text-slate-400">{s.description}</p>}

              <div className="mt-3 flex flex-wrap gap-1.5">
                <span className={cn("rounded border px-1.5 py-0.5 font-mono text-[10px]", EVENT_META.PumpAction.chip)}>
                  {actions} actions
                </span>
                <span className={cn("rounded border px-1.5 py-0.5 font-mono text-[10px]", EVENT_META.Alarm.chip)}>
                  {alarms} alarms
                </span>
                <span className={cn("rounded border px-1.5 py-0.5 font-mono text-[10px]", EVENT_META.Quiz.chip)}>
                  {quizzes} quizzes
                </span>
                <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  {ev.length} events
                </span>
              </div>

              <div className="mt-3 flex items-baseline gap-2">
                <span className="font-mono text-lg font-semibold tabular-nums text-amber-400">
                  {s.avgScore != null ? s.avgScore.toFixed(1) : "—"}
                </span>
                <span className="text-[10px] text-slate-500">
                  avg score · {s.runCount} run{s.runCount === 1 ? "" : "s"}
                </span>
              </div>

              <div className="mt-3 border-t border-slate-800/60 pt-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Learning objectives
                </div>
                <ul className="mt-1.5 space-y-1">
                  {(s.learningObjectives ?? []).map((o, i) => (
                    <li key={i} className="flex gap-1.5 text-[11px] leading-snug text-slate-400">
                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-400/70" />
                      {o}
                    </li>
                  ))}
                  {(s.learningObjectives ?? []).length === 0 && (
                    <li className="text-[11px] text-slate-600">— none recorded —</li>
                  )}
                </ul>
              </div>

              <div className="mt-auto flex flex-wrap gap-2 pt-4">
                <Button
                  className="flex-1 gap-2 bg-amber-500 text-slate-950 hover:bg-amber-400"
                  onClick={() => {
                    setActive(s);
                    setMode("runner");
                  }}
                >
                  <Play className="h-4 w-4" /> Start training
                </Button>
                <Button
                  variant="outline"
                  className="gap-2 border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
                  onClick={() => setTimeline(s)}
                >
                  <ListOrdered className="h-4 w-4" /> Timeline
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label={`Export ${s.name} as SCORM 1.2 package`}
                  title="Export SCORM 1.2 package (LMS-ready, offline-capable)"
                  className="h-9 w-9 shrink-0 border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-amber-300"
                  disabled={exportingId !== null}
                  onClick={() => void exportScorm(s)}
                >
                  {exportingId === s.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Package className="h-4 w-4" />
                  )}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Timeline dialog */}
      <TimelineDialog scenario={timeline} onClose={() => setTimeline(null)} />
    </div>
  );
}

// ─── Timeline dialog (library) ───────────────────────────────────────────────

function TimelineDialog({ scenario, onClose }: { scenario: ScenarioSummary | null; onClose: () => void }) {
  const events = useMemo(
    () => (scenario ? [...(scenario.events ?? [])].sort((a, b) => a.at - b.at) : []),
    [scenario]
  );
  return (
    <Dialog open={scenario !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-lg border-slate-800 bg-slate-900">
        <DialogHeader>
          <DialogTitle className="text-slate-100">{scenario?.name}</DialogTitle>
          <DialogDescription className="text-slate-400">
            Scripted event timeline — {events.length} events in chronological order.
          </DialogDescription>
        </DialogHeader>
        <div className="relative max-h-[55vh] overflow-y-auto pidiam-scroll pr-1">
          <div className="absolute bottom-3 left-[15px] top-3 w-px bg-slate-800" aria-hidden />
          {events.map((ev) => {
            const meta = EVENT_META[ev.type] ?? EVENT_META.Info;
            const Icon = meta.icon;
            return (
              <div key={ev.id} className="relative flex gap-3 py-1.5">
                <div className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-700 bg-slate-950">
                  <Icon className={cn("h-4 w-4", meta.color)} />
                </div>
                <div className="min-w-0 pt-1">
                  <div className="text-xs font-medium text-slate-200">{ev.title}</div>
                  <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                    T+{ev.at}s · {ev.type}
                    {ev.componentTag ? ` · ${ev.componentTag}` : ""}
                  </div>
                </div>
              </div>
            );
          })}
          {events.length === 0 && (
            <div className="py-6 text-center text-xs text-slate-500">No events scripted for this scenario.</div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── ScenarioRunner (resolve animation + guards) ─────────────────────────────

function ScenarioRunner({
  scenario,
  onExit,
  onRestart,
}: {
  scenario: ScenarioSummary;
  onExit: () => void;
  onRestart: () => void;
}) {
  const animQuery = useQuery({
    queryKey: ["animation", scenario.pid?.id ?? null],
    queryFn: () => api.getAnimation(scenario.pid!.id),
    enabled: !!scenario.pid,
    refetchInterval: false,
  });
  // fresh copy of the scenario (run count / events may have changed)
  const scenariosQuery = useQuery({ queryKey: ["scenarios"], queryFn: api.listScenarios });
  const fresh = scenariosQuery.data?.scenarios.find((s) => s.id === scenario.id) ?? null;
  const effective = fresh ?? scenario;

  if (!scenario.pid) {
    return (
      <div className="space-y-6">
        <SectionHeader title="Training Scenarios" description="Scenario runner" />
        <EmptyState
          title="Scenario has no drawing attached"
          description="This scenario is not linked to a P&ID, so it cannot be animated. Ask an engineer to re-author it against an approved drawing."
          action={
            <Button variant="outline" className="gap-2 border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800" onClick={onExit}>
              <X className="h-4 w-4" /> Back to library
            </Button>
          }
        />
      </div>
    );
  }

  if (animQuery.isError) {
    return (
      <div className="space-y-6">
        <SectionHeader title="Training Scenarios" description="Scenario runner" />
        <EmptyState
          title="Failed to load the animated P&ID"
          description={String(animQuery.error ?? "API error")}
          action={
            <div className="flex gap-2">
              <Button variant="outline" className="gap-2 border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800" onClick={() => animQuery.refetch()}>
                <RotateCcw className="h-4 w-4" /> Retry
              </Button>
              <Button variant="outline" className="gap-2 border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800" onClick={onExit}>
                <X className="h-4 w-4" /> Back to library
              </Button>
            </div>
          }
        />
      </div>
    );
  }

  const animation = animQuery.data?.animation ?? null;
  if (!animation) {
    return (
      <div className="space-y-4">
        <div className="h-12 w-full animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
        <div className="h-[520px] w-full animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
      </div>
    );
  }

  return (
    <RunnerSession
      key={`${effective.id}:${animation.pid_id}`}
      scenario={effective}
      animation={animation}
      onExit={onExit}
      onRestart={onRestart}
    />
  );
}

// ─── RunnerSession (live state machine) ──────────────────────────────────────

function RunnerSession({
  scenario,
  animation,
  onExit,
  onRestart,
}: {
  scenario: ScenarioSummary;
  animation: AnimationData;
  onExit: () => void;
  onRestart: () => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const sortedEvents = useMemo(() => [...(scenario.events ?? [])].sort((a, b) => a.at - b.at), [scenario]);
  const lastAt = useMemo(() => sortedEvents.reduce((m, e) => Math.max(m, e.at), 0), [sortedEvents]);
  const totalDuration = lastAt + TOTAL_TAIL_S;

  // refs mirrored from props/state for the ticking loop
  const eventsRef = useRef(sortedEvents);
  useEffect(() => {
    eventsRef.current = sortedEvents;
  }, [sortedEvents]);
  const lastAtRef = useRef(lastAt);
  useEffect(() => {
    lastAtRef.current = lastAt;
  }, [lastAt]);

  // ── live session state ──
  const [clock, setClock] = useState(0);
  const [firedIds, setFiredIds] = useState<ReadonlySet<string>>(new Set());
  const initLive = useCallback(
    () => normalizeInitialStates(animation, scenario.initialStates ?? {}),
    [animation, scenario.initialStates]
  );
  const [liveStates, setLiveStates] = useState<LiveOverlay>(initLive);
  const [activeAlarm, setActiveAlarm] = useState<ScenarioEvent | null>(null);
  const [quiz, setQuiz] = useState<ScenarioEvent | null>(null);
  const [quizPick, setQuizPick] = useState<{ selectedIndex: number; correct: boolean } | null>(null);
  const [valveDialog, setValveDialog] = useState<{ compId: string; tag: string | null } | null>(null);
  const [valvePct, setValvePct] = useState(100);
  const [done, setDone] = useState(false);
  const [finalClock, setFinalClock] = useState(0);

  // ── live hydraulics re-solve (trainee actions + scripted events) ──
  // Re-runs the path solver via the what-if API (not persisted) whenever the
  // live state overlay changes, so animated flows reflect real hydraulics.
  const [solvedConnections, setSolvedConnections] = useState<AnimationConnection[] | null>(null);
  const [resolving, setResolving] = useState(false);
  const [solveInfo, setSolveInfo] = useState<{
    ms: number;
    converged: boolean;
    totalQ: number;
    baseQ: number;
    /** Max |Q| across segments in m³/h — authoritative FT tag base (0 when dead). */
    maxSegFlowM3h: number;
  } | null>(null);
  /** Per-segment flow deltas vs the baseline solve (trainee impact detail). */
  const [segDeltas, setSegDeltas] = useState<
  { id: string; from: string; to: string; spec: string; oldQ: number; newQ: number }[]
  >([]);
  const solveTimerRef = useRef<number | null>(null);
  const inflightRef = useRef(false);
  const pidId = scenario.pid?.id ?? null;
  // baseline = first solve (initial conditions applied); deltas show trainee impact
  const baselineQRef = useRef<number | null>(null);
  const baselineSegsRef = useRef<Map<string, number> | null>(null);

  const doSolve = useCallback(async () => {
    if (!pidId || inflightRef.current || endedRef.current) return;
    inflightRef.current = true;
    setResolving(true);
    try {
      // snapshot current effective states → overrides map (valve %, pump status)
      const overrides: Record<string, Record<string, unknown>> = {};
      for (const c of animation.components) {
        const live = liveRef.current[c.id] ?? {};
        if (isValveType(c.type)) {
          const pct =
            (live.valve as { percentage?: number } | undefined)?.percentage ??
            (c.state?.valve as { percentage?: number } | undefined)?.percentage ??
            100;
          overrides[c.id] = { percentage: pct };
        } else if (isPumpType(c.type)) {
          const status =
            (live.pump as { status?: string } | undefined)?.status ??
            (c.state?.pump as { status?: string } | undefined)?.status ??
            "running";
          overrides[c.id] = { status };
        }
      }
      if (Object.keys(overrides).length === 0) return;
      const t0 = performance.now();
      const res = await api.whatIf(pidId, overrides);
      const ms = Math.round(performance.now() - t0);
      if (endedRef.current) return; // run finished meanwhile — discard
      setSolvedConnections(res.animation?.connections ?? null);
      const segs = (res.flow.segments ?? []) as SegmentFlow[];
      const totalQ = segs.reduce((n, s) => n + Math.abs(s.flow_rate_m3s), 0);
      if (baselineQRef.current === null) {
        baselineQRef.current = totalQ;
        baselineSegsRef.current = new Map(segs.map((s) => [s.segment_id, s.flow_rate_m3s]));
      }
      setSolveInfo({
        ms,
        converged: res.flow.converged,
        totalQ,
        baseQ: baselineQRef.current,
        maxSegFlowM3h: Math.round(segs.reduce((m, s) => Math.max(m, Math.abs(s.flow_rate_m3s)), 0) * 3600 * 10) / 10,
      });
      // per-segment deltas vs baseline (top movers by |ΔQ|)
      const base = baselineSegsRef.current;
      if (base) {
        const connById = new Map(
          (res.animation?.connections ?? animation.connections).map((c) => [c.id, c])
        );
        const compById = new Map(animation.components.map((c) => [c.id, c]));
        const pipeConns = animation.connections.filter(
          (c) => c.connectionType !== "signal" && c.connectionType !== "electrical"
        );
        /** Untagged junction endpoints get the nearest tagged neighbor (·prefix). */
        const labelFrom = (cid: string): string => {
          const comp = compById.get(cid);
          if (comp?.tag) return comp.tag;
          for (const conn of pipeConns) {
            if (conn.toId === cid) {
              const prev = compById.get(conn.fromId);
              if (prev?.tag) return `·${prev.tag}`;
            }
          }
          return comp?.type?.replace(/_/g, " ") ?? "node";
        };
        const labelTo = (cid: string): string => {
          const comp = compById.get(cid);
          if (comp?.tag) return comp.tag;
          for (const conn of pipeConns) {
            if (conn.fromId === cid) {
              const next = compById.get(conn.toId);
              if (next?.tag) return `·${next.tag}`;
            }
          }
          return comp?.type?.replace(/_/g, " ") ?? "node";
        };
        const deltas = segs
          .map((s) => {
            const oldQ = base.get(s.segment_id);
            if (oldQ === undefined) return null;
            const conn = connById.get(s.segment_id);
            return {
              id: s.segment_id,
              from: labelFrom(conn?.fromId ?? ""),
              to: labelTo(conn?.toId ?? ""),
              spec: (conn?.connectionType ?? "process").replace(/_/g, " "),
              oldQ,
              newQ: s.flow_rate_m3s,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
          .filter((x) => Math.abs(x.newQ - x.oldQ) > 1e-4)
          .sort((a, b) => Math.abs(b.newQ - b.oldQ) - Math.abs(a.newQ - a.oldQ))
          .slice(0, 6);
        setSegDeltas(deltas);
      }
    } catch {
      // training continues on last-known flows; solver chip shows last state
    } finally {
      inflightRef.current = false;
      setResolving(false);
    }
  }, [pidId, animation]);

  /** Debounced solve trigger (rapid events collapse into one call). */
  const requestSolve = useCallback(() => {
    if (!pidId) return;
    if (solveTimerRef.current !== null) window.clearTimeout(solveTimerRef.current);
    solveTimerRef.current = window.setTimeout(() => void doSolve(), 300);
  }, [pidId, doSolve]);

  // initial solve once initialStates overlay is in place
  const solvedOnceRef = useRef(false);
  useEffect(() => {
    if (solvedOnceRef.current) return;
    solvedOnceRef.current = true;
    requestSolve();
  }, [requestSolve]);

  useEffect(
    () => () => {
      if (solveTimerRef.current !== null) window.clearTimeout(solveTimerRef.current);
    },
    []
  );

  // ── run log refs (source of truth during the session) ──
  const ticksRef = useRef(0);
  const clockRef = useRef(0);
  const processedRef = useRef(new Set<string>());
  const firedCountRef = useRef(0);
  const pausedRef = useRef(false);
  const endedRef = useRef(false);
  const liveRef = useRef<LiveOverlay>(initLive());
  const quizAnswersRef = useRef<QuizAnswerLog[]>([]);
  const alarmAckRef = useRef<AlarmAckLog[]>([]);
  const interactionsRef = useRef<InteractionLog[]>([]);
  const finalStatesRef = useRef<Record<string, Record<string, unknown>>>({});

  const submitRun = useMutation({
    mutationFn: (log: RunLog) => api.submitRun(scenario.id, log),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["scenarios"] });
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
    },
    onError: (err) => {
      toast({ title: "Run submission failed", description: String(err), variant: "destructive" });
    },
  });

  const applyLive = useCallback((compId: string, patch: Record<string, unknown>) => {
    if (!compId) return;
    const prev = liveRef.current[compId] ?? {};
    const next = { ...liveRef.current, [compId]: { ...prev, ...patch } };
    liveRef.current = next;
    setLiveStates(next);
  }, []);

  const finishRun = useCallback(() => {
    if (endedRef.current) return;
    endedRef.current = true;
    pausedRef.current = true;
    setFinalClock(clockRef.current);
    setDone(true);
    submitRun.mutate({
      quizAnswers: [...quizAnswersRef.current],
      alarmAck: [...alarmAckRef.current],
      finalStates: { ...finalStatesRef.current },
      interactions: [...interactionsRef.current],
    });
  }, [submitRun, scenario.id]);
  const finishRef = useRef(finishRun);
  useEffect(() => {
    finishRef.current = finishRun;
  }, [finishRun]);

  /** Apply one scripted event to the live overlay / modals. */
  const fireEvent = useCallback(
    (ev: ScenarioEvent) => {
      const target = ev.target ?? {};
      switch (ev.type) {
        case "ValveAction": {
          const pct =
            typeof target.percentage === "number" ? target.percentage : target.state === "closed" ? 0 : 100;
          applyLive(ev.componentId ?? "", { valve: valveStateFromPct(pct) });
          if (ev.componentId) finalStatesRef.current[ev.componentId] = { ...target };
          requestSolve();
          break;
        }
        case "PumpAction": {
          const status = typeof target.status === "string" ? target.status : "running";
          applyLive(ev.componentId ?? "", { pump: { status, speed: status === "running" ? 1 : 0 } });
          if (ev.componentId) finalStatesRef.current[ev.componentId] = { ...target };
          requestSolve();
          break;
        }
        case "ControllerAction": {
          applyLive(ev.componentId ?? "", { ...target });
          break;
        }
        case "Alarm":
          setActiveAlarm(ev);
          break;
        case "Quiz":
          if (ev.quiz) {
            pausedRef.current = true;
            setQuiz(ev);
          }
          break;
        case "Info":
        default:
          break;
      }
    },
    [applyLive, requestSolve]
  );

  /** 100 ms heartbeat: advance clock, fire due events, end the run. */
  const tick = useCallback(() => {
    if (pausedRef.current || endedRef.current) return;
    ticksRef.current += 1;
    const next = ticksRef.current * TICK_S;
    clockRef.current = next;
    setClock(next);

    for (const ev of eventsRef.current) {
      if (!processedRef.current.has(ev.id) && next + 1e-9 >= ev.at) {
        processedRef.current.add(ev.id);
        fireEvent(ev);
      }
    }
    if (processedRef.current.size !== firedCountRef.current) {
      firedCountRef.current = processedRef.current.size;
      setFiredIds(new Set(processedRef.current));
    }
    if (next > lastAtRef.current + END_TAIL_S) {
      finishRef.current();
    }
  }, [fireEvent]);

  useEffect(() => {
    if (done) return;
    const t = window.setInterval(tick, 100);
    return () => window.clearInterval(t);
  }, [tick, done]);

  // ── trainee interactions ──

  const handleSymbolClick = useCallback(
    (compId: string) => {
      if (endedRef.current) return;
      const comp = animation.components.find((c) => c.id === compId);
      if (!comp) return;
      if (isPumpType(comp.type)) {
        const current =
          (liveRef.current[compId]?.pump as { status?: string } | undefined) ??
          (comp.state?.pump as { status?: string } | undefined);
        const nextStatus = current?.status === "running" ? "stopped" : "running";
        applyLive(compId, { pump: { status: nextStatus, speed: nextStatus === "running" ? 1 : 0 } });
        finalStatesRef.current[compId] = { status: nextStatus };
        interactionsRef.current.push({
          componentId: compId,
          componentTag: comp.tag ?? null,
          action: "toggle-pump",
          timeMs: Math.round(clockRef.current * 1000),
        });
        requestSolve();
      } else if (isValveType(comp.type)) {
        const current =
          (liveRef.current[compId]?.valve as { percentage?: number } | undefined) ??
          (comp.state?.valve as { percentage?: number } | undefined);
        setValvePct(typeof current?.percentage === "number" ? current.percentage : 100);
        setValveDialog({ compId, tag: comp.tag });
      }
    },
    [animation, applyLive, requestSolve]
  );

  const ackAlarm = useCallback(() => {
    if (!activeAlarm) return;
    alarmAckRef.current.push({
      eventId: activeAlarm.id,
      timeMs: Math.max(0, Math.round((clockRef.current - activeAlarm.at) * 1000)),
    });
    setActiveAlarm(null);
  }, [activeAlarm]);

  const answerQuiz = useCallback(
    (index: number) => {
      if (!quiz || !quiz.quiz || quizPick) return;
      const correct = index === quiz.quiz.correctIndex;
      quizAnswersRef.current.push({
        eventId: quiz.id,
        selectedIndex: index,
        correct,
        timeMs: Math.max(0, Math.round((clockRef.current - quiz.at) * 1000)),
      });
      setQuizPick({ selectedIndex: index, correct });
    },
    [quiz, quizPick]
  );

  const resumeFromQuiz = useCallback(() => {
    setQuiz(null);
    setQuizPick(null);
    pausedRef.current = false;
  }, []);

  const applyValve = useCallback(() => {
    if (!valveDialog) return;
    const { compId, tag } = valveDialog;
    applyLive(compId, { valve: valveStateFromPct(valvePct) });
    finalStatesRef.current[compId] = { percentage: valvePct };
    interactionsRef.current.push({
      componentId: compId,
      componentTag: tag ?? null,
      action: "set-valve",
      timeMs: Math.round(clockRef.current * 1000),
    });
    setValveDialog(null);
    requestSolve();
  }, [valveDialog, valvePct, applyLive, requestSolve]);

  // ── derived render data ──

  const mergedComponents = useMemo(
    () => animation.components.map((c) => ({ ...c, state: { ...c.state, ...(liveStates[c.id] ?? {}) } })),
    [animation, liveStates]
  );

  // live-solved flows replace base animation connections (same ids/geometry)
  const renderedConnections = solvedConnections ?? animation.connections;

  // ── T-533: live tag bridge — seeds track the LIVE overlay + re-solved flows,
  // so the ws feed re-bases whenever trainees act (shared tag-service room) ──
  const runnerSeeds = useMemo(() => {
    const seeds: TagSeed[] = [];
    // FT base comes from the AUTHORITATIVE solver result (max segment |Q|);
    // a zero-flow solve seeds 0 — the nominal fallback only applies before
    // the first solve lands.
    const ftBase = solveInfo
      ? solveInfo.maxSegFlowM3h
      : null;
    for (const c of mergedComponents) {
      const tag = c.tag;
      if (!tag) continue;
      const h = tagHash(tag);
      const r1 = (x: number) => Math.round(x * 10) / 10;
      if (c.type === "flow_transmitter") {
        seeds.push({ tag, kind: "flow", unit: "m³/h", base: r1(ftBase ?? 120 + h * 60) });
      } else if (c.type === "level_transmitter") {
        seeds.push({ tag, kind: "level", unit: "%", base: r1(46 + h * 16) });
      } else if (c.type === "temperature_transmitter") {
        seeds.push({ tag, kind: "temperature", unit: "°C", base: r1(24 + h * 9) });
      } else if (c.type === "control_valve") {
        const pct = (c.state?.valve as { percentage?: number } | undefined)?.percentage;
        seeds.push({ tag, kind: "position", unit: "%", base: typeof pct === "number" ? pct : r1(55 + h * 15) });
      } else if (c.type === "centrifugal_pump") {
        const liveTag = `PI-${tag.replace(/^P-/, "")}`;
        const pump = c.state?.pump as { status?: string; speed?: number } | undefined;
        const speed = typeof pump?.speed === "number" ? pump.speed : 1;
        const base = pump?.status === "running" ? 2.6 + 1.4 * speed : 0.8;
        seeds.push({ tag: liveTag, kind: "pressure", unit: "bar", base: Math.round(base * 100) / 100 });
      }
    }
    return seeds;
  }, [mergedComponents, solveInfo]);
  const runnerSeedKey = useMemo(
    () => runnerSeeds.map((s) => `${s.tag}:${s.base}`).sort().join("|"),
    [runnerSeeds],
  );
  const live = useLiveTags(pidId, runnerSeeds, runnerSeedKey);

  const firedCount = firedIds.size;

  // ── result screen ──
  if (done) {
    return (
      <ResultPanel
        scenario={scenario}
        isPending={submitRun.isPending}
        isError={submitRun.isError}
        error={submitRun.error ? String(submitRun.error) : null}
        payload={submitRun.data ?? null}
        finalClock={finalClock}
        onExit={onExit}
        onRestart={onRestart}
      />
    );
  }

  const progress = Math.min(100, (clock / totalDuration) * 100);

  return (
    <div className="space-y-4">
      {/* ── status bar ── */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 ring-1 ring-amber-500/40">
            <GraduationCap className="h-4 w-4 text-amber-400" />
          </span>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-slate-100">{scenario.name}</div>
            <div className="truncate font-mono text-[10px] text-slate-500">
              {scenario.pid?.drawingNumber ?? "—"} · {firedCount}/{sortedEvents.length} events fired
            </div>
          </div>
        </div>
        <DifficultyBadge level={scenario.difficultyLevel} />
        {/* live hydraulics chip — re-solved flow state */}
        {pidId && (
          <div
            role="status"
            aria-live="polite"
            className={cn(
              "flex items-center gap-2 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] tabular-nums transition-colors",
              resolving
                ? "border-sky-500/40 bg-sky-500/10 text-sky-300"
                : solveInfo?.converged
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                  : "border-amber-500/40 bg-amber-500/10 text-amber-300"
            )}
            title="Path-decomposition solver re-runs on every trainee action / scripted event (not persisted)"
          >
            {resolving ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span className="animate-pulse">re-solving hydraulics…</span>
              </>
            ) : solveInfo ? (
              <>
                <Waves className="h-3.5 w-3.5" />
                <span>
                  Σ|Q| {solveInfo.totalQ.toFixed(3)} m³/s
                  {Math.abs(solveInfo.totalQ - solveInfo.baseQ) > 1e-4 && (
                    <span
                      className={cn(
                        "ml-1.5",
                        solveInfo.totalQ > solveInfo.baseQ ? "text-emerald-400" : "text-rose-400"
                      )}
                    >
                      {solveInfo.totalQ > solveInfo.baseQ ? "▲" : "▼"}
                      {Math.abs(solveInfo.totalQ - solveInfo.baseQ).toFixed(3)}
                    </span>
                  )}
                </span>
                <span className="text-slate-500">· {solveInfo.ms}ms</span>
                {!solveInfo.converged && <span className="text-amber-400">· no conv.</span>}
              </>
            ) : (
              <>
                <Waves className="h-3.5 w-3.5 text-slate-500" />
                <span className="text-slate-500">hydraulics…</span>
              </>
            )}
          </div>
        )}
        {/* live tag pills — T-533 ws bridge, values re-base on every re-solve */}
        {live.tags.length > 0 && (
          <div
            className="flex max-w-full items-center gap-1.5 overflow-x-auto"
            role="status"
            aria-label="Live tag feed values"
            title="T-533 WebSocket tag bridge — tag bases re-base to the live hydraulics on every trainee action"
          >
            <span className="relative flex h-1.5 w-1.5 shrink-0" aria-hidden="true">
              {live.status === "live" ? (
                <>
                  <span className="absolute inline-flex h-1.5 w-1.5 animate-ping rounded-full bg-emerald-400 opacity-60" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" />
                </>
              ) : (
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-slate-500" />
              )}
            </span>
            {live.tags.slice(0, 5).map((t) => (
              <span
                key={t.tag}
                className="flex shrink-0 items-center gap-1 rounded-md border border-slate-700/70 bg-slate-950/60 px-1.5 py-1 font-mono text-[10px] tabular-nums"
              >
                <span className="text-slate-500">{t.tag}</span>
                <span className={t.quality === "uncertain" ? "italic text-slate-500" : "text-slate-100"}>
                  {t.value.toFixed(t.kind === "pressure" ? 2 : 1)}
                </span>
                <span className="text-slate-600">{t.unit}</span>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-center gap-1.5 font-mono text-sm tabular-nums text-slate-200">
          <Timer className="h-4 w-4 text-amber-400" />
          T+{clock.toFixed(1)}s
        </div>
        <div className="min-w-[140px] flex-1">
          <Track value={progress} color="bg-amber-500" />
          <div className="mt-1 hidden justify-between font-mono text-[10px] text-slate-600 sm:flex">
            <span>run in progress</span>
            <span>ends T+{(lastAt + END_TAIL_S).toFixed(0)}s</span>
          </div>
        </div>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 border-rose-500/40 bg-rose-500/10 text-xs text-rose-300 hover:bg-rose-500/20"
            >
              <X className="h-3.5 w-3.5" /> Abort run
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent className="border-slate-800 bg-slate-900">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-slate-100">Abort this training run?</AlertDialogTitle>
              <AlertDialogDescription className="text-slate-400">
                The run will be discarded — no run log is submitted and no score is recorded.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800">
                Keep running
              </AlertDialogCancel>
              <AlertDialogAction className="bg-rose-500 text-white hover:bg-rose-400" onClick={onExit}>
                Abort run
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>

      {/* ── canvas + event feed ── */}
      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div
          className={cn(
            "relative overflow-hidden rounded-xl border bg-slate-950 transition-shadow duration-300",
            resolving ? "border-sky-500/50 shadow-[0_0_28px_rgba(14,165,233,0.14)]" : "border-slate-800"
          )}
        >
          <svg
            viewBox="-20 -30 1640 1060"
            className="block h-[520px] w-full select-none"
            role="img"
            aria-label={`Training P&ID ${scenario.pid?.drawingNumber ?? ""}`}
          >
            <defs>
              <pattern id="pidiam-train-grid" width="100" height="100" patternUnits="userSpaceOnUse">
                <circle cx="50" cy="50" r="0.8" fill="#1e293b" />
              </pattern>
            </defs>
            <rect x={-20} y={-30} width={1640} height={1060} fill="#020617" />
            <rect x={0} y={0} width={1600} height={1000} fill="url(#pidiam-train-grid)" opacity={0.55} />
            <rect x={8} y={8} width={1584} height={984} fill="none" stroke="#1e293b" strokeWidth={2} rx={6} />

            {renderedConnections.map((conn) => (
              <FlowConnection
                key={conn.id}
                conn={conn}
                playing={quiz === null}
                speedMult={1}
                showFlowLabels
              />
            ))}

            {mergedComponents.map((comp) => (
              <PidSymbol
                key={comp.id}
                comp={comp}
                interactive
                playing={quiz === null}
                speedMult={1}
                showTags
                onClick={handleSymbolClick}
              />
            ))}

            {/* title block */}
            <g>
              <rect x={1160} y={912} width={428} height={72} fill="#0f172a" stroke="#334155" strokeWidth={1} />
              <text x={1170} y={934} fontSize={13} fontFamily="var(--font-geist-mono), monospace" fill="#e2e8f0">
                {scenario.name}
              </text>
              <text x={1170} y={952} fontSize={10} fontFamily="var(--font-geist-mono), monospace" fill="#64748b">
                DWG {scenario.pid?.drawingNumber ?? "—"} — TRAINING RUN
              </text>
              <text x={1170} y={972} fontSize={9} fontFamily="var(--font-geist-mono), monospace" fill="#475569">
                PIDIAM scenario runner · T+{clock.toFixed(1)}s · {firedCount}/{sortedEvents.length} events
              </text>
            </g>
          </svg>

          {/* alarm banner */}
          {activeAlarm && (
            <div
              role="alert"
              className="pidiam-alarm-flash absolute left-1/2 top-3 z-10 w-[min(92%,560px)] -translate-x-1/2 rounded-lg border-2 border-rose-500 bg-rose-950/95 px-4 py-3 shadow-lg shadow-rose-950/60"
            >
              <div className="flex items-start gap-3">
                <Bell className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold uppercase tracking-wide text-rose-300">{activeAlarm.title}</div>
                  {activeAlarm.message && (
                    <div className="mt-0.5 text-xs leading-snug text-rose-200/80">{activeAlarm.message}</div>
                  )}
                </div>
                <Button
                  size="sm"
                  className="h-8 shrink-0 bg-rose-500 font-mono text-xs text-white hover:bg-rose-400"
                  onClick={ackAlarm}
                >
                  ACK
                </Button>
              </div>
            </div>
          )}

          {/* early-run interaction hint */}
          {!activeAlarm && clock < 6 && (
            <div className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full border border-slate-700 bg-slate-950/90 px-3.5 py-1.5 text-[11px] text-slate-400 backdrop-blur">
              Click pumps to toggle · click valves to set position
            </div>
          )}
        </div>

        {/* event feed */}
        <div className="flex h-[522px] flex-col rounded-xl border border-slate-800 bg-slate-900/70">
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <Activity className="h-3.5 w-3.5 text-amber-400" /> Event feed
            </div>
            <span className="font-mono text-[10px] tabular-nums text-slate-500">
              {firedCount}/{sortedEvents.length}
            </span>
          </div>
          <ScrollArea className="flex-1">
            <div className="space-y-2 p-3">
              {sortedEvents.map((ev, i) => {
                const fired = firedIds.has(ev.id);
                const meta = EVENT_META[ev.type] ?? EVENT_META.Info;
                const Icon = meta.icon;
                const showDivider =
                  i > 0 && !fired && firedIds.has(sortedEvents[i - 1].id);
                const alarming = fired && ev.type === "Alarm" && activeAlarm?.id === ev.id;
                return (
                  <div key={ev.id}>
                    {showDivider && (
                      <div className="flex items-center gap-2 py-1.5">
                        <div className="h-px flex-1 bg-slate-800" />
                        <span className="font-mono text-[9px] uppercase tracking-widest text-slate-600">upcoming</span>
                        <div className="h-px flex-1 bg-slate-800" />
                      </div>
                    )}
                    {fired ? (
                      <div
                        className={cn(
                          "rounded-lg border bg-slate-950/60 p-2.5",
                          alarming ? "border-rose-500/50" : "border-slate-800"
                        )}
                      >
                        <div className="flex items-start gap-2">
                          <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", meta.color, alarming && "animate-pulse")} />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-slate-200">{ev.title}</div>
                            {ev.message && (
                              <div className="mt-0.5 text-[11px] leading-relaxed text-slate-500">{ev.message}</div>
                            )}
                          </div>
                          <span className="shrink-0 font-mono text-[10px] tabular-nums text-slate-600">
                            T+{ev.at.toFixed(0)}s
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 rounded-lg border border-slate-800/50 bg-slate-900/30 p-2.5 opacity-60">
                        <Lock className="h-3.5 w-3.5 shrink-0 text-slate-600" />
                        <div className="min-w-0 flex-1 truncate text-[11px] text-slate-500">{ev.title}</div>
                        <span className="shrink-0 font-mono text-[10px] tabular-nums text-slate-600">
                          at {ev.at.toFixed(0)}s
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
              {sortedEvents.length === 0 && (
                <div className="py-8 text-center text-xs text-slate-500">No scripted events.</div>
              )}
            </div>
          </ScrollArea>
        </div>
      </div>

      {/* flow impact — per-segment ΔQ vs baseline (trainee/scripted changes) */}
      <FlowImpactPanel deltas={segDeltas} resolving={resolving} />

      {/* interaction legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-2.5 text-[11px] text-slate-500">
        <span className="flex items-center gap-1.5">
          <Cog className="h-3.5 w-3.5 text-amber-400" /> pumps — click to start/stop
        </span>
        <span className="flex items-center gap-1.5">
          <Settings2 className="h-3.5 w-3.5 text-emerald-400" /> valves — click to set position
        </span>
        <span className="flex items-center gap-1.5">
          <Bell className="h-3.5 w-3.5 text-rose-400" /> alarms — ACK within 15 s for full credit
        </span>
        <span className="flex items-center gap-1.5">
          <HelpCircle className="h-3.5 w-3.5 text-violet-400" /> quizzes pause the run
        </span>
      </div>

      {/* quiz modal */}
      {quiz && quiz.quiz ? (
        <QuizDialog event={quiz} pick={quizPick} onAnswer={answerQuiz} onResume={resumeFromQuiz} />
      ) : null}

      {/* valve dialog */}
      <Dialog open={valveDialog !== null} onOpenChange={(o) => !o && setValveDialog(null)}>
        <DialogContent className="max-w-sm border-slate-800 bg-slate-900">
          <DialogHeader>
            <DialogTitle className="font-mono text-slate-100">
              {valveDialog?.tag ?? "Valve"} — set position
            </DialogTitle>
            <DialogDescription className="text-slate-400">
              Move the slider and apply — the valve position is recorded in your run log.
            </DialogDescription>
          </DialogHeader>
          {valveDialog && (
            <div className="space-y-4">
              <div className="flex items-baseline justify-between">
                <span className="text-xs text-slate-400">Position</span>
                <span className="font-mono text-2xl font-semibold tabular-nums text-amber-400">{valvePct}%</span>
              </div>
              <Slider
                value={[valvePct]}
                min={0}
                max={100}
                step={5}
                onValueChange={(v) => setValvePct(v[0])}
                aria-label="Valve position"
              />
              <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-slate-600">
                <span>closed</span>
                <span>partial</span>
                <span>open</span>
              </div>
              <div className="flex justify-center">
                <span
                  className={cn(
                    "rounded-md border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider",
                    valvePct === 0
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                      : valvePct >= 100
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                        : "border-amber-500/40 bg-amber-500/10 text-amber-300"
                  )}
                >
                  {valvePct === 0 ? "closed" : valvePct >= 100 ? "open" : "partial"}
                </span>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  className="flex-1 border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
                  onClick={() => setValveDialog(null)}
                >
                  Cancel
                </Button>
                <Button className="flex-1 bg-amber-500 text-slate-950 hover:bg-amber-400" onClick={applyValve}>
                  Apply
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── Flow impact panel (per-segment ΔQ vs baseline) ─────────────────────────

interface SegDelta {
  id: string;
  from: string;
  to: string;
  spec: string;
  oldQ: number;
  newQ: number;
}

function FlowImpactPanel({ deltas, resolving }: { deltas: SegDelta[]; resolving: boolean }) {
  if (deltas.length === 0) return null;
  const maxQ = Math.max(...deltas.map((d) => Math.max(Math.abs(d.oldQ), Math.abs(d.newQ))), 1e-6);
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-xl border border-sky-500/30 bg-gradient-to-b from-sky-500/5 to-transparent p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Waves className={cn("h-4 w-4 text-sky-400", resolving && "animate-pulse")} />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
            Flow impact
          </span>
          <span className="font-mono text-[10px] text-slate-500">
            top {deltas.length} segment{deltas.length === 1 ? "" : "s"} by |ΔQ| vs initial conditions
          </span>
        </div>
        <span className="font-mono text-[10px] uppercase tracking-wider text-slate-600">
          re-solves live · not persisted
        </span>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {deltas.map((d) => {
          const dq = d.newQ - d.oldQ;
          const up = dq > 0;
          const significant = Math.abs(dq) > 1e-4;
          return (
            <div
              key={d.id}
              className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 transition-colors hover:border-slate-700"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-[11px] text-slate-300">
                  {d.from} <span className="text-slate-600">→</span> {d.to}
                </span>
                <span
                  className={cn(
                    "shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums",
                    !significant
                      ? "border-slate-700 bg-slate-900 text-slate-400"
                      : up
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                        : "border-rose-500/40 bg-rose-500/10 text-rose-300"
                  )}
                >
                  {up ? "▲" : "▼"} {(Math.abs(dq) * 3600).toFixed(1)} m³/h
                </span>
              </div>
              <div className="mt-1.5 flex items-center gap-2 font-mono text-[10px] tabular-nums text-slate-500">
                <span className="w-16 shrink-0 text-right">{(Math.abs(d.oldQ) * 3600).toFixed(1)}</span>
                <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-slate-900">
                  {/* baseline bar */}
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-slate-600/60"
                    style={{ width: `${(Math.abs(d.oldQ) / maxQ) * 100}%` }}
                  />
                  {/* new bar overlay */}
                  <div
                    className={cn(
                      "absolute inset-y-0 left-0 rounded-full",
                      !significant ? "bg-slate-500" : up ? "bg-emerald-400" : "bg-rose-400"
                    )}
                    style={{
                      width: `${(Math.abs(d.newQ) / maxQ) * 100}%`,
                      transition: "width 300ms ease-out",
                    }}
                  />
                </div>
                <span className="w-16 shrink-0 text-slate-300">{(Math.abs(d.newQ) * 3600).toFixed(1)}</span>
              </div>
              <div className="mt-1 font-mono text-[9px] uppercase tracking-wider text-slate-600">
                {d.spec} · m³/h
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Quiz modal ──────────────────────────────────────────────────────────────

function QuizDialog({
  event,
  pick,
  onAnswer,
  onResume,
}: {
  event: ScenarioEvent;
  pick: { selectedIndex: number; correct: boolean } | null;
  onAnswer: (i: number) => void;
  onResume: () => void;
}) {
  const q = event.quiz;
  if (!q) return null;
  const { question, options, correctIndex, explanation } = q;

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && pick) onResume();
      }}
    >
      <DialogContent className="max-w-lg border-slate-800 bg-slate-900" showCloseButton={false}>
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-violet-500/40 bg-violet-500/10">
              <HelpCircle className="h-4 w-4 text-violet-400" />
            </span>
            <DialogTitle className="text-slate-100">{event.title}</DialogTitle>
          </div>
          <DialogDescription className="text-slate-400">
            Knowledge check — the run is paused until you answer.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <p className="text-sm font-medium leading-relaxed text-slate-200">{question}</p>
          <div className="space-y-2">
            {options.map((opt, i) => {
              const isCorrect = i === correctIndex;
              const isPicked = pick?.selectedIndex === i;
              const state = !pick
                ? "border-slate-700 bg-slate-950/60 text-slate-300 hover:border-amber-500/50 hover:bg-slate-800"
                : isCorrect
                  ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-200"
                  : isPicked
                    ? "border-rose-500/60 bg-rose-500/10 text-rose-200"
                    : "border-slate-800 bg-slate-950/40 text-slate-500";
              return (
                <button
                  key={i}
                  type="button"
                  disabled={pick !== null}
                  onClick={() => onAnswer(i)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-xs transition-colors",
                    state
                  )}
                >
                  <span className="font-mono text-[10px] text-slate-500">{String.fromCharCode(65 + i)}</span>
                  <span className="flex-1 leading-relaxed">{opt}</span>
                  {pick && isCorrect && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />}
                  {pick && isPicked && !isCorrect && <XCircle className="h-4 w-4 shrink-0 text-rose-400" />}
                </button>
              );
            })}
          </div>

          {pick && (
            <div className="space-y-3">
              <div
                className={cn(
                  "rounded-lg border p-3",
                  pick.correct ? "border-emerald-500/40 bg-emerald-500/5" : "border-rose-500/40 bg-rose-500/5"
                )}
              >
                <div
                  className={cn(
                    "flex items-center gap-2 text-xs font-semibold",
                    pick.correct ? "text-emerald-300" : "text-rose-300"
                  )}
                >
                  {pick.correct ? (
                    <CheckCircle2 className="h-4 w-4" />
                  ) : (
                    <XCircle className="h-4 w-4" />
                  )}
                  {pick.correct ? "Correct" : "Incorrect"}
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">{explanation}</p>
              </div>
              <Button
                className="w-full gap-2 bg-amber-500 text-slate-950 hover:bg-amber-400"
                onClick={onResume}
              >
                Continue run <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── Result screen ───────────────────────────────────────────────────────────

function ResultPanel({
  scenario,
  isPending,
  isError,
  error,
  payload,
  finalClock,
  onExit,
  onRestart,
}: {
  scenario: ScenarioSummary;
  isPending: boolean;
  isError: boolean;
  error: string | null;
  payload: { runId: string; score: number; result: ScoreResultJson } | null;
  finalClock: number;
  onExit: () => void;
  onRestart: () => void;
}) {
  if (isPending) {
    return (
      <div className="space-y-6">
        <SectionHeader title="Run complete" description={scenario.name} />
        <div className="flex min-h-[320px] flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-900/70 text-slate-400">
          <Hourglass className="mb-3 h-8 w-8 animate-pulse text-amber-400" />
          <div className="text-sm font-medium text-slate-300">Scoring your run…</div>
          <div className="mt-1 text-xs text-slate-500">
            Quiz answers, alarm responses and final states are being evaluated.
          </div>
        </div>
      </div>
    );
  }

  if (isError || !payload) {
    return (
      <div className="space-y-6">
        <SectionHeader title="Run complete" description={scenario.name} />
        <EmptyState
          title="Run could not be scored"
          description={error ?? "The run log could not be submitted to the scoring engine."}
          action={
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="gap-2 border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
                onClick={onRestart}
              >
                <RotateCcw className="h-4 w-4" /> Run again
              </Button>
              <Button
                variant="outline"
                className="gap-2 border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
                onClick={onExit}
              >
                <X className="h-4 w-4" /> Back to library
              </Button>
            </div>
          }
        />
      </div>
    );
  }

  const score = payload.result.total;
  const scoreColor = score >= 80 ? "text-emerald-400" : score >= 60 ? "text-amber-400" : "text-rose-400";
  const bd = payload.result.breakdown;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Run complete"
        description={`${scenario.name} — session ${formatDurationSec(finalClock)}`}
        right={
          <>
            <Button variant="outline" className="gap-2 border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800" onClick={onExit}>
              <ListOrdered className="h-4 w-4" /> Back to library
            </Button>
            <Button className="gap-2 bg-amber-500 text-slate-950 hover:bg-amber-400" onClick={onRestart}>
              <RotateCcw className="h-4 w-4" /> Run again
            </Button>
          </>
        }
      />

      {/* score hero */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="flex flex-col items-center gap-1 py-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Overall score</div>
          <div className={cn("font-mono text-6xl font-bold tabular-nums", scoreColor)}>{score}</div>
          <div className="text-xs text-slate-500">
            out of 100 · session {formatDurationSec(finalClock)} · run{" "}
            <span className="font-mono">{payload.runId.slice(0, 8)}</span>
          </div>
          <Track
            value={score}
            className="mt-4 w-full max-w-sm"
            color={score >= 80 ? "bg-emerald-500" : score >= 60 ? "bg-amber-500" : "bg-rose-500"}
          />
        </div>
      </div>

      {/* breakdown */}
      <div className="grid gap-4 md:grid-cols-3">
        <BreakdownCard
          title="Quizzes"
          icon={<HelpCircle className="h-3.5 w-3.5 text-violet-400" />}
          earned={bd.quizzes.earned}
          possible={bd.quizzes.possible}
          barColor="bg-violet-500"
          detail={bd.quizzes.detail}
          weight="60 pts"
        />
        <BreakdownCard
          title="Alarm response"
          icon={<Bell className="h-3.5 w-3.5 text-rose-400" />}
          earned={bd.alarms.earned}
          possible={bd.alarms.possible}
          barColor="bg-rose-500"
          detail={bd.alarms.detail}
          weight="25 pts"
        />
        <BreakdownCard
          title="Final states"
          icon={<Target className="h-3.5 w-3.5 text-emerald-400" />}
          earned={bd.finalStates.earned}
          possible={bd.finalStates.possible}
          barColor="bg-emerald-500"
          detail={bd.finalStates.detail}
          weight="15 pts"
        />
      </div>

      {/* coach feedback */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Coach feedback</div>
        <ul className="mt-3 space-y-2">
          {payload.result.feedback.map((f, i) => (
            <li key={i} className="flex gap-2.5 text-xs leading-relaxed text-slate-300">
              <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              {f}
            </li>
          ))}
          {payload.result.feedback.length === 0 && (
            <li className="text-xs text-slate-500">No feedback recorded for this run.</li>
          )}
        </ul>
      </div>
    </div>
  );
}

function BreakdownCard({
  title,
  icon,
  earned,
  possible,
  barColor,
  detail,
  weight,
}: {
  title: string;
  icon: React.ReactNode;
  earned: number;
  possible: number;
  barColor: string;
  detail: string[];
  weight: string;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          {icon} {title}
        </div>
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-[10px] text-slate-600">{weight}</span>
          <span className="font-mono text-xs tabular-nums text-slate-200">
            {String(earned)}/{possible}
          </span>
        </div>
      </div>
      <Track value={possible > 0 ? (earned / possible) * 100 : 0} className="mt-3" color={barColor} />
      <div className="mt-3 max-h-40 space-y-1.5 overflow-y-auto pidiam-scroll pr-1">
        {detail.length === 0 && <div className="text-[11px] text-slate-600">— no detail recorded —</div>}
        {detail.map((l, i) => (
          <div key={i} className={cn("font-mono text-[11px] leading-relaxed", detailLineClass(l))}>
            {l}
          </div>
        ))}
      </div>
    </div>
  );
}
