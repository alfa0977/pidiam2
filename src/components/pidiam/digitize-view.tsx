"use client";

/**
 * Digitize view (agent-source.md Phase 1): upload P&ID images or create
 * synthetic drawings, then watch the detection pipeline progress live.
 * TRAINING-DEFERRED: YOLOv8/OCR stages are mocked by the synthetic generator.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type DrawingSummary, type PipelineStage } from "@/lib/pidiam-api";
import { usePidiamStore } from "@/lib/pidiam-store";
import { SectionHeader, StatusBadge, KpiCard, Track } from "@/components/pidiam/common/widgets";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { TEMPLATE_LIST } from "@/lib/pidiam/templates";
import {
  Upload, FileImage, Cog, CheckCircle2, Sparkles, ArrowRight, Loader2,
  ScanText, Shapes, Spline, Merge, ImageIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";

const STAGE_ICONS: Record<string, typeof Cog> = {
  preprocess: ImageIcon,
  symbols: Shapes,
  text: ScanText,
  lines: Spline,
  merge: Merge,
};

export function DigitizeView() {
  const pidId = usePidiamStore((s) => s.pidId);
  const setPid = usePidiamStore((s) => s.setPid);
  const setView = usePidiamStore((s) => s.setView);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const drawings = useQuery({ queryKey: ["pids"], queryFn: api.listPids, refetchInterval: 4000 });
  const active = drawings.data?.drawings.find((d) => d.id === pidId) ?? drawings.data?.drawings[0];

  // poll pipeline status while processing
  const status = useQuery({
    queryKey: ["pipeline", active?.id],
    queryFn: () => api.getPipelineStatus(active!.id),
    enabled: !!active,
    refetchInterval: (q) => {
      const data = q.state.data as { status?: string } | undefined;
      return data?.status === "processing" ? 700 : 6000;
    },
  });

  useEffect(() => {
    if (status.data?.status === "review" && active?.status === "processing") {
      queryClient.invalidateQueries({ queryKey: ["pids"] });
      toast({ title: "Pipeline complete", description: `${active.drawingNumber} is ready for review.` });
    }
  }, [status.data?.status, active?.status, active?.drawingNumber, queryClient, toast]);

  const handleFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return;
      setBusy(true);
      try {
        const file = files[0];
        if (!file.type.startsWith("image/")) {
          toast({ title: "Unsupported file", description: "Upload a PNG/JPG/TIFF image (PDF export to raster first).", variant: "destructive" });
          return;
        }
        const res = await api.uploadPid(file, "crude-transfer", true);
        setPid(res.id);
        toast({
          title: "Drawing uploaded",
          description: `${res.drawingNumber} queued — mock detection pipeline running (TRAINING-DEFERRED: real YOLOv8 pending).`,
        });
        queryClient.invalidateQueries({ queryKey: ["pids"] });
      } catch (e) {
        toast({ title: "Upload failed", description: String(e), variant: "destructive" });
      } finally {
        setBusy(false);
      }
    },
    [setPid, queryClient, toast]
  );

  const handleCreateTemplate = async (slug: string) => {
    setBusy(true);
    try {
      const res = await api.createTemplatePid(slug);
      setPid(res.id);
      toast({ title: "Synthetic drawing created", description: `${res.drawingNumber} — pipeline started.` });
      queryClient.invalidateQueries({ queryKey: ["pids"] });
    } catch (e) {
      toast({ title: "Creation failed", description: String(e), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleProcess = async (id: string) => {
    try {
      await api.processPid(id);
      queryClient.invalidateQueries({ queryKey: ["pipeline", id] });
    } catch (e) {
      toast({ title: "Process failed", description: String(e), variant: "destructive" });
    }
  };

  const pipeline = status.data?.pipeline;
  const stages: PipelineStage[] = pipeline?.stages ?? [];
  const progress = pipeline?.progress ?? (active?.status === "approved" ? 100 : active?.status === "review" ? 100 : 0);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Digitize P&ID"
        description="Upload a drawing or generate a synthetic one, then track the detection pipeline: preprocess → symbols → text → lines → merge"
      />

      <div className="grid gap-4 xl:grid-cols-[1fr_1fr]">
        {/* Upload zone */}
        <div
          className={cn(
            "relative flex min-h-[280px] flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition-colors",
            dragOver ? "border-amber-500 bg-amber-500/5" : "border-slate-700 bg-slate-900/40 hover:border-slate-600"
          )}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); handleFiles(e.dataTransfer.files); }}
        >
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/tiff,image/webp"
            className="sr-only"
            onChange={(e) => handleFiles(e.target.files)}
          />
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-800/80 ring-1 ring-slate-700">
            {busy ? <Loader2 className="h-6 w-6 animate-spin text-amber-400" /> : <Upload className="h-6 w-6 text-amber-400" />}
          </div>
          <div className="mt-4 text-sm font-medium text-slate-200">Drop a P&ID image here</div>
          <div className="mt-1 max-w-sm text-xs text-slate-500">
            PNG · JPG · TIFF · WebP up to 50 MB. The mock detector maps uploads to a synthetic
            topology — real YOLOv8 detection is TRAINING-DEFERRED.
          </div>
          <Button
            className="mt-4 gap-2 bg-amber-500 text-slate-950 hover:bg-amber-400"
            onClick={() => fileInput.current?.click()}
            disabled={busy}
          >
            <FileImage className="h-4 w-4" /> Browse files
          </Button>
        </div>

        {/* Synthetic generator */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <Sparkles className="h-3.5 w-3.5 text-amber-400" /> Synthetic drawing generator
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Deterministic templates with seeded noise — includes one deliberate low-confidence
            misclassification so the review workflow is exercised end-to-end.
          </p>
          <div className="mt-4 space-y-2.5">
            {TEMPLATE_LIST.map((t) => (
              <button
                key={t.slug}
                onClick={() => handleCreateTemplate(t.slug)}
                disabled={busy}
                className="group flex w-full items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-left transition-colors hover:border-amber-500/40 hover:bg-amber-500/5 disabled:opacity-50"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-800 ring-1 ring-slate-700 group-hover:bg-amber-500/15 group-hover:ring-amber-500/40">
                  <Shapes className="h-4 w-4 text-slate-400 group-hover:text-amber-400" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200">{t.name}</div>
                  <div className="truncate text-[11px] text-slate-500">{t.difficulty} · {t.description}</div>
                </div>
                <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-slate-600 group-hover:text-amber-400" />
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Active pipeline */}
      {active && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-sm font-medium text-slate-100">{active.drawingNumber}</span>
                <StatusBadge status={status.data?.status ?? active.status} />
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                {active.title} · updated {formatDistanceToNow(new Date(active.updatedAt), { addSuffix: true })}
              </div>
            </div>
            <div className="flex gap-2">
              {(active.status === "uploaded" || active.status === "processing") && (
                <Button
                  size="sm"
                  onClick={() => handleProcess(active.id)}
                  disabled={active.status === "processing"}
                  className="gap-2 bg-amber-500 text-slate-950 hover:bg-amber-400"
                >
                  <Cog className="h-3.5 w-3.5" /> {active.status === "processing" ? "Processing…" : "Run pipeline"}
                </Button>
              )}
              {active.status === "review" && (
                <Button size="sm" onClick={() => { setView("review", { pidId: active.id }); }} className="gap-2 bg-sky-500 text-slate-950 hover:bg-sky-400">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Go to review
                </Button>
              )}
              {active.status === "approved" && (
                <Button size="sm" onClick={() => { setView("animation", { pidId: active.id }); }} className="gap-2 bg-emerald-500 text-slate-950 hover:bg-emerald-400">
                  <ArrowRight className="h-3.5 w-3.5" /> Open animation
                </Button>
              )}
            </div>
          </div>

          {/* progress */}
          <div className="mt-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>{pipeline?.stage === "complete" ? "Pipeline complete" : `Stage: ${pipeline?.stage ?? "queued"}`}</span>
              <span className="font-mono tabular-nums">{progress}%</span>
            </div>
            <Track value={progress} className="mt-1.5 h-2" color={active.status === "approved" ? "bg-emerald-500" : "bg-amber-500"} />
          </div>

          {/* stages */}
          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {(stages.length > 0 ? stages : [
              { name: "preprocess", label: "Preprocessing", status: "pending" },
              { name: "symbols", label: "Symbol detection", status: "pending" },
              { name: "text", label: "Text recognition", status: "pending" },
              { name: "lines", label: "Line tracing", status: "pending" },
              { name: "merge", label: "Merge & persist", status: "pending" },
            ] as PipelineStage[]).map((s, i) => {
              const Icon = STAGE_ICONS[s.name] ?? Cog;
              const done = s.status === "done" || (progress === 100 && active.status !== "uploaded");
              const running = s.status === "running";
              return (
                <div
                  key={s.name}
                  className={cn(
                    "rounded-lg border p-3 transition-colors",
                    done ? "border-emerald-500/30 bg-emerald-500/5" : running ? "border-amber-500/40 bg-amber-500/5" : "border-slate-800 bg-slate-950/40"
                  )}
                >
                  <div className="flex items-center gap-2">
                    {done ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : running ? <Loader2 className="h-4 w-4 animate-spin text-amber-400" /> : <Icon className="h-4 w-4 text-slate-600" />}
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{i + 1}. {s.name}</div>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">{s.label}</div>
                  {s.ms != null && <div className="mt-0.5 font-mono text-[10px] text-slate-600">{(s.ms / 1000).toFixed(1)}s cumulative</div>}
                </div>
              );
            })}
          </div>

          {/* result stats */}
          {(status.data?.componentCount ?? 0) > 0 && (
            <div className="mt-4 grid gap-3 grid-cols-2 md:grid-cols-4">
              <KpiCard label="Components" value={status.data?.componentCount ?? 0} sub="detected symbols persisted" accent="sky" />
              <KpiCard label="Connections" value={active.connectionCount} sub="traced lines" accent="violet" />
              <KpiCard label="Quality score" value={status.data?.qualityScore != null ? `${(status.data.qualityScore * 100).toFixed(0)}%` : "—"} sub="schematic clarity" accent="amber" />
              <KpiCard label="Pipeline time" value={pipeline?.totalMs != null ? `${(pipeline.totalMs / 1000).toFixed(1)}s` : "—"} sub="end-to-end (mock)" accent="emerald" />
            </div>
          )}
        </div>
      )}

      {/* Queue */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70">
        <div className="border-b border-slate-800 px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Digitization queue
        </div>
        <div className="max-h-64 overflow-y-auto pidiam-scroll">
          {(drawings.data?.drawings ?? []).map((d) => (
            <button
              key={d.id}
              onClick={() => setPid(d.id)}
              className={cn(
                "flex w-full items-center gap-3 border-t border-slate-800/60 px-4 py-2.5 text-left hover:bg-slate-800/40",
                d.id === active?.id && "bg-slate-800/60"
              )}
            >
              <span className="font-mono text-xs text-slate-300">{d.drawingNumber}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-slate-500">{d.title}</span>
              <StatusBadge status={d.status} />
              <span className="hidden font-mono text-[10px] text-slate-600 sm:inline">
                {formatDistanceToNow(new Date(d.createdAt), { addSuffix: true })}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
