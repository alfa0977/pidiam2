"use client";

/**
 * TraineeRunner — the interactive scenario drill: live hydraulic re-solve on
 * every equipment toggle, timeline events, alarm acknowledgement latency
 * scoring, quiz dialogs and a final score breakdown (quiz 60% + alarms 40%).
 */

import * as React from "react";
import { toast } from "sonner";
import {
  ArrowLeft,
  Check,
  Award,
  Flag,
  Info,
  Siren,
  SlidersHorizontal,
  Timer,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PidCanvas, applyFlowsToConnections } from "@/components/pidiam/pid-canvas";
import { Skeleton } from "@/components/pidiam/skeleton";
import type {
  FlowSolution,
  QuizQuestion,
  ScenarioDoc,
  TimelineEvent,
} from "@/lib/pidiam/types";
import type { StateOverrides } from "@/lib/api-client";
import { cn, formatNumber } from "@/lib/utils";
import { useAnimation, useRecordRun, useWhatIf } from "@/hooks/use-pidiam";

interface AlarmEntry {
  event: TimelineEvent;
  firedAt: number;
  ackAt: number | null;
}

interface ActionLog {
  t: number;
  type: string;
  detail: string;
}

interface EquipmentState {
  hv101: boolean;
  hv101Pct: number;
  p101a: boolean;
  p101b: boolean;
  fv201Pct: number;
}

function initialEquipment(overrides: StateOverrides): EquipmentState {
  const hv = overrides["HV-101"];
  const pa = overrides["P-101A"];
  const pb = overrides["P-101B"];
  const fv = overrides["FV-201"];
  const num = (v: unknown, d: number): number =>
    typeof v === "number" && Number.isFinite(v) ? v : d;
  return {
    hv101: hv?.state !== "closed",
    hv101Pct: typeof hv?.percentage === "number" ? hv.percentage : 100,
    p101a: pa?.status !== "stopped",
    p101b: pb?.status === "running",
    fv201Pct: typeof fv?.percentage === "number" ? fv.percentage : 50,
  };
}

function equipmentOverrides(eq: EquipmentState): StateOverrides {
  return {
    "HV-101": { state: eq.hv101 ? "open" : "closed", percentage: eq.hv101Pct },
    "P-101A": { status: eq.p101a ? "running" : "stopped" },
    "P-101B": { status: eq.p101b ? "running" : "stopped" },
    "FV-201": {
      state: eq.fv201Pct >= 99 ? "open" : eq.fv201Pct <= 1 ? "closed" : "partial",
      percentage: eq.fv201Pct,
    },
  };
}

function resolveQuiz(
  ev: TimelineEvent,
  scenario: ScenarioDoc,
): QuizQuestion | null {
  const p = ev.payload ?? {};
  const quizId =
    typeof p.quiz_id === "string"
      ? p.quiz_id
      : typeof p.quizId === "string"
        ? p.quizId
        : null;
  if (quizId) {
    const q = scenario.quizzes.find((z) => z.id === quizId);
    if (q) return q;
  }
  if (p.quiz && typeof p.quiz === "object") {
    const qz = p.quiz as Partial<QuizQuestion>;
    if (
      typeof qz.prompt === "string" &&
      Array.isArray(qz.options) &&
      typeof qz.correct_index === "number" &&
      typeof qz.explanation === "string"
    ) {
      return qz as QuizQuestion;
    }
  }
  const quizEvents = scenario.events.filter((e) => e.type === "Quiz");
  const idx = quizEvents.findIndex((e) => e.id === ev.id);
  if (idx >= 0 && idx < scenario.quizzes.length) return scenario.quizzes[idx];
  return null;
}

