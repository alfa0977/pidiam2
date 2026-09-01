/**
 * Topology graph extraction at three abstraction levels.
 *
 * full        — every component and every connection (process + signal).
 * process     — equipment, valves, pumps and junctions; instruments are
 *               collapsed and their signal edges dropped.
 * conceptual  — pumps, vessels and exchangers only; everything else is
 *               collapsed, process edges bridged forward along flow paths.
 *
 * Stats: node/edge counts, connected components (BFS), cyclomatic loops
 * (E − V + CC) and average degree. R12: contracts are law.
 */
import type { GraphData, GraphEdge, GraphNode, SymbolType } from "./types";
import type { SeedComponent, SeedConnection } from "./seed-pid";

const INSTRUMENTS: ReadonlySet<SymbolType> = new Set<SymbolType>([
  "level_transmitter",
  "flow_transmitter",
  "pressure_transmitter",
  "temperature_transmitter",
  "controller",
  "indicator",
  "actuator",
]);

const CONCEPTUAL: ReadonlySet<SymbolType> = new Set<SymbolType>([
  "centrifugal_pump",
  "positive_displacement_pump",
  "centrifugal_compressor",
  "reciprocating_compressor",
  "atmospheric_tank",
  "pressure_vessel",
  "reactor",
  "separator",
  "heat_exchanger",
  "air_cooler",
]);

function keptAt(type: SymbolType, level: GraphData["level"]): boolean {
  switch (level) {
    case "full":
      return true;
    case "process":
      return !INSTRUMENTS.has(type);
    case "conceptual":
      return CONCEPTUAL.has(type);
  }
}

/**
 * Forward-direction bridging: from each kept node, walk outgoing process
 * edges through collapsed intermediate nodes (fanning out at tees) until a
 * kept node is reached; emit a bridged edge. Directionality prevents
 * spurious cross-edges between parallel branches at collapsed junctions.
 */
function bridgeEdges(
  components: readonly SeedComponent[],
  connections: readonly SeedConnection[],
  kept: ReadonlySet<string>,
): GraphEdge[] {
  const typeByTag = new Map(components.map((c) => [c.tag, c.type]));
  const outEdges = new Map<string, SeedConnection[]>();
  for (const conn of connections) {
    if (conn.type !== "process_pipe") continue;
    const list = outEdges.get(conn.fromTag) ?? [];
    list.push(conn);
    outEdges.set(conn.fromTag, list);
  }

  const edges: GraphEdge[] = [];

  const walk = (from: string, conn: SeedConnection, seen: ReadonlySet<string>): void => {
    const target = conn.toTag;
    if (kept.has(target) && typeByTag.has(target)) {
      edges.push({
        id: `edge-${edges.length + 1}`,
        source: from,
        target,
        connectionType: conn.type,
        lineSpec: conn.lineSpec,
      });
      return;
    }
    if (seen.has(target)) return; // cycle guard
    const next = outEdges.get(target) ?? [];
    const nextSeen = new Set(seen);
    nextSeen.add(target);
    for (const n of next) walk(from, n, nextSeen);
    // dead end into a collapsed node: edge is dropped
  };

  for (const conn of connections) {
    if (conn.type !== "process_pipe") continue;
    if (!kept.has(conn.fromTag)) continue;
    walk(conn.fromTag, conn, new Set([conn.fromTag]));
  }
  return edges;
}

/**
 * Build the GraphData contract for a drawing at the requested level.
 * @param level "full" | "process" | "conceptual"
 */
export function graphData(
  components: readonly SeedComponent[],
  connections: readonly SeedConnection[],
  level: GraphData["level"],
): GraphData {
  const keptTags = new Set(
    components.filter((c) => keptAt(c.type, level)).map((c) => c.tag),
  );

  let edges: GraphEdge[];
  if (level === "full") {
    edges = connections.map((conn, i) => ({
      id: `edge-${i + 1}`,
      source: conn.fromTag,
      target: conn.toTag,
      connectionType: conn.type,
      lineSpec: conn.lineSpec,
    }));
  } else {
    edges = bridgeEdges(components, connections, keptTags);
  }

  const degree = new Map<string, number>();
  for (const e of edges) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }

  const nodes: GraphNode[] = components
    .filter((c) => keptTags.has(c.tag))
    .map((c) => ({
      id: c.tag,
      type: c.type,
      tag: c.tag,
      degree: degree.get(c.tag) ?? 0,
    }));

  // BFS over the undirected view of the final edge set
  const adjacency = new Map<string, string[]>();
  for (const e of edges) {
    adjacency.set(e.source, [...(adjacency.get(e.source) ?? []), e.target]);
    adjacency.set(e.target, [...(adjacency.get(e.target) ?? []), e.source]);
  }
  const visited = new Set<string>();
  let componentsCount = 0;
  for (const n of nodes) {
    if (visited.has(n.id)) continue;
    componentsCount += 1;
    const queue = [n.id];
    visited.add(n.id);
    while (queue.length > 0) {
      const cur = queue.shift() as string;
      for (const nb of adjacency.get(cur) ?? []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          queue.push(nb);
        }
      }
    }
  }

  const nodeCount = nodes.length;
  const edgeCount = edges.length;
  const loops = edgeCount - nodeCount + componentsCount;
  const avgDegree = nodeCount > 0 ? Number(((2 * edgeCount) / nodeCount).toFixed(2)) : 0;

  return {
    level,
    nodes,
    edges,
    stats: {
      node_count: nodeCount,
      edge_count: edgeCount,
      connected_components: componentsCount,
      loops,
      avg_degree: avgDegree,
    },
  };
}
