/**
 * Repository helpers: map Prisma rows onto the domain fixture shapes and
 * build shared response fragments (PidSummary, current states, scenario docs).
 * Routes keep thin try/catch wrappers around these. R12: contracts are law.
 */
import { db } from "@/lib/db";
import type {
  ComponentStateValue,
  DetectionResult,
  DrawingStatus,
  InferenceMethod,
  LineDetection,
  LineType,
  PidSummary,
  Point,
  PumpState,
  PumpStatus,
  QuizQuestion,
  ScenarioDoc,
  ScenarioRunDoc,
  SymbolDetection,
  SymbolType,
  TankState,
  TankTrend,
  TextDetection,
  TimelineEvent,
  ValveState,
  ValveStateEnum,
} from "./types";
import type { SeedComponent, SeedConnection, SeedStateHint } from "./seed-pid";
import type { FlowOverride } from "./hydraulics";

type DrawingRow = {
  id: string;
  drawingNumber: string;
  title: string | null;
  unit: string | null;
  area: string | null;
  revision: string;
  status: string;
  qualityScore: number | null;
  processedFilePath: string | null;
  metadata: string;
  createdAt: Date;
  updatedAt: Date;
};

type ComponentRow = {
  id: string;
  pidId: string;
  componentType: string;
  dexpiClass: string | null;
  tagNumber: string | null;
  description: string | null;
  bboxX1: number | null;
  bboxY1: number | null;
  bboxX2: number | null;
  bboxY2: number | null;
  positionX: number | null;
  positionY: number | null;
  properties: string;
  confidenceScore: number | null;
  isVerified: boolean;
};

type ConnectionRow = {
  id: string;
  pidId: string;
  fromComponentId: string;
  toComponentId: string;
  connectionType: string;
  lineSpec: string | null;
  pathData: string;
  properties: string;
};

export interface LoadedPid {
  drawing: DrawingRow;
  components: SeedComponent[];
  connections: SeedConnection[];
  componentRows: ComponentRow[];
  connectionRows: ConnectionRow[];
}

