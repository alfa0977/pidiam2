/**
 * High-level PIDIAM services shared by API routes and seeding:
 * load model, infer & persist states, solve & persist flow, DEXPI generation,
 * and drawing approval (the "golden path" orchestrator).
 */

import { db } from "@/lib/db";
import { inferStates, type InferredStates } from "./states";
import { buildSolverInputs } from "./build-solver";
import { solveHydraulics, type HydraulicsResult } from "./hydraulics";
import { toDexpiXml, validateModel } from "./dexpi";
import { saveDexpi } from "./storage";
import { buildAnimationData } from "./model-from-db";
import {
  componentsFromDb,
  connectionsFromDb,
  modelFromDb,
  type DbComponentRow,
  type DbConnectionRow,
  type DbDrawingRow,
} from "./model-from-db";
import type { AnimationData } from "./contracts";
import type { SyntheticComponent, SyntheticConnection, SyntheticModel } from "./synthetic";

export async function loadModel(pidId: string): Promise<{
  drawing: DbDrawingRow;
  components: SyntheticComponent[];
  connections: SyntheticConnection[];
  model: SyntheticModel;
} | null> {
  const drawing = await db.pidDrawing.findUnique({ where: { id: pidId } });
  if (!drawing) return null;
  const compRows = await db.pidComponent.findMany({ where: { pidId }, orderBy: { tagNumber: "asc" } });
  const connRows = await db.pidConnection.findMany({ where: { pidId } });
  const components = componentsFromDb(compRows as DbComponentRow[]);
  const connections = connectionsFromDb(connRows as DbConnectionRow[]);
  const model = modelFromDb(drawing as unknown as DbDrawingRow, components, connections);
  return { drawing: drawing as unknown as DbDrawingRow, components, connections, model };
}

export async function loadStates(pidId: string): Promise<InferredStates> {
  const rows = await db.componentState.findMany({
    where: { component: { pidId }, validTo: null },
    include: { component: true },
  });
  const result: InferredStates = { valves: [], pumps: [], tanks: [] };
  for (const row of rows) {
    try {
      const value = JSON.parse(row.stateValueJson);
      if (row.stateType === "valve_position") result.valves.push(value);
      else if (row.stateType === "pump_status") result.pumps.push(value);
      else if (row.stateType === "tank_level") result.tanks.push(value);
    } catch {
      // ignore malformed
    }
  }
  return result;
}

export async function persistStates(pidId: string): Promise<InferredStates> {
  const loaded = await loadModel(pidId);
  if (!loaded) throw new Error("drawing not found");
  const states = inferStates(loaded.components, loaded.connections);

  // Close current states, then write fresh ones (temporal table semantics)
  const current = await db.componentState.findMany({
    where: { component: { pidId }, validTo: null },
  });
  for (const row of current) {
    await db.componentState.update({
      where: { id: row.id },
      data: { validTo: new Date() },
    });
  }
  const write = async (componentId: string, stateType: string, value: unknown, confidence: number, method: string, reasoning: string[]) => {
    await db.componentState.create({
      data: {
        componentId,
        stateType,
        stateValueJson: JSON.stringify(value),
        confidenceScore: confidence,
        inferenceMethod: method,
        reasoningJson: JSON.stringify(reasoning),
      },
    });
  };
  for (const v of states.valves) {
    await write(v.component_id, "valve_position", v, v.confidence, v.inference_method, v.reasoning);
  }
  for (const p of states.pumps) {
    await write(p.component_id, "pump_status", p, p.confidence, "graph", p.reasoning);
  }
  for (const t of states.tanks) {
    await write(t.component_id, "tank_level", t, t.confidence, "graph", t.reasoning);
  }
  return states;
}

export async function loadFlow(pidId: string): Promise<HydraulicsResult | null> {
  const row = await db.flowResult.findFirst({
    where: { pidId },
    orderBy: { calculationTimestamp: "desc" },
  });
  if (!row) return null;
  try {
    return JSON.parse(row.resultsJson) as HydraulicsResult;
  } catch {
    return null;
  }
}

