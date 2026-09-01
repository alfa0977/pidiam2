"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  Activity,
  ArrowRight,
  Award,
  Boxes,
  ChevronRight,
  Crosshair,
  FileUp,
  Film,
  GraduationCap,
  LayoutDashboard,
  RefreshCw,
  Trash2,
  Waves,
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
import { KpiCard } from "@/components/pidiam/kpi-card";
import { StatTable, type StatColumn } from "@/components/pidiam/stat-table";
import { StatusPill } from "@/components/pidiam/status-pill";
import { Skeleton } from "@/components/pidiam/skeleton";
import {
  EmptyState,
  type PidiamViewProps,
  type ViewKey,
} from "@/components/pidiam/view-props";
import { formatNumber, timeAgo } from "@/lib/utils";
import type { PidSummary } from "@/lib/pidiam/types";
import {
  useAnalytics,
  useDeletePid,
  useProcessPid,
  usePids,
  useScenarios,
} from "@/hooks/use-pidiam";

const PIPELINE: { view: ViewKey; label: string; icon: typeof FileUp }[] = [
  { view: "digitize", label: "Upload", icon: FileUp },
  { view: "review", label: "Detect", icon: Crosshair },
  { view: "review", label: "Review", icon: LayoutDashboard },
  { view: "model", label: "DEXPI", icon: Boxes },
  { view: "states", label: "States", icon: Activity },
  { view: "flow", label: "Flow", icon: Waves },
  { view: "animation", label: "Animate", icon: Film },
  { view: "scenarios", label: "Train", icon: GraduationCap },
];

const SHORTCUTS: {
  view: ViewKey;
  label: string;
  desc: string;
  icon: typeof FileUp;
}[] = [
  { view: "digitize", label: "Digitize", desc: "Upload & process", icon: FileUp },
  { view: "review", label: "Review", desc: "Verify detections", icon: Crosshair },
  { view: "model", label: "DEXPI model", desc: "XML + validation", icon: Boxes },
  { view: "states", label: "States", desc: "Infer & override", icon: Activity },
  { view: "flow", label: "Hydraulics", desc: "Solve & what-if", icon: Waves },
  { view: "animation", label: "Animation", desc: "Live playback", icon: Film },
  { view: "scenarios", label: "Training", desc: "Drills & quizzes", icon: GraduationCap },
  { view: "analytics", label: "Analytics", desc: "KPIs & charts", icon: ChevronRight },
];

