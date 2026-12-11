/**
 * DEXPI 2.0.1 conformance utility — builds a Proteus export from synthetic
 * topology (or a stored drawing) and writes it to /tmp for XSD validation:
 *
 *   bun scripts/dexpi-check.ts [pidId]
 *
 * With a pidId it exports the stored rows; without one it uses the synthetic
 * topology below (parallel pumps, junction, inline measuring element,
 * controller bubble, signal links, duplicate tags, isolated items).
 */
import { buildDexpiXml, validateDexpi } from "../src/lib/pidiam/dexpi.ts";
import type { SeedComponent, SeedConnection } from "../src/lib/pidiam/seed-pid.ts";
import type { Point } from "../src/lib/pidiam/contracts.ts";

async function run(): Promise<void> {
  let components: SeedComponent[];
  let connections: SeedConnection[];
  const pidId = process.argv[2];

  if (pidId) {
    const { loadPid } = await import("../src/lib/pidiam/repo.ts");
    const pid = await loadPid(pidId);
    if (!pid) throw new Error(`drawing ${pidId} not found`);
    components = pid.components;
    connections = pid.connections;
    console.log(`exporting ${pidId}: ${components.length} components, ${connections.length} connections`);
  } else {
    const comp = (tag: string, type: string, x: number, y: number): SeedComponent => ({
      tag,
      type: type as SeedComponent["type"],
      position: { x, y },
      description: `test ${type}`,
      confidence: 0.9,
      isVerified: true,
    });
    const conn = (fromTag: string, toTag: string, type: string, a: Point, b: Point): SeedConnection => ({
      fromTag,
      toTag,
      type: type as SeedConnection["type"],
      lineSpec: null,
      path: [a, b],
    });
    components = [
      comp("TK-301", "atmospheric_tank", 200, 400),
      comp("HV-502", "gate_valve", 400, 400),
      comp("P-201A", "centrifugal_pump", 600, 300),
      comp("P-201B", "centrifugal_pump", 600, 500),
      comp("J-1", "junction", 760, 400),
      comp("FT-501", "flow_transmitter", 860, 400),
      comp("FV-501", "control_valve", 950, 400),
      comp("E-401", "heat_exchanger", 1120, 400),
      comp("FIC-501", "controller", 900, 250),
      comp("LI-301", "level_transmitter", 200, 250),
      comp("FIC-201", "controller", 420, 250),
      comp("XV-900", "ball_valve", 300, 600),
      comp("XV-900", "ball_valve", 350, 650), // duplicate tag
    ];
    connections = [
      conn("TK-301", "HV-502", "process_pipe", { x: 200, y: 400 }, { x: 400, y: 400 }),
      conn("HV-502", "P-201A", "process_pipe", { x: 400, y: 400 }, { x: 600, y: 300 }),
      conn("HV-502", "P-201B", "process_pipe", { x: 400, y: 400 }, { x: 600, y: 500 }),
      conn("P-201A", "J-1", "process_pipe", { x: 600, y: 300 }, { x: 760, y: 400 }),
      conn("P-201B", "J-1", "process_pipe", { x: 600, y: 500 }, { x: 760, y: 400 }),
      conn("J-1", "FT-501", "process_pipe", { x: 760, y: 400 }, { x: 860, y: 400 }),
      conn("FT-501", "FV-501", "process_pipe", { x: 860, y: 400 }, { x: 950, y: 400 }),
      conn("FV-501", "E-401", "process_pipe", { x: 950, y: 400 }, { x: 1120, y: 400 }),
      conn("FT-501", "FIC-501", "signal", { x: 860, y: 400 }, { x: 900, y: 250 }),
      conn("FIC-501", "FV-501", "signal", { x: 900, y: 250 }, { x: 950, y: 400 }),
      conn("LI-301", "FIC-201", "signal", { x: 200, y: 250 }, { x: 420, y: 250 }),
      conn("FIC-201", "P-201A", "electrical", { x: 420, y: 250 }, { x: 600, y: 300 }),
    ];
  }

  const xml = buildDexpiXml(
    { drawingNumber: "PID-CHECK", title: "DEXPI 2.0.1 check", unit: "100", area: "A", revision: "B" },
    components,
    connections,
  );
  await Bun.write("/tmp/dexpi-test.xml", xml);
  console.log("chars:", xml.length);
  const report = validateDexpi(components, connections);
  console.log("engineering valid:", report.valid, "violations:", report.violations.length);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
