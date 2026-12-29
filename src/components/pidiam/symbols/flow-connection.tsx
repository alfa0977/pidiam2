"use client";

/**
 * Animated connections (agent-source.md T-401): stroke-dashoffset animation
 * with speed ∝ velocity, color blue→red by flow magnitude, thickness by
 * diameter, direction-aware. Static rendering when not playing.
 */

import { memo } from "react";
import { flowColor } from "@/components/pidiam/symbols/flow-color";
import type { AnimationConnection } from "@/lib/pidiam/contracts";

export interface FlowConnectionProps {
  conn: AnimationConnection;
  playing: boolean;
  speedMult: number; // 0.5–4×
  showFlowLabels?: boolean;
  dimmed?: boolean;
}

function pathD(points: { x: number; y: number }[]): string {
  return points.map((p, i) => `${i === 0 ? "M" : "L" ${p.x} ${p.y}`).join(" ");
}

export const FlowConnection = memo(function FlowConnection({
  conn,
  playing,
  speedMult,
  showFlowLabels = false,
  dimmed = false,
}: FlowConnectionProps) {
  if (conn.connectionType === "signal" || conn.connectionType === "electrical") {
    return (
      <path
        d={pathD(conn.path)}
        stroke="#64748b"
        strokeWidth={1.2}
        strokeDasharray="7 4 2 4"
        fill="none"
        opacity={dimmed ? 0.3 : 0.85}
      />
    );
  }

  const flow = conn.flow;
  const hasFlow = flow !== null && Math.abs(flow.flow_rate_m3s) > 1e-5;
  const speed = flow?.speed ?? 0;
  const direction = flow?.direction ?? 1;
  const diameter = flow?.diameter_m ?? 0.2;
  const thickness = Math.max(2, Math.min(7, diameter * 18));
  const color = hasFlow ? flowColor(speed) : "#475569";

  // animation pacing: base 2.6s for a full dash cycle at speed=1
  const duration = hasFlow && speed > 0.02 ? Math.max(0.35, 2.6 / (speed * speedMult + 0.001)) : 0;
  // single shorthand (direction folded in) — React warns when shorthand and
  // longhand (animationDirection) are mixed across re-renders
  const animationStyle =
    playing && duration > 0
      ? {
          animation: `pidiam-dashflow ${duration}s linear infinite${direction < 0 ? " reverse" : ""}`,
        }
      : undefined;

  const mid = conn.path[Math.floor(conn.path.length / 2)] ?? conn.path[0];

  return (
    <g opacity={dimmed ? 0.25 : 1}>
      {/* base pipe */}
      <path d={pathD(conn.path)} stroke="#1e293b" strokeWidth={thickness + 2.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      {/* pipe wall */}
      <path d={pathD(conn.path)} stroke="#334155" strokeWidth={thickness} fill="none" strokeLinejoin="round" />
      {/* flowing medium */}
      {hasFlow ? (
        <path
          d={pathD(conn.path)}
          stroke={color}
          strokeWidth={Math.max(1.4, thickness - 1.4)}
          strokeDasharray="10 14"
          fill="none"
          strokeLinecap="round"
          style={animationStyle}
        />
      ) : (
        <path d={pathD(conn.path)} stroke="#0f172a" strokeWidth={Math.max(0.8, thickness - 2)} fill="none" />
      )}
      {/* direction arrow */}
      {hasFlow && conn.path.length >= 2 && (
        <DirectionMarker path={conn.path} direction={direction} color={color} playing={playing} />
      )}
      {/* flow label */}
      {showFlowLabels && hasFlow && flow && (
        <g>
          <rect
            x={mid.x + 8}
            y={mid.y - 9}
            width={flow.flow_rate_m3s >= 0.01 ? 78 : 66}
            height={17}
            rx={3}
            fill="#020617"
            opacity={0.85}
          />
          <text
            x={mid.x + 12}
            y={mid.y + 3}
            fontSize={10}
            fontFamily="var(--font-geist-mono), monospace"
            fill={color}
          >
            {`${(flow.flow_rate_m3s * 3600).toFixed(1)} m³/h`}
          </text>
        </g>
      )}
    </g>
  );
});

function DirectionMarker({
  path,
  direction,
  color,
  playing,
}: {
  path: { x: number; y: number }[];
  direction: number;
  color: string;
  playing: boolean;
}) {
  // arrow at the midpoint of the last segment, oriented along flow
  const n = path.length;
  const a = path[n - 2];
  const b = path[n - 1];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = (dx / len) * direction;
  const uy = (dy / len) * direction;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const size = 7;
  const px = -uy;
  const py = ux;
  const pts = [
    `${mx + ux * size},${my + uy * size}`,
    `${mx - ux * size * 0.4 + px * size * 0.7},${my - uy * size * 0.4 + py * size * 0.7}`,
    `${mx - ux * size * 0.4 - px * size * 0.7},${my - uy * size * 0.4 - py * size * 0.7}`,
  ].join(" ");
  return (
    <polygon
      points={pts}
      fill={color}
      opacity={playing ? 0.95 : 0.65}
    />
  );
}
