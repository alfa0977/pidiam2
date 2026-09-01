"use client";

import * as React from "react";
import { useQueries } from "@tanstack/react-query";
import {
  Award,
  Download,
  GraduationCap,
  ListChecks,
  Play,
  Target,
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
import { Skeleton } from "@/components/pidiam/skeleton";
import { DifficultyBadge } from "@/components/pidiam/difficulty-badge";
import { ViewHeader } from "@/components/pidiam/view-header";
import { EmptyState, type PidiamViewProps } from "@/components/pidiam/view-props";
import type { ScenarioDoc, ScenarioRunDoc } from "@/lib/pidiam/types";
import { api, EP, unwrapList } from "@/lib/api-client";
import { formatNumber, timeAgo } from "@/lib/utils";
import {
  downloadScorm,
  pidKeys,
  useRuns,
  useScenarios,
} from "@/hooks/use-pidiam";
import { TraineeRunner } from "@/components/pidiam/views/trainee-runner";

export function ScenariosView({ params }: PidiamViewProps) {
  const scenariosQ = useScenarios();
  const [runnerScenarioId, setRunnerScenarioId] = React.useState<string | null>(
    null,
  );
  const deepRunId = params.get("run");

  const scenarios = scenariosQ.data ?? [];
  const runnerScenario =
    runnerScenarioId !== null
      ? (scenarios.find((s) => s.id === runnerScenarioId) ?? null)
      : null;

  // deep-link #/scenarios?run=<id> — locate the run across all scenarios
  const runsQueries = useQueries({
    queries: scenarios.map((s) => ({
      queryKey: pidKeys.runs(s.id),
      queryFn: async () =>
        unwrapList<ScenarioRunDoc>(await api<unknown>(EP.runs(s.id)), "runs"),
      enabled: deepRunId !== null && scenarios.length > 0,
      staleTime: 15_000,
    })),
  });
  const deepRun = React.useMemo(() => {
    if (!deepRunId) return null;
    for (let i = 0; i < runsQueries.length; i++) {
      const found = runsQueries[i].data?.find((r) => r.id === deepRunId);
      if (found) return { run: found, scenario: scenarios[i] };
    }
    return null;
  }, [deepRunId, runsQueries, scenarios]);

  if (runnerScenario) {
    return (
      <TraineeRunner
        scenario={runnerScenario}
        onExit={() => setRunnerScenarioId(null)}
      />
    );
  }

  return (
    <div className="space-y-4">
      <ViewHeader
        title="Training scenarios"
        description="Guided drills on the live digital twin — dynamic flow re-solve, alarms to acknowledge, quizzes to answer and SCORM export for your LMS."
      />

      {deepRun ? (
        <Card className="border-primary/30">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Award className="h-4 w-4 text-primary" aria-hidden />
              Run report — {deepRun.run.traineeName}
            </CardTitle>
            <CardDescription>
              {deepRun.scenario?.name ?? "Scenario"} · started{" "}
              {timeAgo(deepRun.run.startedAt)}
              {deepRun.run.completedAt
                ? ` · completed ${timeAgo(deepRun.run.completedAt)}`
                : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex items-center gap-4 p-4 pt-0">
            <p className="text-3xl font-semibold tabular-nums">
              {deepRun.run.score !== null ? formatNumber(deepRun.run.score, 0) : "—"}
              <span className="text-sm text-muted-foreground">/100</span>
            </p>
            {deepRun.run.score !== null ? (
              <Badge variant={deepRun.run.score >= 60 ? "emerald" : "rose"}>
                {deepRun.run.score >= 60 ? "PASS" : "FAIL"}
              </Badge>
            ) : (
              <Badge variant="slate">Unfinished</Badge>
            )}
            {deepRun.scenario ? (
              <Button
                size="sm"
                variant="outline"
                className="ml-auto"
                onClick={() => setRunnerScenarioId(deepRun.scenario.id)}
              >
                <Play /> Re-run drill
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {scenariosQ.isLoading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-52 w-full" />
          ))}
        </div>
      ) : scenariosQ.isError ? (
        <EmptyState
          title="Scenarios unavailable"
          hint={`${(scenariosQ.error as Error).message} — seed training scenarios from the backend to get started.`}
        />
      ) : scenarios.length === 0 ? (
        <EmptyState
          title="No scenarios yet"
          hint="Training scenarios are created from approved drawings — try the flow and animation views, then seed scenarios."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {scenarios.map((s) => (
            <ScenarioCard key={s.id} scenario={s} onRun={() => setRunnerScenarioId(s.id)} />
          ))}
        </div>
      )}
    </div>
  );
}

function ScenarioCard({
  scenario,
  onRun,
}: {
  scenario: ScenarioDoc;
  onRun: () => void;
}) {
  const runsQ = useRuns(scenario.id);

  const runs = runsQ.data ?? [];
  const scored = runs.filter((r) => r.score !== null);
  const avgScore =
    scored.length > 0
      ? scored.reduce((a, r) => a + (r.score ?? 0), 0) / scored.length
      : null;

  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="text-sm">{scenario.name}</CardTitle>
          <DifficultyBadge level={scenario.difficultyLevel} />
        </div>
        <CardDescription className="line-clamp-2">
          {scenario.description ?? "Operational training drill"}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3 p-4 pt-0">
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="slate">
            <ListChecks /> {scenario.events.length} events
          </Badge>
          <Badge variant="slate">{scenario.quizzes.length} quizzes</Badge>
          <Badge variant="slate">{runs.length} runs</Badge>
          {avgScore !== null ? (
            <Badge variant={avgScore >= 60 ? "emerald" : "amber"}>
              <Award /> avg {formatNumber(avgScore, 0)}
            </Badge>
          ) : null}
        </div>

        {scenario.learningObjectives.length > 0 ? (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {scenario.learningObjectives.slice(0, 3).map((o, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <Target
                  className="mt-0.5 h-3 w-3 shrink-0 text-primary"
                  aria-hidden
                />
                {o}
              </li>
            ))}
          </ul>
        ) : null}

        <div className="mt-auto flex gap-2">
          <Button size="sm" onClick={onRun}>
            <Play /> Run drill
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void downloadScorm(scenario)}
          >
            <Download /> SCORM
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