export function TraineeRunner({
  scenario,
  onExit,
}: {
  scenario: ScenarioDoc;
  onExit: () => void;
}) {
  const pidId = scenario.pidId;
  const initialOverrides = (scenario.initialStates ?? {}) as StateOverrides;
  const animQ = useAnimation(pidId, initialOverrides);
  const whatIf = useWhatIf();
  const recordRun = useRecordRun();

  const [equipment, setEquipment] = React.useState<EquipmentState>(() =>
    initialEquipment(initialOverrides),
  );
  const [elapsed, setElapsed] = React.useState(0);
  const [running, setRunning] = React.useState(true);
  const [finished, setFinished] = React.useState(false);
  const [alarmEntries, setAlarmEntries] = React.useState<AlarmEntry[]>([]);
  const [answered, setAnswered] = React.useState<
    Map<string, { correct: boolean }>
  >(() => new Map());
  const [openQuizEvent, setOpenQuizEvent] = React.useState<TimelineEvent | null>(
    null,
  );
  const [quizChoice, setQuizChoice] = React.useState<number | null>(null);
  const [quizResult, setQuizResult] = React.useState<{
    correct: boolean;
    explanation: string;
  } | null>(null);
  const [traineeName, setTraineeName] = React.useState("Trainee");
  const [saved, setSaved] = React.useState(false);
  const actionLog = React.useRef<ActionLog[]>([]);
  const shownWarnings = React.useRef<Set<string>>(new Set());
  const whatIfMutate = whatIf.mutate;
  const whatIfRef = React.useRef(whatIfMutate);
  React.useEffect(() => {
    whatIfRef.current = whatIfMutate;
  }, [whatIfMutate]);

  const anim = animQ.data;
  const events = scenario.events;
  const duration =
    anim?.timeline.duration_s ??
    Math.max(30, ...events.map((e) => e.at_s + 5), 30);

  const quizEvents = React.useMemo(
    () => events.filter((e) => e.type === "Quiz"),
    [events],
  );
  const alarmEvents = React.useMemo(
    () => events.filter((e) => e.type === "Alarm"),
    [events],
  );

  // clock (250ms)
  React.useEffect(() => {
    if (!running || finished) return;
    const iv = window.setInterval(() => {
      setElapsed((e) => Math.min(e + 0.25, duration));
    }, 250);
    return () => window.clearInterval(iv);
  }, [running, finished, duration]);

  React.useEffect(() => {
    if (elapsed >= duration && !finished) {
      setFinished(true);
      setRunning(false);
    }
  }, [elapsed, duration, finished]);

  // initial live solve
  React.useEffect(() => {
    if (!pidId) return;
    whatIfRef.current({ id: pidId, overrides: initialOverrides });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pidId]);

  // debounce re-solve on equipment change (250ms)
  const eqKey = React.useMemo(
    () => JSON.stringify(equipmentOverrides(equipment)),
    [equipment],
  );
  React.useEffect(() => {
    if (!pidId || finished) return;
    const overrides = equipmentOverrides(equipment);
    const t = window.setTimeout(() => {
      whatIfRef.current({ id: pidId, overrides });
    }, 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eqKey, pidId, finished]);

  // register fired alarms
  React.useEffect(() => {
    setAlarmEntries((prev) => {
      const known = new Set(prev.map((a) => a.event.id));
      const added = alarmEvents
        .filter((e) => e.at_s <= elapsed && !known.has(e.id))
        .map((e) => ({ event: e, firedAt: Date.now(), ackAt: null }));
      return added.length > 0 ? [...prev, ...added] : prev;
    });
  }, [elapsed, alarmEvents]);

  // open quiz dialogs as they fire
  React.useEffect(() => {
    if (openQuizEvent || finished) return;
    const next = quizEvents.find(
      (e) =>
        e.at_s <= elapsed &&
        !answered.has(e.id) &&
        resolveQuiz(e, scenario) !== null,
    );
    if (next) {
      setOpenQuizEvent(next);
      setQuizChoice(null);
      setQuizResult(null);
    }
  }, [elapsed, openQuizEvent, answered, quizEvents, scenario, finished]);

  // toast new warnings from the live solver
  React.useEffect(() => {
    const warnings = whatIf.data?.warnings ?? [];
    for (const w of warnings) {
      if (!shownWarnings.current.has(w)) {
        shownWarnings.current.add(w);
        toast.warning("Hydraulic warning", { description: w });
      }
    }
  }, [whatIf.data]);

  function logAction(type: string, detail: string): void {
    actionLog.current.push({ t: Math.round(elapsed * 10) / 10, type, detail });
  }

  function toggleEquipment(key: keyof EquipmentState, value: boolean | number): void {
    setEquipment((eq) => {
      const next = { ...eq, [key]: value } as EquipmentState;
      logAction(
        "EquipmentOverride",
        `${key} → ${typeof value === "boolean" ? (value ? "on" : "off") : `${value}%`}`,
      );
      return next;
    });
  }

  function acknowledge(entry: AlarmEntry): void {
    const ackAt = Date.now();
    const latency = (ackAt - entry.firedAt) / 1000;
    setAlarmEntries((prev) =>
      prev.map((a) => (a.event.id === entry.event.id ? { ...a, ackAt } : a)),
    );
    logAction(
      "AlarmAck",
      `${entry.event.targetTag ?? entry.event.id} in ${latency.toFixed(1)}s`,
    );
    if (latency < 3) {
      toast.success(`Alarm acknowledged in ${latency.toFixed(1)}s — full credit`);
    } else {
      toast.error(
        `Acknowledged after ${latency.toFixed(1)}s — response window missed (0 credit)`,
      );
    }
  }

  function submitQuiz(): void {
    if (!openQuizEvent || quizChoice === null) return;
    const quiz = resolveQuiz(openQuizEvent, scenario);
    if (!quiz) {
      setOpenQuizEvent(null);
      return;
    }
    const correct = quizChoice === quiz.correct_index;
    setAnswered((prev) => new Map(prev).set(openQuizEvent.id, { correct }));
    setQuizResult({ correct, explanation: quiz.explanation });
    logAction(
      "Quiz",
      `${quiz.prompt.slice(0, 40)}… → ${correct ? "correct" : "incorrect"}`,
    );
  }

  function closeQuiz(): void {
    setOpenQuizEvent(null);
    setQuizChoice(null);
    setQuizResult(null);
  }

  function finishDrill(): void {
    setFinished(true);
    setRunning(false);
    logAction("DrillFinished", `t=${elapsed.toFixed(1)}s`);
  }

  // ── scoring ──
  const scoring = React.useMemo(() => {
    const relevantQuizzes = quizEvents
      .map((e) => resolveQuiz(e, scenario))
      .filter((q): q is QuizQuestion => q !== null);
    const answeredCorrect = quizEvents.filter((e) => answered.get(e.id)?.correct);
    const totalWeight =
      relevantQuizzes.length > 0
        ? relevantQuizzes.reduce((a, q) => a + q.weight, 0)
        : 0;
    const earnedWeight = relevantQuizzes.reduce((a, q) => {
      const ev = quizEvents.find((e) => resolveQuiz(e, scenario)?.id === q.id);
      return ev && answered.get(ev.id)?.correct ? a + q.weight : a;
    }, 0);
    const quizScore =
      relevantQuizzes.length === 0
        ? null
        : totalWeight > 0
          ? (earnedWeight / totalWeight) * 100
          : 0;
    const alarmScore =
      alarmEvents.length === 0
        ? null
        : (alarmEntries.filter(
            (a) => a.ackAt !== null && a.ackAt - a.firedAt < 3000,
          ).length /
            alarmEvents.length) *
          100;
    const final =
      quizScore !== null && alarmScore !== null
        ? 0.6 * quizScore + 0.4 * alarmScore
        : quizScore !== null
          ? quizScore
          : alarmScore !== null
            ? alarmScore
            : 100;
    return {
      quizScore,
      alarmScore,
      final,
      answeredCount: answered.size,
      quizCount: quizEvents.length,
      ackCount: alarmEntries.filter((a) => a.ackAt !== null).length,
      alarmCount: alarmEvents.length,
    };
  }, [quizEvents, scenario, answered, alarmEntries, alarmEvents]);

  const liveSolution: FlowSolution | null | undefined = whatIf.data;
  const liveConnections = React.useMemo(
    () =>
      anim
        ? applyFlowsToConnections(anim.connections, liveSolution ?? null)
        : [],
    [anim, liveSolution],
  );

  const canvasOptions = React.useMemo(
    () => ({
      showLabels: true,
      flowAnimation: true,
      interactive: true,
      speedMultiplier: 1,
      paused: false,
    }),
    [],
  );

  function saveRun(): void {
    if (!pidId || saved) return;
    recordRun.mutate(
      {
        scenarioId: scenario.id,
        traineeName: traineeName.trim() || "Trainee",
        score: Math.round(scoring.final),
        userActions: actionLog.current,
        results: {
          quizScore: scoring.quizScore,
          alarmScore: scoring.alarmScore,
          answeredCount: scoring.answeredCount,
          quizCount: scoring.quizCount,
          ackCount: scoring.ackCount,
          alarmCount: scoring.alarmCount,
        },
      },
      { onSuccess: () => setSaved(true) },
    );
  }

  const firedInfo = events
    .filter(
      (e) =>
        e.at_s <= elapsed &&
        (e.type === "Info" ||
          e.type === "ValveAction" ||
          e.type === "PumpAction" ||
          e.type === "ControllerAction"),
    )
    .sort((a, b) => b.at_s - a.at_s)
    .slice(0, 30);

  const openQuiz = openQuizEvent ? resolveQuiz(openQuizEvent, scenario) : null;

  return (
    <div className="space-y-4">
      {/* top bar */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-4 p-4">
          <Button variant="ghost" size="sm" onClick={onExit} aria-label="Exit drill">
            <ArrowLeft /> Exit
          </Button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{scenario.name}</p>
            <p className="text-xs text-muted-foreground">
              live drill · t = {elapsed.toFixed(1)}s / {duration}s
            </p>
          </div>
          <div className="flex items-center gap-1.5 font-mono text-lg font-semibold text-primary tabular-nums">
            <Timer className="h-4 w-4" aria-hidden />
            {Math.floor(elapsed / 60)}:{String(Math.floor(elapsed % 60)).padStart(2, "0")}
          </div>
          <div className="w-40">
            <Progress value={Math.min(100, (elapsed / duration) * 100)} aria-label="Drill progress" />
            <p className="mt-1 text-[10px] text-muted-foreground">
              score so far: {formatNumber(scoring.final, 0)}
            </p>
          </div>
          {!finished ? (
            <Button size="sm" variant="outline" onClick={finishDrill}>
              <Flag /> Finish
            </Button>
          ) : null}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          {/* live hydraulics */}
          <Card className="border-primary/30">
            <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-2 p-4">
              <div className="flex items-center gap-2 text-sm font-medium text-primary">
                <Zap className="h-4 w-4" aria-hidden />
                Live hydraulics
              </div>
              <Stat label="Total flow" value={
                whatIf.isPending && !liveSolution
                  ? "…"
                  : liveSolution
                    ? `${formatNumber(liveSolution.total_flow_m3s ?? null, 3)} m³/s`
                    : "solving…"
              } />
              <Stat
                label="Solver"
                value={
                  liveSolution ? (
                    <Badge
                      variant={liveSolution.converged ? "emerald" : "rose"}
                      className="ml-1"
                    >
                      {liveSolution.converged ? "converged" : "diverged"}
                    </Badge>
                  ) : (
                    "—"
                  )
                }
              />
              <Stat
                label="Warnings"
                value={
                  <span
                    className={cn(
                      (liveSolution?.warnings.length ?? 0) > 0 && "text-amber-400",
                    )}
                  >
                    {liveSolution?.warnings.length ?? 0}
                  </span>
                }
              />
              {whatIf.isError ? (
                <span className="text-xs text-rose-400">
                  solver error: {(whatIf.error as Error).message}
                </span>
              ) : null}
            </CardContent>
          </Card>

          {/* canvas */}
          <Card className="overflow-hidden">
            <CardContent className="p-2">
              {animQ.isLoading ? (
                <Skeleton className="h-[560px] w-full" />
              ) : animQ.isError ? (
                <div className="p-4 text-sm text-muted-foreground">
                  Animation unavailable: {(animQ.error as Error).message}
                </div>
              ) : !anim || anim.components.length === 0 ? (
                <div className="p-4 text-sm text-muted-foreground">
                  No animation data for this scenario&apos;s drawing.
                </div>
              ) : (
                <PidCanvas
                  components={anim.components}
                  connections={liveConnections}
                  options={canvasOptions}
                />
              )}
            </CardContent>
          </Card>

          {/* event timeline feed */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Timeline</CardTitle>
              <CardDescription>
                Events fire at their at_s — alarms must be acknowledged within
                3s for full credit
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 p-4 pt-0">
              {alarmEntries.length === 0 && firedInfo.length === 0 ? (
                <p className="py-2 text-center text-xs text-muted-foreground">
                  No events fired yet
                </p>
              ) : (
                <ul className="flex max-h-44 flex-wrap gap-2 overflow-y-auto">
                  {alarmEntries.map((a) => {
                    const latencyAck =
                      a.ackAt !== null ? (a.ackAt - a.firedAt) / 1000 : null;
                    return (
                      <li
                        key={a.event.id}
                        className={cn(
                          "flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]",
                          a.ackAt === null
                            ? "border-rose-500/40 bg-rose-500/10 text-rose-300 animate-pulse"
                            : latencyAck !== null && latencyAck < 3
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                              : "border-slate-500/30 bg-slate-500/10 text-slate-400",
                        )}
                      >
                        <Siren className="h-3 w-3" aria-hidden />
                        <span className="font-mono">{a.event.at_s.toFixed(1)}s</span>
                        <span className="font-medium">Alarm</span>
                        {a.event.targetTag ? (
                          <span className="font-mono">{a.event.targetTag}</span>
                        ) : null}
                        {a.ackAt === null ? (
                          <Button
                            size="sm"
                            variant="destructive"
                            className="h-6 px-2 text-[10px]"
                            onClick={() => acknowledge(a)}
                          >
                            ACK
                          </Button>
                        ) : (
                          <span className="font-mono">
                            {latencyAck?.toFixed(1)}s
                          </span>
                        )}
                      </li>
                    );
                  })}
                  {firedInfo.map((e) => (
                    <li
                      key={e.id}
                      className={cn(
                        "flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]",
                        e.type === "Info"
                          ? "border-slate-500/30 bg-slate-500/10 text-slate-300"
                          : "border-amber-500/30 bg-amber-500/10 text-amber-300",
                      )}
                    >
                      {e.type === "Info" ? (
                        <Info className="h-3 w-3" aria-hidden />
                      ) : (
                        <SlidersHorizontal className="h-3 w-3" aria-hidden />
                      )}
                      <span className="font-mono">{e.at_s.toFixed(1)}s</span>
                      <span className="font-medium">{e.type}</span>
                      {e.targetTag ? (
                        <span className="font-mono">{e.targetTag}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        {/* right column: equipment + results */}
        <div className="space-y-4 xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto xl:pr-1">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Waves className="h-4 w-4 text-primary" aria-hidden />
                Equipment controls
              </CardTitle>
              <CardDescription>
                Every toggle re-solves the network live
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5 p-4 pt-0">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="eq-hv101" className="text-xs">
                    HV-101 · block valve
                  </Label>
                  <Switch
                    id="eq-hv101"
                    checked={equipment.hv101}
                    onCheckedChange={(v) => toggleEquipment("hv101", v)}
                    aria-label="HV-101 open or closed"
                  />
                </div>
                <div className="flex items-center gap-3">
                  <Slider
                    className="flex-1"
                    min={0}
                    max={100}
                    step={5}
                    value={[equipment.hv101Pct]}
                    onValueChange={(v) =>
                      setEquipment((eq) => ({
                        ...eq,
                        hv101Pct: v[0] ?? eq.hv101Pct,
                      }))
                    }
                    onValueCommit={() =>
                      logAction("EquipmentOverride", `hv101Pct → ${equipment.hv101Pct}%`)
                    }
                    aria-label="HV-101 opening percentage"
                  />
                  <span className="w-10 font-mono text-xs tabular-nums text-muted-foreground">
                    {equipment.hv101Pct}%
                  </span>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <Label htmlFor="eq-p101a" className="text-xs">
                  P-101A · main pump
                </Label>
                <Switch
                  id="eq-p101a"
                  checked={equipment.p101a}
                  onCheckedChange={(v) => toggleEquipment("p101a", v)}
                  aria-label="P-101A run or stop"
                />
              </div>
              <div className="flex items-center justify-between">
                <Label htmlFor="eq-p101b" className="text-xs">
                  P-101B · standby pump
                </Label>
                <Switch
                  id="eq-p101b"
                  checked={equipment.p101b}
                  onCheckedChange={(v) => toggleEquipment("p101b", v)}
                  aria-label="P-101B run or stop"
                />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="eq-fv201" className="text-xs">
                    FV-201 · control valve
                  </Label>
                  <span className="font-mono text-xs tabular-nums text-primary">
                    {equipment.fv201Pct}%
                  </span>
                </div>
                <Slider
                  id="eq-fv201"
                  min={0}
                  max={100}
                  step={5}
                  value={[equipment.fv201Pct]}
                  onValueChange={(v) =>
                    setEquipment((eq) => ({
                      ...eq,
                      fv201Pct: v[0] ?? eq.fv201Pct,
                    }))
                  }
                  onValueCommit={() =>
                    logAction("EquipmentOverride", `fv201 → ${equipment.fv201Pct}%`)
                  }
                  aria-label="FV-201 opening percentage"
                />
              </div>
            </CardContent>
          </Card>

          {/* results */}
          {finished ? (
            <Card className={cn(scoring.final >= 60 ? "border-emerald-500/40" : "border-rose-500/40")}>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Award className="h-4 w-4 text-primary" aria-hidden />
                  Drill results
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 p-4 pt-0">
                <div className="flex items-center justify-between">
                  <Badge
                    variant={scoring.final >= 60 ? "emerald" : "rose"}
                    className="text-sm"
                  >
                    {scoring.final >= 60 ? "PASS" : "FAIL"}
                  </Badge>
                  <p className="text-2xl font-semibold tabular-nums">
                    {formatNumber(scoring.final, 0)}
                    <span className="text-sm text-muted-foreground">/100</span>
                  </p>
                </div>
                <ul className="space-y-1 text-xs text-muted-foreground">
                  <li className="flex justify-between">
                    <span>
                      Quizzes ({scoring.answeredCount}/{scoring.quizCount})
                    </span>
                    <span className="font-mono">
                      {scoring.quizScore !== null
                        ? `${formatNumber(scoring.quizScore, 0)}% · weight 60%`
                        : "—"}
                    </span>
                  </li>
                  <li className="flex justify-between">
                    <span>
                      Alarms ({scoring.ackCount}/{scoring.alarmCount} acked)
                    </span>
                    <span className="font-mono">
                      {scoring.alarmScore !== null
                        ? `${formatNumber(scoring.alarmScore, 0)}% · weight 40%`
                        : "—"}
                    </span>
                  </li>
                </ul>
                <div className="space-y-2">
                  <Label htmlFor="trainee-name" className="text-xs text-muted-foreground">
                    Trainee name
                  </Label>
                  <Input
                    id="trainee-name"
                    value={traineeName}
                    onChange={(e) => setTraineeName(e.target.value)}
                    className="h-8"
                  />
                </div>
                <Button
                  onClick={saveRun}
                  disabled={recordRun.isPending || saved || !pidId}
                  size="sm"
                  className="w-full"
                >
                  {saved ? (
                    <>
                      <Check /> Saved
                    </>
                  ) : (
                    "Save run"
                  )}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={onExit}
                >
                  Back to scenarios
                </Button>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="space-y-2 p-4 text-xs text-muted-foreground">
                <p className="flex items-center gap-1.5 font-medium text-foreground">
                  <Timer className="h-3.5 w-3.5 text-primary" aria-hidden />
                  Running…
                </p>
                <p>
                  Alarms must be acknowledged within 3s. Quizzes open
                  automatically. Score = quiz 60% + alarms 40%.
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* quiz dialog */}
      <Dialog
        open={openQuizEvent !== null && openQuiz !== null && !quizResult}
        onOpenChange={(open) => {
          if (!open) closeQuiz();
        }}
      >
        <DialogContent>
          {openQuiz ? (
            <>
              <DialogHeader>
                <DialogTitle>Quiz checkpoint</DialogTitle>
                <DialogDescription>{openQuiz.prompt}</DialogDescription>
              </DialogHeader>
              <div className="space-y-2" role="radiogroup" aria-label="Quiz options">
                {openQuiz.options.map((opt, i) => (
                  <button
                    key={i}
                    type="button"
                    role="radio"
                    aria-checked={quizChoice === i}
                    onClick={() => setQuizChoice(i)}
                    className={cn(
                      "w-full rounded-md border p-3 text-left text-sm transition-colors",
                      quizChoice === i
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border hover:bg-accent/40",
                    )}
                  >
                    <span className="mr-2 font-mono text-xs text-muted-foreground">
                      {String.fromCharCode(65 + i)}
                    </span>
                    {opt}
                  </button>
                ))}
              </div>
              <DialogFooter>
                <Button
                  onClick={submitQuiz}
                  disabled={quizChoice === null}
                  size="sm"
                >
                  Submit answer
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* quiz feedback dialog */}
      <Dialog
        open={quizResult !== null}
        onOpenChange={(open) => {
          if (!open) closeQuiz();
        }}
      >
        <DialogContent>
          {quizResult ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  {quizResult.correct ? (
                    <Badge variant="emerald">Correct</Badge>
                  ) : (
                    <Badge variant="rose">Incorrect</Badge>
                  )}
                </DialogTitle>
                <DialogDescription>{quizResult.explanation}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button onClick={closeQuiz} size="sm">
                  Continue drill
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-mono text-sm font-medium">{value}</span>
    </div>
  );
}
