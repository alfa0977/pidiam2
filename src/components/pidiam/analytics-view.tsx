"use client";

/**
 * Analytics (agent-source.md T-520..523): platform dashboards — overview KPIs,
 * digitization funnel + component inventory, learning performance, usage and
 * audit trail. Includes a client-side CSV export of the loaded payload.
 */

import { useCallback, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, type AnalyticsPayload } from "@/lib/pidiam-api";
import { symbolCategory } from "@/lib/pidiam/contracts";
import { EmptyState, KpiCard, SectionHeader, StatusBadge, Track } from "@/components/pidiam/common/widgets";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useToast } from "@/hooks/use-toast";
import { formatDistanceToNow } from "date-fns";
import { cn } from "@/lib/utils";
import {
  Boxes,
  ClipboardCheck,
  Download,
  FileStack,
  GraduationCap,
  PlayCircle,
  ShieldCheck,
  Sparkles,
  Trophy,
} from "lucide-react";

// ─── constants ───────────────────────────────────────────────────────────────

const RANGES = [7, 14, 30] as const;
type RangeDays = (typeof RANGES)[number];

const CATEGORY_COLORS: Record<string, string> = {
  equipment: "#fbbf24",
  valve: "#34d399",
  instrument: "#a78bfa",
  piping: "#64748b",
};

const TOOLTIP_STYLE = {
  background: "#0f172a",
  border: "1px solid #334155",
  borderRadius: 8,
  color: "#e2e8f0",
};

const AXIS_TICK = { fill: "#64748b", fontSize: 11 };

const STATUS_ROWS: { key: string; label: string; color: string }[] = [
  { key: "uploaded", label: "Uploaded", color: "bg-slate-500" },
  { key: "processing", label: "Processing", color: "bg-amber-500" },
  { key: "review", label: "In review", color: "bg-sky-500" },
  { key: "approved", label: "Approved", color: "bg-emerald-500" },
];

const SCORE_BUCKET_COLORS = ["#fb7185", "#fbbf24", "#38bdf8", "#34d399"];

