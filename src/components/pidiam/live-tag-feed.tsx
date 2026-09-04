"use client";

/**
 * Live Tag Feed panel (T-533): renders the WebSocket tag bridge stream —
 * connection status chip, per-tag values with deviation deltas, 40-sample
 * sparklines (kind-colored), quality/ deviation states, and bridge stats.
 */

import { useMemo } from "react";
import { Radio, TrendingUp, TrendingDown, Minus, WifiOff } from "lucide-react";
import type { LiveTag, LiveTagsState, TagKind } from "@/lib/pidiam/live-tags";
import { cn } from "@/lib/utils";

const KIND_COLOR: Record<TagKind, string> = {
  flow: "#38bdf8",
  pressure: "#a78bfa",
  level: "#34d399",
  temperature: "#fbbf24",
  position: "#fb7185",
};

const KIND_ORDER: TagKind[] = ["flow", "level", "pressure", "temperature", "position"];

function decimalsFor(kind: TagKind): number {
  switch (kind) {
    case "pressure":
      return 2;
    case "level":
    case "temperature":
    case "position":
      return 1;
    default:
      return 1;
  }
}

function Sparkline({ history, color }: { history: number[]; color: string }) {
  const pts = history.slice(-40);
  if (pts.length < 2) {
    return <div className="h-5 w-20 shrink-0 rounded bg-slate-800/40" aria-hidden="true" />;
  }
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || Math.abs(max) * 0.01 || 1e-9;
  const w = 80;
  const h = 20;
  const pad = 2;
  const xy = pts.map((v, i) => {
    const x = pad + (i / (pts.length - 1)) * (w - 2 * pad);
    const y = h - pad - ((v - min) / span) * (h - 2 * pad);
    return { x, y };
  });
  const points = xy.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const last = xy[xy.length - 1];
  return (
    <svg width={w} height={h} className="shrink-0 overflow-visible" aria-hidden="true" focusable="false">
      <polyline
        points={points}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
        opacity={0.85}
      />
      <circle cx={last.x} cy={last.y} r={2.2} fill={color} />
    </svg>
  );
}

function TagRow({ t }: { t: LiveTag }) {
  const dec = decimalsFor(t.kind);
  const delta = t.value - t.base;
  const dev = t.base !== 0 ? Math.abs(delta / t.base) : 0;
  // Deviation states: nominal → amber (>8%) → rose (>15%).
  const devTone =
    dev > 0.15
      ? "border-rose-500/40 bg-rose-500/10"
      : dev > 0.08
        ? "border-amber-500/40 bg-amber-500/10"
        : "border-slate-800 bg-slate-950/50";
  const deltaTone = delta > 0 ? "text-emerald-400" : delta < 0 ? "text-rose-400" : "text-slate-500";
  const DeltaIcon = delta > 0 ? TrendingUp : delta < 0 ? TrendingDown : Minus;
  const color = KIND_COLOR[t.kind];
  const uncertain = t.quality === "uncertain";

  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-lg border px-2.5 py-2 transition-colors duration-300",
        devTone,
      )}
    >
      <span
        className={cn("h-1.5 w-1.5 shrink-0 rounded-full", uncertain ? "bg-slate-500" : "animate-pulse")}
        style={{ backgroundColor: uncertain ? "#64748b" : color, boxShadow: uncertain ? undefined : `0 0 6px ${color}66` }}
        aria-hidden="true"
      />
      <span
        className="shrink-0 font-mono text-[11px] font-semibold tracking-tight text-slate-200"
        title={`${t.tag} — base ${t.base.toFixed(dec)} ${t.unit}`}
      >
        {t.tag}
      </span>
      <Sparkline history={t.history} color={color} />
      <span className="ml-auto flex items-baseline gap-1.5 overflow-hidden">
        <span
          className={cn(
            "font-mono text-[13px] font-semibold tabular-nums",
            uncertain ? "italic text-slate-500" : "text-slate-100",
          )}
        >
          {t.value.toFixed(dec)}
        </span>
        <span className="shrink-0 text-[9px] text-slate-500">{t.unit}</span>
        <span
          className={cn("flex w-16 shrink-0 items-center justify-end gap-0.5 font-mono text-[10px] tabular-nums", deltaTone)}
          aria-label={`delta ${(delta >= 0 ? "+" : "") + delta.toFixed(dec)} ${t.unit}`}
        >
          <DeltaIcon className="h-3 w-3" aria-hidden="true" />
          {(delta >= 0 ? "+" : "") + delta.toFixed(dec)}
        </span>
      </span>
    </div>
  );
}

