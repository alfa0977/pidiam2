"use client";

/**
 * P&ID editor — an interactive SVG canvas for moving, adding and connecting
 * symbols on top of the rasterized drawing page.
 *
 * Local editable state (symbol centers / sizes, connector endpoints) is kept
 * separate from the query cache and rebased from `useDetections` only while
 * the working copy is clean, so background refetches never clobber unsaved
 * edits. Structural changes (move-start, add, delete, connect) push plain
 * JSON snapshots onto a 50-deep undo stack.
 */

import * as React from "react";
import { toast } from "sonner";
import {
  ArrowLeft,
  FileOutput,
  ListChecks,
  Maximize,
  MousePointer2,
  PenTool,
  Plus,
  RefreshCw,
  Save,
  Share2,
  Trash2,
  TriangleAlert,
  Undo,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { ViewHeader } from "@/components/pidiam/view-header";
import { COL, extents, renderByType } from "@/components/pidiam/pid-canvas";
import { Skeleton } from "@/components/pidiam/skeleton";
import { EmptyState, type PidiamViewProps } from "@/components/pidiam/view-props";
import {
  LINE_TYPES,
  SYMBOL_TYPES,
  type DetectionResult,
  type LineDetection,
  type LineType,
  type Point,
  type SymbolDetection,
  type SymbolType,
} from "@/lib/pidiam/types";
import { cn, formatNumber } from "@/lib/utils";
import {
  useDetections,
  useExportPid,
  useProcessPid,
  useUpdateDetections,
} from "@/hooks/use-pidiam";

// ─── local editor model ───────────────────────────────────────────

type Mode = "select" | "connect" | "add";

type EditorSelection = { kind: "symbol" | "line"; uid: string } | null;

interface EditorSymbol {
  /** Local uid (stable across a session; "srv:<id>" for persisted rows). */
  uid: string;
  /** PIDIAM component row id — absent on freshly added symbols. */
  id?: string;
  symbol_type: SymbolType;
  tag: string;
  is_verified: boolean;
  confidence: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
  connection_points: Point[];
}

interface EditorLine {
  uid: string;
  /** PIDIAM connection row id — absent on freshly added connectors. */
  id?: string;
  fromUid: string | null;
  toUid: string | null;
  line_type: LineType;
  line_spec: string | null;
}

interface Snapshot {
  symbols: EditorSymbol[];
  lines: EditorLine[];
}

interface ViewState {
  x: number;
  y: number;
  w: number;
  h: number;
}

type CanvasMode = "loading" | "error" | "empty" | "syncing" | "canvas";

/** Detection rows carry the component id (absent from the frozen type). */
type ServerSymbol = SymbolDetection & { id?: string };

/** Save payload symbols may carry the row id for persisted entries. */
type SaveSymbol = SymbolDetection & { id?: string };

interface PanState {
  start: Point;
  last: Point;
  moved: boolean;
}

interface DragState {
  uid: string;
  startClient: Point;
  startSvg: Point;
  orig: { cx: number; cy: number };
  moved: boolean;
}

// ─── constants ────────────────────────────────────────────────────

const TYPE_LABEL: Record<SymbolType, string> = Object.fromEntries(
  SYMBOL_TYPES.map((t) => [t, t.replace(/_/g, " ")]),
) as Record<SymbolType, string>;

const LINE_LABEL: Record<LineType, string> = Object.fromEntries(
  LINE_TYPES.map((t) => [t, t.replace(/_/g, " ")]),
) as Record<LineType, string>;

const DEFAULT_W = 1200;
const DEFAULT_H = 800;
const NEW_SYMBOL_SIZE = 64;
const DRAG_THRESHOLD_PX = 4;
const UNDO_LIMIT = 50;
const ZOOM_STEP = 1.25;
const WHEEL_STEP = 1.2;

const LINE_STYLE: Record<LineType, { stroke: string; width: number; dash?: string }> = {
  process_pipe: { stroke: COL.line, width: 2.5 },
  signal: { stroke: COL.signal, width: 1.5, dash: "6 4" },
  electrical: { stroke: COL.signal, width: 1.5, dash: "2 4" },
  hydraulic: { stroke: COL.line, width: 2, dash: "10 4 2 4" },
};

// ─── helpers ──────────────────────────────────────────────────────

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function num(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function snap(symbols: EditorSymbol[], lines: EditorLine[]): Snapshot {
  return JSON.parse(JSON.stringify({ symbols, lines })) as Snapshot;
}

function symbolOptionLabel(s: EditorSymbol): string {
  return s.tag ? `${s.tag} (${TYPE_LABEL[s.symbol_type]})` : `${TYPE_LABEL[s.symbol_type]} (untagged)`;
}

// ─── component ────────────────────────────────────────────────────

export function EditorView({ pidId, navigate }: PidiamViewProps) {
  const detectionsQ = useDetections(pidId);
  const updateDetections = useUpdateDetections();
  const exportPid = useExportPid();
  const processPid = useProcessPid();

  const det = detectionsQ.data;

  // local working copy (never mutated by refetches while dirty)
  const [symbols, setSymbols] = React.useState<EditorSymbol[]>([]);
  const [lines, setLines] = React.useState<EditorLine[]>([]);
  const [selection, setSelection] = React.useState<EditorSelection>(null);
  const [pendingConnect, setPendingConnect] = React.useState<string | null>(null);
  const [mode, setMode] = React.useState<Mode>("select");
  const [addType, setAddType] = React.useState<SymbolType>("gate_valve");
  const [view, setView] = React.useState<ViewState>({ x: 0, y: 0, w: DEFAULT_W, h: DEFAULT_H });
  const [undoStack, setUndoStack] = React.useState<Snapshot[]>([]);
  const [dirty, setDirty] = React.useState(false);
  const [cursorSvg, setCursorSvg] = React.useState<Point | null>(null);

  const svgRef = React.useRef<SVGSVGElement | null>(null);
  const dirtyRef = React.useRef(false);
  const adoptedRef = React.useRef(false);
  const uidSeqRef = React.useRef(1);
  const lastCanvasRef = React.useRef<{ w: number; h: number } | null>(null);
  const prevPidRef = React.useRef<string | null>(null);
  const panRef = React.useRef<PanState | null>(null);
  const dragRef = React.useRef<DragState | null>(null);

  const W = det?.canvas?.width ?? DEFAULT_W;
  const H = det?.canvas?.height ?? DEFAULT_H;

  const symbolsByUid = React.useMemo(() => {
    const m = new Map<string, EditorSymbol>();
    for (const s of symbols) m.set(s.uid, s);
    return m;
  }, [symbols]);

  const selectedSymbol =
    selection?.kind === "symbol"
      ? (symbols.find((s) => s.uid === selection.uid) ?? null)
      : null;
  const selectedLine =
    selection?.kind === "line"
      ? (lines.find((l) => l.uid === selection.uid) ?? null)
      : null;

  const canvasMode: CanvasMode =
    detectionsQ.isLoading || !det
      ? "loading"
      : detectionsQ.isError
        ? "error"
        : det.symbols.length === 0
          ? "empty"
          : symbols.length === 0 && !adoptedRef.current
            ? "syncing"
            : "canvas";

  const zoomPct = Math.round((W / view.w) * 100);

  // ─── server adoption / lifecycle ─────────────────────────────────

  /** Rebuild the local working copy from a fresh DetectionResult. */
  const adoptServer = React.useCallback((d: DetectionResult): void => {
    const nextSymbols: EditorSymbol[] = d.symbols.map((raw, i) => {
      const s = raw as ServerSymbol;
      const x1 = num(s.bbox?.x1, 0);
      const y1 = num(s.bbox?.y1, 0);
      const x2 = num(s.bbox?.x2, 0);
      const y2 = num(s.bbox?.y2, 0);
      let w = x2 - x1;
      let h = y2 - y1;
      if (!Number.isFinite(w) || w <= 0) w = NEW_SYMBOL_SIZE;
      if (!Number.isFinite(h) || h <= 0) h = NEW_SYMBOL_SIZE;
      return {
        uid: s.id ? `srv:${s.id}` : `loc:${i}`,
        ...(s.id ? { id: s.id } : {}),
        symbol_type: s.symbol_type,
        tag: s.tag ?? "",
        is_verified: s.is_verified,
        confidence: num(s.confidence, 0),
        cx: (x1 + x2) / 2,
        cy: (y1 + y2) / 2,
        w,
        h,
        connection_points: Array.isArray(s.connection_points) ? s.connection_points : [],
      };
    });

    const byId = new Map<string, EditorSymbol>();
    for (const s of nextSymbols) {
      if (s.id) byId.set(s.id, s);
    }
    const resolve = (id: string | null | undefined, idx: number | null): string | null => {
      if (id) {
        const s = byId.get(id);
        if (s) return s.uid;
      }
      if (idx !== null && idx >= 0 && idx < nextSymbols.length) {
        return nextSymbols[idx].uid;
      }
      return null;
    };

    const nextLines: EditorLine[] = [];
    d.lines.forEach((l, i) => {
      const fromUid = resolve(l.from_id, l.from_symbol_idx);
      const toUid = resolve(l.to_id, l.to_symbol_idx);
      if (!fromUid || !toUid) return; // dangling connector — nothing to draw or edit
      nextLines.push({
        uid: l.id ? `srv:${l.id}` : `loc:line-${i}`,
        ...(l.id ? { id: l.id } : {}),
        fromUid,
        toUid,
        line_type: l.line_type,
        line_spec: l.line_spec ?? null,
      });
    });

    setSymbols(nextSymbols);
    setLines(nextLines);
    adoptedRef.current = true;

    const size = { w: d.canvas?.width ?? DEFAULT_W, h: d.canvas?.height ?? DEFAULT_H };
    const prev = lastCanvasRef.current;
    if (!prev || prev.w !== size.w || prev.h !== size.h) {
      lastCanvasRef.current = size;
      setView({ x: 0, y: 0, w: size.w, h: size.h });
    }
  }, []);

  // Adopt query data whenever it changes — but never while dirty.
  React.useEffect(() => {
    if (!det || dirtyRef.current) return;
    adoptServer(det);
  }, [det, detectionsQ.dataUpdatedAt, adoptServer]);

  // Hard reset when the active drawing changes.
  React.useEffect(() => {
    if (prevPidRef.current === pidId) return;
    prevPidRef.current = pidId;
    dirtyRef.current = false;
    setDirty(false);
    setUndoStack([]);
    setSelection(null);
    setPendingConnect(null);
    setCursorSvg(null);
    setMode("select");
    adoptedRef.current = false;
    lastCanvasRef.current = null;
    if (detectionsQ.data && !dirtyRef.current) adoptServer(detectionsQ.data);
  }, [pidId, detectionsQ.data, adoptServer]);

  // ─── mutations / undo ───────────────────────────────────────────

  function markDirty(): void {
    if (!dirtyRef.current) {
      dirtyRef.current = true;
      setDirty(true);
    }
  }

  function pushUndo(): void {
    const snapshot = snap(symbols, lines);
    setUndoStack((prev) => {
      const next = [...prev, snapshot];
      return next.length > UNDO_LIMIT ? next.slice(next.length - UNDO_LIMIT) : next;
    });
  }

  function undoLast(): void {
    if (undoStack.length === 0) return;
    const snapshot = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setSymbols(snapshot.symbols);
    setLines(snapshot.lines);
    if (selection) {
      const stillThere =
        selection.kind === "symbol"
          ? snapshot.symbols.some((s) => s.uid === selection.uid)
          : snapshot.lines.some((l) => l.uid === selection.uid);
      if (!stillThere) setSelection(null);
    }
    if (pendingConnect && !snapshot.symbols.some((s) => s.uid === pendingConnect)) {
      setPendingConnect(null);
    }
    markDirty();
  }

  function patchSymbol(uid: string, patch: Partial<EditorSymbol>): void {
    setSymbols((prev) => prev.map((s) => (s.uid === uid ? { ...s, ...patch } : s)));
    markDirty();
  }

  function patchLine(uid: string, patch: Partial<EditorLine>): void {
    setLines((prev) => prev.map((l) => (l.uid === uid ? { ...l, ...patch } : l)));
    markDirty();
  }

  function deleteSymbol(uid: string): void {
    pushUndo();
    setSymbols((prev) => prev.filter((s) => s.uid !== uid));
    setLines((prev) => prev.filter((l) => l.fromUid !== uid && l.toUid !== uid));
    if (pendingConnect === uid) setPendingConnect(null);
    setSelection(null);
    markDirty();
  }

  function deleteLine(uid: string): void {
    pushUndo();
    setLines((prev) => prev.filter((l) => l.uid !== uid));
    setSelection(null);
    markDirty();
  }

  function changeLineEndpoint(line: EditorLine, which: "from" | "to", uid: string): void {
    const other = which === "from" ? line.toUid : line.fromUid;
    if (other === uid) {
      toast.info("A connector cannot start and end at the same symbol");
      return;
    }
    patchLine(line.uid, which === "from" ? { fromUid: uid } : { toUid: uid });
  }

  function nextSymTag(): string {
    const used = new Set<number>();
    for (const s of symbols) {
      const m = /^SYM-(\d+)$/i.exec(s.tag.trim());
      if (m) used.add(Number(m[1]));
    }
    let n = 1;
    while (used.has(n)) n += 1;
    return `SYM-${String(n).padStart(3, "0")}`;
  }

  function addSymbolAt(x: number, y: number): void {
    pushUndo();
    const uid = `new:${uidSeqRef.current++}`;
    setSymbols((prev) => [
      ...prev,
      {
        uid,
        symbol_type: addType,
        tag: nextSymTag(),
        is_verified: false,
        confidence: 0.5,
        cx: clamp(Math.round(x), 0, W),
        cy: clamp(Math.round(y), 0, H),
        w: NEW_SYMBOL_SIZE,
        h: NEW_SYMBOL_SIZE,
        connection_points: [],
      },
    ]);
    setSelection({ kind: "symbol", uid });
    setMode("select");
    setPendingConnect(null);
    markDirty();
  }

  function handleConnectPick(uid: string): void {
    if (pendingConnect === null) {
      setPendingConnect(uid);
      return;
    }
    if (pendingConnect === uid) {
      setPendingConnect(null);
      return;
    }
    const duplicate = lines.some(
      (l) =>
        (l.fromUid === pendingConnect && l.toUid === uid) ||
        (l.fromUid === uid && l.toUid === pendingConnect),
    );
    if (duplicate) {
      toast.info("These symbols are already connected");
      setPendingConnect(uid);
      return;
    }
    pushUndo();
    const lineUid = `new:line-${uidSeqRef.current++}`;
    setLines((prev) => [
      ...prev,
      {
        uid: lineUid,
        fromUid: pendingConnect,
        toUid: uid,
        line_type: "process_pipe",
        line_spec: null,
      },
    ]);
    setPendingConnect(uid); // stay in connect mode for chained connects
    markDirty();
  }

  // ─── toolbar actions ────────────────────────────────────────────

  function saveChanges(): void {
    if (!pidId || !dirty || updateDetections.isPending) return;
    const payloadSymbols: SaveSymbol[] = symbols.map((s) => {
      const base: SymbolDetection = {
        symbol_type: s.symbol_type,
        bbox: {
          x1: round2(s.cx - s.w / 2),
          y1: round2(s.cy - s.h / 2),
          x2: round2(s.cx + s.w / 2),
          y2: round2(s.cy + s.h / 2),
        },
        confidence: s.confidence,
        connection_points: s.connection_points,
        tag: s.tag.trim() === "" ? null : s.tag.trim(),
        is_verified: s.is_verified,
      };
      return s.id ? { ...base, id: s.id } : base;
    });
    const payloadLines: LineDetection[] = lines.map((l) => {
      const from = l.fromUid ? symbolsByUid.get(l.fromUid) : undefined;
      const to = l.toUid ? symbolsByUid.get(l.toUid) : undefined;
      return {
        line_type: l.line_type,
        path:
          from && to
            ? [
                { x: round2(from.cx), y: round2(from.cy) },
                { x: round2(to.cx), y: round2(to.cy) },
              ]
            : [],
        from_symbol_idx: null,
        to_symbol_idx: null,
        line_spec: l.line_spec,
        from_id: from?.id ?? null,
        to_id: to?.id ?? null,
        ...(l.id ? { id: l.id } : {}),
      };
    });
    updateDetections.mutate(
      {
        id: pidId,
        symbols: payloadSymbols,
        lines: payloadLines,
        ...(det ? { texts: det.texts } : {}),
      },
      {
        onSuccess: () => {
          // refetch (hook invalidates) rebases the local copy while clean
          dirtyRef.current = false;
          setDirty(false);
        },
      },
    );
  }

  function generateExports(): void {
    if (!pidId || dirty || exportPid.isPending) return;
    exportPid.mutate({ id: pidId });
  }

  function rerunDetection(): void {
    if (!pidId || processPid.isPending) return;
    const ok = window.confirm(
      "Re-run detection? This discards all edits and re-runs the vision pipeline.",
    );
    if (!ok) return;
    dirtyRef.current = false;
    setDirty(false);
    setUndoStack([]);
    setSelection(null);
    setPendingConnect(null);
    processPid.mutate({ id: pidId });
  }

  // ─── zoom / pan ─────────────────────────────────────────────────

  function clientToSvg(clientX: number, clientY: number): Point {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    try {
      const ctm = svg.getScreenCTM();
      if (!ctm) return { x: 0, y: 0 };
      const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
      return { x: p.x, y: p.y };
    } catch {
      return { x: 0, y: 0 };
    }
  }

  const zoomAt = React.useCallback(
    (fx: number, fy: number, factor: number): void => {
      setView((v) => {
        const minW = Math.max(40, W / 40);
        const maxW = W * 4;
        const nw = clamp(v.w / factor, minW, maxW);
        const k = nw / v.w;
        return {
          x: fx - (fx - v.x) * k,
          y: fy - (fy - v.y) * k,
          w: nw,
          h: v.h * k,
        };
      });
    },
    [W],
  );

  function fitView(): void {
    setView({ x: 0, y: 0, w: W, h: H });
  }

  function panBy(dx: number, dy: number): void {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const scale = view.w / rect.width;
    setView((v) => ({ ...v, x: v.x - dx * scale, y: v.y - dy * scale }));
  }

  // wheel zoom around the cursor (native listener so preventDefault works)
  React.useEffect(() => {
    if (canvasMode !== "canvas") return;
    const svg = svgRef.current;
    if (!svg) return;
    function onWheel(e: WheelEvent): void {
      e.preventDefault();
      const p = clientToSvg(e.clientX, e.clientY);
      zoomAt(p.x, p.y, e.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP);
    }
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [canvasMode, zoomAt]);

  // ─── canvas pointer handling ────────────────────────────────────

  function onCanvasPointerDown(e: React.PointerEvent<SVGSVGElement>): void {
    if (e.button !== 0) return;
    const svg = svgRef.current;
    if (!svg) return;
    if (mode === "add") {
      const p = clientToSvg(e.clientX, e.clientY);
      addSymbolAt(p.x, p.y);
      return;
    }
    try {
      svg.setPointerCapture(e.pointerId);
    } catch {
      // pointer already released — pan simply will not track
    }
    panRef.current = {
      start: { x: e.clientX, y: e.clientY },
      last: { x: e.clientX, y: e.clientY },
      moved: false,
    };
  }

  function onCanvasPointerMove(e: React.PointerEvent<SVGSVGElement>): void {
    if (mode === "connect" && pendingConnect) {
      setCursorSvg(clientToSvg(e.clientX, e.clientY));
    }
    const pan = panRef.current;
    if (!pan) return;
    const dx = e.clientX - pan.last.x;
    const dy = e.clientY - pan.last.y;
    pan.last = { x: e.clientX, y: e.clientY };
    if (
      !pan.moved &&
      Math.hypot(e.clientX - pan.start.x, e.clientY - pan.start.y) >= DRAG_THRESHOLD_PX
    ) {
      pan.moved = true;
    }
    if (pan.moved) panBy(dx, dy);
  }

  function onCanvasPointerUp(): void {
    const pan = panRef.current;
    panRef.current = null;
    if (!pan) return;
    if (!pan.moved) {
      // plain click on empty canvas
      if (mode === "connect") setPendingConnect(null);
      else setSelection(null);
    }
  }

  function onCanvasPointerCancel(): void {
    panRef.current = null;
    dragRef.current = null;
  }

  function onCanvasPointerLeave(): void {
    setCursorSvg(null);
  }

  // ─── symbol pointer handling ─────────────────────────────────────

  function onSymbolPointerDown(e: React.PointerEvent<SVGGElement>, sym: EditorSymbol): void {
    if (e.button !== 0) return;
    if (mode === "add") return; // fall through to the canvas — place a symbol
    e.stopPropagation();
    if (mode === "connect") {
      handleConnectPick(sym.uid);
      return;
    }
    setSelection({ kind: "symbol", uid: sym.uid });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // pointer already released — drag simply will not track
    }
    dragRef.current = {
      uid: sym.uid,
      startClient: { x: e.clientX, y: e.clientY },
      startSvg: clientToSvg(e.clientX, e.clientY),
      orig: { cx: sym.cx, cy: sym.cy },
      moved: false,
    };
  }

  function onSymbolPointerMove(e: React.PointerEvent<SVGGElement>): void {
    const drag = dragRef.current;
    if (!drag) return;
    if (!drag.moved) {
      const dist = Math.hypot(e.clientX - drag.startClient.x, e.clientY - drag.startClient.y);
      if (dist < DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      pushUndo();
    }
    const p = clientToSvg(e.clientX, e.clientY);
    const nx = clamp(drag.orig.cx + (p.x - drag.startSvg.x), 0, W);
    const ny = clamp(drag.orig.cy + (p.y - drag.startSvg.y), 0, H);
    setSymbols((prev) =>
      prev.map((s) => (s.uid === drag.uid ? { ...s, cx: nx, cy: ny } : s)),
    );
    markDirty();
  }

  function onSymbolPointerUp(): void {
    dragRef.current = null;
  }

  function onSymbolKeyDown(e: React.KeyboardEvent<SVGGElement>, sym: EditorSymbol): void {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    if (mode === "connect") handleConnectPick(sym.uid);
    else setSelection({ kind: "symbol", uid: sym.uid });
  }

  function onLinePointerDown(e: React.PointerEvent<SVGLineElement>, line: EditorLine): void {
    if (e.button !== 0) return;
    if (mode !== "select") return; // fall through to the canvas handler
    e.stopPropagation();
    setSelection({ kind: "line", uid: line.uid });
  }

  function switchMode(next: Mode): void {
    setMode(next);
    setPendingConnect(null);
    setCursorSvg(null);
  }

  // ─── keyboard shortcuts ─────────────────────────────────────────

  React.useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable ||
          t.closest('[role="listbox"], [role="option"]') !== null)
      ) {
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        if (!selection) return;
        e.preventDefault();
        if (selection.kind === "symbol") deleteSymbol(selection.uid);
        else deleteLine(selection.uid);
        return;
      }
      if (e.key === "Escape") {
        if (pendingConnect) setPendingConnect(null);
        else setSelection(null);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undoLast();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, pendingConnect, symbols, lines, undoStack]);

  // ─── render ─────────────────────────────────────────────────────

  if (!pidId) {
    return (
      <div className="space-y-6">
        <ViewHeader
          title="P&ID editor"
          description="Move and format symbols and connectors on the SVG canvas, then regenerate exports."
        />
        <EmptyState
          title="No active drawing"
          hint="Select a drawing in the header, or process one in Digitize first."
          action={
            <Button size="sm" variant="outline" onClick={() => navigate("digitize")}>
              <Plus /> Go to Digitize
            </Button>
          }
        />
      </div>
    );
  }

  const pendingSym = pendingConnect ? symbolsByUid.get(pendingConnect) : undefined;

  const panelTitle =
    mode === "add"
      ? "Add symbol"
      : selectedSymbol
        ? "Edit symbol"
        : selectedLine
          ? "Edit connector"
          : "Editor";
  const panelDescription =
    mode === "add"
      ? "Pick a symbol type, then click the canvas to place it."
      : selectedSymbol
        ? "Adjust the selected symbol — changes are kept locally until saved."
        : selectedLine
          ? "Adjust the connector endpoints and line type."
          : "Select, connect and add symbols on the canvas.";

  return (
    <div className="space-y-4">
      <ViewHeader
        title="P&ID editor"
        description="Move and format symbols and connectors on the SVG canvas, then regenerate exports."
        actions={
          <>
            <Badge variant="slate">
              <ListChecks /> {symbols.length} symbols
            </Badge>
            <Badge variant="slate">
              <Share2 /> {lines.length} connectors
            </Badge>
            {dirty ? (
              <Badge variant="amber">
                <TriangleAlert /> Unsaved changes
              </Badge>
            ) : null}
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_340px]">
        {/* canvas */}
        <Card className="overflow-hidden">
          <CardContent className="space-y-3 p-4">
            {/* toolbar */}
            <div className="flex flex-wrap items-center gap-2">
              <div
                className="flex items-center gap-1 rounded-lg border border-border bg-background/40 p-1"
                role="group"
                aria-label="Editor mode"
              >
                <Button
                  variant={mode === "select" ? "secondary" : "ghost"}
                  aria-pressed={mode === "select"}
                  title="Select, drag symbols and pan the canvas"
                  onClick={() => switchMode("select")}
                >
                  <MousePointer2 /> Select
                </Button>
                <Button
                  variant={mode === "connect" ? "secondary" : "ghost"}
                  aria-pressed={mode === "connect"}
                  title="Click two symbols to connect them"
                  onClick={() => switchMode("connect")}
                >
                  <Share2 /> Connect
                </Button>
                <Button
                  variant={mode === "add" ? "secondary" : "ghost"}
                  aria-pressed={mode === "add"}
                  title="Pick a symbol type, then click the canvas"
                  onClick={() => switchMode("add")}
                >
                  <Plus /> Add
                </Button>
              </div>

              <div className="flex items-center gap-1 rounded-lg border border-border bg-background/40 p-1">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Zoom out"
                  title="Zoom out"
                  onClick={() => zoomAt(W / 2, H / 2, 1 / ZOOM_STEP)}
                >
                  <ZoomOut />
                </Button>
                <span className="min-w-14 text-center font-mono text-xs tabular-nums text-muted-foreground">
                  {zoomPct}%
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Zoom in"
                  title="Zoom in"
                  onClick={() => zoomAt(W / 2, H / 2, ZOOM_STEP)}
                >
                  <ZoomIn />
                </Button>
                <Button
                  variant="ghost"
                  aria-label="Fit drawing"
                  title="Fit the whole drawing"
                  onClick={fitView}
                >
                  <Maximize /> Fit
                </Button>
              </div>

              <Button
                variant="ghost"
                onClick={undoLast}
                disabled={undoStack.length === 0}
                aria-label="Undo last change"
                title="Undo (Ctrl+Z)"
              >
                <Undo /> Undo
              </Button>

              <div className="ml-auto flex flex-wrap items-center gap-2">
                <Button variant="ghost" onClick={() => navigate("review")}>
                  <ArrowLeft /> Back to review
                </Button>
                <Button
                  variant="outline"
                  onClick={generateExports}
                  disabled={dirty || exportPid.isPending}
                  title={dirty ? "Save your changes first" : "Regenerate DEXPI, states and hydraulics"}
                >
                  {exportPid.isPending ? (
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
                  ) : (
                    <FileOutput />
                  )}
                  Generate exports
                </Button>
                <Button
                  variant="outline"
                  onClick={rerunDetection}
                  disabled={processPid.isPending}
                >
                  {processPid.isPending ? (
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
                  ) : (
                    <RefreshCw />
                  )}
                  Re-run detection
                </Button>
                <Button
                  onClick={saveChanges}
                  disabled={!dirty || updateDetections.isPending}
                  title={dirty ? "Persist symbols and connectors" : "No pending changes"}
                >
                  {updateDetections.isPending ? (
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
                  ) : (
                    <Save />
                  )}
                  Save changes
                </Button>
              </div>
            </div>

            {/* canvas body */}
            {canvasMode === "loading" || canvasMode === "syncing" ? (
              <Skeleton className="h-[560px] w-full" />
            ) : canvasMode === "error" ? (
              <div className="p-4">
                <EmptyState
                  title="Detections unavailable"
                  hint={`${(detectionsQ.error as Error).message} — the drawing may not be processed yet. Run the pipeline in Digitize.`}
                />
              </div>
            ) : canvasMode === "empty" ? (
              <div className="p-4">
                <EmptyState
                  title="No detections for this drawing"
                  hint="Run detection in Digitize first — the pipeline populates symbols and connectors."
                  action={
                    <Button
                      variant="outline"
                      onClick={rerunDetection}
                      disabled={processPid.isPending}
                    >
                      {processPid.isPending ? (
                        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
                      ) : (
                        <RefreshCw />
                      )}
                      Re-run detection
                    </Button>
                  }
                />
              </div>
            ) : (
              <svg
                ref={svgRef}
                viewBox={`${round3(view.x)} ${round3(view.y)} ${round3(view.w)} ${round3(view.h)}`}
                className={cn(
                  "block h-auto w-full touch-none rounded-lg border border-border pid-blueprint",
                  mode === "select" ? "cursor-grab" : "cursor-crosshair",
                )}
                role="application"
                aria-label="P&ID editor canvas"
                onPointerDown={onCanvasPointerDown}
                onPointerMove={onCanvasPointerMove}
                onPointerUp={onCanvasPointerUp}
                onPointerCancel={onCanvasPointerCancel}
                onPointerLeave={onCanvasPointerLeave}
              >
                {det?.canvas?.pageUrl ? (
                  <image
                    href={det.canvas.pageUrl}
                    x={0}
                    y={0}
                    width={W}
                    height={H}
                    opacity={0.45}
                    style={{ filter: "grayscale(1) contrast(0.9)" }}
                    aria-hidden
                    pointerEvents="none"
                  />
                ) : null}

                {/* drawing bounds */}
                <rect
                  x={0.5}
                  y={0.5}
                  width={Math.max(0, W - 1)}
                  height={Math.max(0, H - 1)}
                  fill="none"
                  stroke={COL.faint}
                  strokeWidth={1}
                  pointerEvents="none"
                />

                {/* connectors — always center-to-center */}
                {lines.map((line) => {
                  const from = line.fromUid ? symbolsByUid.get(line.fromUid) : undefined;
                  const to = line.toUid ? symbolsByUid.get(line.toUid) : undefined;
                  if (!from || !to) return null;
                  const st = LINE_STYLE[line.line_type];
                  const isSel = selection?.kind === "line" && selection.uid === line.uid;
                  return (
                    <g key={line.uid}>
                      <line
                        x1={from.cx}
                        y1={from.cy}
                        x2={to.cx}
                        y2={to.cy}
                        stroke={isSel ? COL.warn : st.stroke}
                        strokeWidth={isSel ? st.width + 1 : st.width}
                        strokeDasharray={st.dash}
                        strokeLinecap="round"
                        pointerEvents="none"
                      />
                      <line
                        x1={from.cx}
                        y1={from.cy}
                        x2={to.cx}
                        y2={to.cy}
                        stroke="transparent"
                        strokeWidth={12}
                        pointerEvents="stroke"
                        className="cursor-pointer"
                        onPointerDown={(e) => onLinePointerDown(e, line)}
                      />
                    </g>
                  );
                })}

                {/* connect-mode rubber band */}
                {mode === "connect" && pendingSym && cursorSvg ? (
                  <line
                    x1={pendingSym.cx}
                    y1={pendingSym.cy}
                    x2={cursorSvg.x}
                    y2={cursorSvg.y}
                    stroke={COL.warn}
                    strokeWidth={1.5}
                    strokeDasharray="5 5"
                    opacity={0.9}
                    pointerEvents="none"
                  />
                ) : null}

                {/* symbols */}
                {symbols.map((sym) => {
                  const ext = extents(sym.symbol_type);
                  const isSel = selection?.kind === "symbol" && selection.uid === sym.uid;
                  const isPending = pendingConnect === sym.uid;
                  return (
                    <g
                      key={sym.uid}
                      role="button"
                      tabIndex={0}
                      aria-label={`${TYPE_LABEL[sym.symbol_type]}${sym.tag ? ` ${sym.tag}` : ""}`}
                      className={cn(
                        "focus:outline-none",
                        mode === "connect"
                          ? "cursor-pointer"
                          : mode === "add"
                            ? "cursor-copy"
                            : "cursor-move",
                      )}
                      onPointerDown={(e) => onSymbolPointerDown(e, sym)}
                      onPointerMove={onSymbolPointerMove}
                      onPointerUp={onSymbolPointerUp}
                      onPointerCancel={onSymbolPointerUp}
                      onKeyDown={(e) => onSymbolKeyDown(e, sym)}
                    >
                      {/* full-bbox hit area so drags/clicks never fall
                       * through the hollow parts of a symbol graphic */}
                      <rect
                        x={sym.cx - sym.w / 2}
                        y={sym.cy - sym.h / 2}
                        width={sym.w}
                        height={sym.h}
                        rx={6}
                        fill="transparent"
                      />
                      {isSel || isPending ? (
                        <rect
                          x={sym.cx - sym.w / 2 - 6}
                          y={sym.cy - sym.h / 2 - 6}
                          width={sym.w + 12}
                          height={sym.h + 12}
                          rx={8}
                          fill="none"
                          stroke={COL.warn}
                          strokeWidth={2}
                          strokeDasharray="6 4"
                          pointerEvents="none"
                        />
                      ) : null}
                      {renderByType(sym.symbol_type, sym.cx, sym.cy, {
                        tag: sym.tag,
                        valve: null,
                        pump: null,
                        tank: null,
                        running: false,
                        spinStyle: {},
                        vColor: COL.body,
                      })}
                      {sym.tag !== "" ? (
                        <text
                          x={sym.cx}
                          y={sym.cy + ext.h / 2 + 15}
                          textAnchor="middle"
                          fontSize={12}
                          fontWeight={600}
                          fill={isSel ? COL.warnSoft : COL.label}
                          fontFamily="var(--font-mono)"
                          paintOrder="stroke"
                          stroke={COL.fill}
                          strokeWidth={3}
                          strokeLinejoin="round"
                          pointerEvents="none"
                        >
                          {sym.tag}
                        </text>
                      ) : null}
                    </g>
                  );
                })}
              </svg>
            )}
          </CardContent>
        </Card>

        {/* side panel */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <PenTool className="h-4 w-4 text-primary" aria-hidden />
              {panelTitle}
            </CardTitle>
            <CardDescription>{panelDescription}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 p-4 pt-0">
            {mode === "add" ? (
              <div className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="ed-add-type">Symbol type</Label>
                  <Select value={addType} onValueChange={(v) => setAddType(v as SymbolType)}>
                    <SelectTrigger id="ed-add-type" aria-label="Symbol type to add">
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
                <p className="text-xs text-muted-foreground">
                  Click anywhere on the canvas to place a{" "}
                  <span className="font-medium text-foreground">
                    {TYPE_LABEL[addType]}
                  </span>{" "}
                  symbol (64 x 64 px, confidence 0.50). The tag is generated automatically.
                </p>
              </div>
            ) : selectedSymbol ? (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="ed-tag">Tag</Label>
                  <Input
                    id="ed-tag"
                    className="font-mono"
                    placeholder="e.g. HV-101"
                    value={selectedSymbol.tag}
                    onChange={(e) => patchSymbol(selectedSymbol.uid, { tag: e.target.value })}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="ed-type">Symbol type</Label>
                  <Select
                    value={selectedSymbol.symbol_type}
                    onValueChange={(v) =>
                      patchSymbol(selectedSymbol.uid, { symbol_type: v as SymbolType })
                    }
                  >
                    <SelectTrigger id="ed-type" aria-label="Symbol type">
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

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-2">
                    <Label htmlFor="ed-x">X position</Label>
                    <Input
                      id="ed-x"
                      type="number"
                      step={1}
                      className="font-mono"
                      value={Math.round(selectedSymbol.cx)}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) {
                          patchSymbol(selectedSymbol.uid, { cx: clamp(Math.round(v), 0, W) });
                        }
                      }}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="ed-y">Y position</Label>
                    <Input
                      id="ed-y"
                      type="number"
                      step={1}
                      className="font-mono"
                      value={Math.round(selectedSymbol.cy)}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) {
                          patchSymbol(selectedSymbol.uid, { cy: clamp(Math.round(v), 0, H) });
                        }
                      }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-md border border-border/60 bg-background/40 p-2">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Confidence
                    </p>
                    <p
                      className={`font-mono text-sm font-semibold ${
                        selectedSymbol.confidence < 0.75
                          ? "text-amber-400"
                          : "text-emerald-400"
                      }`}
                    >
                      {formatNumber(selectedSymbol.confidence, 2)}
                    </p>
                  </div>
                  <div className="rounded-md border border-border/60 bg-background/40 p-2">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Size
                    </p>
                    <p className="font-mono text-sm font-semibold">
                      {Math.round(selectedSymbol.w)} x {Math.round(selectedSymbol.h)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <Label htmlFor="ed-verified" className="text-xs text-muted-foreground">
                    Verified
                  </Label>
                  <Switch
                    id="ed-verified"
                    checked={selectedSymbol.is_verified}
                    onCheckedChange={(v) =>
                      patchSymbol(selectedSymbol.uid, { is_verified: v })
                    }
                  />
                </div>

                <Separator />

                <Button
                  variant="outline"
                  className="w-full text-rose-400 hover:text-rose-300"
                  onClick={() => deleteSymbol(selectedSymbol.uid)}
                >
                  <Trash2 /> Delete symbol
                </Button>
              </div>
            ) : selectedLine ? (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="ed-from">From symbol</Label>
                  <Select
                    value={selectedLine.fromUid ?? ""}
                    onValueChange={(v) => changeLineEndpoint(selectedLine, "from", v)}
                  >
                    <SelectTrigger id="ed-from" aria-label="From symbol">
                      <SelectValue placeholder="Unlinked" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {symbols.map((s) => (
                        <SelectItem key={s.uid} value={s.uid}>
                          {symbolOptionLabel(s)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="ed-to">To symbol</Label>
                  <Select
                    value={selectedLine.toUid ?? ""}
                    onValueChange={(v) => changeLineEndpoint(selectedLine, "to", v)}
                  >
                    <SelectTrigger id="ed-to" aria-label="To symbol">
                      <SelectValue placeholder="Unlinked" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {symbols.map((s) => (
                        <SelectItem key={s.uid} value={s.uid}>
                          {symbolOptionLabel(s)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="ed-line-type">Line type</Label>
                  <Select
                    value={selectedLine.line_type}
                    onValueChange={(v) =>
                      patchLine(selectedLine.uid, { line_type: v as LineType })
                    }
                  >
                    <SelectTrigger id="ed-line-type" aria-label="Line type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {LINE_TYPES.map((t) => (
                        <SelectItem key={t} value={t}>
                          {LINE_LABEL[t]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <Separator />

                <Button
                  variant="outline"
                  className="w-full text-rose-400 hover:text-rose-300"
                  onClick={() => deleteLine(selectedLine.uid)}
                >
                  <Trash2 /> Delete connector
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-3 py-2 text-xs text-muted-foreground">
                <div className="space-y-1.5 rounded-md border border-border/60 bg-background/40 p-3">
                  <p className="flex items-center gap-2 font-medium text-foreground">
                    <MousePointer2 className="h-3.5 w-3.5 text-primary" aria-hidden /> Select
                  </p>
                  <p>Drag symbols to move them, drag the background to pan, scroll to zoom.</p>
                </div>
                <div className="space-y-1.5 rounded-md border border-border/60 bg-background/40 p-3">
                  <p className="flex items-center gap-2 font-medium text-foreground">
                    <Share2 className="h-3.5 w-3.5 text-primary" aria-hidden /> Connect
                  </p>
                  <p>Click two symbols in turn to join them with a connector.</p>
                </div>
                <div className="space-y-1.5 rounded-md border border-border/60 bg-background/40 p-3">
                  <p className="flex items-center gap-2 font-medium text-foreground">
                    <Plus className="h-3.5 w-3.5 text-primary" aria-hidden /> Add
                  </p>
                  <p>Pick a symbol type here, then click the canvas to place it.</p>
                </div>

                <p className="text-[11px]">
                  Keyboard:{" "}
                  <kbd className="rounded border px-1 font-mono">Delete</kbd> remove selection
                  · <kbd className="rounded border px-1 font-mono">Esc</kbd> deselect / cancel
                  · <kbd className="rounded border px-1 font-mono">Ctrl+Z</kbd> undo
                </p>

                <Separator />

                <div className="grid grid-cols-2 gap-2 text-center">
                  <div className="rounded-md border border-border/60 bg-background/40 p-2">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Symbols
                    </p>
                    <p className="font-mono text-sm font-semibold text-foreground">
                      {symbols.length}
                    </p>
                  </div>
                  <div className="rounded-md border border-border/60 bg-background/40 p-2">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Connectors
                    </p>
                    <p className="font-mono text-sm font-semibold text-foreground">
                      {lines.length}
                    </p>
                  </div>
                </div>
                <p className="text-[11px]">
                  Detection model:{" "}
                  <span className="font-mono text-foreground">
                    {det?.model_version ?? "—"}
                  </span>
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