/** Parse a JSON string column with a typed fallback. */
export function parseJsonColumn<T>(raw: string | null | undefined, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Map a PidComponent row onto the domain fixture shape. */
export function toDomainComponent(row: ComponentRow): SeedComponent {
  const props = parseJsonColumn<{
    position?: Point;
    connection_points?: Point[];
    seedState?: SeedStateHint;
  }>(row.properties, {});
  const position: Point =
    row.positionX !== null && row.positionY !== null
      ? { x: row.positionX, y: row.positionY }
      : (props.position ?? { x: 0, y: 0 });
  return {
    id: row.id,
    tag: row.tagNumber ?? "",
    type: row.componentType as SymbolType,
    position,
    description: row.description,
    confidence: row.confidenceScore ?? 0.5,
    isVerified: row.isVerified,
    seedState: props.seedState,
  };
}

/** Map a PidConnection row onto the domain fixture shape. */
export function toDomainConnection(
  row: ConnectionRow,
  tagById: ReadonlyMap<string, string>,
): SeedConnection {
  const path = parseJsonColumn<Point[]>(row.pathData, []);
  return {
    id: row.id,
    fromTag: tagById.get(row.fromComponentId) ?? "",
    toTag: tagById.get(row.toComponentId) ?? "",
    type: row.connectionType as LineType,
    lineSpec: row.lineSpec,
    path,
    fromId: row.fromComponentId,
    toId: row.toComponentId,
  };
}

/** Load a drawing with components + connections in domain shapes. */
export async function loadPid(id: string): Promise<LoadedPid | null> {
  const drawing = await db.pidDrawing.findUnique({
    where: { id },
    include: {
      components: { orderBy: { createdAt: "asc" } },
      connections: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!drawing) return null;
  const componentRows = drawing.components as unknown as ComponentRow[];
  const connectionRows = drawing.connections as unknown as ConnectionRow[];
  const tagById = new Map(componentRows.map((c) => [c.id, c.tagNumber ?? ""]));
  return {
    drawing: {
      id: drawing.id,
      drawingNumber: drawing.drawingNumber,
      title: drawing.title,
      unit: drawing.unit,
      area: drawing.area,
      revision: drawing.revision,
      status: drawing.status,
      qualityScore: drawing.qualityScore,
      processedFilePath: drawing.processedFilePath,
      metadata: drawing.metadata,
      createdAt: drawing.createdAt,
      updatedAt: drawing.updatedAt,
    },
    componentRows,
    connectionRows,
    components: componentRows.map(toDomainComponent),
    connections: connectionRows.map((r) => toDomainConnection(r, tagById)),
  };
}

/** Build the PidSummary contract from a drawing row + counts. */
export function toSummary(
  drawing: DrawingRow,
  counts: { components: number; connections: number; hasDexpi: boolean; hasFlow: boolean },
): PidSummary {
  return {
    id: drawing.id,
    drawingNumber: drawing.drawingNumber,
    title: drawing.title,
    unit: drawing.unit,
    area: drawing.area,
    revision: drawing.revision,
    status: drawing.status as DrawingStatus,
    qualityScore: drawing.qualityScore,
    componentCount: counts.components,
    connectionCount: counts.connections,
    hasDexpi: counts.hasDexpi,
    hasFlow: counts.hasFlow,
    createdAt: drawing.createdAt.toISOString(),
    updatedAt: drawing.updatedAt.toISOString(),
  };
}

type StateRow = {
  id: string;
  componentId: string;
  stateType: string;
  stateValue: string;
  confidenceScore: number | null;
  inferenceMethod: string | null;
  reasoning: string;
  validTo: Date | null;
};

/** Parse a ComponentState row into the ComponentStateValue contract. */
export function stateValueFromRow(
  row: StateRow,
  tag: string,
  componentType: SymbolType,
): ComponentStateValue | null {
  const data = parseJsonColumn<Record<string, unknown>>(row.stateValue, {});
  const reasoning = parseJsonColumn<string[]>(row.reasoning, []);
  if (row.stateType === "valve_position") {
    const valve: ValveState = {
      component_id: row.componentId,
      tag,
      valve_type: typeof data.valve_type === "string" ? data.valve_type : componentType,
      state: (typeof data.state === "string" ? data.state : "unknown") as ValveStateEnum,
      percentage: typeof data.percentage === "number" ? data.percentage : 0,
      direction: typeof data.direction === "string" ? data.direction : null,
      confidence: typeof data.confidence === "number" ? data.confidence : 0.5,
      inference_method: (typeof data.inference_method === "string"
        ? data.inference_method
        : row.inferenceMethod ?? "type_default") as InferenceMethod,
      reasoning,
    };
    return { kind: "valve", data: valve };
  }
  if (row.stateType === "pump_status") {
    const pump: PumpState = {
      component_id: row.componentId,
      tag,
      status: (typeof data.status === "string" ? data.status : "unknown") as PumpStatus,
      speed_fraction: typeof data.speed_fraction === "number" ? data.speed_fraction : null,
      confidence: typeof data.confidence === "number" ? data.confidence : 0.5,
      reasoning,
    };
    return { kind: "pump", data: pump };
  }
  if (row.stateType === "tank_level") {
    const tank: TankState = {
      component_id: row.componentId,
      tag,
      trend: (typeof data.trend === "string" ? data.trend : "unknown") as TankTrend,
      estimated_level_pct:
        typeof data.estimated_level_pct === "number" ? data.estimated_level_pct : null,
      confidence: typeof data.confidence === "number" ? data.confidence : 0.5,
      reasoning,
    };
    return { kind: "tank", data: tank };
  }
  return null;
}

/** Current (validTo = null) states for a drawing, with row metadata. */
export async function currentStates(pidId: string): Promise<
  {
    rowId: string;
    componentId: string;
    tag: string;
    componentType: SymbolType;
    stateType: string;
    inferenceMethod: string | null;
    value: ComponentStateValue;
  }[]
> {
  const rows = await db.componentState.findMany({
    where: { component: { pidId }, validTo: null },
    include: { component: true },
    orderBy: { validFrom: "desc" },
  });
  const out: {
    rowId: string;
    componentId: string;
    tag: string;
    componentType: SymbolType;
    stateType: string;
    inferenceMethod: string | null;
    value: ComponentStateValue;
  }[] = [];
  for (const row of rows) {
    const tag = row.component.tagNumber ?? "";
    const componentType = row.component.componentType as SymbolType;
    const value = stateValueFromRow(
      row as unknown as StateRow,
      tag,
      componentType,
    );
    if (value) {
      out.push({
        rowId: row.id,
        componentId: row.componentId,
        tag,
        componentType,
        stateType: row.stateType,
        inferenceMethod: row.inferenceMethod,
        value,
      });
    }
  }
  return out;
}

type ScenarioRow = {
  id: string;
  name: string;
  description: string | null;
  pidId: string | null;
  difficultyLevel: string;
  initialStates: string;
  events: string;
  learningObjectives: string;
  quizzes: string;
  createdAt: Date;
  updatedAt: Date;
};

/** Parse a Scenario row into the full ScenarioDoc contract. */
export function scenarioDocFromRow(row: ScenarioRow): ScenarioDoc {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    pidId: row.pidId,
    difficultyLevel: row.difficultyLevel,
    initialStates: parseJsonColumn<Record<string, unknown>>(row.initialStates, {}),
    events: parseJsonColumn<TimelineEvent[]>(row.events, []),
    learningObjectives: parseJsonColumn<string[]>(row.learningObjectives, []),
    quizzes: parseJsonColumn<QuizQuestion[]>(row.quizzes, []),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

type RunRow = {
  id: string;
  scenarioId: string;
  traineeName: string;
  startedAt: Date;
  completedAt: Date | null;
  score: number | null;
  userActions: string;
};

/** Parse a ScenarioRun row into the ScenarioRunDoc contract. */
export function runDocFromRow(row: RunRow): ScenarioRunDoc {
  return {
    id: row.id,
    scenarioId: row.scenarioId,
    traineeName: row.traineeName,
    startedAt: row.startedAt.toISOString(),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    score: row.score,
    userActions: parseJsonColumn<unknown[]>(row.userActions, []),
  };
}

// ─── Effective hydraulic overrides + state entries ───────────────

/**
 * Convert current ComponentStateValue rows into tag-keyed solver
 * overrides (valve {state, percentage} / pump {status}). Tanks do not
 * participate in the hydraulic model and are skipped.
 */
export function effectiveFlowOverrides(
  states: readonly { tag: string; value: ComponentStateValue }[],
): Record<string, FlowOverride> {
  const out: Record<string, FlowOverride> = {};
  for (const s of states) {
    if (s.value.kind === "valve") {
      out[s.tag] = {
        state: s.value.data.state,
        percentage: s.value.data.percentage,
      };
    } else if (s.value.kind === "pump") {
      out[s.tag] = { status: s.value.data.status };
    }
  }
  return out;
}

/** ComponentStateValue + the row metadata the States view needs. */
export type StateEntry = ComponentStateValue & {
  componentId: string;
  componentType: SymbolType;
  stateType: string;
  inferenceMethod: string | null;
  isOverride: boolean;
};

/** Current states for a drawing as StateEntry[] (GET /states shape). */
export async function stateEntries(pidId: string): Promise<StateEntry[]> {
  const states = await currentStates(pidId);
  return states.map((s) => ({
    ...s.value,
    componentId: s.componentId,
    componentType: s.componentType,
    stateType: s.stateType,
    inferenceMethod: s.inferenceMethod,
    isOverride: s.inferenceMethod === "override",
  }));
}

// ─── DetectionResult from DB rows ─────────────────────────────────

/**
 * Rebuild the DetectionResult contract from persisted rows: symbols from
 * PidComponent (each symbol carries the component id as an extra `id` field
 * so review PUTs can reference it), texts + model metadata from
 * PidDrawing.metadata.detection, and lines from PidConnection.
 */
export function detectionFromRows(pid: LoadedPid): DetectionResult {
  const meta = parseJsonColumn<{
    detection?: {
      texts?: TextDetection[];
      processing_time_ms?: number;
      model_version?: string;
    };
  }>(pid.drawing.metadata, {});

  const symbols: (SymbolDetection & { id: string })[] = pid.componentRows.map(
    (row) => {
      const props = parseJsonColumn<{ connection_points?: Point[] }>(
        row.properties,
        {},
      );
      const bbox =
        row.bboxX1 !== null && row.bboxY1 !== null && row.bboxX2 !== null && row.bboxY2 !== null
          ? { x1: row.bboxX1, y1: row.bboxY1, x2: row.bboxX2, y2: row.bboxY2 }
          : {
              x1: Math.round((row.positionX ?? 0) - 32),
              y1: Math.round((row.positionY ?? 0) - 32),
              x2: Math.round((row.positionX ?? 0) + 32),
              y2: Math.round((row.positionY ?? 0) + 32),
            };
      return {
        id: row.id,
        symbol_type: row.componentType as SymbolType,
        bbox,
        confidence: row.confidenceScore ?? 0.5,
        connection_points: props.connection_points ?? [],
        tag: row.tagNumber,
        is_verified: row.isVerified,
      };
    },
  );

  const indexById = new Map(pid.componentRows.map((c, i) => [c.id, i]));
  const lines: LineDetection[] = pid.connectionRows.map((row) => ({
    line_type: row.connectionType as LineType,
    path: parseJsonColumn<Point[]>(row.pathData, []),
    from_symbol_idx: indexById.get(row.fromComponentId) ?? null,
    to_symbol_idx: indexById.get(row.toComponentId) ?? null,
    line_spec: row.lineSpec,
    id: row.id,
    from_id: row.fromComponentId,
    to_id: row.toComponentId,
  }));

  return {
    symbols,
    texts: meta.detection?.texts ?? [],
    lines,
    processing_time_ms: meta.detection?.processing_time_ms ?? 0,
    model_version: meta.detection?.model_version ?? "mock-detector-v1.2",
  };
}
