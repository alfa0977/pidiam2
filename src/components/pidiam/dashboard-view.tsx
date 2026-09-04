"use client";

/**
 * Operations Dashboard: platform KPIs, digitization pipeline funnel,
 * recent drawings, learning snapshot, quick actions.
 */

import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/pidiam-api";
import { usePidiamStore, type ViewId } from "@/lib/pidiam-store";
import { KpiCard, SectionHeader, StatusBadge, EmptyState, Track } from "@/components/pidiam/common/widgets";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import {
  FileStack, Boxes, GitBranch, GraduationCap, Trophy, Sparkles, ArrowRight,
  ClipboardCheck, Waves, Clapperboard, Upload,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { cn } from "@/lib/utils";

const PIPELINE_STEPS = [
  { key: "uploaded", label: "Uploaded" },
  { key: "processing", label: "Processing" },
  { key: "review", label: "Review" },
  { key: "approved", label: "Approved" },
];

export function DashboardView() {
  const setView = usePidiamStore((s) => s.setView);
  const setPid = usePidiamStore((s) => s.setPid);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const drawings = useQuery({ queryKey: ["pids"], queryFn: api.listPids, refetchInterval: 6000 });
  const analytics = useQuery({ queryKey: ["analytics"], queryFn: () => api.getAnalytics(14), refetchInterval: 20000 });

  const list = drawings.data?.drawings ?? [];
  const overview = analytics.data?.overview;

  const funnel = useMemo(() => {
    const counts: Record<string, number> = { uploaded: 0, processing: 0, review: 0, approved: 0, rejected: 0 };
    for (const d of list) counts[d.status] = (counts[d.status] ?? 0) + 1;
    return counts;
  }, [list]);

  const handleSeed = async () => {
    try {
      const res = await api.seed();
      toast({
        title: res.created ? "Demo plant initialized" : "Demo data already present",
        description: res.created ? "3 drawings, 3 scenarios, 6 training runs created." : "Existing drawings kept as-is.",
      });
      queryClient.invalidateQueries();
    } catch (e) {
      toast({ title: "Seed failed", description: String(e), variant: "destructive" });
    }
  };

  const openDrawing = (id: string, target: ViewId) => {
    setPid(id);
    setView(target, { pidId: id });
  };

  if (drawings.isLoading) {
    return (
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
        ))}
      </div>
    );
  }

  if (list.length === 0) {
    return (
      <div className="space-y-4">
        <SectionHeader
          title="Welcome to PIDIAM"
          description="P&ID Digitalization & Animated Learning Platform — digitize drawings, infer states, solve hydraulics, and train operators on animated scenarios."
        />
        <EmptyState
          title="No drawings in the workspace yet"
          description="Initialize the demo plant (crude transfer, cooling water, instrument air) or digitize your own drawing to get started."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button onClick={handleSeed} className="gap-2 bg-amber-500 text-slate-950 hover:bg-amber-400">
                <Sparkles className="h-4 w-4" /> Initialize demo plant
              </Button>
              <Button variant="outline" onClick={() => setView("digitize")} className="gap-2 border-slate-700 bg-slate-900 text-slate-200">
                <Upload className="h-4 w-4" /> Digitize a drawing
              </Button>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Operations Dashboard"
        description="Digitization progress, hydraulic models, and operator training at a glance"
        right={
          <Button size="sm" onClick={handleSeed} variant="outline" className="gap-2 border-slate-700 bg-slate-900 text-xs text-slate-300">
            <Sparkles className="h-3.5 w-3.5 text-amber-400" /> Re-seed demo data
          </Button>
        }
      />

      {/* KPIs */}
      <div className="grid gap-3 grid-cols-2 xl:grid-cols-4">
        <KpiCard label="P&ID Drawings" value={overview?.drawings ?? list.length} sub={`${funnel.approved} approved · ${funnel.review} in review`} icon={<FileStack className="h-4 w-4" />} />
        <KpiCard label="Detected Components" value={overview?.components ?? 0} sub={`${overview?.connections ?? 0} connections · ${(100 * (overview?.verifiedRatio ?? 0)).toFixed(0)}% verified`} icon={<Boxes className="h-4 w-4" />} accent="sky" />
        <KpiCard label="Training Scenarios" value={overview?.scenarios ?? 0} sub={`${overview?.runs ?? 0} runs completed`} icon={<GraduationCap className="h-4 w-4" />} accent="violet" />
        <KpiCard label="Avg Training Score" value={overview?.avgScore != null ? `${overview.avgScore}` : "—"} sub={overview?.avgScore != null ? "out of 100 across all runs" : "no runs yet"} icon={<Trophy className="h-4 w-4" />} accent="emerald" />
      </div>

      {/* Pipeline funnel + drawings */}
      <div className="grid gap-4 xl:grid-cols-[280px_1fr]">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Digitization funnel</div>
          <div className="mt-4 space-y-3">
            {PIPELINE_STEPS.map((step, i) => {
              const count = funnel[step.key] ?? 0;
              const max = Math.max(1, list.length);
              return (
                <div key={step.key}>
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="text-slate-400">{step.label}</span>
                    <span className="font-mono tabular-nums text-slate-200">{count}</span>
                  </div>
                  <Track value={(count / max) * 100} className="mt-1.5" color={i === 0 ? "bg-slate-500" : i === 1 ? "bg-amber-500" : i === 2 ? "bg-sky-500" : "bg-emerald-500"} />
                </div>
              );
            })}
          </div>
          {overview?.avgQuality != null && (
            <div className="mt-5 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="text-[10px] uppercase tracking-wider text-slate-500">Avg detection quality</div>
              <div className="mt-1 font-mono text-xl tabular-nums text-amber-400">{(overview.avgQuality * 100).toFixed(1)}%</div>
              <div className="mt-1 text-[10px] text-slate-600">Schematic clarity score 0–1</div>
            </div>
          )}
          <Button
            variant="outline"
            size="sm"
            className="mt-4 w-full gap-2 border-slate-700 bg-slate-900 text-xs text-slate-300 hover:bg-slate-800"
            onClick={() => setView("digitize")}
          >
            <Upload className="h-3.5 w-3.5" /> Digitize new drawing
          </Button>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70">
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Drawings</div>
            <Badge variant="secondary" className="border border-slate-700 bg-slate-900 font-mono text-[10px] text-slate-400">
              {list.length} total
            </Badge>
          </div>
          <div className="max-h-[430px] overflow-y-auto pidiam-scroll">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-900/95 text-[10px] uppercase tracking-wider text-slate-500 backdrop-blur">
                <tr>
                  <th className="px-4 py-2 font-medium">Drawing</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="hidden px-3 py-2 font-medium md:table-cell">Components</th>
                  <th className="hidden px-3 py-2 font-medium lg:table-cell">Quality</th>
                  <th className="hidden px-3 py-2 font-medium lg:table-cell">Scenarios</th>
                  <th className="px-3 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {list.map((d) => (
                  <tr key={d.id} className="group border-t border-slate-800/60 hover:bg-slate-800/40">
                    <td className="px-4 py-2.5">
                      <button
                        className="text-left"
                        onClick={() => openDrawing(d.id, d.status === "approved" ? "model" : d.status === "review" ? "review" : "digitize")}
                      >
                        <div className="font-mono text-xs font-medium text-slate-200 group-hover:text-amber-300">{d.drawingNumber}</div>
                        <div className="max-w-[220px] truncate text-[11px] text-slate-500">{d.title}</div>
                      </button>
                    </td>
                    <td className="px-3 py-2.5"><StatusBadge status={d.status} /></td>
                    <td className="hidden px-3 py-2.5 font-mono text-xs tabular-nums text-slate-400 md:table-cell">
                      {d.componentCount > 0 ? `${d.componentCount} · ${d.connectionCount} lines` : "—"}
                    </td>
                    <td className="hidden px-3 py-2.5 lg:table-cell">
                      {d.qualityScore != null ? (
                        <span className={cn("font-mono text-xs tabular-nums", d.qualityScore >= 0.9 ? "text-emerald-400" : "text-amber-400")}>
                          {(d.qualityScore * 100).toFixed(0)}%
                        </span>
                      ) : (
                        <span className="text-xs text-slate-600">—</span>
                      )}
                    </td>
                    <td className="hidden px-3 py-2.5 font-mono text-xs tabular-nums text-slate-400 lg:table-cell">{d.scenarioCount || "—"}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex justify-end gap-1">
                        {d.status === "review" && (
                          <Button size="sm" variant="outline" className="h-7 gap-1 border-sky-500/40 bg-sky-500/10 px-2 text-[10px] text-sky-300 hover:bg-sky-500/20" onClick={() => openDrawing(d.id, "review")}>
                            <ClipboardCheck className="h-3 w-3" /> Review
                          </Button>
                        )}
                        {d.status === "approved" && (
                          <>
                            <Button size="sm" variant="outline" className="h-7 gap-1 border-emerald-500/40 bg-emerald-500/10 px-2 text-[10px] text-emerald-300 hover:bg-emerald-500/20" onClick={() => openDrawing(d.id, "animation")}>
                              <Clapperboard className="h-3 w-3" /> Animate
                            </Button>
                            <Button size="sm" variant="outline" className="h-7 gap-1 border-slate-700 bg-slate-900 px-2 text-[10px] text-slate-300 hover:bg-slate-800" onClick={() => openDrawing(d.id, "flow")}>
                              <Waves className="h-3 w-3" /> Flow
                            </Button>
                          </>
                        )}
                        {(d.status === "uploaded" || d.status === "processing") && (
                          <Button size="sm" variant="outline" className="h-7 gap-1 border-amber-500/40 bg-amber-500/10 px-2 text-[10px] text-amber-300 hover:bg-amber-500/20" onClick={() => { setPid(d.id); setView("digitize", { pidId: d.id }); }}>
                            <ArrowRight className="h-3 w-3" /> Pipeline
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Learning snapshot */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Learning snapshot (14 days)</div>
          <Button size="sm" variant="ghost" className="h-7 gap-1 text-[11px] text-slate-400 hover:text-slate-200" onClick={() => setView("scenarios")}>
            Go to scenarios <ArrowRight className="h-3 w-3" />
          </Button>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(analytics.data?.learning.scenarioStats ?? []).slice(0, 3).map((s) => (
            <div key={s.name} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="truncate text-xs font-medium text-slate-300">{s.name}</div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="font-mono text-lg tabular-nums text-emerald-400">{s.avg}</span>
                <span className="text-[10px] text-slate-500">avg score · {s.runs} runs</span>
              </div>
              <div className="mt-1.5 flex gap-3 text-[10px] text-slate-500">
                <span>best <span className="text-emerald-400">{s.best}</span></span>
                <span>worst <span className="text-rose-400">{s.worst}</span></span>
              </div>
            </div>
          ))}
          {(analytics.data?.learning.scenarioStats ?? []).length === 0 && (
            <div className="text-xs text-slate-500">No training runs in the selected window.</div>
          )}
        </div>
      </div>

      {/* Recent activity */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Recent activity</div>
        <div className="mt-3 space-y-1.5">
          {(analytics.data?.usage.recentAudit ?? []).slice(0, 8).map((a) => (
            <div key={a.id} className="flex items-center gap-3 text-xs">
              <GitBranch className="h-3 w-3 shrink-0 text-slate-600" />
              <span className="font-mono text-slate-400">{a.action}</span>
              <span className="truncate text-slate-600">{a.entityType}</span>
              <span className="ml-auto shrink-0 text-slate-600">{formatDistanceToNow(new Date(a.timestamp), { addSuffix: true })}</span>
            </div>
          ))}
          {(analytics.data?.usage.recentAudit ?? []).length === 0 && (
            <div className="text-xs text-slate-500">No recorded activity yet — approve a drawing or run a scenario.</div>
          )}
        </div>
      </div>
    </div>
  );
}
