"use client";

/**
 * PidCanvas — the reusable SVG P&ID renderer used by review, animation and
 * scenario-runner views. Renders every SymbolType from the frozen contract
 * with ISA-inspired geometry, operational state coloring, flow-animated
 * connections, selection ring and confidence badges.
 */

import * as React from "react";
import type {
  AnimationConnection,
  ComponentStateValue,
  DetectionResult,
  FlowSolution,
  Point,
  PumpState,
  SymbolType,
  TankState,
  ValveState,
} from "@/lib/pidiam/types";
import { cn } from "@/lib/utils";

export interface PidCanvasComponent {
  id: string;
  type: SymbolType;
  tag: string;
  position: { x: number; y: number };
  state: ComponentStateValue | null;
  /** Optional enrichment (review view passes detection confidence). */
  confidence?: number;
  isVerified?: boolean;
}

export interface PidCanvasConnection extends AnimationConnection {
  lineSpec?: string | null;
}

export interface PidCanvasOptions {
  showLabels?: boolean;
  showConfidence?: boolean;
  flowAnimation?: boolean;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  /** 0..1 — symbols with confidence below are dimmed to 25% opacity. */
  minConfidence?: number;
  interactive?: boolean;
  /** Playback speed multiplier for flow + impeller animations. */
  speedMultiplier?: number;
  /** Freeze CSS animations (pause). */
  paused?: boolean;
}

/** Optional rasterized-page underlay (pipeline-processed drawings). */
export interface PidCanvasUnderlay {
  url: string;
  width: number;
  height: number;
}

export interface PidCanvasProps {
  components: PidCanvasComponent[];
  connections: PidCanvasConnection[];
  options?: PidCanvasOptions;
  className?: string;
  /** When set, the SVG viewBox matches the rasterized page and the page
   *  image is rendered as a ghost underlay beneath the symbols. */
  underlay?: PidCanvasUnderlay | null;
}

// ─── palette (SVG attribute colors; slate/emerald/amber/rose only) ──

export const COL = {
  body: "#cbd5e1", // slate-300 — symbol strokes
  fill: "#0f172a", // slate-900 — symbol fills
  line: "#64748b", // slate-500 — process lines
  signal: "#94a3b8", // slate-400 — signal lines
  faint: "#475569", // slate-600 — zero-flow lines
  label: "#cbd5e1", // slate-300 — tag/label text (readable on blueprint)
  ok: "#10b981", // emerald-500
  warn: "#f59e0b", // amber-500
  warnSoft: "#fcd34d", // amber-300
  alarm: "#f43f5e", // rose-500
} as const;

/** Flow stroke ramp: slow (slate) → fast (amber). */
const FLOW_RAMP = ["#94a3b8", "#fcd34d", "#fbbf24", "#f59e0b"] as const;

function flowColor(speed: number): string {
  if (speed >= 0.7) return FLOW_RAMP[3];
  if (speed >= 0.45) return FLOW_RAMP[2];
  if (speed >= 0.2) return FLOW_RAMP[1];
  return FLOW_RAMP[0];
}

function valveColor(state: ValveState["state"]): string {
  switch (state) {
    case "open":
      return COL.ok;
    case "closed":
      return COL.alarm;
    case "partial":
      return COL.warn;
    default:
      return COL.body;
  }
}

export function extents(type: SymbolType): { w: number; h: number } {
  switch (type) {
    case "atmospheric_tank":
      return { w: 138, h: 180 };
    case "pressure_vessel":
    case "reactor":
    case "separator":
      return { w: 76, h: 112 };
    case "heat_exchanger":
    case "air_cooler":
      return { w: 126, h: 58 };
    case "junction":
      return { w: 18, h: 18 };
    case "level_transmitter":
    case "flow_transmitter":
    case "pressure_transmitter":
    case "temperature_transmitter":
    case "controller":
    case "indicator":
      return { w: 40, h: 40 };
    default:
      return { w: 52, h: 52 };
  }
}

function isValveType(type: SymbolType): boolean {
  return (
    type === "gate_valve" ||
    type === "globe_valve" ||
    type === "check_valve" ||
    type === "ball_valve" ||
    type === "butterfly_valve" ||
    type === "control_valve" ||
    type === "safety_valve"
  );
}

