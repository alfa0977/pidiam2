"use client";

/**
 * Detection Review (agent-source.md T-140..144): human review/correction UI
 * over the detected drawing raster. Symbol overlays + line overlays on an
 * SVG layer, zoom & pan, per-symbol corrections, bulk verify and approve.
 *
 * Structure: ReviewView resolves the active drawing (review/approved pool),
 * ReviewWorkbench holds all per-drawing state and is remounted via key on
 * drawing change (no reset effects needed).
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ComponentRow, type DrawingSummary } from "@/lib/pidiam-api";
import { usePidiamStore } from "@/lib/pidiam-store";
import { SYMBOL_TYPES, symbolCategory } from "@/lib/pidiam/contracts";
import {
  ConfidenceBar,
  EmptyState,
  MetricRow,
  PidSelector,
  SectionHeader,
  StatusBadge,
  Track,
  TypeBadge,
} from "@/components/pidiam/common/widgets";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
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
import {
  BadgeCheck,
  CheckSquare,
  Lock,
  MousePointerClick,
  RotateCcw,
  Save,
  Search,
  Trash2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

/** SVG overlay stroke color per symbol category. */
const CATEGORY_HEX: Record<string, string> = {
  equipment: "#fbbf24",
  valve: "#34d399",
  instrument: "#a78bfa",
  piping: "#94a3b8",
};

const TYPE_FILTERS = [
  { value: "all", label: "All" },
  { value: "equipment", label: "Equipment" },
  { value: "valve", label: "Valves" },
  { value: "instrument", label: "Instruments" },
] as const;

type CategoryFilter = (typeof TYPE_FILTERS)[number]["value"];

interface Correction {
  id: string;
  type?: string;
  tag?: string | null;
  isVerified?: boolean;
  deleted?: boolean;
}

interface PathPoint {
  x: number;
  y: number;
}

function parsePath(json: string | null): PathPoint[] {
  if (!json) return [];
  try {
    const arr: unknown = JSON.parse(json);
    if (!Array.isArray(arr)) return [];
    return arr.filter(
      (p): p is PathPoint =>
        !!p && typeof (p as PathPoint).x === "number" && typeof (p as PathPoint).y === "number"
    );
  } catch {
    return [];
  }
}

function lineStyle(type: string): { stroke: string; dashed: boolean } {
  if (type === "signal") return { stroke: "#64748b", dashed: true };
  if (type === "electrical") return { stroke: "#a78bfa", dashed: true };
  return { stroke: "#38bdf8", dashed: false };
}

export function ReviewView() {
  const storePidId = usePidiamStore((s) => s.pidId);
  const setPid = usePidiamStore((s) => s.setPid);

  const drawingsQuery = useQuery({
    queryKey: ["pids"],
    queryFn: api.listPids,
    refetchInterval: 6000,
  });

  const pool: DrawingSummary[] = useMemo(
    () =>
      (drawingsQuery.data?.drawings ?? []).filter(
        (d) => d.status === "review" || d.status === "approved"
      ),
    [drawingsQuery.data]
  );

  const pidId = useMemo(() => {
    if (storePidId && pool.some((d) => d.id === storePidId)) return storePidId;
    return pool.find((d) => d.status === "review")?.id ?? pool[0]?.id ?? null;
  }, [storePidId, pool]);

  const drawing = pool.find((d) => d.id === pidId);

  if (drawingsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 animate-pulse rounded-lg bg-slate-900/70" />
        <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
          <div className="h-[520px] animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
          <div className="h-[520px] animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
        </div>
      </div>
    );
  }

  if (!pidId || !drawing) {
    return (
      <div className="space-y-4">
        <SectionHeader
          title="Detection Review"
          description="Verify and correct the symbols detected by the digitization pipeline"
        />
        <EmptyState
          title="No drawings ready for review"
          description="Digitize a drawing first — once the detection pipeline finishes, the drawing lands here for human review."
          action={
            <Button
              onClick={() => usePidiamStore.getState().setView("digitize")}
              className="gap-2 bg-amber-500 text-slate-950 hover:bg-amber-400"
            >
              Go to Digitize
            </Button>
          }
        />
      </div>
    );
  }

  const readOnly = drawing.status === "approved";

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Detection Review"
        description={`${drawing.drawingNumber} — ${drawing.title ?? "untitled"} · verify symbols, fix tags and types, then approve`}
        right={
          <>
            <PidSelector
              onSelect={setPid}
              filter={(d) => d.status === "review" || d.status === "approved"}
              value={pidId}
            />
            <StatusBadge status={drawing.status} />
          </>
        }
      />

      {readOnly && (
        <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          <Lock className="h-4 w-4 shrink-0" />
          <span>Approved — corrections disabled (create a copy via Digitize)</span>
        </div>
      )}

      <ReviewWorkbench key={pidId} pidId={pidId} drawing={drawing} readOnly={readOnly} />
    </div>
  );
}

