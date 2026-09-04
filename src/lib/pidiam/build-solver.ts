/**
 * Maps the reviewed model + inferred states into solver inputs
 * (agent-source.md T-320 "network builder from graph + states").
 */

import type { HydraulicsEdgeInput } from "./contracts";
import type { SolverNode } from "./hydraulics";
import type { InferredStates } from "./states";
import type { SyntheticComponent, SyntheticConnection } from "./synthetic";

const RHO = 1000;
const G = 9.81;

/** Components whose K-factor counts as a pass-through resistance. */
function resistanceK(c: SyntheticComponent): number | null {
  const t = c.type;
  if (t.endsWith("_valve") || t === "strainer" || t === "heat_exchanger" ||
      t === "air_cooler" || t === "reducer") {
    return (c.properties.k_factor as number) ?? null;
  }
  return null;
}

export function buildSolverInputs(
  components: SyntheticComponent[],
  connections: SyntheticConnection[],
  states: InferredStates
): { nodes: SolverNode[]; edges: HydraulicsEdgeInput[] } {
  const byId = new Map(components.map((c) => [c.id, c]));
  const valveStates = new Map(states.valves.map((v) => [v.component_id, v]));
  const pumpStates = new Map(states.pumps.map((p) => [p.component_id, p]));

  const processConns = connections.filter((c) => c.type !== "signal");
  const participantIds = new Set<string>();
  for (const c of processConns) {
    participantIds.add(c.fromId);
    participantIds.add(c.toId);
  }

  // ─── Nodes with boundary pressures ────────────────────────────────────────
  const nodes: SolverNode[] = [];
  for (const c of components) {
    if (!participantIds.has(c.id)) continue;
    const props = c.properties as Record<string, unknown>;
    let boundary: number | null | undefined = undefined;
    let kind = "internal";

    if (c.type === "atmospheric_tank" || c.type === "separator") {
      const level = ((props.level_pct as number) ?? 50) / 100;
      const height = (props.tank_height_m as number) ?? 5;
      const elev = (props.elev_m as number) ?? 0;
      boundary = RHO * G * (elev + level * height);
      kind = "source";
    } else if (c.type === "pressure_vessel") {
      boundary = ((props.pressure_pa as number) ?? 100000) + RHO * G * ((props.elev_m as number) ?? 0);
      kind = "source";
    } else if (c.type === "junction" && props.atmosphere) {
      boundary = 0;
      kind = "sink";
    } else if (c.type.endsWith("_pump") || c.type.endsWith("_compressor")) {
      kind = "pump";
    } else if (c.type === "junction") {
      kind = "junction";
    }

    nodes.push({
      id: c.id,
      tag: c.tag ?? c.id,
      kind,
      boundaryPressurePa: boundary,
      elevation_m: (props.elev_m as number) ?? 0,
      npshr_m: (props.npshr_m as number) ?? undefined,
    });
  }
  const nodeIds = new Set(nodes.map((n) => n.id));

  // ─── Edges ────────────────────────────────────────────────────────────────
  const edges: HydraulicsEdgeInput[] = [];
  for (const conn of processConns) {
    if (!nodeIds.has(conn.fromId) || !nodeIds.has(conn.toId)) continue;
    const from = byId.get(conn.fromId)!;
    const to = byId.get(conn.toId)!;

    const diameter = (conn.properties.diameter_m as number) ?? 0.2;
    const length = (conn.properties.length_m as number) ?? 20;
    const roughness = (conn.properties.roughness_m as number) ?? 4.5e-5;
    let minorK = (conn.properties.minor_k as number) ?? 0.2;

    // Pass-through resistance of the component the flow LEAVES
    const fromK = resistanceK(from);
    if (fromK !== null) minorK += fromK;
    const toK = resistanceK(to);
    if (toK !== null && fromK === null) minorK += toK * 0; // counted on its own outgoing edge

    // Valve state → open / scaled K
    let open = true;
    const vs = valveStates.get(from.id) ?? valveStates.get(to.id);
    if (vs) {
      const valveComp = valveStates.has(from.id) ? from : to;
      if (vs.state === "closed") {
        // safety valves closed at set pressure are still modeled as closed path
        open = false;
      } else if (vs.percentage < 100 && valveComp.type !== "check_valve") {
        const frac = Math.max(vs.percentage, 5) / 100;
        minorK += (fromK ?? 6) * (1 / (frac * frac) - 1);
      }
    }

    // Pumps: attach curve to the pump's outgoing (discharge) edge
    let pump: HydraulicsEdgeInput["pump"] = null;
    let checkValve = false;
    if (from.type.endsWith("_pump") || from.type.endsWith("_compressor")) {
      const ps = pumpStates.get(from.id);
      const curve = from.properties.curve as { H0_m: number; a: number } | undefined;
      if (curve) {
        pump = {
          H0_m: curve.H0_m,
          a: curve.a,
          running: ps?.status === "running",
          tag: from.tag ?? from.id,
        };
      }
    }
    if (to.type === "check_valve" || from.type === "check_valve") {
      checkValve = true;
    }

    edges.push({
      id: conn.id,
      from: conn.fromId,
      to: conn.toId,
      diameter_m: diameter,
      length_m: length,
      roughness_m: roughness,
      minor_k: minorK,
      pump,
      checkValve,
      open,
      tag: conn.lineSpec ?? conn.key,
    });
  }

  return { nodes, edges };
}