function isInstrument(type: SymbolType): boolean {
  return (
    type === "level_transmitter" ||
    type === "flow_transmitter" ||
    type === "pressure_transmitter" ||
    type === "temperature_transmitter" ||
    type === "controller" ||
    type === "indicator"
  );
}

/** ISA tag split: "FT-103" → ["FT", "103"]. */
export function splitTag(tag: string, fallback: string): [string, string] {
  const m = /^([A-Za-z]{1,4})\s*-?\s*(\d.*)$/.exec(tag.trim());
  if (m) return [m[1].toUpperCase(), m[2]];
  if (tag.trim()) return [tag.trim().slice(0, 4), ""];
  return [fallback, ""];
}

export function instrumentFallback(type: SymbolType): string {
  switch (type) {
    case "level_transmitter":
      return "LT";
    case "flow_transmitter":
      return "FT";
    case "pressure_transmitter":
      return "PT";
    case "temperature_transmitter":
      return "TT";
    case "controller":
      return "IC";
    default:
      return "FI";
  }
}

function polylineMidpoint(pts: Point[]): Point {
  if (pts.length === 0) return { x: 0, y: 0 };
  if (pts.length === 1) return pts[0];
  let total = 0;
  const segs: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    segs.push(d);
    total += d;
  }
  let remain = total / 2;
  for (let i = 0; i < segs.length; i++) {
    if (remain <= segs[i] || i === segs.length - 1) {
      const t = segs[i] === 0 ? 0 : remain / segs[i];
      return {
        x: pts[i].x + (pts[i + 1].x - pts[i].x) * t,
        y: pts[i].y + (pts[i + 1].y - pts[i].y) * t,
      };
    }
    remain -= segs[i];
  }
  return pts[0];
}

// ─── symbol renderer (memoized) ───────────────────────────────────

interface SymbolProps {
  comp: PidCanvasComponent;
  selected: boolean;
  dimmed: boolean;
  showLabel: boolean;
  showConfidence: boolean;
  interactive: boolean;
  speedMultiplier: number;
  paused: boolean;
  onSelect?: (id: string | null) => void;
}