export async function solveAndPersistFlow(
  pidId: string,
  overrides?: Record<string, Record<string, unknown>>
): Promise<HydraulicsResult> {
  const loaded = await loadModel(pidId);
  if (!loaded) throw new Error("drawing not found");
  let states: InferredStates;
  if (overrides && Object.keys(overrides).length > 0) {
    const base = inferStates(loaded.components, loaded.connections);
    states = applyWhatIf(base, overrides, loaded.components);
  } else {
    states = await loadStates(pidId);
    if (states.valves.length === 0 && states.pumps.length === 0) {
      states = inferStates(loaded.components, loaded.connections);
    }
  }
  const { nodes, edges } = buildSolverInputs(loaded.components, loaded.connections, states);
  const result = solveHydraulics(nodes, edges);

  if (!overrides) {
    await db.flowResult.create({
      data: {
        pidId,
        solverVersion: "pidiam-hc-1.0",
        convergenceAchieved: result.converged,
        iterations: result.iterations,
        resultsJson: JSON.stringify(result),
        assumptionsJson: JSON.stringify(result.assumptions),
      },
    });
  }
  return result;
}

function applyWhatIf(
  base: InferredStates,
  overrides: Record<string, Record<string, unknown>>,
  components: SyntheticComponent[]
): InferredStates {
  const next: InferredStates = {
    valves: base.valves.map((v) => ({ ...v, reasoning: [...v.reasoning] })),
    pumps: base.pumps.map((p) => ({ ...p, reasoning: [...p.reasoning] })),
    tanks: base.tanks.map((t) => ({ ...t, reasoning: [...t.reasoning] })),
  };
  const byId = new Map(components.map((c) => [c.id, c]));
  for (const [componentId, patch] of Object.entries(overrides)) {
    const comp = byId.get(componentId);
    const vi = next.valves.findIndex((v) => v.component_id === componentId);
    if (vi >= 0) {
      const v = next.valves[vi];
      const pct =
        (patch.percentage as number) ??
        (patch.state === "closed" ? 0 : patch.state === "open" ? 100 : v.percentage);
      next.valves[vi] = {
        ...v,
        state: pct <= 0 ? "closed" : pct >= 100 ? "open" : "partial",
        percentage: pct,
        inference_method: "override",
        confidence: 1,
        reasoning: [`What-if override: ${comp?.tag ?? componentId} set to ${pct}%.`],
      };
    }
    const pi = next.pumps.findIndex((p) => p.component_id === componentId);
    if (pi >= 0 && patch.status) {
      next.pumps[pi] = {
        ...next.pumps[pi],
        status: patch.status as (typeof next.pumps)[0]["status"],
        speed_fraction: patch.status === "running" ? 1 : 0,
        confidence: 1,
        reasoning: [`What-if override: ${comp?.tag ?? componentId} set to ${String(patch.status)}.`],
      };
    }
  }
  return next;
}

export async function generateAndPersistDexpi(pidId: string) {
  const loaded = await loadModel(pidId);
  if (!loaded) throw new Error("drawing not found");
  const xml = toDexpiXml(loaded.model, pidId);
  const violations = validateModel(loaded.model);
  const validationStatus = violations.some((v) => v.severity === "error")
    ? "invalid"
    : violations.length > 0
      ? "valid_with_warnings"
      : "valid";
  await saveDexpi(pidId, xml);
  const existing = await db.dexpiModel.findUnique({ where: { pidId } });
  const data = {
    xml,
    dexpiVersion: "1.3",
    validationStatus,
    validationJson: JSON.stringify(violations),
  };
  if (existing) {
    return db.dexpiModel.update({ where: { id: existing.id }, data });
  }
  return db.dexpiModel.create({ data: { pidId, ...data } });
}

/** The golden path: verify all, approve, DEXPI, states, flow. */
export async function approveDrawing(pidId: string) {
  await db.pidComponent.updateMany({ where: { pidId }, data: { isVerified: true } });
  await db.pidDrawing.update({ where: { id: pidId }, data: { status: "approved" } });
  await generateAndPersistDexpi(pidId);
  await persistStates(pidId);
  const flow = await solveAndPersistFlow(pidId);
  await db.auditLog.create({
    data: {
      action: "approve_drawing",
      entityType: "pid_drawing",
      entityId: pidId,
      newValuesJson: JSON.stringify({
        status: "approved",
        flowConverged: flow.converged,
        iterations: flow.iterations,
      }),
    },
  });
  return { flow };
}

export async function buildAnimation(pidId: string): Promise<AnimationData | null> {
  const loaded = await loadModel(pidId);
  if (!loaded) return null;
  const states = await loadStates(pidId);
  const effective: InferredStates =
    states.valves.length || states.pumps.length
      ? states
      : inferStates(loaded.components, loaded.connections);
  const flow = await loadFlow(pidId);
  return buildAnimationData(pidId, loaded.components, loaded.connections, effective, flow);
}
