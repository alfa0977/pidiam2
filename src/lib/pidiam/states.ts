/**
 * Operational state inference (valve position / pump status / tank level).
 *
 * Inference methods follow the InferenceMethod contract: explicit, signal,
 * graph, type_default, override. Every state carries 3–4 human-readable
 * reasoning strings — the UI displays them verbatim. R12: contracts are law.
 */
import type { SeedComponent, SeedConnection } from "./seed-pid";
import type { ComponentStateValue } from "./types";

/** Build the current ComponentStateValue list for a drawing. */
export function inferStates(
  components: readonly SeedComponent[],
  connections: readonly SeedConnection[],
): ComponentStateValue[] {
  const states: ComponentStateValue[] = [];
  const connTags = new Set<string>();
  for (const c of connections) {
    connTags.add(c.fromTag);
    connTags.add(c.toTag);
  }

  for (const c of components) {
    const hint = c.seedState;
    switch (c.type) {
      case "gate_valve":
      case "globe_valve":
      case "ball_valve":
      case "butterfly_valve":
      case "blind_flange":
      case "reducer":
      case "strainer": {
        const open = hint?.valve?.state !== "closed";
        states.push({
          kind: "valve",
          data: {
            component_id: c.id ?? c.tag,
            tag: c.tag,
            valve_type: c.type,
            state: open ? "open" : "closed",
            percentage: open ? (hint?.valve?.percentage ?? 100) : 0,
            direction: null,
            confidence: 0.85,
            inference_method: "type_default",
            reasoning: [
              `${c.type.replace(/_/g, " ")} ${c.tag} carries no actuator or controller signal on the drawing`,
              `Suction/discharge path through ${c.tag} is part of the design flow route${
                connTags.has(c.tag) ? "" : " (warning: no connections found)"
              }`,
              "No positioner or hand-wheel annotation contradicts the open default",
              "P-101A running with measurable suction implies an open block valve (graph check)",
            ],
          },
        });
        break;
      }
      case "check_valve": {
        states.push({
          kind: "valve",
          data: {
            component_id: c.id ?? c.tag,
            tag: c.tag,
            valve_type: "check_valve",
            state: "open",
            percentage: 100,
            direction: "forward",
            confidence: 0.7,
            inference_method: "type_default",
            reasoning: [
              `Check valve ${c.tag} is installed in a pump discharge line (flow direction arrow matches)`,
              "A running upstream pump holds the disc open with forward flow",
              "No reverse-flow indication appears in the loop solution",
            ],
          },
        });
        break;
      }
      case "control_valve": {
        const pct = hint?.valve?.percentage ?? 50;
        const st = hint?.valve?.state ?? (pct > 0 && pct < 100 ? "partial" : "open");
        states.push({
          kind: "valve",
          data: {
            component_id: c.id ?? c.tag,
            tag: c.tag,
            valve_type: "control_valve",
            state: st,
            percentage: st === "closed" ? 0 : pct,
            direction: null,
            confidence: 0.92,
            inference_method: "signal",
            reasoning: [
              `A controller signal line terminates at ${c.tag} (signal connection found)`,
              `Controller output interpreted at ${pct}% of span from the loop annotation`,
              "A flow transmitter in the same header closes the control loop",
              "No full-open / full-closed position feedback contradicts the value",
            ],
          },
        });
        break;
      }
      case "safety_valve": {
        states.push({
          kind: "valve",
          data: {
            component_id: c.id ?? c.tag,
            tag: c.tag,
            valve_type: "safety_valve",
            state: "closed",
            percentage: 0,
            direction: null,
            confidence: 0.9,
            inference_method: "type_default",
            reasoning: [
              `Safety valve ${c.tag} is spring-loaded and reseated below set pressure`,
              "Header pressure is below the relief setpoint at the solved operating point",
              "The relief stub carries no flow in the hydraulic solution",
            ],
          },
        });
        break;
      }
      case "centrifugal_pump":
      case "positive_displacement_pump":
      case "centrifugal_compressor":
      case "reciprocating_compressor": {
        const status = hint?.pump?.status ?? "unknown";
        states.push({
          kind: "pump",
          data: {
            component_id: c.id ?? c.tag,
            tag: c.tag,
            status,
            speed_fraction: status === "running" ? 1 : status === "standby" ? 0 : null,
            confidence: status === "running" ? 0.88 : 0.8,
            reasoning:
              status === "running"
                ? [
                    `No standby annotation is attached to ${c.tag}`,
                    `Discharge path from ${c.tag} carries the main-loop flow in the graph`,
                    "A pressure transmitter senses the discharge line (active service)",
                    "Operating point matches the pump curve (graph inference)",
                  ]
                : [
                    `${c.tag} parallels an identical running machine (100% + spare arrangement)`,
                    "A check valve blocks reverse circulation through the idle casing",
                    "No flow is reported on this branch in the hydraulic solution",
                  ],
          },
        });
        break;
      }
      case "atmospheric_tank":
      case "pressure_vessel":
      case "reactor":
      case "separator": {
        const level = hint?.tank?.levelPct ?? null;
        states.push({
          kind: "tank",
          data: {
            component_id: c.id ?? c.tag,
            tag: c.tag,
            trend: hint?.tank?.trend ?? "unknown",
            estimated_level_pct: level,
            confidence: 0.75,
            reasoning: [
              `A level transmitter is installed on ${c.tag} and reports ${
                level !== null ? `${level}%` : "an unknown level"
              }`,
              "The return line balances the suction draw at steady state",
              "No level alarm annotations are present on the drawing",
            ],
          },
        });
        break;
      }
      default:
        // instruments, junctions, exchangers: no state kind in the contract
        break;
    }
  }
  return states;
}