const PidSymbol = React.memo(function PidSymbol(props: SymbolProps) {
  const { comp, selected, dimmed, showLabel, showConfidence, interactive } =
    props;
  const { x, y } = comp.position;
  const speedMult = props.speedMultiplier;

  const st = comp.state;
  const valve = st?.kind === "valve" ? st.data : null;
  const pump = st?.kind === "pump" ? st.data : null;
  const tank = st?.kind === "tank" ? st.data : null;

  const running = pump?.status === "running";
  const spinStyle = React.useMemo<React.CSSProperties>(
    () => ({
      transformBox: "fill-box",
      transformOrigin: "center",
      animationDuration: `${Math.max(0.15, 1.1 / Math.max(speedMult, 0.01))}s`,
      animationPlayState: props.paused ? "paused" : "running",
    }),
    [speedMult, props.paused],
  );

  const vColor = valve ? valveColor(valve.state) : COL.body;
  const ext = extents(comp.type);

  const body = (
    <g>
      {renderByType(comp.type, x, y, {
        tag: comp.tag,
        valve,
        pump,
        tank,
        running,
        spinStyle,
        vColor,
      })}
    </g>
  );

  const conf = comp.confidence;
  const showConfBadge =
    showConfidence && conf !== undefined && conf < 0.75;

  return (
    <g
      opacity={dimmed ? 0.25 : 1}
      tabIndex={interactive ? 0 : -1}
      role={interactive ? "button" : undefined}
      aria-label={`${comp.type} ${comp.tag}`}
      className={interactive ? "cursor-pointer focus:outline-none" : undefined}
      onClick={(e: React.MouseEvent<SVGGElement>) => {
        e.stopPropagation();
        if (interactive && props.onSelect) props.onSelect(comp.id);
      }}
      onKeyDown={(e: React.KeyboardEvent<SVGGElement>) => {
        if (interactive && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          if (props.onSelect) props.onSelect(comp.id);
        }
      }}
    >
      {selected ? (
        <rect
          x={x - ext.w / 2 - 7}
          y={y - ext.h / 2 - 7}
          width={ext.w + 14}
          height={ext.h + 14}
          rx={9}
          fill="none"
          stroke={COL.warn}
          strokeWidth={2}
          strokeDasharray="5 4"
        />
      ) : null}

      {body}

      {/* valve percentage */}
      {valve && (valve.state === "partial" || comp.type === "control_valve") ? (
        <text
          x={x}
          y={y + ext.h / 2 + 10}
          textAnchor="middle"
          fontSize={7.5}
          fill={COL.warn}
          fontFamily="var(--font-mono)"
        >
          {`${Math.round(valve.percentage)}%`}
        </text>
      ) : null}

      {/* standby label */}
      {pump?.status === "standby" ? (
        <text
          x={x}
          y={y - ext.h / 2 - 4}
          textAnchor="middle"
          fontSize={7.5}
          fill={COL.label}
          fontFamily="var(--font-mono)"
        >
          SB
        </text>
      ) : null}

      {/* confidence pill */}
      {showConfBadge ? (
        <g>
          <rect
            x={x + ext.w / 2 - 8}
            y={y - ext.h / 2 - 18}
            width={34}
            height={13}
            rx={4}
            fill="#78350f"
            stroke={COL.warn}
            strokeWidth={0.8}
            opacity={0.95}
          />
          <text
            x={x + ext.w / 2 + 9}
            y={y - ext.h / 2 - 8.5}
            textAnchor="middle"
            fontSize={8}
            fill={COL.warnSoft}
            fontFamily="var(--font-mono)"
          >
            {conf !== undefined ? conf.toFixed(2) : ""}
          </text>
        </g>
      ) : null}

      {/* tag label */}
      {showLabel && comp.type !== "junction" ? (
        <text
          x={x}
          y={y + ext.h / 2 + (valve && valve.state === "partial" ? 20 : 13)}
          textAnchor="middle"
          fontSize={10}
          fontWeight={600}
          fill={selected ? COL.warnSoft : COL.label}
          fontFamily="var(--font-mono)"
          paintOrder="stroke"
          stroke={COL.fill}
          strokeWidth={2.5}
          strokeLinejoin="round"
        >
          {comp.tag}
        </text>
      ) : null}
    </g>
  );
});

export interface RenderCtx {
  tag: string;
  valve: ValveState | null;
  pump: PumpState | null;
  tank: TankState | null;
  running: boolean;
  spinStyle: React.CSSProperties;
  vColor: string;
}

