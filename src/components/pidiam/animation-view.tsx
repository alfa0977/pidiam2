"use client";

/**
 * Animation Studio (agent-source.md T-401..406): live animated P&ID rendering
 * with play/pause, 0.5–4× speed, component inspector, flow legend.
 * T-533 LIVE: the Live Tag Feed panel streams the WebSocket tag bridge
 * (mini-services/tag-service, socket.io :3003) — tag bases are derived from
 * the hydraulic solver, values random-walk at 1 Hz (DCS-style feed).
 */

import { useCallback, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type DrawingSummary } from "@/lib/pidiam-api";
import { usePidiamStore } from "@/lib/pidiam-store";
import { PidSymbol } from "@/components/pidiam/symbols/pid-symbols";
import { FlowConnection } from "@/components/pidiam/symbols/flow-connection";
import { EmptyState, PidSelector, SectionHeader, StatusBadge, flowColor } from "@/components/pidiam/common/widgets";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Play, Pause, Gauge, Tags, Route, Activity, Zap, ChevronRight, Layers,
} from "lucide-react";
import type { AnimationComponent } from "@/lib/pidiam/contracts";
import { useLiveTags, tagHash, type TagSeed } from "@/lib/pidiam/live-tags";
import { LiveTagFeed } from "@/components/pidiam/live-tag-feed";
import { cn } from "@/lib/utils";

const VIEW_W = 1600;
const VIEW_H = 1000;

