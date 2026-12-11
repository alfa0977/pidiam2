"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  Check,
  Crosshair,
  Eye,
  ListChecks,
  PenTool,
  RefreshCw,
  Trash2,
  TriangleAlert,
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { ViewHeader } from "@/components/pidiam/view-header";
import {
  PidCanvas,
  detectionToCanvas,
} from "@/components/pidiam/pid-canvas";
import { Skeleton } from "@/components/pidiam/skeleton";
import { EmptyState, type PidiamViewProps } from "@/components/pidiam/view-props";
import { SYMBOL_TYPES, type SymbolDetection, type SymbolType } from "@/lib/pidiam/types";
import { formatNumber } from "@/lib/utils";
import { useDetections, useProcessPid, useUpdateDetections } from "@/hooks/use-pidiam";

const TYPE_LABEL: Record<SymbolType, string> = Object.fromEntries(
  SYMBOL_TYPES.map((t) => [t, t.replace(/_/g, " ")]),
) as Record<SymbolType, string>;

export function ReviewView({ pidId, navigate }: PidiamViewProps) {
  const detectionsQ = useDetections(pidId);
  const updateDetections = useUpdateDetections();
  const processPid = useProcessPid();

  const [minConf, setMinConf] = React.useState(60);
  const [typeFilter, setTypeFilter] = React.useState<string>("all");
  const [verifiedOnly, setVerifiedOnly] = React.useState(false);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [deletedIdx, setDeletedIdx] = React.useState<Set<number>>(new Set());
  const [form, setForm] = React.useState<{ type: SymbolType; tag: string; verified: boolean } | null>(null);

  const det = detectionsQ.data;
  const { components, connections } = React.useMemo(
    () => (det ? detectionToCanvas(det) : { components: [], connections: [] }),
    [det],
  );

  const symbols = det?.symbols ?? [];
  const selectedIndex = selectedId?.startsWith("sym-")
    ? Number(selectedId.slice(4))
    : null;
  const selected =
    selectedIndex !== null && Number.isInteger(selectedIndex)
      ? (symbols[selectedIndex] ?? null)
      : null;

  // sync correction form with the selected symbol
  React.useEffect(() => {
    if (selected) {
      setForm({
        type: selected.symbol_type,
        tag: selected.tag ?? "",
        verified: selected.is_verified,
      });
    } else {
      setForm(null);
    }
  }, [selectedId, det]); // eslint-disable-line react-hooks/exhaustive-deps

  // global Escape → deselect
  React.useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      if (e.key === "Escape") setSelectedId(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Enter → confirm while the form is focused
  function onPanelKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.key === "Enter" && selected && form) {
      e.preventDefault();
      confirmChanges();
    }
  }

  function confirmChanges(): void {
    if (!pidId || !form || selectedIndex === null || !det) return;
    const next: SymbolDetection[] = symbols
      .map((s, i) => {
        if (i === selectedIndex) {
          return {
            ...s,
            symbol_type: form.type,
            tag: form.tag.trim() === "" ? null : form.tag.trim(),
            is_verified: form.verified,
          };
        }
        return s;
      })
      .filter((_, i) => !deletedIdx.has(i));
    updateDetections.mutate(
      { id: pidId, symbols: next, texts: det.texts, lines: det.lines },
      {
        onSuccess: () => {
          setSelectedId(null);
          setDeletedIdx(new Set());
        },
      },
    );
  }

  function flagDelete(): void {
    if (selectedIndex === null) return;
    setDeletedIdx((prev) => new Set(prev).add(selectedIndex));
    toast.info("Flagged for deletion — Confirm to persist");
  }

  const filteredComponents = React.useMemo(() => {
    return components.filter((c) => {
      if (verifiedOnly && !(c.isVerified ?? false)) return false;
      if (typeFilter !== "all" && c.type !== typeFilter) return false;
      return true;
    });
  }, [components, verifiedOnly, typeFilter]);

  const pendingCount = symbols.filter((s) => !s.is_verified).length;
  const verifiedCount = symbols.length - pendingCount;
  const avgConf =
    symbols.length > 0
      ? symbols.reduce((a, s) => a + s.confidence, 0) / symbols.length
      : null;
  const lowConfCount = symbols.filter((s) => s.confidence < 0.75).length;

  const canvasOptions = React.useMemo(
    () => ({
      showLabels: true,
      showConfidence: true,
      interactive: true,
      selectedId,
      onSelect: (id: string | null) => setSelectedId(id),
      minConfidence: minConf / 100,
    }),
    [selectedId, minConf],
  );

  const underlay =
    det?.canvas && det.canvas.pageUrl
      ? { url: det.canvas.pageUrl, width: det.canvas.width, height: det.canvas.height }
      : null;

  function rerunDetection(): void {
    if (!pidId) return;
    const ok = window.confirm(
      "Re-run detection on this drawing? This re-runs the vision pipeline and discards manual edits.",
    );
    if (ok) processPid.mutate({ id: pidId });
  }

  if (!pidId) {
    return (
      <div className="space-y-6">
        <ViewHeader
          title="Review detections"
          description="Verify and correct symbol detections before DEXPI export."
        />
        <EmptyState
          title="No active drawing"
          hint="Select a drawing in the header, or upload one in Digitize."
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ViewHeader
        title="Review detections"
        description="Click a symbol to inspect and correct it. Symbols below the confidence threshold are dimmed."
        actions={
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate("editor")}
              disabled={!pidId}
            >
              <PenTool /> Edit drawing
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={rerunDetection}
              disabled={!pidId || processPid.isPending}
            >
              {processPid.isPending ? (
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
              ) : (
                <RefreshCw />
              )}
              Re-run detection
            </Button>
            <Badge variant="slate">
              <ListChecks /> {symbols.length} symbols
            </Badge>
            <Badge variant="emerald">
              <Check /> {verifiedCount} verified
            </Badge>
            <Badge variant="amber">
              <TriangleAlert /> {lowConfCount} low conf
            </Badge>
          </>
        }
      />

      {/* toolbar */}
      <Card>
        <CardContent className="grid grid-cols-1 gap-4 p-4 md:grid-cols-4">
          <div className="space-y-2">
            <Label htmlFor="conf-slider" className="text-xs text-muted-foreground">
              Min confidence: <span className="font-mono text-primary">{minConf}%</span>
            </Label>
            <Slider
              id="conf-slider"
              min={0}
              max={100}
              step={5}
              value={[minConf]}
              onValueChange={(v) => setMinConf(v[0] ?? minConf)}
              aria-label="Minimum confidence filter"
            />
          </div>
          <div className="space-y-2">
            <Label className="text-xs text-muted-foreground">Type filter</Label>
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger aria-label="Filter by symbol type">
                <SelectValue placeholder="All types" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {SYMBOL_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {TYPE_LABEL[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-3">
            <Switch
              id="verified-only"
              checked={verifiedOnly}
              onCheckedChange={setVerifiedOnly}
              aria-label="Show verified symbols only"
            />
            <Label htmlFor="verified-only" className="text-xs text-muted-foreground">
              Verified only
            </Label>
          </div>
          <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
            <Eye className="h-3.5 w-3.5" aria-hidden />
            {filteredComponents.length} shown ·{" "}
            {avgConf !== null ? `avg conf ${formatNumber(avgConf, 2)}` : "—"}
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_340px]">
        {/* canvas */}
        <Card className="overflow-hidden">
          <CardContent className="p-2">
            {detectionsQ.isLoading ? (
              <Skeleton className="h-[560px] w-full" />
            ) : detectionsQ.isError ? (
              <div className="p-4">
                <EmptyState
                  title="Detections unavailable"
                  hint={`${(detectionsQ.error as Error).message} — the drawing may not be processed yet. Run the pipeline in Digitize.`}
                />
              </div>
            ) : symbols.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  title="No detections for this drawing"
                  hint="Process the drawing first — the pipeline populates symbols, texts and lines."
                />
              </div>
            ) : (
              <PidCanvas
                components={filteredComponents}
                connections={connections}
                options={canvasOptions}
                underlay={underlay}
              />
            )}
          </CardContent>
        </Card>

        {/* correction panel */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Crosshair className="h-4 w-4 text-primary" aria-hidden />
              Correction
            </CardTitle>
            <CardDescription>
              {selected ? "Edit and confirm, or flag for deletion" : "Select a symbol on the canvas"}
            </CardDescription>
          </CardHeader>
          <CardContent
            className="space-y-4 p-4 pt-0"
            onKeyDown={onPanelKeyDown}
          >
            {!selected || !form ? (
              <div className="flex flex-col items-center gap-2 py-10 text-center text-xs text-muted-foreground">
                <Crosshair className="h-8 w-8 opacity-40" aria-hidden />
                <p>
                  Click any symbol on the canvas to inspect its detection and
                  correct the type, tag or verification state.
                </p>
                <p className="text-[11px]">
                  Keyboard: <kbd className="rounded border px-1">Enter</kbd>{" "}
                  confirm ·{" "}
                  <kbd className="rounded border px-1">Esc</kbd> deselect
                </p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-md border border-border/60 bg-background/40 p-2">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Confidence
                    </p>
                    <p
                      className={`font-mono text-sm font-semibold ${
                        selected.confidence < 0.75 ? "text-amber-400" : "text-emerald-400"
                      }`}
                    >
                      {formatNumber(selected.confidence, 2)}
                    </p>
                  </div>
                  <div className="rounded-md border border-border/60 bg-background/40 p-2">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Index
                    </p>
                    <p className="font-mono text-sm font-semibold">
                      #{(selectedIndex ?? 0) + 1}
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="sym-type">Symbol type</Label>
                  <Select
                    value={form.type}
                    onValueChange={(v) =>
                      setForm((f) => (f ? { ...f, type: v as SymbolType } : f))
                    }
                  >
                    <SelectTrigger id="sym-type" aria-label="Symbol type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {SYMBOL_TYPES.map((t) => (
                        <SelectItem key={t} value={t}>
                          {TYPE_LABEL[t]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="sym-tag">Tag</Label>
                  <Input
                    id="sym-tag"
                    placeholder="e.g. HV-101"
                    value={form.tag}
                    onChange={(e) =>
                      setForm((f) => (f ? { ...f, tag: e.target.value } : f))
                    }
                    className="font-mono"
                  />
                </div>

                <div className="flex items-center justify-between">
                  <Label htmlFor="sym-verified" className="text-xs text-muted-foreground">
                    Verified
                  </Label>
                  <Switch
                    id="sym-verified"
                    checked={form.verified}
                    onCheckedChange={(v) =>
                      setForm((f) => (f ? { ...f, verified: v } : f))
                    }
                  />
                </div>

                {deletedIdx.has(selectedIndex ?? -1) ? (
                  <div className="flex items-center gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    Flagged for deletion — Confirm to remove
                  </div>
                ) : null}

                <Separator />

                <div className="flex flex-wrap gap-2">
                  <Button
                    onClick={confirmChanges}
                    disabled={updateDetections.isPending}
                    size="sm"
                  >
                    {updateDetections.isPending ? (
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-primary-foreground border-t-transparent" />
                    ) : (
                      <Check />
                    )}
                    Confirm
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={flagDelete}
                    className="text-rose-400 hover:text-rose-300"
                  >
                    <Trash2 /> Delete
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedId(null)}
                  >
                    Cancel
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* pending queue */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-2 p-4">
          <p className="text-sm text-muted-foreground">
            Pending review queue:{" "}
            <span className="font-semibold text-foreground tabular-nums">
              {pendingCount}
            </span>{" "}
            symbol{pendingCount === 1 ? "" : "s"} awaiting verification
            {deletedIdx.size > 0 ? (
              <span className="text-rose-400">
                {" "}
                · {deletedIdx.size} flagged for deletion
              </span>
            ) : null}
          </p>
          <Badge variant={pendingCount === 0 ? "emerald" : "amber"}>
            {pendingCount === 0 ? "Queue clear" : "Review needed"}
          </Badge>
        </CardContent>
      </Card>
    </div>
  );
}