export function LiveTagFeed({ live }: { live: LiveTagsState }) {
  const rows = useMemo(() => {
    return [...live.tags].sort((a, b) => {
      const ka = KIND_ORDER.indexOf(a.kind);
      const kb = KIND_ORDER.indexOf(b.kind);
      return ka !== kb ? ka - kb : a.tag.localeCompare(b.tag);
    });
  }, [live.tags]);

  const age = live.meta.lastTs ? Math.max(0, (Date.now() - live.meta.lastTs) / 1000) : null;
  const hz = live.meta.intervalMs > 0 ? (1000 / live.meta.intervalMs).toFixed(0) : "1";

  return (
    <div className="relative overflow-hidden rounded-xl border border-slate-800 bg-gradient-to-b from-slate-900/80 to-slate-950/80 p-4">
      {/* faint grid texture */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.35]"
        style={{
          backgroundImage:
            "radial-gradient(circle at 1px 1px, rgba(56,189,248,0.18) 1px, transparent 0)",
          backgroundSize: "22px 22px",
        }}
        aria-hidden="true"
      />

      <div className="relative flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-300">
          <Radio className="h-3.5 w-3.5 text-sky-400" />
          Live Tag Feed
        </div>
        {live.status === "live" && (
          <span className="flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
            <span className="relative flex h-2 w-2" aria-hidden="true">
              <span className="absolute inline-flex h-2 w-2 animate-ping rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
            </span>
            live · {hz} Hz
          </span>
        )}
        {live.status === "connecting" && (
          <span className="flex items-center gap-1.5 rounded-full border border-slate-600/50 bg-slate-800/60 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <span className="h-2 w-2 animate-pulse rounded-full bg-slate-400" aria-hidden="true" />
            connecting…
          </span>
        )}
        {live.status === "offline" && (
          <span
            className="flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-rose-300"
            title="Tag bridge unreachable — start it with: cd mini-services/tag-service && bun run dev"
          >
            <WifiOff className="h-2.5 w-2.5" aria-hidden="true" />
            offline
          </span>
        )}
      </div>

      <div className="relative mt-2 text-[10px] text-slate-500">
        T-533 WebSocket bridge · port 3003 · values random-walk around solver bases
      </div>

      <div
        className="relative mt-3 max-h-80 space-y-1.5 overflow-y-auto pr-1 [scrollbar-color:#334155_transparent] [scrollbar-width:thin]"
        role="feed"
        aria-label="Live process tag values"
      >
        {rows.length === 0 && (
          <div className="space-y-1.5" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/50 px-2.5 py-2">
                <span className="h-1.5 w-1.5 rounded-full bg-slate-700" />
                <div className="h-3 w-14 animate-pulse rounded bg-slate-800" />
                <div className="h-5 w-20 animate-pulse rounded bg-slate-800/70" />
                <div className="ml-auto h-3 w-16 animate-pulse rounded bg-slate-800" />
              </div>
            ))}
          </div>
        )}
        {rows.map((t) => (
          <TagRow key={t.tag} t={t} />
        ))}
      </div>

      <div className="relative mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-800/70 pt-2 font-mono text-[10px] text-slate-500">
        <span>{rows.length} tags</span>
        <span>{live.meta.updates} updates</span>
        {live.meta.clients > 0 && <span>{live.meta.clients} clients</span>}
        {age !== null && <span className={cn(age > 3 ? "text-amber-400" : "text-emerald-500")}>last {age.toFixed(0)}s ago</span>}
      </div>
    </div>
  );
}