export function AnimationView() {
  const pidId = usePidiamStore((s) => s.pidId);
  const setPid = usePidiamStore((s) => s.setPid);
  const [playing, setPlaying] = useState(true);
  const [speedMult, setSpeedMult] = useState(1);
  const [showLabels, setShowLabels] = useState(true);
  const [showFlow, setShowFlow] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);

  const drawings = useQuery({ queryKey: ["pids"], queryFn: api.listPids, refetchInterval: 8000 });
  const effectivePid = useMemo(() => {
    if (pidId) return pidId;
    const first = (drawings.data?.drawings ?? []).find((d) => d.status === "approved");
    return first?.id ?? null;
  }, [pidId, drawings.data]);

  const { data, isLoading, error } = useQuery({
    queryKey: ["animation", effectivePid],
    queryFn: () => api.getAnimation(effectivePid!),
    enabled: !!effectivePid,
    refetchInterval: playing ? 15000 : false,
  });

  const animation = data?.animation;
  const drawing = drawings.data?.drawings.find((d) => d.id === effectivePid) as DrawingSummary | undefined;

  const selectedComp = animation?.components.find((c) => c.id === selected) ?? null;
  const selectedFlows = useMemo(() => {
    if (!animation || !selected) return [];
    return animation.connections.filter((c) => c.fromId === selected || c.toId === selected);
  }, [animation, selected]);

  const stats = useMemo(() => {
    if (!animation) return null;
    const withFlow = animation.connections.filter((c) => c.flow);
    const running = animation.components.filter((c) => (c.state?.pump as { status: string } | undefined)?.status === "running");
    const open = animation.components.filter((c) => (c.state?.valve as { state: string } | undefined)?.state === "open");
    const alarms = animation.components.filter((c) => (c.state?.valve as { state: string } | undefined)?.state === "closed" && c.type === "safety_valve");
    const maxV = Math.max(0, ...withFlow.map((c) => Math.abs(c.flow?.velocity_ms ?? 0)));
    return { withFlow: withFlow.length, total: animation.connections.length, running, open, alarms, maxV };
  }, [animation]);

  // ─── T-533: derive tag seeds from solver output + component states ───────
  const { tagSeeds, compLiveTag } = useMemo(() => {
    const seeds: TagSeed[] = [];
    const compTag = new Map<string, string>();
    if (!animation) return { tagSeeds: seeds, compLiveTag: compTag };

    const flowConns = animation.connections.filter((c) => c.flow);
    const positiveFlows = flowConns.map((c) => c.flow!.flow_rate_m3s * 3600).filter((q) => q > 0);
    // Null = no flow info at all (nominal fallback); 0 = solved zero-flow regime.
    const mainFlow = positiveFlows.length
      ? Math.max(...positiveFlows)
      : flowConns.length > 0
        ? 0
        : null;

    for (const c of animation.components) {
      const tag = c.tag;
      if (!tag) continue;
      const h = tagHash(tag);
      const r1 = (x: number) => Math.round(x * 10) / 10;
      if (c.type === "flow_transmitter") {
        seeds.push({ tag, kind: "flow", unit: "m³/h", base: r1(mainFlow ?? 120 + h * 60) });
        compTag.set(c.id, tag);
      } else if (c.type === "level_transmitter") {
        seeds.push({ tag, kind: "level", unit: "%", base: r1(46 + h * 16) });
        compTag.set(c.id, tag);
      } else if (c.type === "temperature_transmitter") {
        seeds.push({ tag, kind: "temperature", unit: "°C", base: r1(24 + h * 9) });
        compTag.set(c.id, tag);
      } else if (c.type === "control_valve") {
        const pct = (c.state?.valve as { percentage?: number } | undefined)?.percentage;
        seeds.push({ tag, kind: "position", unit: "%", base: typeof pct === "number" ? pct : r1(55 + h * 15) });
        compTag.set(c.id, tag);
      } else if (c.type === "controller") {
        seeds.push({ tag, kind: "position", unit: "%", base: r1(50 + h * 20) });
        compTag.set(c.id, tag);
      } else if (c.type === "centrifugal_pump") {
        // Derived discharge-pressure tag: P-301A → PI-301A
        const liveTag = `PI-${tag.replace(/^P-/, "")}`;
        const pump = c.state?.pump as { status?: string; speed?: number } | undefined;
        const speed = typeof pump?.speed === "number" ? pump.speed : 1;
        const base = pump?.status === "running" ? 2.6 + 1.4 * speed : 0.8;
        seeds.push({ tag: liveTag, kind: "pressure", unit: "bar", base: Math.round(base * 100) / 100 });
        compTag.set(c.id, liveTag);
      }
    }
    return { tagSeeds: seeds, compLiveTag: compTag };
  }, [animation]);

  const seedKey = useMemo(
    () => tagSeeds.map((s) => `${s.tag}:${s.base}`).sort().join("|"),
    [tagSeeds],
  );
  const live = useLiveTags(effectivePid, tagSeeds, seedKey);

  const selectedLiveTag = useMemo(() => {
    if (!selectedComp) return null;
    const want = compLiveTag.get(selectedComp.id) ?? selectedComp.tag;
    return live.tags.find((t) => t.tag === want) ?? null;
  }, [selectedComp, compLiveTag, live.tags]);

  const handleCanvasClick = useCallback(() => setSelected(null), []);

  if (!effectivePid && !drawings.isLoading) {
    return (
      <div className="space-y-4">
        <SectionHeader title="Animation Studio" description="Live animated process view — select an approved drawing" />
        <EmptyState
          title="No drawings approved yet"
          description="Digitize a drawing in the Digitize view and approve it, then return here to watch the process come alive."
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Animation Studio"
        description={drawing ? `${drawing.drawingNumber} — ${drawing.title}` : "Live animated P&ID with hydraulic flow"}
        right={
          <>
            <PidSelector onSelect={setPid} filter={(d) => d.status === "approved"} value={effectivePid} />
            <StatusBadge status={drawing?.status ?? "approved"} />
          </>
        }
      />

      <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
        {/* ─── Canvas + controls ─── */}
        <div className="space-y-3">
          <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
            <div className="relative">
              {isLoading && (
                <div className="flex h-[560px] items-center justify-center text-sm text-slate-500">
                  <Activity className="mr-2 h-4 w-4 animate-pulse" /> Loading animation data…
                </div>
              )}
              {error && (
                <div className="flex h-[560px] items-center justify-center text-sm text-rose-400">
                  Failed to load animation: {String(error)}
                </div>
              )}
              {animation && (
                <svg
                  viewBox={`-20 -30 ${VIEW_W + 40} ${VIEW_H + 60}`}
                  className="block h-[560px] w-full cursor-pointer select-none"
                  onClick={handleCanvasClick}
                  role="img"
                  aria-label={`Animated P&ID ${drawing?.drawingNumber ?? ""}`}
                >
                  {/* grid */}
                  <defs>
                    <pattern id="grid" width="100" height="100" patternUnits="userSpaceOnUse">
                      <circle cx="50" cy="50" r="0.8" fill="#1e293b" />
                    </pattern>
                  </defs>
                  <rect x={-20} y={-30} width={VIEW_W + 40} height={VIEW_H + 60} fill="#020617" />
                  <rect x={0} y={0} width={VIEW_W} height={VIEW_H} fill="url(#grid)" opacity={0.55} />
                  <rect x={8} y={8} width={VIEW_W - 16} height={VIEW_H - 16} fill="none" stroke="#1e293b" strokeWidth={2} rx={6} />

                  {/* connections (under symbols) */}
                  {animation.connections.map((conn) => (
                    <FlowConnection
                      key={conn.id}
                      conn={conn}
                      playing={playing}
                      speedMult={speedMult}
                      showFlowLabels={showFlow}
                      dimmed={!!selected && conn.fromId !== selected && conn.toId !== selected}
                    />
                  ))}

                  {/* symbols */}
                  {animation.components.map((comp) => (
                    <PidSymbol
                      key={comp.id}
                      comp={comp}
                      selected={comp.id === selected}
                      interactive
                      playing={playing}
                      speedMult={speedMult}
                      showTags
                      onClick={setSelected}
                    />
                  ))}

                  {/* title block */}
                  <g>
                    <rect x={1160} y={912} width={428} height={72} fill="#0f172a" stroke="#334155" strokeWidth={1} />
                    <text x={1170} y={934} fontSize={13} fontFamily="var(--font-geist-mono), monospace" fill="#e2e8f0">
                      {drawing?.title ?? "P&ID"}
                    </text>
                    <text x={1170} y={952} fontSize={10} fontFamily="var(--font-geist-mono), monospace" fill="#64748b">
                      DWG {drawing?.drawingNumber} REV {drawing?.revision ?? "A"} — ANIMATED VIEW
                    </text>
                    <text x={1170} y={972} fontSize={9} fontFamily="var(--font-geist-mono), monospace" fill="#475569">
                      PIDIAM · states + flow merged · {stats?.withFlow ?? 0}/{stats?.total ?? 0} segments live
                    </text>
                  </g>
                </svg>
              )}
            </div>
          </div>

          {/* control bar */}
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
            <Button
              size="sm"
              onClick={() => setPlaying(!playing)}
              className={cn("h-9 gap-2", playing ? "bg-amber-500 text-slate-950 hover:bg-amber-400" : "bg-emerald-500 text-slate-950 hover:bg-emerald-400")}
            >
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              {playing ? "Pause" : "Play"}
            </Button>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Gauge className="h-3.5 w-3.5" />
              <span className="font-mono tabular-nums">{speedMult.toFixed(1)}×</span>
              <Slider
                value={[speedMult]}
                min={0.5}
                max={4}
                step={0.5}
                onValueChange={(v) => setSpeedMult(v[0])}
                className="w-28"
                aria-label="Animation speed"
              />
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Route className="h-3.5 w-3.5" />
              <span>Flow</span>
              <Switch checked={showFlow} onCheckedChange={setShowFlow} aria-label="Toggle flow labels" />
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Tags className="h-3.5 w-3.5" />
              <span>Tags</span>
              <Switch checked={showLabels} onCheckedChange={setShowLabels} aria-label="Toggle tags" />
            </div>
            <div className="ml-auto flex items-center gap-2">
              <span className="text-[10px] uppercase tracking-wider text-slate-500">0 m/s</span>
              <div className="h-2 w-40 rounded-full" style={{ background: `linear-gradient(to right, ${flowColor(0)}, ${flowColor(0.33)}, ${flowColor(0.66)}, ${flowColor(1)})` }} />
              <span className="text-[10px] uppercase tracking-wider text-slate-500">{(stats?.maxV ?? 0).toFixed(1)} m/s</span>
            </div>
          </div>
        </div>

        {/* ─── Inspector + live stats ─── */}
        <div className="space-y-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <Zap className="h-3.5 w-3.5 text-amber-400" /> Live process status
            </div>
            <div className="mt-3 space-y-2 text-xs">
              <StatLine icon={<Activity className="h-3.5 w-3.5 text-emerald-400" />} label="Pumps running" value={`${stats?.running.length ?? 0}`} />
              {stats?.running.map((p) => (
                <div key={p.id} className="ml-6 flex items-center gap-2 font-mono text-[11px] text-emerald-300">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                  {p.tag} — {((p.state.pump as { speed: number }).speed * 100).toFixed(0)}% speed
                </div>
              ))}
              <StatLine icon={<ChevronRight className="h-3.5 w-3.5 text-sky-400" />} label="Segments with flow" value={`${stats?.withFlow ?? 0} / ${stats?.total ?? 0}`} />
              <StatLine icon={<Layers className="h-3.5 w-3.5 text-violet-400" />} label="Open valves" value={`${stats?.open.length ?? 0}`} />
              <StatLine icon={<Activity className="h-3.5 w-3.5 text-rose-400" />} label="PSV closed (armed)" value={`${stats?.alarms.length ?? 0}`} />
            </div>
          </div>

          {selectedComp ? (
            <div className="rounded-xl border border-amber-500/30 bg-slate-900/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="font-mono text-sm font-semibold text-amber-300">{selectedComp.tag ?? "Component"}</div>
                <div className="flex shrink-0 items-center gap-2">
                  {selectedLiveTag && (
                    <span className="flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-emerald-300">
                      <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
                        <span className="absolute inline-flex h-1.5 w-1.5 animate-ping rounded-full bg-emerald-400 opacity-60" />
                        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      </span>
                      live tag
                    </span>
                  )}
                  <span className="rounded border border-slate-700 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                    {selectedComp.type.replace(/_/g, " ")}
                  </span>
                </div>
              </div>
              <ScrollArea className="mt-2 max-h-72">
                <div className="space-y-1.5 pr-2">
                  {selectedLiveTag && (
                    <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                          {selectedLiveTag.tag} — live value
                        </span>
                        <span className="font-mono text-[10px] text-emerald-400/70">1 Hz · ws bridge</span>
                      </div>
                      <div className="mt-1 flex items-baseline gap-1.5">
                        <span className="font-mono text-lg font-semibold tabular-nums text-emerald-200">
                          {selectedLiveTag.value.toFixed(selectedLiveTag.kind === "pressure" ? 2 : 1)}
                        </span>
                        <span className="text-xs text-emerald-400/80">{selectedLiveTag.unit}</span>
                      </div>
                      <div className="font-mono text-[10px] text-emerald-400/60">
                        base {selectedLiveTag.base.toFixed(selectedLiveTag.kind === "pressure" ? 2 : 1)} · Δ{" "}
                        {(selectedLiveTag.value - selectedLiveTag.base >= 0 ? "+" : "") +
                          (selectedLiveTag.value - selectedLiveTag.base).toFixed(selectedLiveTag.kind === "pressure" ? 2 : 1)}{" "}
                        · last {Math.max(0, (Date.now() - selectedLiveTag.ts) / 1000).toFixed(0)}s ago
                      </div>
                    </div>
                  )}
                  {Object.entries(selectedComp.state).map(([key, value]) => (
                    <div key={key} className="rounded-md border border-slate-800 bg-slate-950/60 p-2">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{key}</div>
                      <pre className="mt-1 overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-slate-300">
                        {JSON.stringify(value, null, 1)}
                      </pre>
                    </div>
                  ))}
                  {selectedFlows.length > 0 && (
                    <div className="rounded-md border border-slate-800 bg-slate-950/60 p-2">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">connected flow</div>
                      {selectedFlows.map((f) => (
                        <div key={f.id} className="mt-1 font-mono text-[11px]" style={{ color: f.flow ? flowColor(f.flow.speed) : "#64748b" }}>
                          {f.flow
                            ? `${f.flow.direction > 0 ? "→" : "←"} ${(f.flow.flow_rate_m3s * 3600).toFixed(1)} m³/h @ ${Math.abs(f.flow.velocity_ms).toFixed(2)} m/s`
                            : "no flow (still)"}
                        </div>
                      ))}
                    </div>
                  )}
                  {Object.keys(selectedComp.properties).length > 0 && (
                    <div className="rounded-md border border-slate-800 bg-slate-950/60 p-2">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">properties</div>
                      <div className="mt-1 font-mono text-[10px] leading-relaxed text-slate-400">
                        {Object.entries(selectedComp.properties).slice(0, 8).map(([k, v]) => (
                          <div key={k}>{k}: {typeof v === "object" ? JSON.stringify(v) : String(v)}</div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </ScrollArea>
              <div className="mt-2 text-[10px] text-slate-500">Click another symbol to inspect · click canvas to clear</div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-4 text-center text-xs text-slate-500">
              Click any pump, valve, tank, or instrument on the diagram to inspect its live state and flow.
            </div>
          )}

          <LiveTagFeed live={live} />
        </div>
      </div>
    </div>
  );
}

function StatLine({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="flex items-center gap-2 text-slate-400">{icon}{label}</span>
      <span className="font-mono tabular-nums text-slate-200">{value}</span>
    </div>
  );
}