export function renderByType(
  type: SymbolType,
  x: number,
  y: number,
  ctx: RenderCtx,
): React.ReactNode {
  switch (type) {
    case "atmospheric_tank": {
      const level =
        ctx.tank?.estimated_level_pct !== null &&
        ctx.tank?.estimated_level_pct !== undefined
          ? Math.max(0, Math.min(100, ctx.tank.estimated_level_pct))
          : null;
      const fillH = level === null ? 0 : (166 * level) / 100;
      return (
        <g>
          <rect
            x={x - 65}
            y={y - 85}
            width={130}
            height={170}
            fill={COL.fill}
            stroke={COL.body}
            strokeWidth={1.8}
          />
          {fillH > 0 ? (
            <rect
              x={x - 62}
              y={y + 82 - fillH}
              width={124}
              height={fillH}
              fill={COL.warn}
              fillOpacity={0.22}
              className={ctx.tank ? "pid-pulse" : undefined}
            />
          ) : null}
          {/* roof */}
          <polyline
            points={`${x - 65},${y - 85} ${x - 36},${y - 98} ${x + 36},${y - 98} ${x + 65},${y - 85}`}
            fill="none"
            stroke={COL.body}
            strokeWidth={1.8}
          />
          <text
            x={x}
            y={y + 10}
            textAnchor="middle"
            fontSize={11}
            fill={level === null ? COL.label : COL.warnSoft}
            fontFamily="var(--font-mono)"
          >
            {level === null ? "—%" : `${Math.round(level)}%`}
          </text>
        </g>
      );
    }

    case "centrifugal_pump":
    case "centrifugal_compressor": {
      const stroke = ctx.running ? COL.warn : COL.body;
      const inner =
        type === "centrifugal_compressor" ? (
          <polygon
            points={`${x},${y - 11} ${x + 9.5},${y + 5.5} ${x - 9.5},${y + 5.5}`}
            fill={stroke}
            fillOpacity={0.4}
          />
        ) : (
          <polygon
            points={`${x},${y - 11} ${x + 9.5},${y + 5.5} ${x - 9.5},${y + 5.5}`}
            fill={stroke}
            fillOpacity={0.4}
          />
        );
      return (
        <g>
          {ctx.running ? (
            <circle
              cx={x}
              cy={y}
              r={27}
              fill="none"
              stroke={COL.warn}
              strokeWidth={1}
              opacity={0.55}
              className="pid-pulse"
            />
          ) : null}
          <circle
            cx={x}
            cy={y}
            r={22}
            fill={COL.fill}
            stroke={stroke}
            strokeWidth={1.8}
          />
          <g
            className={ctx.running ? "pid-impeller" : undefined}
            style={ctx.running ? ctx.spinStyle : undefined}
          >
            {inner}
          </g>
          {type === "centrifugal_compressor" ? (
            <line
              x1={x + 15}
              y1={y - 15}
              x2={x + 27}
              y2={y - 27}
              stroke={stroke}
              strokeWidth={2}
            />
          ) : (
            <>
              {/* pedestal */}
              <path
                d={`M ${x - 14} ${y + 21} L ${x + 14} ${y + 21} L ${x + 20} ${y + 30} L ${x - 20} ${y + 30} Z`}
                fill={COL.fill}
                stroke={COL.body}
                strokeWidth={1.4}
              />
              <line
                x1={x - 25}
                y1={y + 30}
                x2={x + 25}
                y2={y + 30}
                stroke={COL.body}
                strokeWidth={1.6}
              />
            </>
          )}
        </g>
      );
    }

    case "positive_displacement_pump":
    case "reciprocating_compressor": {
      const stroke = ctx.running ? COL.warn : COL.body;
      return (
        <g>
          <circle
            cx={x}
            cy={y}
            r={22}
            fill={COL.fill}
            stroke={stroke}
            strokeWidth={1.8}
          />
          <g
            className={ctx.running ? "pid-impeller" : undefined}
            style={ctx.running ? ctx.spinStyle : undefined}
          >
            {type === "positive_displacement_pump" ? (
              <rect
                x={x - 9}
                y={y - 9}
                width={18}
                height={18}
                fill={stroke}
                fillOpacity={0.35}
                stroke={stroke}
                strokeWidth={1.2}
              />
            ) : (
              <g fill={stroke} fillOpacity={0.4}>
                <rect x={x - 11} y={y - 8} width={6} height={16} />
                <rect x={x + 5} y={y - 8} width={6} height={16} />
              </g>
            )}
          </g>
        </g>
      );
    }

    case "gate_valve":
    case "globe_valve":
    case "ball_valve":
    case "butterfly_valve":
    case "check_valve":
    case "control_valve": {
      const bowtie = (
        <g stroke={ctx.vColor} strokeWidth={1.6}>
          <polygon
            points={`${x - 18},${y - 11} ${x - 18},${y + 11} ${x},${y}`}
            fill={ctx.vColor}
            fillOpacity={0.45}
          />
          <polygon
            points={`${x + 18},${y - 11} ${x + 18},${y + 11} ${x},${y}`}
            fill={ctx.vColor}
            fillOpacity={0.45}
          />
        </g>
      );
      // stem + handwheel
      const stem = (
        <g stroke={ctx.vColor} strokeWidth={1.6}>
          <line x1={x} y1={y} x2={x} y2={y - 13} />
          <line x1={x - 7} y1={y - 13} x2={x + 7} y2={y - 13} />
        </g>
      );
      if (type === "check_valve") {
        return (
          <g>
            {bowtie}
            <line
              x1={x - 10}
              y1={y}
              x2={x + 8}
              y2={y}
              stroke={ctx.vColor}
              strokeWidth={1.8}
            />
            <polygon
              points={`${x + 8},${y - 4} ${x + 14},${y} ${x + 8},${y + 4}`}
              fill={ctx.vColor}
            />
          </g>
        );
      }
      if (type === "control_valve") {
        return (
          <g>
            {bowtie}
            <line
              x1={x}
              y1={y}
              x2={x}
              y2={y - 9}
              stroke={ctx.vColor}
              strokeWidth={1.6}
            />
            <rect
              x={x - 9}
              y={y - 21}
              width={18}
              height={12}
              rx={2}
              fill={COL.fill}
              stroke={ctx.vColor}
              strokeWidth={1.6}
            />
          </g>
        );
      }
      if (type === "globe_valve") {
        return (
          <g>
            {bowtie}
            {stem}
            <circle cx={x} cy={y} r={4.5} fill={ctx.vColor} />
          </g>
        );
      }
      if (type === "ball_valve") {
        return (
          <g>
            {bowtie}
            {stem}
            <circle
              cx={x}
              cy={y}
              r={5}
              fill="none"
              stroke={ctx.vColor}
              strokeWidth={1.4}
            />
          </g>
        );
      }
      if (type === "butterfly_valve") {
        return (
          <g stroke={ctx.vColor} strokeWidth={1.4}>
            {bowtie}
            <line x1={x} y1={y - 9} x2={x} y2={y + 9} />
            {stem}
          </g>
        );
      }
      return (
        <g>
          {bowtie}
          {stem}
        </g>
      );
    }

    case "safety_valve":
      return (
        <g transform={`rotate(-30 ${x} ${y})`}>
          <g stroke={ctx.vColor} strokeWidth={1.6}>
            <polygon
              points={`${x - 16},${y - 10} ${x - 16},${y + 10} ${x},${y}`}
              fill={ctx.vColor}
              fillOpacity={0.45}
            />
            <polygon
              points={`${x + 16},${y - 10} ${x + 16},${y + 10} ${x},${y}`}
              fill={ctx.vColor}
              fillOpacity={0.45}
            />
            <line x1={x} y1={y} x2={x} y2={y - 14} />
          </g>
          {/* spring zigzag */}
          <polyline
            points={`${x - 4},${y - 14} ${x + 4},${y - 17} ${x - 4},${y - 20} ${x + 4},${y - 23} ${x},${y - 26}`}
            fill="none"
            stroke={COL.body}
            strokeWidth={1.4}
          />
          {/* discharge */}
          <line
            x1={x}
            y1={y - 26}
            x2={x}
            y2={y - 40}
            stroke={COL.body}
            strokeWidth={1.8}
          />
          <polygon
            points={`${x - 5},${y - 33} ${x + 5},${y - 33} ${x},${y - 42}`}
            fill={COL.body}
          />
        </g>
      );

    case "heat_exchanger":
    case "air_cooler": {
      const zig: string[] = [];
      const n = 9;
      for (let i = 0; i <= n; i++) {
        zig.push(`${x - 38 + (i * 76) / n},${y + (i % 2 === 0 ? -9 : 9)}`);
      }
      return (
        <g>
          <rect
            x={x - 50}
            y={y - 16}
            width={100}
            height={32}
            rx={10}
            fill={COL.fill}
            stroke={COL.body}
            strokeWidth={1.8}
          />
          <polyline
            points={zig.join(" ")}
            fill="none"
            stroke={COL.signal}
            strokeWidth={1.3}
          />
          <line
            x1={x - 62}
            y1={y}
            x2={x - 50}
            y2={y}
            stroke={COL.body}
            strokeWidth={2.4}
          />
          <line
            x1={x + 50}
            y1={y}
            x2={x + 62}
            y2={y}
            stroke={COL.body}
            strokeWidth={2.4}
          />
          {type === "air_cooler" ? (
            <g stroke={COL.body} strokeWidth={1.3}>
              <circle cx={x} cy={y - 25} r={7} fill={COL.fill} />
              <line x1={x - 5} y1={y - 25} x2={x + 5} y2={y - 25} />
              <line x1={x} y1={y - 30} x2={x} y2={y - 20} />
            </g>
          ) : null}
        </g>
      );
    }

    case "pressure_vessel":
    case "reactor":
    case "separator":
      return (
        <g>
          <rect
            x={x - 24}
            y={y - 44}
            width={48}
            height={88}
            rx={16}
            fill={COL.fill}
            stroke={COL.body}
            strokeWidth={1.8}
          />
          <line
            x1={x - 34}
            y1={y - 28}
            x2={x - 24}
            y2={y - 28}
            stroke={COL.body}
            strokeWidth={2.4}
          />
          <line
            x1={x + 24}
            y1={y - 28}
            x2={x + 34}
            y2={y - 28}
            stroke={COL.body}
            strokeWidth={2.4}
          />
          <line
            x1={x}
            y1={y + 44}
            x2={x}
            y2={y + 54}
            stroke={COL.body}
            strokeWidth={2.4}
          />
          {type === "reactor" ? (
            <g stroke={COL.signal} strokeWidth={1.3}>
              <line x1={x} y1={y - 44} x2={x} y2={y + 28} />
              <line x1={x - 9} y1={y + 28} x2={x + 9} y2={y + 28} />
              <rect x={x - 6} y={y - 54} width={12} height={10} fill={COL.fill} />
            </g>
          ) : null}
          {type === "separator" ? (
            <line
              x1={x - 24}
              y1={y}
              x2={x + 24}
              y2={y}
              stroke={COL.signal}
              strokeWidth={1.2}
              strokeDasharray="3 3"
            />
          ) : null}
        </g>
      );

    case "level_transmitter":
    case "flow_transmitter":
    case "pressure_transmitter":
    case "temperature_transmitter":
    case "controller":
    case "indicator": {
      const [letters, digits] = splitTag(ctx.tag, instrumentFallback(type));
      return (
        <g>
          <circle
            cx={x}
            cy={y}
            r={14}
            fill={COL.fill}
            stroke={COL.body}
            strokeWidth={1.5}
          />
          {type === "controller" ? (
            <rect
              x={x - 6.5}
              y={y - 6.5}
              width={13}
              height={13}
              rx={2}
              fill="none"
              stroke={COL.body}
              strokeWidth={1.1}
            />
          ) : null}
          {type === "indicator" ? (
            <line
              x1={x}
              y1={y}
              x2={x + 9}
              y2={y - 9}
              stroke={COL.signal}
              strokeWidth={1.1}
            />
          ) : null}
          <text
            x={x}
            y={y - 2.5}
            textAnchor="middle"
            fontSize={7.5}
            fill={COL.body}
            fontFamily="var(--font-mono)"
          >
            {letters}
          </text>
          <text
            x={x}
            y={y + 6.5}
            textAnchor="middle"
            fontSize={6.5}
            fill={COL.label}
            fontFamily="var(--font-mono)"
          >
            {digits}
          </text>
        </g>
      );
    }

    case "actuator":
      return (
        <g stroke={COL.body} strokeWidth={1.5}>
          <rect
            x={x - 9}
            y={y - 16}
            width={18}
            height={13}
            rx={3}
            fill={COL.fill}
          />
          <line x1={x} y1={y - 3} x2={x} y2={y + 10} />
          <line x1={x - 8} y1={y - 3} x2={x + 8} y2={y - 3} />
        </g>
      );

    case "reducer":
      return (
        <polygon
          points={`${x - 16},${y - 6} ${x + 16},${y - 11} ${x + 16},${y + 11} ${x - 16},${y + 6}`}
          fill={COL.fill}
          stroke={COL.body}
          strokeWidth={1.6}
        />
      );

    case "strainer":
      return (
        <g stroke={COL.body} strokeWidth={1.5}>
          <rect
            x={x - 13}
            y={y - 9}
            width={26}
            height={18}
            rx={2}
            fill={COL.fill}
          />
          <line x1={x - 13} y1={y - 3} x2={x + 13} y2={y - 3} strokeWidth={1} />
          <line x1={x - 13} y1={y + 3} x2={x + 13} y2={y + 3} strokeWidth={1} />
          <line x1={x} y1={y - 9} x2={x} y2={y + 9} strokeWidth={1} />
        </g>
      );

    case "blind_flange":
      return (
        <g stroke={COL.body}>
          <line
            x1={x - 16}
            y1={y}
            x2={x + 6}
            y2={y}
            strokeWidth={2.4}
          />
          <rect
            x={x + 6}
            y={y - 7}
            width={9}
            height={14}
            fill={COL.body}
            strokeWidth={1}
          />
        </g>
      );

    case "junction":
      return <circle cx={x} cy={y} r={4} fill={COL.body} />;

    default: {
      // unreachable for valid SymbolType values — safe generic fallback
      const t: string = type;
      const abbrev = t
        .split("_")
        .map((s) => s.slice(0, 2).toUpperCase())
        .join("")
        .slice(0, 6);
      return (
        <g>
          <rect
            x={x - 15}
            y={y - 11}
            width={30}
            height={22}
            rx={4}
            fill={COL.fill}
            stroke={COL.body}
            strokeWidth={1.6}
          />
          <text
            x={x}
            y={y + 2.5}
            textAnchor="middle"
            fontSize={6.5}
            fill={COL.label}
            fontFamily="var(--font-mono)"
          >
            {abbrev}
          </text>
        </g>
      );
    }
  }
}

