"use client";

import * as React from "react";
import { toast } from "sonner";
import { Check, FileUp, Loader2, RefreshCw, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { ViewHeader } from "@/components/pidiam/view-header";
import { StatusPill } from "@/components/pidiam/status-pill";
import { Skeleton } from "@/components/pidiam/skeleton";
import type { PidiamViewProps } from "@/components/pidiam/view-props";
import { formatNumber, timeAgo } from "@/lib/utils";
import {
  useDetections,
  usePid,
  usePids,
  useProcessPid,
  useUploadPid,
} from "@/hooks/use-pidiam";

const STEPS = [
  "Preprocess",
  "Symbol detection",
  "OCR",
  "Line tracing",
  "Merge",
  "Persist",
] as const;

type Phase = "idle" | "uploading" | "processing" | "done" | "error";

export function DigitizeView({ navigate, setActivePid }: PidiamViewProps) {
  const [file, setFile] = React.useState<File | null>(null);
  const [dragOver, setDragOver] = React.useState(false);
  const [drawingNumber, setDrawingNumber] = React.useState("");
  const [phase, setPhase] = React.useState<Phase>("idle");
  const [newPidId, setNewPidId] = React.useState<string | null>(null);
  const [step, setStep] = React.useState(0);
  const [stepError, setStepError] = React.useState(false);

  const uploadPid = useUploadPid();
  const processPid = useProcessPid();
  const pidsQ = usePids();
  const newPidQ = usePid(newPidId);
  const detectionsQ = useDetections(phase === "done" ? newPidId : null);

  const inputRef = React.useRef<HTMLInputElement>(null);

  // fake timed stepper advance while the real POST runs
  React.useEffect(() => {
    if (phase !== "processing") return;
    const t = window.setInterval(() => {
      setStep((s) => Math.min(s + 1, STEPS.length - 1));
    }, 600);
    return () => window.clearInterval(t);
  }, [phase]);

  React.useEffect(() => {
    if (processPid.isSuccess && phase === "processing") {
      setStep(STEPS.length - 1);
      setPhase("done");
    }
    if (processPid.isError && phase === "processing") {
      setStepError(true);
      setPhase("error");
    }
  }, [processPid.isSuccess, processPid.isError, phase]);

  function pickFile(f: File | null): void {
    if (!f) return;
    if (!/\.(png|jpe?g|pdf|tif|tiff|svg|dwg)$/i.test(f.name)) {
      toast.error("Unsupported file type", {
        description: "Use PNG, JPG, PDF, TIFF, SVG or DWG.",
      });
      return;
    }
    setFile(f);
    if (!drawingNumber) {
      const base = f.name.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9-]/g, "-");
      setDrawingNumber(base.toUpperCase().slice(0, 24));
    }
  }

  async function handleUpload(): Promise<void> {
    if (!file) {
      toast.error("Select a drawing file first");
      return;
    }
    if (!drawingNumber.trim()) {
      toast.error("Drawing number is required");
      return;
    }
    setPhase("uploading");
    try {
      const pid = await uploadPid.mutateAsync({
        file,
        drawingNumber: drawingNumber.trim(),
      });
      const id = pid?.id ?? null;
      if (!id) throw new Error("Upload returned no drawing id");
      setNewPidId(id);
      setActivePid(id);
      setStep(0);
      setStepError(false);
      setPhase("processing");
      processPid.mutate({ id });
    } catch (err) {
      setPhase("idle");
      toast.error(`Upload failed: ${(err as Error).message}`);
    }
  }

  function reset(): void {
    setFile(null);
    setDrawingNumber("");
    setPhase("idle");
    setStep(0);
    setStepError(false);
    setNewPidId(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  const pid = newPidQ.data;
  const det = detectionsQ.data;
  const avgConf =
    det && det.symbols.length > 0
      ? det.symbols.reduce((acc, s) => acc + s.confidence, 0) / det.symbols.length
      : null;

  return (
    <div className="space-y-6">
      <ViewHeader
        title="Digitize"
        description="Upload a P&ID drawing, run the detection pipeline (symbols, OCR, line tracing) and land in review."
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* upload card */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Upload drawing</CardTitle>
            <CardDescription>
              Drop an image or PDF — the pipeline runs automatically after
              upload
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 p-4 pt-0">
            <div
              role="button"
              tabIndex={0}
              aria-label="Drawing dropzone — click to browse"
              onClick={() => inputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  inputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                pickFile(e.dataTransfer.files?.[0] ?? null);
              }}
              className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-8 text-center transition-colors ${
                dragOver
                  ? "border-primary bg-primary/10"
                  : "border-border hover:border-primary/40 hover:bg-accent/30"
              }`}
            >
              <FileUp className="h-8 w-8 text-muted-foreground" aria-hidden />
              <p className="text-sm text-muted-foreground">
                {file ? (
                  <span className="font-medium text-foreground">{file.name}</span>
                ) : (
                  "Drag & drop drawing here, or click to browse"
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                PNG · JPG · PDF · TIFF · SVG · DWG
              </p>
              <input
                ref={inputRef}
                type="file"
                accept=".png,.jpg,.jpeg,.pdf,.tif,.tiff,.svg,.dwg"
                className="hidden"
                aria-hidden
                tabIndex={-1}
                onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="drawing-number">Drawing number</Label>
              <Input
                id="drawing-number"
                placeholder="e.g. PID-1001-V1"
                value={drawingNumber}
                onChange={(e) => setDrawingNumber(e.target.value)}
                className="font-mono"
              />
            </div>

            <div className="flex items-center gap-2">
              <Button
                onClick={handleUpload}
                disabled={
                  uploadPid.isPending || phase === "processing" || !file
                }
              >
                {uploadPid.isPending ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <Upload />
                )}
                {uploadPid.isPending ? "Uploading…" : "Upload & process"}
              </Button>
              {phase !== "idle" && phase !== "uploading" ? (
                <Button variant="ghost" onClick={reset}>
                  Reset
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>

        {/* processing card */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Pipeline progress</CardTitle>
            <CardDescription>
              {phase === "idle"
                ? "Waiting for an upload"
                : phase === "uploading"
                  ? "Updrawing file…"
                  : phase === "processing"
                    ? "Running detection pipeline…"
                    : phase === "error"
                      ? "Pipeline failed"
                      : "Pipeline complete"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 p-4 pt-0">
            <ol className="space-y-2" aria-label="Pipeline steps">
              {STEPS.map((label, i) => {
                const done =
                  phase === "done" || (phase === "processing" && i < step);
                const active = phase === "processing" && i === step;
                const failed = phase === "error" && i === step;
                return (
                  <li
                    key={label}
                    className="flex items-center gap-3 rounded-md border border-border/60 bg-background/40 px-3 py-2"
                  >
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                        failed
                          ? "border-rose-500 bg-rose-500/20 text-rose-400"
                          : done
                            ? "border-emerald-500 bg-emerald-500/20 text-emerald-400"
                            : active
                              ? "border-primary text-primary"
                              : "border-border text-muted-foreground"
                      }`}
                      aria-hidden
                    >
                      {failed ? (
                        "×"
                      ) : done ? (
                        <Check className="h-3 w-3" />
                      ) : active ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <span className="text-[10px]">{i + 1}</span>
                      )}
                    </span>
                    <span
                      className={`text-sm ${
                        done || active ? "text-foreground" : "text-muted-foreground"
                      }`}
                    >
                      {label}
                    </span>
                    {active ? (
                      <Badge variant="amber" className="ml-auto">
                        running
                      </Badge>
                    ) : null}
                  </li>
                );
              })}
            </ol>

            {phase === "error" ? (
              <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                {(processPid.error as Error)?.message ??
                  "Processing failed — try again from the dashboard."}
              </div>
            ) : null}

            {phase === "done" && newPidId ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Metric
                    label="Symbols"
                    value={det ? det.symbols.length : "…"}
                  />
                  <Metric label="Texts" value={det ? det.texts.length : "…"} />
                  <Metric label="Lines" value={det ? det.lines.length : "…"} />
                  <Metric
                    label="Avg conf"
                    value={
                      detectionsQ.isLoading
                        ? "…"
                        : avgConf !== null
                          ? formatNumber(avgConf, 2)
                          : "—"
                    }
                  />
                </div>
                <div className="flex items-center justify-between rounded-md border border-border/60 bg-background/40 px-3 py-2">
                  <div>
                    <p className="text-xs font-medium">
                      {pid?.drawingNumber ?? newPidId}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Quality score:{" "}
                      {pid?.qualityScore !== null &&
                      pid?.qualityScore !== undefined
                        ? formatNumber(pid.qualityScore, 0)
                        : "—"}
                    </p>
                  </div>
                  <StatusPill status={pid?.status ?? "review"} />
                </div>
                <div className="flex gap-2">
                  <Button onClick={() => navigate("review")}>
                    Open review <Check />
                  </Button>
                  <Button variant="ghost" onClick={reset}>
                    Upload another
                  </Button>
                </div>
              </div>
            ) : null}

            {phase === "idle" ? (
              <div className="flex items-center gap-2 rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                The stepper animates while the real <code>/process</code> API
                call runs — results appear here.
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {/* existing drawings for context */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle>Existing drawings</CardTitle>
          <CardDescription>Library status at a glance</CardDescription>
        </CardHeader>
        <CardContent className="p-4 pt-0">
          {pidsQ.isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          ) : (pidsQ.data ?? []).length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">
              Nothing uploaded yet
            </p>
          ) : (
            <ul className="max-h-64 space-y-1.5 overflow-y-auto">
              {(pidsQ.data ?? []).map((p) => (
                <li
                  key={p.id}
                  className="flex items-center justify-between gap-3 rounded-md border border-border/60 bg-background/40 px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate font-mono text-xs font-medium">
                      {p.drawingNumber}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {p.componentCount} components · {timeAgo(p.updatedAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {p.status === "uploaded" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setActivePid(p.id);
                          setNewPidId(p.id);
                          setPhase("processing");
                          setStep(0);
                          setStepError(false);
                          processPid.mutate({ id: p.id });
                        }}
                      >
                        <RefreshCw /> Process
                      </Button>
                    ) : null}
                    <StatusPill status={p.status} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-md border border-border/60 bg-background/40 p-2 text-center">
      <p className="text-lg font-semibold tabular-nums leading-tight">{value}</p>
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
        {label}
      </p>
    </div>
  );
}