// ═══ Per-drawing workbench (remounts on drawing change) ═══════════════════════

function ReviewWorkbench({
  pidId,
  drawing,
  readOnly,
}: {
  pidId: string;
  drawing: DrawingSummary;
  readOnly: boolean;
}) {
  const role = usePidiamStore((s) => s.role);
  const setView = usePidiamStore((s) => s.setView);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const detectionsQuery = useQuery({
    queryKey: ["detections", pidId],
    queryFn: () => api.getDetections(pidId),
  });

  // ── local view state ──────────────────────────────────────────────────────
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [corrections, setCorrections] = useState<Record<string, Correction>>({});
  const [confidenceThreshold, setConfidenceThreshold] = useState(0);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [draft, setDraft] = useState<{ tag: string; type: string; isVerified: boolean }>({
    tag: "",
    type: "",
    isVerified: false,
  });
  const [imgFailed, setImgFailed] = useState(false);
  const [vp, setVp] = useState({ z: 1, x: 0, y: 0 }); // zoom + pan
  const [searchQuery, setSearchQuery] = useState("");
  const [searchIdx, setSearchIdx] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // ── components merged with pending corrections ────────────────────────────
  const components: (ComponentRow & { deleted: boolean })[] = useMemo(() => {
    const rows = detectionsQuery.data?.components ?? [];
    return rows.map((c) => {
      const corr = corrections[c.id];
      if (!corr) return { ...c, deleted: false };
      return {
        ...c,
        componentType: corr.type ?? c.componentType,
        tagNumber: corr.tag !== undefined ? corr.tag : c.tagNumber,
        isVerified: corr.isVerified ?? c.isVerified,
        deleted: corr.deleted ?? false,
      };
    });
  }, [detectionsQuery.data, corrections]);

  const live = useMemo(() => components.filter((c) => !c.deleted), [components]);
  const selected = live.find((c) => c.id === selectedId) ?? null;

  // ── symbol search (tag / type, case-insensitive) ──────────────────────────
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return live.filter(
      (c) =>
        (c.tagNumber ?? "").toLowerCase().includes(q) ||
        c.componentType.toLowerCase().includes(q) ||
        c.componentType.replace(/_/g, " ").toLowerCase().includes(q)
    );
  }, [live, searchQuery]);
  const matchIds = useMemo(() => new Set(searchMatches.map((m) => m.id)), [searchMatches]);
  const searching = searchQuery.trim().length > 0;

  const total = live.length;
  const verified = live.filter((c) => c.isVerified).length;
  const texts = detectionsQuery.data?.detection?.texts.length ?? 0;
  const connections = detectionsQuery.data?.connections ?? [];

  const needsAttention = useMemo(
    () =>
      live
        .filter((c) => !c.isVerified && (c.confidenceScore ?? 0) < 0.7)
        .sort((a, b) => (a.confidenceScore ?? 0) - (b.confidenceScore ?? 0)),
    [live]
  );

  const visibleComponents = useMemo(
    () =>
      live.filter((c) => {
        const hasBbox = c.bboxX1 != null && c.bboxY1 != null && c.bboxX2 != null && c.bboxY2 != null;
        if (!hasBbox) return false;
        // Search matches bypass the confidence/category filters (find-ability).
        if (matchIds.has(c.id)) return true;
        if ((c.confidenceScore ?? 0) < confidenceThreshold) return false;
        if (categoryFilter !== "all" && symbolCategory(c.componentType) !== categoryFilter) {
          return false;
        }
        return true;
      }),
    [live, confidenceThreshold, categoryFilter, matchIds]
  );

  const polylines = useMemo(
    () =>
      connections
        .map((conn) => ({ conn, pts: parsePath(conn.pathJson) }))
        .filter((x) => x.pts.length >= 2),
    [connections]
  );

  // ── mutations ──────────────────────────────────────────────────────────────
  const saveMutation = useMutation({
    mutationFn: (cs: Correction[]) => api.putCorrections(pidId, cs, false),
    onSuccess: (res) => {
      setCorrections({});
      queryClient.invalidateQueries({ queryKey: ["detections", pidId] });
      queryClient.invalidateQueries({ queryKey: ["pids"] });
      toast({
        title: "Corrections saved",
        description: `${res.applied} symbol(s) updated · ${res.deleted} deleted.`,
      });
    },
    onError: (e) => {
      toast({ title: "Failed to save corrections", description: String(e), variant: "destructive" });
    },
  });

  const approveMutation = useMutation({
    mutationFn: async () => {
      const pending = Object.values(corrections);
      if (pending.length > 0) {
        await api.putCorrections(pidId, pending, false);
      }
      return api.approvePid(pidId);
    },
    onSuccess: (res) => {
      setCorrections({});
      queryClient.invalidateQueries();
      toast({
        title: "Drawing approved",
        description: `DEXPI model + states generated. Flow ${
          res.flow.converged ? "converged" : "did NOT converge"
        } in ${res.flow.iterations} iterations.`,
      });
      setView("model", { pidId });
    },
    onError: (e) => {
      toast({ title: "Approval failed", description: String(e), variant: "destructive" });
    },
  });

  // ── selection (sets id + edit draft together) ─────────────────────────────
  const select = (id: string | null) => {
    setSelectedId(id);
    const c = id ? live.find((x) => x.id === id) : null;
    setDraft({
      tag: c?.tagNumber ?? "",
      type: c?.componentType ?? "",
      isVerified: c?.isVerified ?? false,
    });
  };

  const selectNextUnverified = (currentId?: string) => {
    const n = live.length;
    if (n === 0) return;
    const start = currentId ? live.findIndex((c) => c.id === currentId) : -1;
    for (let i = 1; i <= n; i++) {
      const cand = live[(start + i + n) % n];
      if (cand && !cand.isVerified) {
        select(cand.id);
        return;
      }
    }
    select(null); // everything verified
  };

  const stageCorrection = (c: Correction) => {
    if (readOnly) return;
    const next = { ...corrections, [c.id]: { ...corrections[c.id], ...c } };
    setCorrections(next);
    saveMutation.mutate(Object.values(next));
  };

  const saveDraft = () => {
    if (!selected) return;
    stageCorrection({
      id: selected.id,
      type: draft.type || selected.componentType,
      tag: draft.tag,
      isVerified: draft.isVerified,
    });
  };

  const verifyAndNext = () => {
    if (!selected) return;
    stageCorrection({
      id: selected.id,
      type: draft.type || selected.componentType,
      tag: draft.tag,
      isVerified: true,
    });
    selectNextUnverified(selected.id);
  };

  const deleteSelected = () => {
    if (!selectedId) return;
    stageCorrection({ id: selectedId, deleted: true });
    select(null);
    toast({
      title: "Symbol marked for deletion",
      description: "The symbol is removed once corrections are saved.",
    });
  };

  const verifyAllHigh = () => {
    if (readOnly) return;
    const next = { ...corrections };
    let count = 0;
    for (const c of components) {
      if (!c.deleted && !c.isVerified && (c.confidenceScore ?? 0) >= 0.9) {
        next[c.id] = { ...next[c.id], id: c.id, isVerified: true };
        count++;
      }
    }
    if (count === 0) {
      toast({
        title: "Nothing to verify",
        description: "No unverified components with confidence ≥ 90%.",
      });
      return;
    }
    setCorrections(next);
    saveMutation.mutate(Object.values(next));
  };

  // ── canvas interaction refs (zoom / pan / pinch) ───────────────────────────
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ sx: number; sy: number; vx: number; vy: number } | null>(null);
  const draggedRef = useRef(false);
  /** Active touch pointers (two-finger pinch-zoom + pan). */
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    dist: number;
    z: number;
    x: number;
    y: number;
    mx: number;
    my: number;
  } | null>(null);

  // ── view helpers: zoom step, center-on-symbol, search cycling ─────────────
  const zoomStep = (dir: 1 | -1) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const mx = rect ? rect.width / 2 : 0;
    const my = rect ? rect.height / 2 : 0;
    setVp((v) => {
      const nz = Math.min(5, Math.max(1, v.z * (dir > 0 ? 1.3 : 1 / 1.3)));
      const k = nz / v.z;
      return { z: nz, x: mx - (mx - v.x) * k, y: my - (my - v.y) * k };
    });
  };

  /** Center + frame a symbol at ~35% of the canvas (SVG 1600×1000 → px). */
  const centerOnComponent = (c: ComponentRow) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || c.bboxX1 == null || c.bboxY1 == null || c.bboxX2 == null || c.bboxY2 == null) return;
    const bw = Math.max(6, (c.bboxX2 as number) - (c.bboxX1 as number));
    const bh = Math.max(6, (c.bboxY2 as number) - (c.bboxY1 as number));
    const z = Math.min(4, Math.max(1, Math.min((1600 / bw) * 0.35, (1000 / bh) * 0.35)));
    const fx = ((c.bboxX1 as number) + (c.bboxX2 as number)) / 2 / 1600;
    const fy = ((c.bboxY1 as number) + (c.bboxY2 as number)) / 2 / 1000;
    setVp({ z, x: rect.width / 2 - z * fx * rect.width, y: rect.height / 2 - z * fy * rect.height });
  };

  const cycleSearch = () => {
    const n = searchMatches.length;
    if (n === 0) return;
    const idx = searchIdx % n;
    const m = searchMatches[idx];
    setSearchIdx(idx + 1);
    select(m.id);
    centerOnComponent(m);
  };

  // ── keyboard shortcuts ─────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const inField =
        !!t &&
        (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" ||
          t.isContentEditable);
      // "/" focuses symbol search from anywhere (not while typing).
      if (e.key === "/" && !inField) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (inField) {
        // Escape inside the search box clears it.
        if (e.key === "Escape" && t === searchInputRef.current) {
          setSearchQuery("");
          searchInputRef.current?.blur();
        }
        return;
      }
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        zoomStep(1);
        return;
      }
      if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        zoomStep(-1);
        return;
      }
      if (!selectedId) return;
      if (e.key === "Escape") {
        select(null);
      } else if (e.key === "Enter") {
        e.preventDefault();
        verifyAndNext();
      } else if (e.key === "Delete") {
        e.preventDefault();
        deleteSelected();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, select, verifyAndNext, deleteSelected, cycleSearch, zoomStep]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      setVp((v) => {
        const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
        const nz = Math.min(5, Math.max(1, v.z * factor));
        const k = nz / v.z;
        // keep the content point under the cursor fixed
        return { z: nz, x: mx - (mx - v.x) * k, y: my - (my - v.y) * k };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const resetView = () => setVp({ z: 1, x: 0, y: 0 });

  const canApprove = role === "engineer" || role === "admin";
  const pendingCount = Object.keys(corrections).length;
  const imgSrc = `/api/v1/pids/${pidId}/image?t=${encodeURIComponent(drawing.updatedAt ?? "0")}`;

  return (
    <>
      {/* header stats bar */}
      <div className="flex flex-wrap items-center gap-2">
        <StatChip label="symbols" value={total} />
        <div className="flex min-w-[190px] items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            verified
          </span>
          <span className="font-mono text-xs tabular-nums text-slate-200">
            {verified}/{total}
          </span>
          <Track
            value={total > 0 ? (verified / total) * 100 : 0}
            className="w-20"
            color="bg-emerald-500"
          />
        </div>
        <StatChip label="texts" value={texts} />
        <StatChip label="lines" value={connections.length} />
        {pendingCount > 0 && (
          <span className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] text-amber-300">
            {pendingCount} correction{pendingCount > 1 ? "s" : ""} pending
          </span>
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
        {/* ─── Canvas column ─── */}
        <div className="min-w-0 space-y-3">
          {/* toolbar */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              <Input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchIdx(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    cycleSearch();
                  } else if (e.key === "Escape") {
                    setSearchQuery("");
                  }
                }}
                placeholder="Find symbol…"
                aria-label="Find symbol by tag or type"
                title="Find symbol by tag or type — Enter cycles matches, Esc clears"
                className="h-8 w-44 border-slate-700 bg-slate-950 pl-8 pr-14 font-mono text-xs text-slate-200"
              />
              {searching && (
                <span className="pointer-events-none absolute right-2.5 font-mono text-[10px] tabular-nums text-amber-300/90">
                  {searchMatches.length === 0 ? "0" : `${searchMatches.length} hit${searchMatches.length > 1 ? "s" : ""}`}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Confidence ≥
              </span>
              <Slider
                value={[confidenceThreshold]}
                min={0}
                max={1}
                step={0.05}
                onValueChange={(v) => setConfidenceThreshold(v[0])}
                className="w-28"
                aria-label="Minimum confidence filter"
              />
              <span className="font-mono text-xs tabular-nums text-amber-300">
                {confidenceThreshold.toFixed(2)}
              </span>
            </div>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={categoryFilter}
              onValueChange={(v) => {
                if (v) setCategoryFilter(v as CategoryFilter);
              }}
              aria-label="Symbol category filter"
            >
              {TYPE_FILTERS.map((f) => (
                <ToggleGroupItem
                  key={f.value}
                  value={f.value}
                  className="border-slate-700 bg-slate-900 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-200 data-[state=on]:border-amber-500/50 data-[state=on]:bg-amber-500/15 data-[state=on]:text-amber-300"
                >
                  {f.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <div className="ml-auto flex items-center gap-1.5">
              <span className="w-11 text-right font-mono text-xs tabular-nums text-slate-300">
                {Math.round(vp.z * 100)}%
              </span>
              <Button
                size="icon"
                variant="outline"
                aria-label="Zoom out"
                title="Zoom out ( − )"
                className="h-7 w-7 border-slate-700 bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-amber-300"
                onClick={() => zoomStep(-1)}
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="icon"
                variant="outline"
                aria-label="Zoom in"
                title="Zoom in ( + )"
                className="h-7 w-7 border-slate-700 bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-amber-300"
                onClick={() => zoomStep(1)}
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 border-slate-700 bg-slate-900 px-2 text-[11px] text-slate-300 hover:bg-slate-800"
                onClick={resetView}
              >
                <RotateCcw className="h-3 w-3" /> Reset
              </Button>
            </div>
          </div>

          {/* canvas */}
          <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
            <div
              ref={canvasRef}
              className={cn(
                "relative aspect-[16/10] touch-none select-none",
                vp.z > 1 || vp.x !== 0 || vp.y !== 0
                  ? "cursor-grab active:cursor-grabbing"
                  : "cursor-default"
              )}
              role="application"
              aria-label="Detection review canvas — scroll or pinch to zoom, drag to pan, double-click to reset"
              onPointerDown={(e) => {
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  /* capture is best-effort */
                }
                pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
                if (pointersRef.current.size === 2) {
                  // two fingers down → start a pinch (cancels single drag)
                  const [p1, p2] = Array.from(pointersRef.current.values());
                  const rect = canvasRef.current?.getBoundingClientRect();
                  dragRef.current = null;
                  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
                  if (rect && dist > 0) {
                    pinchRef.current = {
                      dist,
                      mx: (p1.x + p2.x) / 2 - rect.left,
                      my: (p1.y + p2.y) / 2 - rect.top,
                      z: vp.z,
                      x: vp.x,
                      y: vp.y,
                    };
                  }
                } else if (pointersRef.current.size === 1) {
                  dragRef.current = { sx: e.clientX, sy: e.clientY, vx: vp.x, vy: vp.y };
                  draggedRef.current = false;
                }
              }}
              onPointerMove={(e) => {
                if (pointersRef.current.has(e.pointerId)) {
                  pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
                }
                // pinch: zoom around the moving midpoint, scaled by finger distance
                if (pinchRef.current && pointersRef.current.size >= 2) {
                  const [p1, p2] = Array.from(pointersRef.current.values());
                  const rect = canvasRef.current?.getBoundingClientRect();
                  if (!rect) return;
                  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
                  const mx = (p1.x + p2.x) / 2 - rect.left;
                  const my = (p1.y + p2.y) / 2 - rect.top;
                  const p = pinchRef.current;
                  const nz = Math.min(5, Math.max(1, p.z * (dist / (p.dist || 1))));
                  const k = nz / p.z;
                  setVp({ z: nz, x: mx - (p.mx - p.x) * k, y: my - (p.my - p.y) * k });
                  draggedRef.current = true;
                  return;
                }
                const d = dragRef.current;
                if (!d) return;
                const dx = e.clientX - d.sx;
                const dy = e.clientY - d.sy;
                if (Math.abs(dx) + Math.abs(dy) > 3) draggedRef.current = true;
                setVp((v) => ({ ...v, x: d.vx + dx, y: d.vy + dy }));
              }}
              onPointerUp={(e) => {
                pointersRef.current.delete(e.pointerId);
                if (pointersRef.current.size < 2) pinchRef.current = null;
                if (pointersRef.current.size === 0) dragRef.current = null;
              }}
              onPointerCancel={(e) => {
                pointersRef.current.delete(e.pointerId);
                pinchRef.current = null;
                dragRef.current = null;
              }}
              onPointerLeave={() => {
                dragRef.current = null;
              }}
              onDoubleClick={resetView}
              onClick={() => {
                if (!draggedRef.current) select(null);
              }}
            >
              <div
                className="absolute inset-0"
                style={{
                  transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.z})`,
                  transformOrigin: "0 0",
                }}
              >
                {imgFailed ? (
                  <div className="h-full w-full bg-[repeating-linear-gradient(45deg,#0f172a_0px,#0f172a_24px,#111a2e_24px,#111a2e_48px)]" />
                ) : (
                  <img
                    src={imgSrc}
                    alt={`Raster of drawing ${drawing.drawingNumber}`}
                    className="pointer-events-none absolute inset-0 h-full w-full select-none"
                    draggable={false}
                    onError={() => setImgFailed(true)}
                  />
                )}
                <svg
                  viewBox="0 0 1600 1000"
                  className="absolute inset-0 h-full w-full"
                  aria-hidden="true"
                >
                  {/* line overlays */}
                  {polylines.map(({ conn, pts }) => {
                    const ls = lineStyle(conn.connectionType);
                    return (
                      <g key={conn.id} pointerEvents="none">
                        <polyline
                          points={pts.map((p) => `${p.x},${p.y}`).join(" ")}
                          fill="none"
                          stroke={ls.stroke}
                          strokeOpacity={ls.dashed ? 0.7 : 0.4}
                          strokeWidth={2}
                          strokeDasharray={ls.dashed ? "8 6" : undefined}
                        />
                        <circle cx={pts[0].x} cy={pts[0].y} r={3} fill={ls.stroke} fillOpacity={0.8} />
                        <circle
                          cx={pts[pts.length - 1].x}
                          cy={pts[pts.length - 1].y}
                          r={3}
                          fill={ls.stroke}
                          fillOpacity={0.8}
                        />
                      </g>
                    );
                  })}

                  {/* symbol overlays */}
                  {visibleComponents.map((c) => {
                    const x1 = c.bboxX1 as number;
                    const y1 = c.bboxY1 as number;
                    const x2 = c.bboxX2 as number;
                    const y2 = c.bboxY2 as number;
                    const w = Math.max(6, x2 - x1);
                    const h = Math.max(6, y2 - y1);
                    const cat = symbolCategory(c.componentType);
                    const lowConf = (c.confidenceScore ?? 0) < 0.7;
                    const stroke = lowConf ? "#fb7185" : CATEGORY_HEX[cat] ?? "#94a3b8";
                    const isSelected = c.id === selectedId;
                    const isMatch = searching && matchIds.has(c.id);
                    const dimmed = searching && !isMatch;
                    return (
                      <g
                        key={c.id}
                        className="cursor-pointer"
                        opacity={dimmed ? 0.28 : 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!draggedRef.current) select(c.id);
                        }}
                      >
                        {isMatch && (
                          <rect
                            x={x1 - 5}
                            y={y1 - 5}
                            width={w + 10}
                            height={h + 10}
                            rx={5}
                            fill="rgba(251,191,36,0.12)"
                            stroke="#fbbf24"
                            strokeWidth={1}
                            className="animate-pulse"
                            pointerEvents="none"
                          />
                        )}
                        <rect
                          x={x1}
                          y={y1}
                          width={w}
                          height={h}
                          rx={3}
                          fill={isSelected ? "rgba(251,191,36,0.10)" : isMatch ? "rgba(251,191,36,0.06)" : "transparent"}
                          stroke={isMatch ? "#fbbf24" : stroke}
                          strokeWidth={isMatch ? 3 : isSelected ? 2.5 : 1.5}
                          strokeDasharray={c.isVerified ? undefined : "6 4"}
                        />
                        {c.isVerified && (
                          <g pointerEvents="none">
                            <circle cx={x2} cy={y1} r={9} fill="#052e16" stroke="#34d399" strokeWidth={1.5} />
                            <text
                              x={x2}
                              y={y1 + 4}
                              textAnchor="middle"
                              fontSize={12}
                              fill="#34d399"
                              fontFamily="var(--font-geist-mono), monospace"
                            >
                              ✓
                            </text>
                          </g>
                        )}
                        {c.tagNumber && (
                          <text
                            x={x1}
                            y={Math.max(10, y1 - 5)}
                            fontSize={11}
                            fill={isMatch ? "#fbbf24" : "cbd5e1"}
                            fontFamily="var(--font-geist-mono), monospace"
                            pointerEvents="none"
                          >
                            {c.tagNumber}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>

              {/* loading / error overlays */}
              {detectionsQuery.isLoading && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/70 text-sm text-slate-400">
                  <div className="h-5 w-5 animate-pulse rounded-full bg-amber-500/60" />
                  <span className="ml-3">Loading detections…</span>
                </div>
              )}
              {detectionsQuery.isError && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 px-6 text-center text-sm text-rose-400">
                  Failed to load detections: {String(detectionsQuery.error)}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-800 px-3 py-2 text-[10px] text-slate-600">
              <span>wheel = zoom · drag = pan · pinch = zoom · dbl-click = reset</span>
              <span className="font-mono text-slate-600">/ = find symbol</span>
              <span className="ml-auto flex items-center gap-1.5">
                <MousePointerClick className="h-3 w-3" /> click a symbol to correct it
              </span>
            </div>
          </div>
        </div>

        {/* ─── Correction panel ─── */}
        <div className="space-y-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            {selected ? (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-mono text-base font-semibold text-amber-300">
                      {selected.tagNumber ?? "(no tag)"}
                    </div>
                    <div className="mt-1.5">
                      <TypeBadge type={selected.componentType} />
                    </div>
                  </div>
                  {selected.isVerified && <BadgeCheck className="h-5 w-5 shrink-0 text-emerald-400" />}
                </div>

                <div className="mt-3">
                  <ConfidenceBar value={selected.confidenceScore ?? 0} />
                </div>

                {selected.bboxX1 != null ? (
                  <>
                    <MetricRow
                      label="bbox"
                      value={`${selected.bboxX1},${selected.bboxY1} → ${selected.bboxX2},${selected.bboxY2}`}
                    />
                    <MetricRow
                      label="size"
                      value={`${(selected.bboxX2 ?? 0) - (selected.bboxX1 ?? 0)} × ${
                        (selected.bboxY2 ?? 0) - (selected.bboxY1 ?? 0)
                      } px`}
                    />
                  </>
                ) : (
                  <MetricRow label="bbox" value="—" />
                )}

                <div className="mt-4 space-y-3 border-t border-slate-800 pt-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="corr-tag" className="text-[11px] uppercase tracking-wider text-slate-500">
                      Tag
                    </Label>
                    <Input
                      id="corr-tag"
                      value={draft.tag}
                      disabled={readOnly}
                      onChange={(e) => setDraft((d) => ({ ...d, tag: e.target.value }))}
                      className="h-8 border-slate-700 bg-slate-950 font-mono text-xs text-slate-200"
                      placeholder="ISA-5.1 tag, e.g. P-101A"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-[11px] uppercase tracking-wider text-slate-500">Type</Label>
                    <Select
                      value={draft.type}
                      disabled={readOnly}
                      onValueChange={(v) => setDraft((d) => ({ ...d, type: v }))}
                    >
                      <SelectTrigger className="h-8 border-slate-700 bg-slate-950 font-mono text-xs text-slate-200">
                        <SelectValue placeholder="Select symbol type" />
                      </SelectTrigger>
                      <SelectContent className="max-h-72 border-slate-700 bg-slate-900 text-slate-200">
                        {SYMBOL_TYPES.map((t) => (
                          <SelectItem key={t} value={t} className="font-mono text-xs">
                            {t.replace(/_/g, " ")}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-center justify-between">
                    <Label
                      htmlFor="corr-verified"
                      className="text-[11px] uppercase tracking-wider text-slate-500"
                    >
                      Verified
                    </Label>
                    <Switch
                      id="corr-verified"
                      checked={draft.isVerified}
                      disabled={readOnly}
                      onCheckedChange={(v) => setDraft((d) => ({ ...d, isVerified: v }))}
                      aria-label="Mark symbol as verified"
                    />
                  </div>
                </div>

                <div className="mt-4 space-y-2">
                  <Button
                    onClick={saveDraft}
                    disabled={readOnly || saveMutation.isPending}
                    className="w-full gap-2 bg-amber-500 text-slate-950 hover:bg-amber-400"
                  >
                    <Save className="h-4 w-4" /> Save correction
                  </Button>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      onClick={verifyAndNext}
                      disabled={readOnly || saveMutation.isPending}
                      variant="outline"
                      className="gap-1.5 border-emerald-500/40 bg-emerald-500/10 text-[11px] text-emerald-300 hover:bg-emerald-500/20"
                    >
                      <CheckSquare className="h-3.5 w-3.5" /> Verify &amp; next
                    </Button>
                    <Button
                      onClick={deleteSelected}
                      disabled={readOnly || saveMutation.isPending}
                      variant="outline"
                      className="gap-1.5 border-rose-500/40 bg-rose-500/10 text-[11px] text-rose-300 hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete symbol
                    </Button>
                  </div>
                  <p className="pt-0.5 text-[10px] text-slate-600">
                    Shortcuts: <span className="font-mono text-slate-500">Enter</span> save &amp; next
                    · <span className="font-mono text-slate-500">Del</span> remove ·{" "}
                    <span className="font-mono text-slate-500">Esc</span> deselect ·{" "}
                    <span className="font-mono text-slate-500">/</span> find
                  </p>
                </div>
              </>
            ) : (
              <>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Review summary
                </div>
                <div className="mt-2">
                  <MetricRow label="components" value={total} />
                  <MetricRow label="verified" value={`${verified} / ${total}`} />
                  <Track
                    value={total > 0 ? (verified / total) * 100 : 0}
                    className="mt-1.5 mb-2"
                    color="bg-emerald-500"
                  />
                  <MetricRow label="texts detected" value={texts} />
                  <MetricRow label="connections" value={connections.length} />
                </div>

                <div className="mt-4">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Needs attention
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      unverified &lt; 70% conf
                    </span>
                  </div>
                  <div className="pidiam-scroll mt-2 max-h-64 space-y-1 overflow-y-auto pr-1">
                    {needsAttention.map((c) => (
                      <button
                        key={c.id}
                        onClick={() => select(c.id)}
                        className="flex w-full items-center gap-2 rounded-md border border-slate-800 bg-slate-950/60 px-2 py-1.5 text-left transition-colors hover:border-amber-500/40 hover:bg-amber-500/5"
                      >
                        <span className="font-mono text-xs text-slate-200">
                          {c.tagNumber ?? "(no tag)"}
                        </span>
                        <TypeBadge type={c.componentType} className="ml-auto" />
                        <span className="font-mono text-[11px] tabular-nums text-rose-400">
                          {Math.round((c.confidenceScore ?? 0) * 100)}%
                        </span>
                      </button>
                    ))}
                    {needsAttention.length === 0 && (
                      <div className="rounded-md border border-dashed border-slate-700 px-2 py-3 text-center text-[11px] text-slate-500">
                        No low-confidence stragglers — solid detection.
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* bulk + approve actions */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Drawing actions
            </div>
            <Button
              onClick={verifyAllHigh}
              disabled={readOnly || saveMutation.isPending}
              variant="outline"
              className="mt-3 w-full gap-2 border-slate-700 bg-slate-900 text-xs text-slate-300 hover:bg-slate-800"
            >
              <BadgeCheck className="h-4 w-4 text-emerald-400" /> Verify all ≥ 90%
            </Button>

            {canApprove && !readOnly ? (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    className="mt-2 w-full gap-2 bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                    disabled={approveMutation.isPending}
                  >
                    <BadgeCheck className="h-4 w-4" />
                    {approveMutation.isPending ? "Approving…" : "Approve drawing"}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent className="border-slate-800 bg-slate-900 text-slate-200">
                  <AlertDialogHeader>
                    <AlertDialogTitle className="text-slate-100">
                      Approve {drawing.drawingNumber}?
                    </AlertDialogTitle>
                    <AlertDialogDescription className="text-slate-400">
                      Pending corrections are saved first. Approval locks the drawing for editing,
                      generates the DEXPI model, infers component states and solves the hydraulic
                      network. You will be taken to the Model view.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel className="border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800">
                      Cancel
                    </AlertDialogCancel>
                    <AlertDialogAction
                      className="gap-2 bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                      onClick={() => approveMutation.mutate()}
                    >
                      Approve &amp; solve
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : (
              <p className="mt-2 text-center text-[10px] text-slate-600">
                {readOnly
                  ? "Drawing is approved — read-only."
                  : "Approve requires engineer or admin role."}
              </p>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

function StatChip({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <span className="font-mono text-xs tabular-nums text-slate-200">{value}</span>
    </div>
  );
}
