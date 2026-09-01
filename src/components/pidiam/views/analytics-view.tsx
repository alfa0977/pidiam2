"use client";

import * as React from "react";
import { Boxes, ChartColumn, GraduationCap, Waves } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { StatTable, type StatColumn } from "@/components/pidiam/stat-table";
import { ViewHeader } from "@/components/pidiam/view-header";
import { Skeleton } from "@/components/pidiam/skeleton";
import { EmptyState, type PidiamViewProps } from "@/components/pidiam/view-props";
import type { ScenarioRunDoc } from "@/lib/pidiam/types";
import { formatNumber, timeAgo } from "@/lib/utils";
import { useAnalytics } from "@/hooks/use-pidiam";

export function AnalyticsView(_props: PidiamViewProps) {
  const analyticsQ = useAnalytics();
  const a = analyticsQ.data;

  if (analyticsQ.isLoading) {
    return (
      <div className="space-y-4">
        <ViewHeader
          title="Analytics"
          description="Digitization progress, component inventory, learning outcomes and flow health."
        />
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-64 w-full" />
          ))}
        </div>
      </div>
    );
  }

  if (analyticsQ.isError) {
    return (
      <div className="space-y-4">
        <ViewHeader
          title="Analytics"
          description="Digitization progress, component inventory, learning outcomes and flow health."
        />
        <EmptyState
          title="Analytics unavailable"
          hint={`${(analyticsQ.error as Error).message} — aggregate metrics appear once the backend is fully up.`}
        />
      </div>
    );
  }

  if (!a) return null;

  const dig = a.digitization;
  const total = Math.max(1, dig.totalPids);
  const segs = [
    { label: "Approved", count: dig.approved, color: "#10b981" },
    { label: "In review", count: dig.inReview, color: "#f59e0b" },
    { label: "Uploaded", count: dig.uploaded, color: "#475569" },
  ];
  const byType = [...a.components.byType].sort((x, y) => y.count - x.count).slice(0, 8);
  const typeMax = Math.max(1, ...byType.map((t) => t.count));

  const runColumns: StatColumn<ScenarioRunDoc>[] = [
    {
      key: "trainee",
      header: "Trainee",
      render: (r) => <span className="text-xs font-medium">{r.traineeName}</span>,
    },
    {
      key: "score",
      header: "Score",
      align: "right",
      render: (r) => (
        <span className="font-mono text-xs tabular-nums">
          {r.score !== null ? formatNumber(r.score, 0) : "—"}
        </span>
      ),
    },
    {
      key: "pass",
      header: "Result",
      render: (r) =>
        r.score === null ? (
          <Badge variant="slate">open</Badge>
        ) : (
          <Badge variant={r.score >= 60 ? "emerald" : "rose"}>
            {r.score >= 60 ? "pass" : "fail"}
          </Badge>
        ),
    },
    {
      key: "started",
      header: "When",
      align: "right",
      render: (r) => (
        <span className="text-xs text-muted-foreground">
          {timeAgo(r.startedAt)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <ViewHeader
        title="Analytics"
        description="Digitization progress, component inventory, learning outcomes and flow health."
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* 1. digitization progress */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Boxes className="h-4 w-4 text-primary" aria-hidden />
              Digitization progress
            </CardTitle>
            <CardDescription>
              {dig.totalPids} drawings · {formatNumber(dig.approvalRate, 0)}%
              approval rate
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 p-4 pt-0">
            <svg
              viewBox="0 0 320 34"
              className="h-9 w-full"
              role="img"
              aria-label="Digitization stacked progress bar"
            >
              {(() => {
                let acc = 0;
                return segs.map((s) => {
                  const w = (s.count / total) * 320;
                  const rect = (
                    <rect
                      key={s.label}
                      x={acc}
                      y={4}
                      width={Math.max(w, s.count > 0 ? 2 : 0)}
                      height={22}
                      rx={3}
                      fill={s.color}
                      fillOpacity={0.75}
                    >
                      <title>{`${s.label}: ${s.count}`}</title>
                    </rect>
                  );
                  acc += w;
                  return rect;
                });
              })()}
            </svg>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {segs.map((s) => (
                <span key={s.label} className="flex items-center gap-1.5">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: s.color }}
                    aria-hidden
                  />
                  {s.label} · {s.count}
                </span>
              ))}
            </div>
            <div className="flex items-baseline gap-2">
              <p className="text-3xl font-semibold tabular-nums text-primary">
                {formatNumber(dig.approvalRate, 0)}%
              </p>
              <p className="text-xs text-muted-foreground">of drawings approved</p>
            </div>
          </CardContent>
        </Card>

        {/* 2. component types */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <ChartColumn className="h-4 w-4 text-primary" aria-hidden />
              Component types
            </CardTitle>
            <CardDescription>
              {a.components.total} components · {formatNumber(
                a.components.avgConfidence,
                2,
              )}{" "}
              avg confidence · {a.components.verified} verified
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-0">
            {byType.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted-foreground">
                No components detected yet
              </p>
            ) : (
              <svg
                viewBox={`0 0 320 ${byType.length * 24 + 6}`}
                className="w-full"
                style={{ maxHeight: 200 }}
                role="img"
                aria-label="Top component types bar chart"
              >
                <defs>
                  <linearGradient id="analytics-amber" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.45" />
                    <stop offset="100%" stopColor="#f59e0b" stopOpacity="1" />
                  </linearGradient>
                </defs>
                {byType.map((t, i) => {
                  const w = (t.count / typeMax) * 180;
                  const y = i * 24 + 4;
                  const label = t.type.replace(/_/g, " ");
                  return (
                    <g key={t.type}>
                      <text
                        x={0}
                        y={y + 12}
                        fontSize={7.5}
                        fill="#94a3b8"
                        fontFamily="var(--font-mono)"
                      >
                        {label.length > 18 ? `${label.slice(0, 17)}…` : label}
                      </text>
                      <rect
                        x={118}
                        y={y}
                        width={Math.max(w, 2)}
                        height={16}
                        rx={3}
                        fill="url(#analytics-amber)"
                      />
                      <text
                        x={118 + Math.max(w, 2) + 6}
                        y={y + 11.5}
                        fontSize={8}
                        fill="#e2e8f0"
                        fontFamily="var(--font-mono)"
                      >
                        {t.count}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
          </CardContent>
        </Card>

        {/* 3. learning */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <GraduationCap className="h-4 w-4 text-primary" aria-hidden />
              Learning outcomes
            </CardTitle>
            <CardDescription>
              {a.learning.totalRuns} runs · {formatNumber(a.learning.passRate, 0)}%
              pass rate
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 p-4 pt-0">
            <div className="flex items-baseline gap-2">
              <p className="text-3xl font-semibold tabular-nums text-primary">
                {formatNumber(a.learning.avgScore, 0)}
              </p>
              <p className="text-xs text-muted-foreground">average score /100</p>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${Math.min(100, a.learning.avgScore)}%` }}
              />
            </div>
            {a.learning.recentRuns.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">
                No runs recorded yet
              </p>
            ) : (
              <StatTable
                columns={runColumns}
                rows={a.learning.recentRuns.slice(0, 8)}
                rowKey={(r) => r.id}
                maxHeightClass="max-h-56"
              />
            )}
          </CardContent>
        </Card>

        {/* 4. flow health */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Waves className="h-4 w-4 text-primary" aria-hidden />
              Flow health
            </CardTitle>
            <CardDescription>
              {a.flow.convergedPids} of {a.flow.solvedPids} solved drawings
              converged · {formatNumber(a.flow.avgIterations, 1)} avg iterations
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-0">
            <svg
              viewBox="0 0 320 120"
              className="h-32 w-full"
              role="img"
              aria-label="Flow health bars"
            >
              {[
                { label: "solved", count: a.flow.solvedPids, of: total, color: "#f59e0b" },
                {
                  label: "converged",
                  count: a.flow.convergedPids,
                  of: total,
                  color: "#10b981",
                },
              ].map((row, i) => {
                const w = (row.count / total) * 200;
                const y = 30 + i * 46;
                return (
                  <g key={row.label}>
                    <text
                      x={0}
                      y={y - 8}
                      fontSize={9}
                      fill="#94a3b8"
                      fontFamily="var(--font-mono)"
                    >
                      {row.label}
                    </text>
                    <rect x={70} y={y} width={200} height={16} rx={3} fill="#1e293b" />
                    <rect
                      x={70}
                      y={y}
                      width={Math.max(w, row.count > 0 ? 3 : 0)}
                      height={16}
                      rx={3}
                      fill={row.color}
                      fillOpacity={0.8}
                    />
                    <text
                      x={278}
                      y={y + 11.5}
                      fontSize={9}
                      fill="#e2e8f0"
                      fontFamily="var(--font-mono)"
                    >
                      {row.count}
                    </text>
                  </g>
                );
              })}
              <text
                x={0}
                y={16}
                fontSize={9}
                fill="#94a3b8"
                fontFamily="var(--font-mono)"
              >
                avg iterations
              </text>
              {Array.from({ length: 8 }).map((_, i) => {
                const h = 6 + ((a.flow.avgIterations * 7) % 40) + i * 2.5;
                return (
                  <rect
                    key={i}
                    x={100 + i * 14}
                    y={84 - h / 2}
                    width={8}
                    height={h}
                    rx={2}
                    fill="#f59e0b"
                    fillOpacity={0.25 + i * 0.09}
                  />
                );
              })}
            </svg>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