const csvEscape = (v: unknown): string => {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// ─── AnalyticsView ───────────────────────────────────────────────────────────

export function AnalyticsView() {
  const [range, setRange] = useState<RangeDays>(14);
  const { toast } = useToast();

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["analytics", range],
    queryFn: () => api.getAnalytics(range),
    refetchInterval: 20000,
  });

  useEffect(() => {
    if (isError) {
      toast({
        title: "Failed to load analytics",
        description: error instanceof Error ? error.message : String(error),
        variant: "destructive",
      });
    }
  }, [isError, error, toast]);

  const exportCsv = useCallback(() => {
    if (!data) return;
    const lines: string[] = [];

    lines.push("SECTION,OVERVIEW");
    lines.push("metric,value");
    for (const [k, v] of Object.entries(data.overview)) lines.push(`${csvEscape(k)},${csvEscape(v)}`);

    lines.push("");
    lines.push("SECTION,DRAWINGS");
    lines.push("drawingNumber,title,status,quality,components,connections,scenarios");
    for (const d of data.digitization.drawings) {
      lines.push(
        [d.drawingNumber, d.title, d.status, d.quality, d.components, d.connections, d.scenarios]
          .map(csvEscape)
          .join(",")
      );
    }

    lines.push("");
    lines.push("SECTION,SCENARIO_PERFORMANCE");
    lines.push("name,runs,avg,best,worst");
    for (const s of data.learning.scenarioStats) {
      lines.push([s.name, s.runs, s.avg, s.best, s.worst].map(csvEscape).join(","));
    }

    lines.push("");
    lines.push("SECTION,RUNS_PER_DAY");
    lines.push("date,runs,avgScore");
    for (const r of data.learning.learningSeries) {
      lines.push([r.date, r.runs, r.avgScore].map(csvEscape).join(","));
    }

    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `pidiam-analytics-${range}d-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast({
      title: "Analytics exported",
      description: `CSV downloaded — overview, drawings, scenario stats and runs per day (${range}-day window).`,
    });
  }, [data, range, toast]);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-56 animate-pulse rounded-lg bg-slate-900/70" />
        <div className="grid gap-3 grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
          ))}
        </div>
        <div className="h-72 animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
        <div className="h-64 animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-6">
        <SectionHeader title="Analytics" description="Digitization, learning and usage dashboards" />
        <EmptyState
          title="Analytics unavailable"
          description={isError ? (error instanceof Error ? error.message : String(error)) : "No data loaded."}
          action={
            <Button
              variant="outline"
              className="gap-2 border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
              onClick={() => refetch()}
            >
              <Download className="h-4 w-4 rotate-180" /> Retry
            </Button>
          }
        />
      </div>
    );
  }

  return <AnalyticsDashboard data={data} range={range} onRangeChange={setRange} onExport={exportCsv} />;
}

// ─── dashboard body ──────────────────────────────────────────────────────────

function AnalyticsDashboard({
  data,
  range,
  onRangeChange,
  onExport,
}: {
  data: AnalyticsPayload;
  range: RangeDays;
  onRangeChange: (r: RangeDays) => void;
  onExport: () => void;
}) {
  const ov = data.overview;
  const runsInRange = data.learning.learningSeries.reduce((n, d) => n + d.runs, 0);
  const statusCounts = data.digitization.statusCounts;
  const statusMax = Math.max(1, ...STATUS_ROWS.map((r) => statusCounts[r.key] ?? 0), statusCounts.rejected ?? 0);
  const approvedCount = statusCounts.approved ?? 0;
  const hasRejected = (statusCounts.rejected ?? 0) > 0;

  const learningSeries = data.learning.learningSeries;
  const scenarioStats = data.learning.scenarioStats;
  const sb = data.learning.scoreBuckets;
  const scoreBuckets = [
    { bucket: "<60", count: sb["<60"] ?? 0 },
    { bucket: "60-75", count: sb["60-75"] ?? 0 },
    { bucket: "75-90", count: sb["75-90"] ?? 0 },
    { bucket: "90+", count: sb["90+"] ?? 0 },
  ];
  const bucketTotal = scoreBuckets.reduce((n, b) => n + b.count, 0);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Analytics"
        description="Digitization, learning and usage dashboards across the platform"
        right={
          <>
            <ToggleGroup
              type="single"
              value={String(range)}
              onValueChange={(v) => {
                if (v) onRangeChange(Number(v) as RangeDays);
              }}
              className="gap-1"
              aria-label="Analytics range"
            >
              {RANGES.map((r) => (
                <ToggleGroupItem
                  key={r}
                  value={String(r)}
                  className="h-8 border border-slate-700 bg-slate-900 px-3 text-xs text-slate-400 hover:text-slate-200 data-[state=on]:bg-amber-500/15 data-[state=on]:text-amber-300"
                >
                  {r}d
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Button
              size="sm"
              variant="outline"
              onClick={onExport}
              className="h-8 gap-2 border-amber-500/40 bg-amber-500/10 text-xs text-amber-300 hover:bg-amber-500/20"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </Button>
          </>
        }
      />

      {/* ─── 1. Overview KPIs ─── */}
      <div className="grid gap-3 grid-cols-2 xl:grid-cols-4">
        <KpiCard label="P&ID drawings" value={ov.drawings} sub={`${approvedCount} approved`} icon={<FileStack className="h-4 w-4" />} />
        <KpiCard
          label="Components"
          value={ov.components}
          sub={`${ov.connections} connections`}
          icon={<Boxes className="h-4 w-4" />}
          accent="sky"
        />
        <KpiCard label="Scenarios" value={ov.scenarios} sub="training exercises" icon={<GraduationCap className="h-4 w-4" />} accent="violet" />
        <KpiCard
          label="Training runs"
          value={ov.runs}
          sub={`${runsInRange} in last ${range} days`}
          icon={<PlayCircle className="h-4 w-4" />}
          accent="emerald"
        />
        <KpiCard
          label="Avg score"
          value={ov.avgScore != null ? ov.avgScore.toFixed(1) : "—"}
          sub="out of 100, all runs"
          icon={<Trophy className="h-4 w-4" />}
          accent="emerald"
        />
        <KpiCard
          label="Avg quality"
          value={ov.avgQuality != null ? `${(ov.avgQuality * 100).toFixed(1)}%` : "—"}
          sub="detection quality score"
          icon={<Sparkles className="h-4 w-4" />}
        />
        <KpiCard
          label="Verified"
          value={ov.verifiedRatio != null ? `${(ov.verifiedRatio * 100).toFixed(0)}%` : "—"}
          sub="components human-verified"
          icon={<ShieldCheck className="h-4 w-4" />}
          accent="sky"
        />
      </div>

      {/* ─── 2. Digitization ─── */}
      <SectionHeader
        title="Digitization"
        description="Pipeline status, component inventory and drawing quality"
      />
      <div className="grid gap-4 xl:grid-cols-[280px_1fr]">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Status distribution
          </div>
          <div className="mt-4 space-y-3">
            {STATUS_ROWS.map((row) => {
              const count = statusCounts[row.key] ?? 0;
              return (
                <div key={row.key}>
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="text-slate-400">{row.label}</span>
                    <span className="font-mono tabular-nums text-slate-200">{count}</span>
                  </div>
                  <Track
                    value={(count / statusMax) * 100}
                    className="mt-1.5"
                    color={row.color}
                  />
                </div>
              );
            })}
            {hasRejected && (
              <div>
                <div className="flex items-baseline justify-between text-xs">
                  <span className="text-slate-400">Rejected</span>
                  <span className="font-mono tabular-nums text-slate-200">{statusCounts.rejected}</span>
                </div>
                <Track value={(statusCounts.rejected / statusMax) * 100} className="mt-1.5" color="bg-rose-500" />
              </div>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Components by type
            </div>
            <div className="flex flex-wrap gap-3 text-[10px] text-slate-500">
              {Object.entries(CATEGORY_COLORS).map(([cat, color]) => (
                <span key={cat} className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm" style={{ background: color }} />
                  {cat}
                </span>
              ))}
            </div>
          </div>
          <div className="mt-2 h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.digitization.componentsByType}
                layout="vertical"
                margin={{ top: 4, right: 16, bottom: 4, left: 8 }}
              >
                <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" horizontal={false} />
                <XAxis
                  type="number"
                  allowDecimals={false}
                  tick={AXIS_TICK}
                  axisLine={{ stroke: "#334155" }}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="type"
                  width={150}
                  tickMargin={6}
                  tick={AXIS_TICK}
                  axisLine={{ stroke: "#334155" }}
                  tickLine={false}
                  tickFormatter={(t: string) => t.replace(/_/g, " ")}
                />
                <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "rgba(30, 41, 59, 0.5)" }} />
                <Bar dataKey="count" radius={[0, 4, 4, 0]} barSize={13}>
                  {data.digitization.componentsByType.map((entry) => (
                    <Cell key={entry.type} fill={CATEGORY_COLORS[symbolCategory(entry.type)] ?? "#64748b"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/70">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Drawings</div>
          <Badge
            variant="secondary"
            className="border border-slate-700 bg-slate-900 font-mono text-[10px] text-slate-400"
          >
            {data.digitization.drawings.length} total
          </Badge>
        </div>
        <div className="max-h-64 overflow-y-auto pidiam-scroll">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-slate-900/95 text-[10px] uppercase tracking-wider text-slate-500 backdrop-blur">
              <tr>
                <th className="px-4 py-2 font-medium">Drawing</th>
                <th className="hidden px-3 py-2 font-medium md:table-cell">Title</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 text-right font-medium">Quality</th>
                <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Components</th>
                <th className="px-3 py-2 text-right font-medium">Scenarios</th>
              </tr>
            </thead>
            <tbody>
              {data.digitization.drawings.map((d) => (
                <tr key={d.id} className="border-t border-slate-800/60 hover:bg-slate-800/40">
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-200">{d.drawingNumber}</td>
                  <td className="hidden max-w-[220px] truncate px-3 py-2.5 text-xs text-slate-400 md:table-cell">
                    {d.title ?? "—"}
                  </td>
                  <td className="px-3 py-2.5">
                    <StatusBadge status={d.status} />
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {d.quality != null ? (
                      <span
                        className={cn(
                          "font-mono text-xs tabular-nums",
                          d.quality >= 0.9 ? "text-emerald-400" : "text-amber-400"
                        )}
                      >
                        {(d.quality * 100).toFixed(0)}%
                      </span>
                    ) : (
                      <span className="text-xs text-slate-600">—</span>
                    )}
                  </td>
                  <td className="hidden px-3 py-2.5 text-right font-mono text-xs tabular-nums text-slate-400 sm:table-cell">
                    {d.components}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-slate-400">
                    {d.scenarios}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ─── 3. Learning ─── */}
      <SectionHeader
        title="Learning"
        description="Training volume, scenario performance and score distribution"
      />
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Runs per day (last {range} days)
          </div>
          <div className="flex gap-3 text-[10px] text-slate-500">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-sm bg-sky-400" /> runs
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-sm bg-amber-400" /> avg score
            </span>
          </div>
        </div>
        {learningSeries.length === 0 ? (
          <div className="flex h-[240px] items-center justify-center text-xs text-slate-500">
            No training runs in the last {range} days — complete a scenario run to populate this chart.
          </div>
        ) : (
          <div className="mt-2 h-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={learningSeries} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" />
                <XAxis
                  dataKey="date"
                  tickFormatter={(d: string) => d.slice(5)}
                  tick={AXIS_TICK}
                  axisLine={{ stroke: "#334155" }}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="runs"
                  allowDecimals={false}
                  tick={AXIS_TICK}
                  axisLine={{ stroke: "#334155" }}
                  tickLine={false}
                  width={36}
                />
                <YAxis
                  yAxisId="score"
                  orientation="right"
                  domain={[0, 100]}
                  tick={AXIS_TICK}
                  axisLine={{ stroke: "#334155" }}
                  tickLine={false}
                  width={36}
                />
                <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "rgba(30, 41, 59, 0.5)" }} />
                <Area yAxisId="runs" dataKey="runs" stroke="#38bdf8" strokeWidth={2} fill="#38bdf833" />
                <Line
                  yAxisId="score"
                  dataKey="avgScore"
                  stroke="#fbbf24"
                  strokeWidth={2}
                  dot={{ r: 3, fill: "#fbbf24", strokeWidth: 0 }}
                  activeDot={{ r: 4 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70">
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Scenario performance
            </div>
            <span className="font-mono text-[10px] text-slate-500">{scenarioStats.length} scenarios</span>
          </div>
          <div className="max-h-64 overflow-y-auto pidiam-scroll">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-900/95 text-[10px] uppercase tracking-wider text-slate-500 backdrop-blur">
                <tr>
                  <th className="px-4 py-2 font-medium">Scenario</th>
                  <th className="px-3 py-2 text-right font-medium">Runs</th>
                  <th className="px-3 py-2 font-medium">Avg score</th>
                  <th className="px-3 py-2 text-right font-medium">Best</th>
                  <th className="px-3 py-2 text-right font-medium">Worst</th>
                </tr>
              </thead>
              <tbody>
                {scenarioStats.map((s) => (
                  <tr key={s.name} className="border-t border-slate-800/60 hover:bg-slate-800/40">
                    <td className="max-w-[200px] truncate px-4 py-2.5 text-xs text-slate-200">{s.name}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-slate-400">
                      {s.runs}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <Track value={s.avg} className="w-20" color="bg-amber-500" />
                        <span className="font-mono text-xs tabular-nums text-slate-200">{s.avg.toFixed(1)}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-emerald-400">
                      {s.best.toFixed(1)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-rose-400">
                      {s.worst.toFixed(1)}
                    </td>
                  </tr>
                ))}
                {scenarioStats.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-500">
                      No scored runs recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Score distribution
            </div>
            <span className="font-mono text-[10px] text-slate-500">{bucketTotal} runs</span>
          </div>
          <div className="mt-2 h-[200px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={scoreBuckets} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" />
                <XAxis dataKey="bucket" tick={AXIS_TICK} axisLine={{ stroke: "#334155" }} tickLine={false} />
                <YAxis allowDecimals={false} tick={AXIS_TICK} axisLine={{ stroke: "#334155" }} tickLine={false} width={36} />
                <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "rgba(30, 41, 59, 0.5)" }} />
                <Bar dataKey="count" radius={[4, 4, 0, 0]} barSize={40}>
                  {scoreBuckets.map((b, i) => (
                    <Cell key={b.bucket} fill={SCORE_BUCKET_COLORS[i]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-600">
            {scoreBuckets.map((b, i) => (
              <span key={b.bucket} className="flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: SCORE_BUCKET_COLORS[i] }} />
                {b.bucket}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* ─── 4. Usage & audit ─── */}
      <SectionHeader
        title="Usage & Audit"
        description={`Platform activity over the last ${range} days`}
      />
      <div className="grid gap-4 xl:grid-cols-[240px_1fr]">
        <KpiCard
          label={`Audit events (${range}d)`}
          value={data.usage.auditCount}
          sub="recorded platform actions"
          icon={<ClipboardCheck className="h-4 w-4" />}
          accent="violet"
        />
        <div className="rounded-xl border border-slate-800 bg-slate-900/70">
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Recent audit trail
            </div>
            <span className="font-mono text-[10px] text-slate-500">
              {data.usage.recentAudit.length} shown
            </span>
          </div>
          <div className="max-h-72 overflow-y-auto pidiam-scroll">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-900/95 text-[10px] uppercase tracking-wider text-slate-500 backdrop-blur">
                <tr>
                  <th className="px-4 py-2 font-medium">Action</th>
                  <th className="px-3 py-2 font-medium">Entity type</th>
                  <th className="px-3 py-2 font-medium">Entity ID</th>
                  <th className="px-3 py-2 text-right font-medium">When</th>
                </tr>
              </thead>
              <tbody>
                {data.usage.recentAudit.map((a) => (
                  <tr key={a.id} className="border-t border-slate-800/60 hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-300">{a.action}</td>
                    <td className="px-3 py-2.5 text-xs text-slate-400">{a.entityType}</td>
                    <td
                      className="px-3 py-2.5 font-mono text-[11px] text-slate-500"
                      title={a.entityId}
                    >
                      {a.entityId.length > 12 ? `${a.entityId.slice(0, 12)}…` : a.entityId}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[11px] text-slate-500">
                      {formatDistanceToNow(new Date(a.timestamp), { addSuffix: true })}
                    </td>
                  </tr>
                ))}
                {data.usage.recentAudit.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-xs text-slate-500">
                      No audit events in the selected window.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
