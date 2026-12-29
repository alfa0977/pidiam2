/**
 * Pure flow-color helper for the animated connection layer.
 *
 * Extracted from `common/widgets.tsx` (a scratch-layer module that drags in
 * the pidiam-store/pidiam-api imports) so `symbols/flow-connection.tsx`
 * depends only on this tiny pure function with zero side-effect imports.
 */

export function flowColor(speed01: number): string {
  const hue = 210 - 200 * Math.min(1, Math.max(0, speed01));
  return `hsl(${hue.toFixed(0)}, 85%, 55%)`;
}

export function formatFlow(q: number): string {
  const m3h = q * 3600;
  return `${m3h >= 100 ? m3h.toFixed(0) : m3h.toFixed(1)} m³/h`;
}