// ─── connection renderer ──────────────────────────────────────────

interface ConnectionProps {
  conn: PidCanvasConnection;
  uid: string;
  flowAnimation: boolean;
  showLabels: boolean;
  speedMultiplier: number;
  paused: boolean;
}

const ConnectionLine = React.memo(function ConnectionLine({
  conn,
  uid,
  flowAnimation,
  showLabels,
  speedMultiplier,
  paused,
}: ConnectionProps) {
  const pts = (conn.path ?? []).filter(
    (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y),
  );
  if (pts.length < 2) return null;

  const isProcess = conn.connectionType === "process_pipe";
  const baseWidth = isProcess ? 2.5 : 1.5;
  const points = pts.map((p) => `${p.x},${p.y}`).join(" ");

  const flow = flowAnimation ? conn.flow : null;
  const speed = flow ? Math.max(0, Math.min(1, Math.abs(flow.speed))) : 0;
  const active = flow !== null && flow.direction !== 0 && speed > 0.02;

  const stroke = active
    ? flowColor(speed)
    : flow !== null
      ? COL.faint
      : isProcess
        ? COL.line
        : COL.signal;
  const strokeWidth = active
    ? baseWidth + 0.4 + speed * 2.4
    : baseWidth;
  const opacity = active ? 1 : flow !== null ? 0.55 : isProcess ? 0.95 : 0.85;

  const style: React.CSSProperties = active
    ? {
        animationDuration: `${Math.max(0.12, (1.6 - speed * 1.2) / Math.max(speedMultiplier, 0.01))}s`,
        animationDirection: flow?.direction === -1 ? "reverse" : "normal",
        animationPlayState: paused ? "paused" : "running",
      }
    : {};

  const markerUrl = active
    ? `url(#${uid}-fa${FLOW_RAMP.indexOf(flowColor(speed) as (typeof FLOW_RAMP)[number])})`
    : undefined;

  const mid = polylineMidpoint(pts);

  return (
    <g>
      <polyline
        points={points}
        fill="none"
        stroke={stroke}
        strokeWidth={strokeWidth}
        opacity={opacity}
        className={active ? "pid-flow-line" : undefined}
        style={style}
        markerEnd={markerUrl}
        strokeDasharray={
          active
            ? undefined
            : isProcess
              ? undefined
              : "4 4"
        }
      />
      {showLabels && isProcess && conn.lineSpec ? (
        <text
          x={mid.x}
          y={mid.y - 5}
          textAnchor="middle"
          fontSize={6.5}
          fill={COL.line}
          fontFamily="var(--font-mono)"
        >
          {conn.lineSpec}
        </text>
      ) : null}
    </g>
  );
});