export function DashboardView({
  navigate,
  setActivePid,
  pidId,
}: PidiamViewProps) {
  const pidsQ = usePids();
  const analyticsQ = useAnalytics();
  const scenariosQ = useScenarios();
  const deletePid = useDeletePid();
  const processPid = useProcessPid();

  const pids = pidsQ.data ?? [];
  const analytics = analyticsQ.data;

  const columns: StatColumn<PidSummary>[] = [
    {
      key: "drawingNumber",
      header: "Drawing",
      render: (p) => (
        <div className="min-w-0">
          <p className="truncate font-mono text-xs font-medium text-foreground">
            {p.drawingNumber}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {p.title ?? "Untitled"} · rev {p.revision}
          </p>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (p) => <StatusPill status={p.status} />,
    },
    {
      key: "quality",
      header: "Quality",
      align: "right",
      render: (p) => (
        <span className="font-mono text-xs tabular-nums">
          {p.qualityScore === null ? "—" : formatNumber(p.qualityScore, 0)}
        </span>
      ),
    },
    {
      key: "components",
      header: "Comps",
      align: "right",
      render: (p) => <span className="tabular-nums">{p.componentCount}</span>,
    },
    {
      key: "updatedAt",
      header: "Updated",
      align: "right",
      render: (p) => (
        <span className="text-xs text-muted-foreground">
          {timeAgo(p.updatedAt)}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (p) => (
        <div className="flex items-center justify-end gap-1">
          {p.status === "uploaded" ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Process ${p.drawingNumber}`}
              onClick={(e) => {
                e.stopPropagation();
                processPid.mutate({ id: p.id });
                navigate("digitize");
              }}
            >
              <RefreshCw className={processPid.isPending ? "animate-spin" : undefined} />
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Set ${p.drawingNumber} active`}
            onClick={(e) => {
              e.stopPropagation();
              setActivePid(p.id);
              toast.success(`Active drawing set to ${p.drawingNumber}`);
            }}
          >
            <Crosshair className={pidId === p.id ? "text-primary" : undefined} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete ${p.drawingNumber}`}
            className="text-rose-400 hover:text-rose-300"
            onClick={(e) => {
              e.stopPropagation();
              deletePid.mutate({ id: p.id });
            }}
          >
            <Trash2 />
          </Button>
        </div>
      ),
    },
  ];

  const byType = analytics?.components.byType ?? [];
  const chart = React.useMemo(() => {
    const sorted = [...byType].sort((a, b) => b.count - a.count).slice(0, 10);
    const max = Math.max(1, ...sorted.map((s) => s.count));
    return { sorted, max };
  }, [byType]);

  const recentRuns = analytics?.learning.recentRuns ?? [];

  return (
    <div className="space-y-6">
      {/* hero */}
      <section
        aria-label="Overview"
        className="pid-grid-texture relative overflow-hidden rounded-lg border bg-card p-6"
      >
        <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-primary/10 blur-3xl" />
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
          <span className="text-primary">P&amp;ID</span> Digitalization &amp;
          Animated Learning
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Digitize engineering drawings into DEXPI models, infer operational
          states, solve live hydraulics and run animated training drills.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-1.5">
          {PIPELINE.map((step, i) => (
            <React.Fragment key={`${step.label}-${i}`}>
              <button
                type="button"
                onClick={() => navigate(step.view)}
                className="flex items-center gap-1.5 rounded-md border border-border bg-background/60 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
              >
                <step.icon className="h-3.5 w-3.5" aria-hidden />
                {step.label}
              </button>
              {i < PIPELINE.length - 1 ? (
                <ArrowRight
                  className="h-3 w-3 text-muted-foreground/60"
                  aria-hidden
                />
              ) : null}
            </React.Fragment>
          ))}
        </div>
      </section>

      {/* KPI row */}
      <section
        aria-label="Key metrics"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <KpiCard
          icon={LayoutDashboard}
          label="Drawings"
          value={analytics ? analytics.digitization.totalPids : pids.length}
          sub={`${analytics?.digitization.uploaded ?? 0} awaiting processing`}
          loading={analyticsQ.isLoading && pidsQ.isLoading}
        />
        <KpiCard
          icon={Award}
          label="Approved"
          value={
            analytics?.digitization.approved ??
            pids.filter((p) => p.status === "approved").length
          }
          sub={
            analytics
              ? `${formatNumber(analytics.digitization.approvalRate, 0)}% approval rate`
              : undefined
          }
          loading={analyticsQ.isLoading}
        />
        <KpiCard
          icon={GraduationCap}
          label="Scenarios"
          value={scenariosQ.data?.length ?? 0}
          sub="Training drills available"
          loading={scenariosQ.isLoading}
        />
        <KpiCard
          icon={Activity}
          label="Avg run score"
          value={analytics ? formatNumber(analytics.learning.avgScore, 0) : "—"}
          sub={
            analytics
              ? `${formatNumber(analytics.learning.passRate, 0)}% pass · ${analytics.learning.totalRuns} runs`
              : "No runs yet"
          }
          loading={analyticsQ.isLoading}
        />
      </section>

      {/* middle 2-col */}
      <section
        aria-label="Drawings and activity"
        className="grid grid-cols-1 gap-4 xl:grid-cols-3"
      >
        <Card className="xl:col-span-2">
          <CardHeader className="pb-3">
            <CardTitle>Drawings</CardTitle>
            <CardDescription>
              {pids.length} drawing{pids.length === 1 ? "" : "s"} in the
              library — click a row to make it active
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0 pb-2">
            {pidsQ.isLoading ? (
              <div className="space-y-2 p-6">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-10 w-full" />
                ))}
              </div>
            ) : pidsQ.isError ? (
              <div className="p-6">
                <EmptyState
                  title="Could not load drawings"
                  hint={`${(pidsQ.error as Error).message} — the backend may still be starting up.`}
                />
              </div>
            ) : pids.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="No drawings yet"
                  hint="Upload your first P&ID to start the digitization pipeline."
                  action={
                    <Button onClick={() => navigate("digitize")} size="sm">
                      <FileUp /> Upload drawing
                    </Button>
                  }
                />
              </div>
            ) : (
              <StatTable
                columns={columns}
                rows={pids}
                rowKey={(p) => p.id}
                maxHeightClass="max-h-[420px]"
                onRowClick={(p) => {
                  setActivePid(p.id);
                  toast.success(`Active drawing set to ${p.drawingNumber}`);
                }}
              />
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Pipeline health</CardTitle>
              <CardDescription>Jump into any stage</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-2 p-4 pt-0">
              {SHORTCUTS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => navigate(s.view)}
                  className="group flex flex-col gap-1 rounded-lg border border-border bg-background/40 p-3 text-left transition-all hover:border-primary/40 hover:bg-accent/40"
                >
                  <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <s.icon className="h-3.5 w-3.5 text-primary" aria-hidden />
                    {s.label}
                  </span>
                  <span className="text-[11px] leading-tight text-muted-foreground">
                    {s.desc}
                  </span>
                </button>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Recent scenario runs</CardTitle>
              <CardDescription>Latest trainee attempts</CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              {analyticsQ.isLoading ? (
                <div className="space-y-2">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <Skeleton key={i} className="h-9 w-full" />
                  ))}
                </div>
              ) : recentRuns.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  No runs recorded yet
                </p>
              ) : (
                <ul className="max-h-56 space-y-1.5 overflow-y-auto">
                  {recentRuns.slice(0, 6).map((run) => (
                    <li
                      key={run.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-background/40 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium">
                          {run.traineeName}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {timeAgo(run.startedAt)}
                        </p>
                      </div>
                      <Badge
                        variant={
                          run.score !== null && run.score >= 60
                            ? "emerald"
                            : "rose"
                        }
                      >
                        {run.score !== null ? formatNumber(run.score, 0) : "—"}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </section>

      {/* component distribution */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle>Component type distribution</CardTitle>
          <CardDescription>
            {analytics?.components.total ?? 0} components detected across all
            drawings
          </CardDescription>
        </CardHeader>
        <CardContent className="p-4">
          {analyticsQ.isLoading ? (
            <Skeleton className="h-36 w-full" />
          ) : chart.sorted.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              No components detected yet — process a drawing first
            </p>
          ) : (
            <svg
              viewBox="0 0 420 150"
              className="h-40 w-full"
              role="img"
              aria-label="Component type distribution bar chart"
            >
              {chart.sorted.map((s, i) => {
                const h = (s.count / chart.max) * 96;
                const bw = 420 / chart.sorted.length;
                const x = i * bw + bw * 0.15;
                return (
                  <g key={s.type}>
                    <rect
                      x={x}
                      y={110 - h}
                      width={bw * 0.7}
                      height={Math.max(h, 2)}
                      rx={3}
                      fill="#f59e0b"
                      fillOpacity={0.55 + 0.45 * (s.count / chart.max)}
                    >
                      <title>{`${s.type}: ${s.count}`}</title>
                    </rect>
                    <text
                      x={x + bw * 0.35}
                      y={124}
                      textAnchor="middle"
                      fontSize={6.5}
                      fill="#94a3b8"
                      fontFamily="var(--font-mono)"
                    >
                      {s.type
                        .split("_")
                        .map((w) => w.slice(0, 4))
                        .join("\u00A0")}
                    </text>
                    <text
                      x={x + bw * 0.35}
                      y={138}
                      textAnchor="middle"
                      fontSize={7}
                      fill="#e2e8f0"
                      fontFamily="var(--font-mono)"
                    >
                      {s.count}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
