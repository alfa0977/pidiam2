/**
 * Animation data assembly: components + connections + per-connection flow
 * vectors matched from a FlowSolution, plus the timeline contract.
 * R12: contracts are law.
 */
import { SEED_HYDRAULICS, SEED_SCENARIOS } from "./seed-pid";
import type {
  AnimationComponent,
  AnimationConnection,
  AnimationData,
  ComponentStateValue,
  FlowSolution,
  Point,
  TimelineEvent,
} from "./types";
import type { SeedComponent, SeedConnection } from "./seed-pid";

/** hydraulic segment id → "fromTag>toTag" (mirrors SEED_HYDRAULICS). */
const SEGMENT_TAGS: ReadonlyMap<string, string> = new Map(
  SEED_HYDRAULICS.segments.map((s) => [s.id, `${s.fromTag}>${s.toTag}`]),
);

/** Clamp normalized animation speed 0..1 (v / 4 m/s reference). */
function speedFor(velocity: number): number {
  return Math.min(1, Math.max(0, Math.abs(velocity) / 4));
}

/**
 * Build the AnimationData contract for a drawing.
 * @param pidId drawing id
 * @param components domain components (ids from the database)
 * @param connections domain connections (fromId/toId from the database)
 * @param states current ComponentStateValue list (matched by tag)
 * @param flow optional FlowSolution; when present, connections get flow vectors
 * @param events timeline events (defaults to the CW-LOOP drill events)
 */
export function buildAnimationData(
  pidId: string,
  components: readonly SeedComponent[],
  connections: readonly SeedConnection[],
  states: readonly ComponentStateValue[],
  flow?: FlowSolution | null,
  events?: readonly TimelineEvent[],
): AnimationData {
  const stateByTag = new Map<string, ComponentStateValue>();
  for (const s of states) stateByTag.set(s.data.tag, s);

  const animationComponents: AnimationComponent[] = components.map((c) => ({
    id: c.id ?? c.tag,
    type: c.type,
    tag: c.tag,
    position: { x: c.position.x, y: c.position.y } satisfies Point,
    state: stateByTag.get(c.tag) ?? null,
  }));

  // flow vector lookup keyed by "fromTag>toTag"
  const flowByKey = new Map<string, { flow: number; velocity: number }>();
  if (flow) {
    for (const seg of flow.segments) {
      const key = SEGMENT_TAGS.get(seg.segment_id);
      if (key) {
        flowByKey.set(key, { flow: seg.flow_rate_m3s, velocity: seg.velocity_ms });
      }
    }
  }

  const animationConnections: AnimationConnection[] = connections.map((conn) => {
    const key = `${conn.fromTag}>${conn.toTag}`;
    const seg = flowByKey.get(key);
    let flowVec: AnimationConnection["flow"] = null;
    if (seg) {
      const direction: 1 | -1 | 0 =
        seg.flow > 1e-6 ? 1 : seg.flow < -1e-6 ? -1 : 0;
      flowVec = { direction, speed: speedFor(seg.velocity) };
    }
    return {
      id: conn.id ?? key,
      fromId: conn.fromId ?? conn.fromTag,
      toId: conn.toId ?? conn.toTag,
      path: conn.path.map((p) => ({ x: p.x, y: p.y })),
      connectionType: conn.type,
      flow: flowVec,
    };
  });

  const timelineEvents: TimelineEvent[] = (events ?? SEED_SCENARIOS[0].events).map(
    (e) => ({
      id: e.id,
      type: e.type,
      at_s: e.at_s,
      targetTag: e.targetTag,
      payload: e.payload,
    }),
  );

  return {
    pid_id: pidId,
    components: animationComponents,
    connections: animationConnections,
    timeline: {
      duration_s: 30,
      events: timelineEvents,
    },
  };
}