// ─── canvas root ──────────────────────────────────────────────────

export const PidCanvas = React.memo(function PidCanvas({
  components,
  connections,
  options,
  className,
  underlay,
}: PidCanvasProps) {
  const rawUid = React.useId();
  const uid = `pc${rawUid.replace(/[^a-zA-Z0-9]/g, "")}`;
  const opts = options ?? {};
  const showLabels = opts.showLabels !== false;
  const interactive = opts.interactive !== false;
  const minConfidence = opts.minConfidence ?? 0;
  const speedMultiplier = opts.speedMultiplier ?? 1;
  const vw = underlay ? underlay.width : 1200;
  const vh = underlay ? underlay.height : 800;

  return (
    <svg
      viewBox={`0 0 ${vw} ${vh}`}
      role="img"
      aria-label="P&ID drawing canvas"
      preserveAspectRatio="xMidYMid meet"
      className={cn(
        "pid-blueprint block h-auto w-full rounded-lg border border-border",
        className,
      )}
    >
      <defs>
        {FLOW_RAMP.map((color, i) => (
          <marker
            key={color}
            id={`${uid}-fa${i}`}
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth={4.5}
            markerHeight={4.5}
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill={color} />
          </marker>
        ))}
      </defs>
      {/* rasterized page ghost underlay */}
      {underlay ? (
        <image
          href={underlay.url}
          x={0}
          y={0}
          width={vw}
          height={vh}
          opacity={0.35}
          style={{ filter: "grayscale(1) contrast(0.85)" }}
          pointerEvents="none"
          aria-hidden
        />
      ) : null}
      {/* click-empty-to-deselect catcher */}
      <rect
        x={0}
        y={0}
        width={vw}
        height={vh}
        fill="transparent"
        onClick={() => {
          if (interactive && opts.onSelect) opts.onSelect(null);
        }}
      />
      <g aria-label="Connections">
        {connections.map((conn) => (
          <ConnectionLine
            key={conn.id}
            conn={conn}
            uid={uid}
            flowAnimation={opts.flowAnimation === true}
            showLabels={showLabels}
            speedMultiplier={speedMultiplier}
            paused={opts.paused === true}
          />
        ))}
      </g>
      <g aria-label="Symbols">
        {components.map((comp) => (
          <PidSymbol
            key={comp.id}
            comp={comp}
            selected={opts.selectedId === comp.id}
            dimmed={
              minConfidence > 0 &&
              comp.confidence !== undefined &&
              comp.confidence < minConfidence
            }
            showLabel={showLabels}
            showConfidence={opts.showConfidence === true}
            interactive={interactive}
            speedMultiplier={speedMultiplier}
            paused={opts.paused === true}
            onSelect={opts.onSelect}
          />
        ))}
      </g>
    </svg>
  );
});

