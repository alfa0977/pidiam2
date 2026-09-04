/**
 * Reconstruct the in-memory model from DB rows (glue between persistence and
 * domain services) + animation data generator (agent-source.md T-330).
 */

import type { AnimationComponent, AnimationConnection, AnimationData, FlowSolution } from "./contracts";
import type { InferredStates } from "./states";
import type { SyntheticComponent, SyntheticConnection, SyntheticModel } from "./synthetic";

export interface DbComponentRow {
  id: string;
  componentType: string;
  tagNumber: string | null;
  description: string | null;
  bboxX1: number | null;
  bboxY1: number | null;
  bboxX2: number | null;
  bboxY2: number | null;
  positionX: number | null;
  positionY: number | null;
  propertiesJson: string;
  confidenceScore: number | null;
  isVerified: boolean;
}

export interface DbConnectionRow {
  id: string;
  fromComponentId: string | null;
  toComponentId: string | null;
  connectionType: string;
  lineSpec: string | null;
  pathJson: string | null;
  propertiesJson: string;
}

export interface DbDrawingRow {
  id: string;
  drawingNumber: string;
  title: string | null;
  unit: string | null;
  area: string | null;
  revision: string | null;
}

export function componentsFromDb(rows: DbComponentRow[]): SyntheticComponent[] {
  return rows.map((r) => {
    let props: Record<string, unknown> = {};
    try {
      props = JSON.parse(r.propertiesJson || "{}");
    } catch {
      props = {};
    }
    const bbox = {
      x1: r.bboxX1 ?? 0,
      y1: r.bboxY1 ?? 0,
      x2: r.bboxX2 ?? 0,
      y2: r.bboxY2 ?? 0,
    };
    return {
      id: r.id,
      key: r.tagNumber ?? r.id,
      type: r.componentType as SyntheticComponent["type"],
      tag: r.tagNumber,
      description: r.description,
      bbox,
      position: { x: r.positionX ?? (bbox.x1 + bbox.x2) / 2, y: r.positionY ?? (bbox.y1 + bbox.y2) / 2 },
      properties: props,
    };
  });
}

export function connectionsFromDb(rows: DbConnectionRow[]): SyntheticConnection[] {
  return rows
    .filter((r) => r.fromComponentId && r.toComponentId)
    .map((r) => {
      let path: { x: number; y: number }[] = [];
      try {
        path = r.pathJson ? JSON.parse(r.pathJson) : [];
      } catch {
        path = [];
      }
      let props: Record<string, unknown> = {};
      try {
        props = JSON.parse(r.propertiesJson || "{}");
      } catch {
        props = {};
      }
      return {
        id: r.id,
        key: r.id,
        fromId: r.fromComponentId!,
        toId: r.toComponentId!,
        type: r.connectionType,
        lineSpec: r.lineSpec,
        path,
        properties: props,
      };
    });
}

export function modelFromDb(
  drawing: DbDrawingRow,
  components: SyntheticComponent[],
  connections: SyntheticConnection[]
): SyntheticModel {
  return {
    meta: {
      slug: "db",
      drawingNumber: drawing.drawingNumber,
      title: drawing.title ?? drawing.drawingNumber,
      unit: drawing.unit ?? "",
      area: drawing.area ?? "",
      revision: drawing.revision ?? "A",
    },
    components,
    connections,
    detection: {
      symbols: [],
      texts: [],
      lines: [],
      processing_time_ms: 0,
      model_version: "db",
    },
    quality: 0.9,
  };
}

// ─── Animation data (T-330..333) ─────────────────────────────────────────────

const VMAX_MS = 3.5; // velocity at which animation reaches full speed/color

export function buildAnimationData(
  pidId: string,
  components: SyntheticComponent[],
  connections: SyntheticConnection[],
  states: InferredStates | null,
  flow: FlowSolution | null
): AnimationData {
  const animComponents: AnimationComponent[] = components.map((c) => {
    const valve = states?.valves.find((v) => v.component_id === c.id);
    const pump = states?.pumps.find((p) => p.component_id === c.id);
    const tank = states?.tanks.find((t) => t.component_id === c.id);
    const state: Record<string, unknown> = {};
    if (valve) {
      state.valve = { state: valve.state, percentage: valve.percentage, confidence: valve.confidence };
    }
    if (pump) {
      state.pump = { status: pump.status, speed: pump.speed_fraction ?? 0 };
    }
    if (tank) {
      state.tank = { level: tank.estimated_level_pct ?? 50, trend: tank.trend };
    }
    const props = { ...c.properties } as Record<string, unknown>;
    delete props.true_type;
    delete props.misclassified;
    return {
      id: c.id,
      type: c.type,
      tag: c.tag,
      position: c.position,
      bbox: c.bbox,
      state,
      properties: props,
    };
  });

  const segFlow = new Map<string, { q: number; v: number }>();
  if (flow) {
    for (const s of flow.segments) {
      segFlow.set(s.segment_id, { q: s.flow_rate_m3s, v: s.velocity_ms });
    }
  }

  const animConnections: AnimationConnection[] = connections.map((c) => {
    const f = segFlow.get(c.id);
    const diameter = (c.properties.diameter_m as number) ?? 0.2;
    if (!f || Math.abs(f.q) < 1e-6) {
      return {
        id: c.id,
        fromId: c.fromId,
        toId: c.toId,
        path: c.path,
        connectionType: c.type,
        flow: null,
      };
    }
    return {
      id: c.id,
      fromId: c.fromId,
      toId: c.toId,
      path: c.path,
      connectionType: c.type,
      flow: {
        direction: f.q >= 0 ? 1 : -1,
        speed: Math.min(1, Math.abs(f.v) / VMAX_MS),
        velocity_ms: f.v,
        flow_rate_m3s: f.q,
        diameter_m: diameter,
      },
    };
  });

  return {
    pid_id: pidId,
    components: animComponents,
    connections: animConnections,
    timeline: {
      fps: 60,
      duration_s: 30,
      flow_max_velocity_ms: VMAX_MS,
      generated_at: new Date().toISOString(),
    },
  };
}
