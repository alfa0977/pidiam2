"use client";

/**
 * Model & Graph (agent-source.md T-201..232): interactive graph explorer over
 * the digitized P&ID (full / process / conceptual abstraction levels), the
 * DEXPI 1.3 XML model, and the topological validation report.
 *
 * Structure: ModelView resolves the drawing + tabs; GraphExplorer is remounted
 * via key on drawing/level change (fresh layout state, no reset effects).
 */

import { useCallback, useMemo, useRef, useState } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api, type DexpiPayload, type DrawingSummary, type GraphNodeJson } from "@/lib/pidiam-api";
import { usePidiamStore } from "@/lib/pidiam-store";
import {
  EmptyState,
  MetricRow,
  PidSelector,
  SectionHeader,
  StatusBadge,
  TypeBadge,
} from "@/components/pidiam/common/widgets";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";
import {
  CheckCircle2,
  Download,
  GitBranch,
  Layers,
  Network,
  Route,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";

type GraphLevel = "full" | "process" | "conceptual";

const LEVELS: { value: GraphLevel; label: string }[] = [
  { value: "full", label: "Full" },
  { value: "process", label: "Process" },
  { value: "conceptual", label: "Conceptual" },
];

interface NodeVm {
  id: string;
  tag: string | null;
  type: string;
  category: string;
  degree: number;
  pos: { x: number; y: number };
  collapsed: boolean;
}

export function ModelView() {
  const storePidId = usePidiamStore((s) => s.pidId);
  const setPid = usePidiamStore((s) => s.setPid);

  const drawingsQuery = useQuery({
    queryKey: ["pids"],
    queryFn: api.listPids,
    refetchInterval: 8000,
  });

  const pool: DrawingSummary[] = useMemo(
    () =>
      (drawingsQuery.data?.drawings ?? []).filter(
        (d) => d.status === "approved" || d.status === "review"
      ),
    [drawingsQuery.data]
  );

  const pidId = useMemo(() => {
    if (storePidId && pool.some((d) => d.id === storePidId)) return storePidId;
    return pool.find((d) => d.status === "approved")?.id ?? pool[0]?.id ?? null;
  }, [storePidId, pool]);

  const drawing = pool.find((d) => d.id === pidId);

  const [level, setLevel] = useState<GraphLevel>("full");

  const dexpiQuery = useQuery({
    queryKey: ["dexpi", pidId],
    queryFn: () => api.getDexpi(pidId!),
    enabled: !!pidId,
  });

  if (drawingsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 animate-pulse rounded-lg bg-slate-900/70" />
        <div className="h-[560px] animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
      </div>
    );
  }

  if (!pidId || !drawing) {
    return (
      <div className="space-y-4">
        <SectionHeader
          title="Model & Graph"
          description="Graph explorer, DEXPI 1.3 model and topological validation"
        />
        <EmptyState
          title="No approved or reviewed drawings"
          description="Approve a drawing in the Review view (or finish digitizing one) — the model and graph are generated from approved component data."
          action={
            <Button
              onClick={() => usePidiamStore.getState().setView("review")}
              className="gap-2 bg-amber-500 text-slate-950 hover:bg-amber-400"
            >
              Go to Review
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Model & Graph"
        description={`${drawing.drawingNumber} — ${drawing.title ?? "untitled"} · graph explorer, DEXPI model and validation`}
        right={
          <>
            <PidSelector
              onSelect={setPid}
              filter={(d) => d.status === "approved" || d.status === "review"}
              value={pidId}
            />
            <StatusBadge status={drawing.status} />
          </>
        }
      />

      <Tabs defaultValue="graph" className="space-y-4">
        <TabsList className="border border-slate-800 bg-slate-900 p-1">
          <TabsTrigger
            value="graph"
            className="gap-1.5 text-xs text-slate-400 data-[state=active]:bg-slate-800 data-[state=active]:text-amber-300 data-[state=active]:shadow-none"
          >
            <Network className="h-3.5 w-3.5" /> Graph Explorer
          </TabsTrigger>
          <TabsTrigger
            value="dexpi"
            className="gap-1.5 text-xs text-slate-400 data-[state=active]:bg-slate-800 data-[state=active]:text-amber-300 data-[state=active]:shadow-none"
          >
            <Layers className="h-3.5 w-3.5" /> DEXPI Model
          </TabsTrigger>
          <TabsTrigger
            value="validation"
            className="gap-1.5 text-xs text-slate-400 data-[state=active]:bg-slate-800 data-[state=active]:text-amber-300 data-[state=active]:shadow-none"
          >
            <ShieldCheck className="h-3.5 w-3.5" /> Validation Report
          </TabsTrigger>
        </TabsList>

        <TabsContent value="graph">
          <GraphExplorer key={`${pidId}:${level}`} pidId={pidId} level={level} onLevelChange={setLevel} />
        </TabsContent>
        <TabsContent value="dexpi">
          <DexpiTab pidId={pidId} dexpiQuery={dexpiQuery} />
        </TabsContent>
        <TabsContent value="validation">
          <ValidationTab dexpiQuery={dexpiQuery} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ═══ Graph Explorer tab (remounts on drawing/level change) ═══════════════════

function GraphExplorer({
  pidId,
  level,
  onLevelChange,
}: {
  pidId: string;
  level: GraphLevel;
  onLevelChange: (l: GraphLevel) => void;
}) {
  const graphQuery = useQuery({
    queryKey: ["graph", pidId, level],
    queryFn: () => api.getGraph(pidId, level),
  });

  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [hoverNode, setHoverNode] = useState<string | null>(null);
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [traceFrom, setTraceFrom] = useState("");
  const [traceTo, setTraceTo] = useState("");
  const [traceRequest, setTraceRequest] = useState<{ from: string; to: string } | null>(null);

  const pathQuery = useQuery({
    queryKey: ["graph-path", pidId, traceRequest?.from, traceRequest?.to],
    queryFn: () => api.getGraph(pidId, "full", traceRequest!.from, traceRequest!.to),
    enabled: !!traceRequest,
  });

  const nodes: NodeVm[] = useMemo(
    () =>
      (graphQuery.data?.graph.nodes ?? []).map((n: GraphNodeJson) => ({
        id: n.id,
        tag: n.tag,
        type: n.type,
        category: n.category,
        degree: n.degree,
        pos: positions[n.id] ?? n.position,
        collapsed: n.collapsed,
      })),
    [graphQuery.data, positions]
  );

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const edges = graphQuery.data?.graph.edges ?? [];
  const stats = graphQuery.data?.graph.stats ?? {};

  const connectedIds = useMemo(() => {
    const focus = hoverNode ?? selectedNode;
    if (!focus) return new Set<string>();
    const ids = new Set<string>([focus]);
    for (const e of edges) {
      if (e.from === focus) ids.add(e.to);
      if (e.to === focus) ids.add(e.from);
    }
    return ids;
  }, [edges, hoverNode, selectedNode]);

  const path: string[] | null = pathQuery.data?.path ?? null;
  const pathTagSet = useMemo(() => new Set(path ?? []), [path]);
  const pathIdSet = useMemo(
    () => new Set(nodes.filter((n) => n.tag && pathTagSet.has(n.tag)).map((n) => n.id)),
    [nodes, pathTagSet]
  );

  // ── node dragging ──────────────────────────────────────────────────────────
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{ id: string; offX: number; offY: number } | null>(null);
  const movedRef = useRef(false);

  const toSvg = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    // viewBox 0 0 1600 1000 with default xMidYMid meet
    const scale = Math.min(rect.width / 1600, rect.height / 1000);
    const ox = (rect.width - 1600 * scale) / 2;
    const oy = (rect.height - 1000 * scale) / 2;
    return { x: (clientX - rect.left - ox) / scale, y: (clientY - rect.top - oy) / scale };
  }, []);

  const startNodeDrag = (e: React.PointerEvent, n: NodeVm) => {
    e.stopPropagation();
    e.preventDefault();
    const p = toSvg(e.clientX, e.clientY);
    dragRef.current = { id: n.id, offX: p.x - n.pos.x, offY: p.y - n.pos.y };
    movedRef.current = false;
  };

  const findPath = () => {
    if (!traceFrom || !traceTo || traceFrom === traceTo) return;
    setTraceRequest({ from: traceFrom, to: traceTo });
  };

  const resetLayout = () => setPositions({});
  const selectedVm = selectedNode ? nodeById.get(selectedNode) ?? null : null;

  return (
    <div className="space-y-4">
      {/* stats + level control */}
      <div className="flex flex-wrap items-center gap-2">
        <StatChip label="nodes" value={stats.nodeCount ?? 0} />
        <StatChip label="edges" value={stats.edgeCount ?? 0} />
        <StatChip label="equipment" value={stats.equipment ?? 0} dotClass="bg-amber-400" />
        <StatChip label="valves" value={stats.valves ?? 0} dotClass="bg-emerald-400" />
        <StatChip label="instruments" value={stats.instruments ?? 0} dotClass="bg-violet-400" />
        <StatChip label="loops" value={stats.loops ?? graphQuery.data?.loops.length ?? 0} />
        <StatChip label="subgraphs" value={stats.connectedComponents ?? 0} />
        <div className="ml-auto flex items-center gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Level
          </span>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={level}
            onValueChange={(v) => {
              if (v) onLevelChange(v as GraphLevel);
            }}
            aria-label="Graph abstraction level"
          >
            {LEVELS.map((l) => (
              <ToggleGroupItem
                key={l.value}
                value={l.value}
                className="border-slate-700 bg-slate-900 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-200 data-[state=on]:border-amber-500/50 data-[state=on]:bg-amber-500/15 data-[state=on]:text-amber-300"
              >
                {l.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {Object.keys(positions).length > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 border-slate-700 bg-slate-900 px-2 text-[11px] text-slate-300 hover:bg-slate-800"
              onClick={resetLayout}
            >
              <RotateCcw className="h-3 w-3" /> Reset layout
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
        {/* SVG canvas */}
        <div className="min-w-0 overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
          {graphQuery.isLoading && (
            <div className="flex h-[560px] items-center justify-center text-sm text-slate-500">
              <Network className="mr-2 h-4 w-4 animate-pulse" /> Building graph…
            </div>
          )}
          {graphQuery.isError && (
            <div className="flex h-[560px] items-center justify-center text-sm text-rose-400">
              Failed to load graph: {String(graphQuery.error)}
            </div>
          )}
          {!graphQuery.isLoading && !graphQuery.isError && nodes.length === 0 && (
            <div className="flex h-[560px] items-center justify-center px-8">
              <EmptyState
                title="No components to graph"
                description="This drawing has no detected components — digitize it first."
              />
            </div>
          )}
          {nodes.length > 0 && (
            <svg
              ref={svgRef}
              viewBox="0 0 1600 1000"
              className="block h-[560px] w-full select-none"
              role="img"
              aria-label="P&ID connectivity graph"
              onClick={() => {
                if (!movedRef.current) setSelectedNode(null);
              }}
              onPointerMove={(e) => {
                const d = dragRef.current;
                if (!d) return;
                const p = toSvg(e.clientX, e.clientY);
                movedRef.current = true;
                setPositions((prev) => ({
                  ...prev,
                  [d.id]: { x: p.x - d.offX, y: p.y - d.offY },
                }));
              }}
              onPointerUp={() => {
                dragRef.current = null;
              }}
              onPointerLeave={() => {
                dragRef.current = null;
              }}
            >
              <defs>
                <pattern id="pgrid" width="100" height="100" patternUnits="userSpaceOnUse">
                  <circle cx="50" cy="50" r="0.8" fill="#1e293b" />
                </pattern>
              </defs>
              <rect x={0} y={0} width={1600} height={1000} fill="#020617" />
              <rect x={0} y={0} width={1600} height={1000} fill="url(#pgrid)" opacity={0.55} />
              <rect
                x={8}
                y={8}
                width={1584}
                height={984}
                fill="none"
                stroke="#1e293b"
                strokeWidth={2}
                rx={6}
              />

              {/* edges */}
              {edges.map((e) => {
                const a = nodeById.get(e.from);
                const b = nodeById.get(e.to);
                if (!a || !b) return null;
                const isSignal = e.type === "signal";
                const inPath = pathIdSet.has(e.from) && pathIdSet.has(e.to);
                const focused = connectedIds.has(e.from) && connectedIds.has(e.to);
                const hasFocus = !!(hoverNode || selectedNode);
                const stroke = inPath ? "#34d399" : focused ? "#fbbf24" : "#475569";
                return (
                  <line
                    key={e.id}
                    x1={a.pos.x}
                    y1={a.pos.y}
                    x2={b.pos.x}
                    y2={b.pos.y}
                    stroke={stroke}
                    strokeWidth={inPath || focused ? 2.5 : 1.5}
                    strokeOpacity={hasFocus && !focused ? 0.3 : 0.9}
                    strokeDasharray={isSignal ? "6 5" : undefined}
                  />
                );
              })}

              {/* nodes */}
              {nodes.map((n) => {
                const isSelected = n.id === selectedNode;
                const inPath = pathIdSet.has(n.id);
                const dimmed =
                  (hoverNode || selectedNode) !== null && !isSelected && !connectedIds.has(n.id);
                const opacity = n.collapsed ? 0.35 : dimmed ? 0.4 : 1;
                const ringR =
                  n.category === "equipment" ? 38 : n.category === "piping" ? 12 : 26;
                return (
                  <g
                    key={n.id}
                    transform={`translate(${n.pos.x},${n.pos.y})`}
                    opacity={opacity}
                    className="cursor-grab active:cursor-grabbing"
                    onPointerDown={(e) => startNodeDrag(e, n)}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (movedRef.current) return;
                      setSelectedNode((prev) => (prev === n.id ? null : n.id));
                    }}
                    onMouseEnter={() => setHoverNode(n.id)}
                    onMouseLeave={() => setHoverNode(null)}
                  >
                    {n.category === "equipment" && (
                      <>
                        <rect
                          x={-32}
                          y={-22}
                          width={64}
                          height={44}
                          rx={8}
                          fill="rgba(251,191,36,0.10)"
                          stroke={isSelected ? "#fbbf24" : "#f59e0b"}
                          strokeWidth={1.5}
                        />
                        <text
                          y={0}
                          textAnchor="middle"
                          fontSize={10}
                          fill="#fde68a"
                          fontFamily="var(--font-geist-mono), monospace"
                        >
                          {n.tag ?? n.type.slice(0, 6)}
                        </text>
                        <text
                          y={13}
                          textAnchor="middle"
                          fontSize={7}
                          fill="#b45309"
                          fontFamily="var(--font-geist-mono), monospace"
                        >
                          {n.type.replace(/_/g, " ").slice(0, 14)}
                        </text>
                      </>
                    )}
                    {n.category === "valve" && (
                      <path
                        d="M 0,-14 L 14,0 L 0,14 L -14,0 Z"
                        fill="rgba(52,211,153,0.15)"
                        stroke={isSelected ? "#fbbf24" : "#34d399"}
                        strokeWidth={1.5}
                      />
                    )}
                    {n.category === "instrument" && (
                      <circle
                        r={18}
                        fill="rgba(167,139,250,0.12)"
                        stroke={isSelected ? "#fbbf24" : "#a78bfa"}
                        strokeWidth={1.5}
                      />
                    )}
                    {n.category === "piping" && (
                      <circle r={5} fill="#1e293b" stroke="#64748b" strokeWidth={1} />
                    )}
                    {isSelected && (
                      <circle
                        r={ringR}
                        fill="none"
                        stroke="#fbbf24"
                        strokeWidth={1.5}
                        strokeDasharray="5 4"
                      />
                    )}
                    {inPath && !isSelected && (
                      <circle r={ringR} fill="none" stroke="#34d399" strokeWidth={2} />
                    )}
                    {n.tag && n.category !== "equipment" && (
                      <text
                        y={n.category === "piping" ? 18 : 32}
                        textAnchor="middle"
                        fontSize={10}
                        fill="#94a3b8"
                        fontFamily="var(--font-geist-mono), monospace"
                      >
                        {n.tag}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* title strip */}
              <text
                x={20}
                y={980}
                fontSize={10}
                fill="#475569"
                fontFamily="var(--font-geist-mono), monospace"
              >
                LEVEL {level.toUpperCase()} · DRAG NODES TO REARRANGE · CLICK TO INSPECT
              </text>
            </svg>
          )}
        </div>

        {/* right panel: node details + trace tool + legend */}
        <div className="space-y-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <GitBranch className="h-3.5 w-3.5 text-amber-400" /> Node details
            </div>
            {selectedVm ? (
              <div className="mt-3">
                <div className="font-mono text-sm font-semibold text-amber-300">
                  {selectedVm.tag ?? "(no tag)"}
                </div>
                <div className="mt-1.5">
                  <TypeBadge type={selectedVm.type} />
                </div>
                <div className="mt-2">
                  <MetricRow label="category" value={selectedVm.category} />
                  <MetricRow label="degree" value={selectedVm.degree} />
                  <MetricRow
                    label="position"
                    value={`${Math.round(selectedVm.pos.x)}, ${Math.round(selectedVm.pos.y)}`}
                  />
                  <MetricRow
                    label="in level"
                    value={selectedVm.collapsed ? "collapsed" : "visible"}
                  />
                </div>
                <p className="mt-2 text-[10px] text-slate-600">
                  Click the node again (or the canvas) to deselect.
                </p>
              </div>
            ) : (
              <p className="mt-2 text-[11px] text-slate-500">
                Click a node to inspect its type, connectivity and position. Hovering a node
                highlights its connected edges.
              </p>
            )}
          </div>

          {/* trace path tool */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <Route className="h-3.5 w-3.5 text-emerald-400" /> Trace path
            </div>
            <div className="mt-3 space-y-2">
              <Select value={traceFrom || undefined} onValueChange={setTraceFrom}>
                <SelectTrigger className="h-8 border-slate-700 bg-slate-950 font-mono text-xs text-slate-200">
                  <SelectValue placeholder="From tag…" />
                </SelectTrigger>
                <SelectContent className="max-h-64 border-slate-700 bg-slate-900 text-slate-200">
                  {nodes
                    .filter((n) => n.tag)
                    .sort((a, b) => (a.tag ?? "").localeCompare(b.tag ?? ""))
                    .map((n) => (
                      <SelectItem key={n.id} value={n.tag!} className="font-mono text-xs">
                        {n.tag}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <Select value={traceTo || undefined} onValueChange={setTraceTo}>
                <SelectTrigger className="h-8 border-slate-700 bg-slate-950 font-mono text-xs text-slate-200">
                  <SelectValue placeholder="To tag…" />
                </SelectTrigger>
                <SelectContent className="max-h-64 border border-slate-700 bg-slate-900 text-slate-200">
                  {nodes
                    .filter((n) => n.tag)
                    .sort((a, b) => (a.tag ?? "").localeCompare(b.tag ?? ""))
                    .map((n) => (
                      <SelectItem key={n.id} value={n.tag!} className="font-mono text-xs">
                        {n.tag}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <Button
                size="sm"
                className="w-full gap-2 bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                disabled={!traceFrom || !traceTo || traceFrom === traceTo}
                onClick={findPath}
              >
                <Route className="h-3.5 w-3.5" /> Find path
              </Button>
              {traceRequest && (
                <div className="pt-1">
                  {pathQuery.isFetching && (
                    <div className="text-[11px] text-slate-500">Searching graph…</div>
                  )}
                  {!pathQuery.isFetching && pathQuery.isError && (
                    <div className="text-[11px] text-rose-400">Path query failed.</div>
                  )}
                  {!pathQuery.isFetching && !pathQuery.isError && (
                    <>
                      {path ? (
                        <>
                          <div className="text-[11px] text-emerald-300">
                            {path.length} nodes · highlighted on the graph
                          </div>
                          <div className="pidiam-scroll mt-1.5 max-h-32 overflow-y-auto rounded-md border border-emerald-500/30 bg-emerald-500/5 p-2 font-mono text-[10px] leading-relaxed text-slate-400">
                            {path.join(" → ")}
                          </div>
                        </>
                      ) : (
                        <div className="text-[11px] text-amber-300">
                          No path found between {traceRequest.from} and {traceRequest.to}.
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* legend */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Legend
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px] text-slate-400">
              <LegendDot dotClass="bg-amber-400" label="equipment" />
              <LegendDot dotClass="bg-emerald-400" label="valve" />
              <LegendDot dotClass="bg-violet-400" label="instrument" />
              <LegendDot dotClass="bg-slate-500" label="piping / junction" />
              <div className="flex items-center gap-2">
                <span className="inline-block h-0.5 w-5 rounded bg-slate-500" />
                process edge
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-block h-0.5 w-5 rounded bg-[repeating-linear-gradient(90deg,#64748b_0_5px,transparent_5px_9px)]" />
                signal edge
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ═══ DEXPI Model tab ═════════════════════════════════════════════════════════

function DexpiTab({
  pidId,
  dexpiQuery,
}: {
  pidId: string;
  dexpiQuery: UseQueryResult<DexpiPayload, Error>;
}) {
  const dexpi = dexpiQuery.data;
  const generatedAt = dexpi ? (dexpi as unknown as { generatedAt?: string }).generatedAt : undefined;
  const xmlLines = dexpi?.xml ? dexpi.xml.split("\n").length : 0;
  const xmlSizeKb = dexpi?.xml ? (dexpi.xml.length / 1024).toFixed(1) : "0";
  const highlighted = useMemo(
    () => (dexpi?.xml ? highlightXml(dexpi.xml) : null),
    [dexpi]
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
        <DexpiStatusBadge status={dexpi?.validationStatus ?? "…"} />
        <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-400">
          DEXPI {dexpi?.dexpiVersion ?? "1.3"}
        </span>
        <span className="font-mono text-[11px] tabular-nums text-slate-500">
          {xmlLines} lines · {xmlSizeKb} KB
        </span>
        {generatedAt && (
          <span className="text-[11px] text-slate-500">
            generated {formatDistanceToNow(new Date(generatedAt), { addSuffix: true })}
          </span>
        )}
        <Button
          asChild
          size="sm"
          variant="outline"
          className="ml-auto gap-2 border-slate-700 bg-slate-900 text-xs text-slate-300 hover:bg-slate-800"
        >
          <a href={`/api/v1/pids/${pidId}/dexpi?format=xml`} download>
            <Download className="h-3.5 w-3.5" /> Download XML
          </a>
        </Button>
      </div>

      <div className="pidiam-scroll max-h-[560px] overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-4">
        {dexpiQuery.isLoading && (
          <div className="flex h-40 items-center justify-center text-sm text-slate-500">
            <Layers className="mr-2 h-4 w-4 animate-pulse" /> Generating DEXPI model…
          </div>
        )}
        {dexpiQuery.isError && (
          <div className="flex h-40 items-center justify-center text-sm text-rose-400">
            Failed to load DEXPI model: {String(dexpiQuery.error)}
          </div>
        )}
        {highlighted && (
          <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed">
            {highlighted}
          </pre>
        )}
        {!dexpiQuery.isLoading && !dexpiQuery.isError && !highlighted && (
          <div className="flex h-40 items-center justify-center text-sm text-slate-500">
            No DEXPI model available.
          </div>
        )}
      </div>
    </div>
  );
}

// ═══ Validation Report tab ═══════════════════════════════════════════════════

function ValidationTab({ dexpiQuery }: { dexpiQuery: UseQueryResult<DexpiPayload, Error> }) {
  const { toast } = useToast();
  const dexpi = dexpiQuery.data;
  const violations = useMemo(() => dexpi?.violations ?? [], [dexpi]);
  const violationCounts = useMemo(
    () => ({
      error: violations.filter((v) => v.severity === "error").length,
      warning: violations.filter((v) => v.severity === "warning").length,
      info: violations.filter((v) => v.severity === "info").length,
    }),
    [violations]
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
        <span className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 font-mono text-[10px] tabular-nums text-rose-300">
          {violationCounts.error} errors
        </span>
        <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] tabular-nums text-amber-300">
          {violationCounts.warning} warnings
        </span>
        <span className="rounded-md border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] tabular-nums text-sky-300">
          {violationCounts.info} info
        </span>
        <span className="font-mono text-[11px] text-slate-500">
          status: {dexpi?.validationStatus ?? "…"}
        </span>
        <Button
          size="sm"
          variant="outline"
          className="ml-auto gap-2 border-slate-700 bg-slate-900 text-xs text-slate-300 hover:bg-slate-800"
          onClick={() => {
            void dexpiQuery.refetch();
            toast({
              title: "Re-validating DEXPI model",
              description: "Refetching the model and its topological rules.",
            });
          }}
          disabled={dexpiQuery.isFetching}
        >
          <RotateCcw className={cn("h-3.5 w-3.5", dexpiQuery.isFetching && "animate-spin")} />
          Re-validate
        </Button>
      </div>

      {dexpiQuery.isLoading && (
        <div className="h-32 animate-pulse rounded-xl border border-slate-800 bg-slate-900/50" />
      )}

      {!dexpiQuery.isLoading && violations.length === 0 && (
        <div className="flex min-h-[240px] flex-col items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-8 text-center">
          <CheckCircle2 className="h-10 w-10 text-emerald-400" />
          <div className="mt-3 text-sm font-medium text-emerald-300">
            Model valid — no topological violations
          </div>
          <div className="mt-1 max-w-md text-xs text-slate-500">
            All topological rules (connectivity, dead-ends, pump orientation, duplicate tags, loop
            sanity, dangling lines) passed.
          </div>
        </div>
      )}

      {violations.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          {violations.map((v, i) => (
            <div
              key={`${v.rule}-${i}`}
              className={cn(
                "rounded-xl border border-slate-800 border-l-4 bg-slate-900/70 p-4",
                v.severity === "error"
                  ? "border-l-rose-500"
                  : v.severity === "warning"
                    ? "border-l-amber-500"
                    : "border-l-sky-500"
              )}
            >
              <div className="flex items-center gap-2">
                {v.severity === "error" ? (
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                ) : v.severity === "warning" ? (
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                )}
                <span
                  className={cn(
                    "rounded border px-1.5 py-0.5 font-mono text-[10px]",
                    v.severity === "error"
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                      : v.severity === "warning"
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                        : "border-sky-500/40 bg-sky-500/10 text-sky-300"
                  )}
                >
                  {v.rule}
                </span>
                <span className="ml-auto text-[9px] font-semibold uppercase tracking-wider text-slate-500">
                  {v.severity}
                </span>
              </div>
              <p className="mt-2 text-xs text-slate-300">{v.message}</p>
              {v.component_tag && (
                <div className="mt-1 font-mono text-[11px] text-slate-500">
                  component: <span className="text-slate-400">{v.component_tag}</span>
                </div>
              )}
              <p className="mt-2 text-[11px] text-slate-500">
                <span className="text-slate-600">Suggestion:</span> {v.suggestion}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── helpers ──────────────────────────────────────────────────────────────────

function StatChip({
  label,
  value,
  dotClass,
}: {
  label: string;
  value: number;
  dotClass?: string;
}) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5">
      {dotClass && <span className={cn("h-2 w-2 rounded-full", dotClass)} />}
      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <span className="font-mono text-xs tabular-nums text-slate-200">{value}</span>
    </div>
  );
}

function LegendDot({ dotClass, label }: { dotClass: string; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className={cn("h-2 w-2 shrink-0 rounded-full", dotClass)} />
      {label}
    </div>
  );
}

function DexpiStatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    valid: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    valid_with_warnings: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    invalid: "border-rose-500/40 bg-rose-500/10 text-rose-300",
  };
  const icons: Record<string, typeof ShieldCheck> = {
    valid: CheckCircle2,
    valid_with_warnings: ShieldAlert,
    invalid: ShieldAlert,
  };
  const Icon = icons[status] ?? ShieldCheck;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider",
        styles[status] ?? "border-slate-600 bg-slate-800/60 text-slate-300"
      )}
    >
      <Icon className="h-3 w-3" />
      {status.replace(/_/g, " ")}
    </span>
  );
}

/** Minimal XML syntax highlighter: tags amber, attributes sky, strings emerald. */
function highlightXml(xml: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re =
    /(<!--[\s\S]*?-->)|(<\/?[A-Za-z][\w:.-]*)|([A-Za-z_][\w:.-]*\s*=)|("[^"]*")|(\/>|>|<)/g;
  let last = 0;
  let key = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    if (m.index > last) {
      out.push(
        <span key={key++} className="text-slate-400">
          {xml.slice(last, m.index)}
        </span>
      );
    }
    const [full, comment, tag, attr, str, bracket] = m;
    let cls = "text-slate-400";
    if (comment) cls = "text-slate-600 italic";
    else if (tag) cls = "text-amber-300";
    else if (attr) cls = "text-sky-300";
    else if (str) cls = "text-emerald-300";
    else if (bracket) cls = "text-slate-500";
    out.push(
      <span key={key++} className={cls}>
        {full}
      </span>
    );
    last = m.index + full.length;
  }
  if (last < xml.length) {
    out.push(
      <span key={key++} className="text-slate-400">
        {xml.slice(last)}
      </span>
    );
  }
  return out;
}