// ─── view helpers ─────────────────────────────────────────────────

/** Convert a raw DetectionResult into canvas-ready shapes (review view). */
export function detectionToCanvas(d: DetectionResult): {
  components: PidCanvasComponent[];
  connections: PidCanvasConnection[];
} {
  const components: PidCanvasComponent[] = d.symbols.map((s, i) => ({
    id: `sym-${i}`,
    type: s.symbol_type,
    tag: s.tag ?? `SYM-${i + 1}`,
    position: {
      x: (s.bbox.x1 + s.bbox.x2) / 2,
      y: (s.bbox.y1 + s.bbox.y2) / 2,
    },
    state: null,
    confidence: s.confidence,
    isVerified: s.is_verified,
  }));
  const connections: PidCanvasConnection[] = d.lines
    .map((l, i) => ({
      id: `line-${i}`,
      fromId: l.from_symbol_idx !== null ? `sym-${l.from_symbol_idx}` : "",
      toId: l.to_symbol_idx !== null ? `sym-${l.to_symbol_idx}` : "",
      path: l.path ?? [],
      connectionType: l.line_type,
      flow: null,
      lineSpec: l.line_spec,
    }))
    .filter((c) => c.path.length >= 2);
  return { components, connections };
}

/**
 * Overlay a live FlowSolution onto animation connections (scenario runner):
 * segment_id is matched against connection id, with a fromId→toId fallback.
 */
export function applyFlowsToConnections(
  connections: PidCanvasConnection[],
  solution: FlowSolution | null | undefined,
): PidCanvasConnection[] {
  if (!solution || solution.segments.length === 0) return connections;
  const maxAbs = Math.max(
    ...solution.segments.map((s) => Math.abs(s.flow_rate_m3s)),
    1e-6,
  );
  const byId = new Map<string, number>();
  for (const seg of solution.segments) {
    byId.set(seg.segment_id, seg.flow_rate_m3s);
  }
  return connections.map((c) => {
    let rate = byId.get(c.id);
    if (rate === undefined) {
      rate = byId.get(`${c.fromId}-${c.toId}`);
    }
    if (rate === undefined) return c;
    const mag = Math.min(1, Math.abs(rate) / maxAbs);
    const direction: 1 | -1 | 0 = rate > 1e-9 ? 1 : rate < -1e-9 ? -1 : 0;
    return { ...c, flow: { direction, speed: mag } };
  });
}
