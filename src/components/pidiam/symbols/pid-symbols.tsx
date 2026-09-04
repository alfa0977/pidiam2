"use client";

/**
 * Animated P&ID SVG symbol library (agent-source.md T-401..406).
 * One component per Section-4 symbol family, props: position/state/animated.
 * Pump impellers rotate (CSS), valve stems move by percentage, tanks fill.
 * All symbols render inside a translated <g> and are memoized for 60fps.
 */

import { memo, ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { AnimationComponent } from "@/lib/pidiam/contracts";

export interface SymbolProps {
  comp: AnimationComponent;
  selected?: boolean;
  interactive?: boolean;
  playing?: boolean;
  speedMult?: number; // animation speed multiplier (0.5–4×)
  showTags?: boolean;
  onClick?: (id: string) => void;
}

const S = { stroke: "#e2e8f0", strokeWidth: 1.8, fill: "none" } as const;
const THIN = { stroke: "#94a3b8", strokeWidth: 1.2, fill: "none" } as const;

function stateOf(comp: AnimationComponent) {
  return {
    valve: comp.state?.valve as { state: string; percentage: number } | undefined,
    pump: comp.state?.pump as { status: string; speed: number } | undefined,
    tank: comp.state?.tank as { level: number; trend: string } | undefined,
  };
}

function valveColor(v?: { state: string }): string {
  if (!v) return "#94a3b8";
  if (v.state === "open") return "#34d399";
  if (v.state === "partial") return "#fbbf24";
  if (v.state === "closed") return "#fb7185";
  return "#94a3b8";
}

function pumpColor(p?: { status: string }): { stroke: string; accent: string } {
  if (!p) return { stroke: "#94a3b8", accent: "#64748b" };
  if (p.status === "running") return { stroke: "#34d399", accent: "#34d399" };
  if (p.status === "standby") return { stroke: "#fbbf24", accent: "#fbbf24" };
  return { stroke: "#64748b", accent: "#475569" };
}

function Tag({ x, y, children, dim }: { x: number; y: number; children: ReactNode; dim?: boolean }) {
  return (
    <text
      x={x}
      y={y}
      textAnchor="middle"
      fontSize={11}
      fontFamily="var(--font-geist-mono), monospace"
      fill={dim ? "#64748b" : "#cbd5e1"}
      style={{ pointerEvents: "none" }}
    >
      {children}
    </text>
  );
}

// ─── Pumps ───────────────────────────────────────────────────────────────────

function PumpSymbol({ comp, playing, speedMult = 1 }: SymbolProps) {
  const { pump } = stateOf(comp);
  const c = pumpColor(pump);
  const running = pump?.status === "running";
  const speed = pump?.speed ?? 0;
  const duration = running ? Math.max(0.35, 1.6 / (speed * speedMult || 0.001)) : 0;
  const r = 26;
  return (
    <g>
      <circle cx={0} cy={0} r={r} stroke={c.stroke} strokeWidth={2} fill="#0f172a" />
      <g
        style={
          running && playing && duration > 0
            ? { animation: `pidiam-spin ${duration}s linear infinite`, transformOrigin: "0px 0px" }
            : undefined
        }
      >
        <path d={`M ${-r + 9} ${-11} L ${r - 8} 0 L ${-r + 9} 11 Z`} stroke={c.accent} strokeWidth={1.6} fill={`${c.accent}22`} />
        <path d="M 0 -6 L 7 0 L 0 6 L -7 0 Z" fill={c.accent} opacity={0.85} />
      </g>
      {/* suction/discharge nozzles */}
      <line x1={-r - 7} y1={0} x2={-r} y2={0} stroke={c.stroke} strokeWidth={2.4} />
      <line x1={r} y1={0} x2={r + 7} y2={0} stroke={c.stroke} strokeWidth={2.4} />
      {running && playing && (
        <circle cx={0} cy={0} r={r + 5} stroke={c.accent} strokeWidth={1} opacity={0.35} fill="none" className="animate-pulse" />
      )}
    </g>
  );
}

function CompressorSymbol(props: SymbolProps) {
  const { comp, playing, speedMult = 1 } = props;
  const { pump } = stateOf(comp);
  const c = pumpColor(pump);
  const running = pump?.status === "running";
  const duration = running ? Math.max(0.3, 1.2 / (speedMult || 1)) : 0;
  return (
    <g>
      <path d="M -30 -20 L 30 -20 L 30 20 L -30 20 Z" {...S} stroke={c.stroke} fill="#0f172a" />
      <path d="M -30 -20 L 0 -34 L 30 -20" {...S} stroke={c.stroke} />
      <g
        style={
          running && playing && duration > 0
            ? { animation: `pidiam-spin ${duration}s linear infinite`, transformOrigin: "0px 0px" }
            : undefined
        }
      >
        <path d="M -14 -10 L 14 0 L -14 10 Z" stroke={c.accent} strokeWidth={1.4} fill={`${c.accent}22`} />
      </g>
      <line x1={-37} y1={0} x2={-30} y2={0} stroke={c.stroke} strokeWidth={2.4} />
      <line x1={30} y1={0} x2={37} y2={0} stroke={c.stroke} strokeWidth={2.4} />
    </g>
  );
}

// ─── Valves ──────────────────────────────────────────────────────────────────

function ValveBody({ color, K = 20 }: { color: string; K?: number }) {
  return (
    <g>
      <path d={`M ${-K} ${-K * 0.8} L ${-K * 0.42} 0 L ${-K} ${K * 0.8} Z`} stroke={color} strokeWidth={1.6} fill="#0f172a" />
      <path d={`M ${K} ${-K * 0.8} L ${K * 0.42} 0 L ${K} ${K * 0.8} Z`} stroke={color} strokeWidth={1.6} fill="#0f172a" />
      <line x1={-K} y1={-K * 0.8} x2={K} y2={-K * 0.8} stroke={color} strokeWidth={1.6} />
      <line x1={-K} y1={K * 0.8} x2={K} y2={K * 0.8} stroke={color} strokeWidth={1.6} />
    </g>
  );
}

function GateValveSymbol({ comp }: SymbolProps) {
  const { valve } = stateOf(comp);
  const color = valveColor(valve);
  const pct = valve?.percentage ?? 100;
  const K = 20;
  const stemH = 10 + (pct / 100) * 14;
  return (
    <g>
      <ValveBody color={color} K={K} />
      <line x1={0} y1={-K * 0.8} x2={0} y2={-K * 0.8 - stemH} stroke={color} strokeWidth={2} />
      <line x1={-9} y1={-K * 0.8 - stemH} x2={9} y2={-K * 0.8 - stemH} stroke={color} strokeWidth={2.6} />
      {/* gate position indicator */}
      <line x1={-K * 0.42} y1={-K * 0.5} x2={-K * 0.42} y2={K * 0.5} stroke={color} strokeWidth={3} opacity={pct / 100} />
    </g>
  );
}

function ControlValveSymbol({ comp, playing }: SymbolProps) {
  const { valve } = stateOf(comp);
  const color = valveColor(valve);
  const pct = valve?.percentage ?? 100;
  const K = 20;
  return (
    <g>
      <ValveBody color={color} K={K} />
      <line x1={0} y1={-K * 0.8} x2={0} y2={-K * 0.8 - 12} stroke={color} strokeWidth={2} />
      {/* diaphragm actuator */}
      <path d={`M -14 ${-K * 0.8 - 12} a 14 11 0 0 1 28 0 Z`} stroke={color} strokeWidth={1.6} fill={`${color}18`} />
      {/* positioner bar */}
      <line x1={14} y1={-K * 0.8 - 22} x2={14 + 18} y2={-K * 0.8 - 22} stroke="#475569" strokeWidth={3} />
      <line
        x1={14 + 18 * (pct / 100)}
        y1={-K * 0.8 - 27}
        x2={14 + 18 * (pct / 100)}
        y2={-K * 0.8 - 17}
        stroke={color}
        strokeWidth={2}
        style={{ transition: "all 0.4s ease" }}
      />
      {playing && <circle cx={14 + 18 * (pct / 100)} cy={-K * 0.8 - 22} r={2.5} fill={color} />}
    </g>
  );
}

function CheckValveSymbol({ comp, playing }: SymbolProps) {
  const { valve } = stateOf(comp);
  const color = valve?.state === "open" ? "#34d399" : "#fb7185";
  const K = 20;
  const flapAngle = valve?.state === "open" ? 12 : 55;
  return (
    <g>
      <ValveBody color={color} K={K} />
      {/* swing flap pivot at left */}
      <g style={{ transition: "transform 0.5s ease", transform: `rotate(${flapAngle}deg)`, transformOrigin: `${-K * 0.42}px 0px` }}>
        <line x1={-K * 0.42} y1={0} x2={K * 0.5} y2={0} stroke={color} strokeWidth={2.6} />
      </g>
      <circle cx={-K * 0.42} cy={0} r={2.5} fill={color} />
      {/* flow direction arrow */}
      <path d="M -4 -26 L 8 -26 L 8 -31 L 18 -23 L 8 -15 L 8 -20 L -4 -20 Z" fill={`${color}cc`} opacity={playing ? 1 : 0.6} />
    </g>
  );
}

function SafetyValveSymbol({ comp }: SymbolProps) {
  const { valve } = stateOf(comp);
  const open = valve?.state === "open";
  const color = open ? "#fb7185" : "#94a3b8";
  return (
    <g>
      <path d="M -20 24 L 0 -6 L 20 24" {...S} stroke={color} />
      <line x1={0} y1={-6} x2={0} y2={-22} stroke={color} strokeWidth={2} />
      {/* spring zigzag */}
      <path d="M -8 -22 L 8 -26 L -8 -30 L 8 -34 L -8 -38 L 8 -42" stroke={color} strokeWidth={1.4} fill="none" />
      <line x1={-8} y1={-22} x2={-8} y2={-42} stroke={color} strokeWidth={1.2} />
      <line x1={8} y1={-22} x2={8} y2={-42} stroke={color} strokeWidth={1.2} />
      {/* exhaust arrow when open */}
      {open && (
        <>
          <path d="M -6 -48 L 6 -48 L 6 -54 L 14 -44 L 6 -34 L 6 -40 L -6 -40 Z" fill={`${color}cc`} className="animate-pulse" />
        </>
      )}
    </g>
  );
}

// ─── Vessels & heat transfer ─────────────────────────────────────────────────

function TankSymbol({ comp, playing }: SymbolProps) {
  const { tank } = stateOf(comp);
  const level = tank?.level ?? 50;
  const w = 64;
  const h = 84;
  const fillH = (level / 100) * (h - 18);
  const trend = tank?.trend;
  const trendColor = trend === "rising" ? "#38bdf8" : trend === "falling" ? "#fb7185" : "#64748b";
  return (
    <g>
      {/* vessel shell */}
      <path
        d={`M ${-w / 2} ${-h / 2 + 14} a ${w / 2} 14 0 0 1 ${w} 0 v ${h - 28} a ${w / 2} 14 0 0 1 -${w} 0 Z`}
        {...S}
        fill="#0f172a"
      />
      {/* liquid fill */}
      <path
        d={`M ${-w / 2} ${h / 2 - 14 - fillH} v ${fillH} a ${w / 2} 14 0 0 0 ${w} 0 v -${fillH} Z`}
        fill="#0ea5e933"
        stroke="none"
        style={{ transition: "all 1.2s ease" }}
      />
      <line
        x1={-w / 2}
        y1={h / 2 - 14 - fillH}
        x2={w / 2}
        y2={h / 2 - 14 - fillH}
        stroke="#38bdf8"
        strokeWidth={1.6}
        style={{ transition: "all 1.2s ease" }}
      />
      {/* level ticks */}
      {[25, 50, 75].map((p) => (
        <line key={p} x1={-w / 2} y1={h / 2 - 14 - ((100 - p) / 100) * (h - 28) - 14} x2={-w / 2 + 8} y2={h / 2 - 14 - ((100 - p) / 100) * (h - 28) - 14} {...THIN} />
      ))}
      {playing && trend && trend !== "stable" && trend !== "unknown" && (
        <g opacity={0.9}>
          {trend === "rising" && <path d="M 0 -14 L 6 -2 L -6 -2 Z" fill={trendColor} />}
          {trend === "falling" && <path d="M 0 2 L 6 -10 L -6 -10 Z" fill={trendColor} transform="rotate(180)" style={{ transformOrigin: "0px -4px" }} />}
        </g>
      )}
      <Tag x={0} y={-h / 2 - 26}>{`${level.toFixed(0)}%`}</Tag>
    </g>
  );
}

function VesselSymbol({ comp }: SymbolProps) {
  const { tank } = stateOf(comp);
  const level = tank?.level ?? 30;
  const w = 78;
  const h = 44;
  const fillH = (level / 100) * (h - 16);
  return (
    <g>
      <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={16} {...S} fill="#0f172a" />
      <rect
        x={-w / 2 + 3}
        y={h / 2 - 3 - fillH}
        width={w - 6}
        height={fillH}
        rx={10}
        fill="#0ea5e926"
        style={{ transition: "all 1.2s ease" }}
      />
      <line x1={-w / 2 + 12} y1={h / 2 - 3 - fillH} x2={w / 2 - 12} y2={h / 2 - 3 - fillH} stroke="#38bdf8" strokeWidth={1.4} strokeDasharray="6 4" style={{ transition: "all 1.2s ease" }} />
      <Tag x={0} y={-h / 2 - 10}>{`${level.toFixed(0)}%`}</Tag>
    </g>
  );
}

function ExchangerSymbol({ comp, playing }: SymbolProps) {
  const w = 52;
  const h = 44;
  return (
    <g>
      <circle cx={0} cy={0} r={h / 2} {...S} fill="#0f172a" />
      <path d={`M ${-h / 2 + 6} -10 q 9 -14 18 0 q 9 14 18 0 q 9 -14 18 0`} {...S} strokeWidth={1.4} />
      <line x1={-w / 2 - 8} y1={0} x2={-h / 2 - 2} y2={0} {...S} strokeWidth={2.2} />
      <line x1={h / 2 + 2} y1={0} x2={w / 2 + 8} y2={0} {...S} strokeWidth={2.2} />
      {playing && (
        <g opacity={0.8}>
          <path d="M -6 -30 L 6 -30 L 6 -35 L 16 -26 L 6 -17 L 6 -22 L -6 -22 Z" fill="#38bdf8aa">
            <animate attributeName="opacity" values="0.3;1;0.3" dur="2.2s" repeatCount="indefinite" />
          </path>
          <path d="M -6 22 L 6 22 L 6 17 L 16 26 L 6 35 L 6 30 L -6 30 Z" fill="#fbbf24aa">
            <animate attributeName="opacity" values="1;0.3;1" dur="2.2s" repeatCount="indefinite" />
          </path>
        </g>
      )}
    </g>
  );
}

function AirCoolerSymbol({ comp, playing, speedMult = 1 }: SymbolProps) {
  const w = 56;
  const h = 44;
  const dur = Math.max(0.4, 1.4 / speedMult);
  return (
    <g>
      <rect x={-w / 2 + 10} y={-h / 2 + 8} width={w - 20} height={h - 16} {...S} fill="#0f172a" />
      {playing && (
        <g style={{ animation: `pidiam-spin ${dur}s linear infinite`, transformOrigin: "0px 6px" }}>
          <path d="M -10 6 M -10 6 L 10 6 M -4 0 L 4 12 M 4 0 L -4 12" stroke="#94a3b8" strokeWidth={1.6} fill="none" />
        </g>
      )}
      <line x1={-w / 2 - 6} y1={0} x2={-w / 2 + 10} y2={0} {...S} strokeWidth={2.2} />
      <line x1={w / 2 - 10} y1={0} x2={w / 2 + 6} y2={0} {...S} strokeWidth={2.2} />
    </g>
  );
}

// ─── Instruments ─────────────────────────────────────────────────────────────

function InstrumentSymbol({ comp, playing, speedMult = 1 }: SymbolProps) {
  const r = 22;
  const tag = comp.tag ?? "";
  const variable = tag[0] ?? "";
  // live value mock for animation (TRAINING-DEFERRED: real tag stream via WS)
  const phase = (comp.id.charCodeAt(0) % 10) / 10;
  const needle = playing ? -60 + phase * 90 + Math.sin(Date.now() / 1800 + phase * 6) * 18 : -40;
  const color = "#c4b5fd";
  return (
    <g>
      <circle cx={0} cy={0} r={r} stroke={color} strokeWidth={1.8} fill="#0f172a" />
      <line x1={0} y1={0} x2={0} y2={-r + 4} stroke="#f59e0b" strokeWidth={1.8}
        transform={`rotate(${needle} 0 0)`}
        style={playing ? { transition: "transform 0.8s ease" } : undefined}
      />
      <circle cx={0} cy={0} r={2} fill="#f59e0b" />
      <text x={0} y={-r - 6} textAnchor="middle" fontSize={11} fontFamily="var(--font-geist-mono), monospace" fill="#cbd5e1">
        {tag}
      </text>
      <text x={0} y={5} textAnchor="middle" fontSize={9} fontFamily="var(--font-geist-mono), monospace" fill={color} opacity={0.9}>
        {variable}
      </text>
    </g>
  );
}

function ControllerSymbol({ comp }: SymbolProps) {
  const w = 40;
  const tag = comp.tag ?? "";
  return (
    <g>
      <rect x={-w / 2} y={-w / 2} width={w} height={w} rx={4} stroke="#c4b5fd" strokeWidth={1.8} fill="#0f172a" />
      <rect x={-w / 2 + 6} y={-w / 2 + 6} width={w - 12} height={w - 12} rx={2} stroke="#7c3aed" strokeWidth={1} fill="none" strokeDasharray="4 3" />
      <text x={0} y={4} textAnchor="middle" fontSize={10} fontFamily="var(--font-geist-mono), monospace" fill="#ddd6fe">
        {tag}
      </text>
      <text x={0} y={-w / 2 - 6} textAnchor="middle" fontSize={9} fill="#a78bfa">
        AUTO
      </text>
    </g>
  );
}

// ─── Piping elements ─────────────────────────────────────────────────────────

function StrainerSymbol({ comp }: SymbolProps) {
  return (
    <g>
      <rect x={-26} y={-18} width={52} height={36} {...S} fill="#0f172a" />
      <path d="M -14 -12 L 14 12 M 14 -12 L -14 12" stroke="#94a3b8" strokeWidth={1.4} />
      <line x1={-33} y1={0} x2={-26} y2={0} {...S} strokeWidth={2.2} />
      <line x1={26} y1={0} x2={33} y2={0} {...S} strokeWidth={2.2} />
    </g>
  );
}

function ReducerSymbol({ comp }: SymbolProps) {
  return (
    <g>
      <path d="M -22 -16 L 22 -7 L 22 7 L -22 16 Z" {...S} fill="#0f172a" />
      <line x1={-29} y1={0} x2={-22} y2={0} {...S} strokeWidth={2.2} />
      <line x1={22} y1={0} x2={29} y2={0} {...S} strokeWidth={2.2} />
    </g>
  );
}

function BlindFlangeSymbol({ comp }: SymbolProps) {
  return (
    <g>
      <rect x={-20} y={-18} width={34} height={36} {...S} fill="#0f172a" />
      <line x1={14} y1={-24} x2={14} y2={24} stroke="#fb7185" strokeWidth={3.4} />
      <line x1={-27} y1={0} x2={-20} y2={0} {...S} strokeWidth={2.2} />
    </g>
  );
}

function JunctionSymbol({ comp, playing }: SymbolProps) {
  const atmosphere = comp.properties?.atmosphere as boolean | undefined;
  if (atmosphere) {
    return (
      <g>
        <circle cx={0} cy={0} r={4} fill="#64748b" />
        <path d="M -10 -8 L 10 -8 M -6 -13 L 6 -13 M -8 8 L 8 8" stroke="#64748b" strokeWidth={1.2} />
        <text x={0} y={24} textAnchor="middle" fontSize={8} fill="#64748b" fontFamily="var(--font-geist-mono), monospace">
          ATM
        </text>
      </g>
    );
  }
  return <circle cx={0} cy={0} r={4.5} fill="#94a3b8" />;
}

// ─── Dispatcher ──────────────────────────────────────────────────────────────

const REGISTRY: Record<string, (p: SymbolProps) => ReactNode> = {
  centrifugal_pump: PumpSymbol,
  positive_displacement_pump: PumpSymbol,
  reciprocating_compressor: CompressorSymbol,
  centrifugal_compressor: CompressorSymbol,
  gate_valve: GateValveSymbol,
  globe_valve: GateValveSymbol,
  ball_valve: GateValveSymbol,
  butterfly_valve: GateValveSymbol,
  control_valve: ControlValveSymbol,
  check_valve: CheckValveSymbol,
  safety_valve: SafetyValveSymbol,
  atmospheric_tank: TankSymbol,
  pressure_vessel: VesselSymbol,
  separator: VesselSymbol,
  reactor: VesselSymbol,
  heat_exchanger: ExchangerSymbol,
  air_cooler: AirCoolerSymbol,
  level_transmitter: InstrumentSymbol,
  flow_transmitter: InstrumentSymbol,
  pressure_transmitter: InstrumentSymbol,
  temperature_transmitter: InstrumentSymbol,
  controller: ControllerSymbol,
  indicator: InstrumentSymbol,
  actuator: ControlValveSymbol,
  strainer: StrainerSymbol,
  reducer: ReducerSymbol,
  blind_flange: BlindFlangeSymbol,
  junction: JunctionSymbol,
};

export const PidSymbol = memo(function PidSymbol(props: SymbolProps) {
  const { comp, selected, interactive, onClick, showTags = true } = props;
  const Render = REGISTRY[comp.type];
  const cat = comp.type.endsWith("_valve")
    ? "valve"
    : comp.type.endsWith("_transmitter") || comp.type === "controller" || comp.type === "indicator"
      ? "instrument"
      : "piping";
  return (
    <g
      transform={`translate(${comp.position.x} ${comp.position.y})`}
      className={cn(interactive && "cursor-pointer")}
      onClick={interactive ? (e) => { e.stopPropagation(); onClick?.(comp.id); } : undefined}
    >
      {selected && (
        <rect
          x={(comp.bbox.x2 - comp.bbox.x1) / -2 - 6}
          y={(comp.bbox.y2 - comp.bbox.y1) / -2 - 6}
          width={comp.bbox.x2 - comp.bbox.x1 + 12}
          height={comp.bbox.y2 - comp.bbox.y1 + 12}
          rx={8}
          fill="none"
          stroke="#fbbf24"
          strokeWidth={1.6}
          strokeDasharray="6 3"
        />
      )}
      {Render ? Render(props) : <JunctionSymbol {...props} />}
      {showTags && comp.tag && cat !== "instrument" && (
        <Tag x={0} y={(comp.bbox.y2 - comp.bbox.y1) / -2 - 8}>
          {comp.tag}
        </Tag>
      )}
    </g>
  );
});
