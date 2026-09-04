"use client";

/**
 * Shared PIDIAM widgets: KPI cards, status badges, confidence bars, selectors.
 * Dark control-room palette (slate base, amber accent, emerald/rose semantics).
 */

import { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { api, type DrawingSummary } from "@/lib/pidiam-api";
import { useQuery } from "@tanstack/react-query";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { usePidiamStore } from "@/lib/pidiam-store";
import { symbolCategory } from "@/lib/pidiam/contracts";

export const STATUS_STYLES: Record<string, string> = {
  uploaded: "bg-slate-700/60 text-slate-300 border-slate-600",
  processing: "bg-amber-500/15 text-amber-300 border-amber-500/40",
  review: "bg-sky-500/15 text-sky-300 border-sky-500/40",
  approved: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
  rejected: "bg-rose-500/15 text-rose-300 border-rose-500/40",
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider",
        STATUS_STYLES[status] ?? STATUS_STYLES.uploaded,
        className
      )}
    >
      {(status === "processing" || status === "review") && (
        <span className={cn("h-1.5 w-1.5 rounded-full", status === "processing" ? "bg-amber-400 animate-pulse" : "bg-sky-400")} />
      )}
      {status}
    </span>
  );
}

export const TYPE_COLORS: Record<string, string> = {
  equipment: "text-amber-300 border-amber-500/40 bg-amber-500/10",
  valve: "text-emerald-300 border-emerald-500/40 bg-emerald-500/10",
  instrument: "text-violet-300 border-violet-500/40 bg-violet-500/10",
  piping: "text-slate-300 border-slate-500/40 bg-slate-500/10",
};

export function TypeBadge({ type, className }: { type: string; className?: string }) {
  const cat = symbolCategory(type);
  return (
    <span
      className={cn(
        "inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide",
        TYPE_COLORS[cat],
        className
      )}
    >
      {type.replace(/_/g, " ")}
    </span>
  );
}

export function KpiCard({
  label,
  value,
  sub,
  icon,
  accent = "amber",
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: ReactNode;
  accent?: "amber" | "emerald" | "sky" | "rose" | "violet";
}) {
  const accents: Record<string, string> = {
    amber: "text-amber-400",
    emerald: "text-emerald-400",
    sky: "text-sky-400",
    rose: "text-rose-400",
    violet: "text-violet-400",
  };
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</div>
        {icon && <div className={cn("opacity-80", accents[accent])}>{icon}</div>}
      </div>
      <div className={cn("mt-2 font-mono text-2xl font-semibold tabular-nums", accents[accent])}>{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

export function ConfidenceBar({ value, className }: { value: number; className?: string }) {
  const pct = Math.round(value * 100);
  const color = pct >= 90 ? "bg-emerald-500" : pct >= 70 ? "bg-amber-500" : "bg-rose-500";
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-700">
        <div className={cn("h-full rounded-full transition-all", color)} style={{ width: `${pct}%` }} />
      </div>
      <span className="font-mono text-[11px] tabular-nums text-slate-400">{pct}%</span>
    </div>
  );
}

export function SectionHeader({
  title,
  description,
  right,
}: {
  title: string;
  description?: string;
  right?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold text-slate-100">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-slate-400">{description}</p>}
      </div>
      {right && <div className="flex items-center gap-2">{right}</div>}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-h-[240px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-8 text-center">
      <div className="text-sm font-medium text-slate-300">{title}</div>
      {description && <div className="mt-1 max-w-md text-xs text-slate-500">{description}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function PidSelector({
  onSelect,
  filter,
  value,
  className,
  label = "Drawing",
}: {
  onSelect: (id: string) => void;
  filter?: (d: DrawingSummary) => boolean;
  value?: string | null;
  className?: string;
  label?: string;
}) {
  const { data } = useQuery({
    queryKey: ["pids"],
    queryFn: api.listPids,
    refetchInterval: 5000,
  });
  const storePid = usePidiamStore((s) => s.pidId);
  const current = value ?? storePid;
  const drawings = (data?.drawings ?? []).filter(filter ?? (() => true));
  const selected = drawings.find((d) => d.id === current) ?? drawings[0];
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <span className="hidden text-[11px] font-semibold uppercase tracking-wider text-slate-500 sm:inline">
        {label}
      </span>
      <Select
        value={selected?.id ?? "none"}
        onValueChange={(v) => onSelect(v === "none" ? "" : v)}
      >
        <SelectTrigger className="h-9 w-full min-w-[240px] border-slate-700 bg-slate-900 font-mono text-xs text-slate-200 sm:w-[340px]">
          <SelectValue placeholder="Select drawing…" />
        </SelectTrigger>
        <SelectContent className="border-slate-700 bg-slate-900 text-slate-200">
          {drawings.map((d) => (
            <SelectItem key={d.id} value={d.id} className="font-mono text-xs">
              {d.drawingNumber} — {d.title} ({d.status})
            </SelectItem>
          ))}
          {drawings.length === 0 && (
            <SelectItem value="none" disabled>
              No drawings available
            </SelectItem>
          )}
        </SelectContent>
      </Select>
    </div>
  );
}

export function MetricRow({ label, value, mono = true }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-slate-800/60 py-1.5 last:border-0">
      <span className="text-xs text-slate-400">{label}</span>
      <span className={cn("text-xs text-slate-200", mono && "font-mono tabular-nums")}>{value}</span>
    </div>
  );
}

/** Flow color scale: blue (low) → red (high) per agent-source T-401. */
export function flowColor(speed01: number): string {
  const hue = 210 - 200 * Math.min(1, Math.max(0, speed01));
  return `hsl(${hue.toFixed(0)}, 85%, 55%)`;
}

export function formatFlow(q: number): string {
  const m3h = q * 3600;
  return `${m3h >= 100 ? m3h.toFixed(0) : m3h.toFixed(1)} m³/h`;
}

/** Simple colored progress track (dark-theme friendly). */
export function Track({
  value,
  color = "bg-amber-500",
  className,
}: {
  value: number;
  color?: string;
  className?: string;
}) {
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-slate-800", className)}>
      <div
        className={cn("h-full rounded-full transition-all", color)}
        style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
      />
    </div>
  );
}
