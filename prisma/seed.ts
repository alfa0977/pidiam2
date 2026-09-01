/**
 * PIDIAM database seed — `bun run db:seed`.
 *
 * Idempotent: wipes all rows, then seeds three drawings
 * (CW-LOOP-201 approved with the full pipeline, CW-LOOP-202 in review,
 * AIR-DRY-301 uploaded-only), two scenarios on #1 and four runs.
 * Uses stable ids so curl verification is reproducible.
 */
import { db } from "../src/lib/db";
import { SEED_PID, SEED_SCENARIOS, SEED_PID_IDS } from "../src/lib/pidiam/seed-pid";
import {
  buildSeedSvg,
  buildPlaceholderSvg,
} from "../src/lib/pidiam/seed-svg";
import { buildDetectionResult } from "../src/lib/pidiam/detection";
import { buildDexpiXml, validateDexpi } from "../src/lib/pidiam/dexpi";
import { inferStates } from "../src/lib/pidiam/states";
import { solveFlow } from "../src/lib/pidiam/hydraulics";
import { saveOriginal, savePidFile } from "../src/lib/pidiam/storage";

const DAY_MS = 24 * 60 * 60 * 1000;
const now = Date.now();
const daysAgo = (d: number): Date => new Date(now - d * DAY_MS);

async function wipe(): Promise<void> {
  await db.auditLog.deleteMany();
  await db.scenarioRun.deleteMany();
  await db.scenario.deleteMany();
  await db.flowResult.deleteMany();
  await db.componentState.deleteMany();
  await db.pidConnection.deleteMany();
  await db.dexpiModel.deleteMany();
  await db.pidComponent.deleteMany();
  await db.pidDrawing.deleteMany();
}

interface CreateComponentsArgs {
  pidId: string;
  idPrefix: string;
  /** component-level overrides (confidence / verification) */
  overrides?: Record<string, { confidence?: number; isVerified?: boolean }>;
  /** default verification when no per-tag override given */
  defaultVerified: boolean;
}

/** Persist fixture components + connections for one drawing. */
async function persistTopology({
  pidId,
  idPrefix,
  overrides,
  defaultVerified,
}: CreateComponentsArgs): Promise<{ components: number; connections: number }> {
  const detection = buildDetectionResult(SEED_PID);
  const compIdByTag = new Map<string, string>();

  for (const [i, c] of SEED_PID.components.entries()) {
    const id = `${idPrefix}-c${i + 1}`;
    compIdByTag.set(c.tag, id);
    const ov = overrides?.[c.tag];
    const symbol = detection.symbols[i];
    const props = {
      position: c.position,
      connection_points: symbol.connection_points,
      seedState: c.seedState ?? {},
    };
    await db.pidComponent.create({
      data: {
        id,
        pidId,
        componentType: c.type,
        dexpiClass: null,
        tagNumber: c.tag,
        description: c.description,
        bboxX1: Math.round(symbol.bbox.x1),
        bboxY1: Math.round(symbol.bbox.y1),
        bboxX2: Math.round(symbol.bbox.x2),
        bboxY2: Math.round(symbol.bbox.y2),
        positionX: c.position.x,
        positionY: c.position.y,
        properties: JSON.stringify(props),
        confidenceScore: ov?.confidence ?? c.confidence,
        isVerified: ov?.isVerified ?? defaultVerified,
      },
    });
  }

  for (const [i, conn] of SEED_PID.connections.entries()) {
    await db.pidConnection.create({
      data: {
        id: `${idPrefix}-k${i + 1}`,
        pidId,
        fromComponentId: compIdByTag.get(conn.fromTag) as string,
        toComponentId: compIdByTag.get(conn.toTag) as string,
        connectionType: conn.type,
        lineSpec: conn.lineSpec,
        pathData: JSON.stringify(conn.path),
        properties: "{}",
      },
    });
  }
  return {
    components: SEED_PID.components.length,
    connections: SEED_PID.connections.length,
  };
}

async function main(): Promise<void> {
  console.log("· wiping existing rows…");
  await wipe();

  const detection = buildDetectionResult(SEED_PID);

  // ── P&ID #1 — CW-LOOP-201, approved, full pipeline ─────────────
  const pid1 = SEED_PID_IDS.approved;
  const svg1 = buildSeedSvg(
    SEED_PID.components,
    SEED_PID.connections,
    SEED_PID.drawingNumber,
    SEED_PID.title,
    SEED_PID.revision,
  );
  const originalPath1 = await saveOriginal(pid1, "svg", svg1);

  await db.pidDrawing.create({
    data: {
      id: pid1,
      drawingNumber: SEED_PID.drawingNumber,
      title: SEED_PID.title,
      unit: SEED_PID.unit,
      area: SEED_PID.area,
      revision: SEED_PID.revision,
      status: "approved",
      originalFilePath: originalPath1,
      qualityScore: 0.91,
      metadata: JSON.stringify({
        canvas: SEED_PID.canvas,
        detection: {
          texts: detection.texts,
          processing_time_ms: detection.processing_time_ms,
          model_version: detection.model_version,
        },
      }),
      createdAt: daysAgo(6),
      updatedAt: daysAgo(5),
    },
  });

  const topology1 = await persistTopology({
    pidId: pid1,
    idPrefix: "p1",
    defaultVerified: true,
  });

  // DEXPI export + validation
  const domainComponents = SEED_PID.components.map((c) => ({
    ...c,
    id: undefined,
  }));
  const dexpiXml = buildDexpiXml(
    {
      drawingNumber: SEED_PID.drawingNumber,
      title: SEED_PID.title,
      unit: SEED_PID.unit,
      area: SEED_PID.area,
      revision: SEED_PID.revision,
    },
    domainComponents,
    SEED_PID.connections,
  );
  const dexpiPath = await savePidFile(pid1, "dexpi.xml", dexpiXml);
  const report = validateDexpi(domainComponents, SEED_PID.connections);
  await db.dexpiModel.create({
    data: {
      pidId: pid1,
      dexpiXmlPath: dexpiPath,
      dexpiVersion: "1.3",
      validationStatus: report.valid ? "valid" : "invalid",
      validationErrors: JSON.stringify(report.violations),
    },
  });

  // Component states
  const states = inferStates(domainComponents, SEED_PID.connections);
  for (const state of states) {
    const component = SEED_PID.components.find((c) => c.tag === state.data.tag);
    const componentId = `p1-c${SEED_PID.components.indexOf(component as (typeof SEED_PID.components)[number]) + 1}`;
    const inferenceMethod =
      state.kind === "valve"
        ? state.data.inference_method
        : state.kind === "pump"
          ? "graph"
          : "signal";
    await db.componentState.create({
      data: {
        componentId,
        stateType:
          state.kind === "valve"
            ? "valve_position"
            : state.kind === "pump"
              ? "pump_status"
              : "tank_level",
        stateValue: JSON.stringify(state.data),
        confidenceScore: state.data.confidence,
        inferenceMethod,
        reasoning: JSON.stringify(state.data.reasoning),
        validFrom: daysAgo(5),
      },
    });
  }

  // Hydraulic solve
  const solution = solveFlow(domainComponents, SEED_PID.connections);
  await db.flowResult.create({
    data: {
      pidId: pid1,
      solverVersion: "hardy-cross-1.0",
      convergenceAchieved: solution.converged,
      iterations: solution.iterations,
      results: JSON.stringify(solution),
      assumptions: JSON.stringify({
        fluid: "water @ 25°C",
        rho: 1000,
        mu: 0.001,
        epsilon: 4.5e-5,
        boundary: "T-201 atmospheric 101325 Pa",
      }),
      calculationTimestamp: daysAgo(5),
    },
  });

  await db.auditLog.createMany({
    data: [
      {
        action: "create",
        entityType: "PidDrawing",
        entityId: pid1,
        newValues: JSON.stringify({ drawingNumber: "CW-LOOP-201", status: "approved" }),
        timestamp: daysAgo(6),
      },
      {
        action: "process",
        entityType: "PidDrawing",
        entityId: pid1,
        newValues: JSON.stringify({
          status: "review → approved",
          qualityScore: 0.91,
          components: topology1.components,
          connections: topology1.connections,
        }),
        timestamp: daysAgo(5),
      },
    ],
  });

  // ── P&ID #2 — CW-LOOP-202, in review (detection review) ────────
  const pid2 = SEED_PID_IDS.review;
  const svg2 = buildSeedSvg(
    SEED_PID.components,
    SEED_PID.connections,
    "CW-LOOP-202",
    SEED_PID.title,
    SEED_PID.revision,
  );
  const originalPath2 = await saveOriginal(pid2, "svg", svg2);
  await db.pidDrawing.create({
    data: {
      id: pid2,
      drawingNumber: "CW-LOOP-202",
      title: SEED_PID.title,
      unit: SEED_PID.unit,
      area: SEED_PID.area,
      revision: "B",
      status: "review",
      originalFilePath: originalPath2,
      qualityScore: 0.66,
      metadata: JSON.stringify({
        canvas: SEED_PID.canvas,
        detection: {
          texts: detection.texts,
          processing_time_ms: detection.processing_time_ms,
          model_version: detection.model_version,
        },
      }),
      createdAt: daysAgo(2),
      updatedAt: daysAgo(1),
    },
  });
  const topology2 = await persistTopology({
    pidId: pid2,
    idPrefix: "p2",
    defaultVerified: false,
    overrides: {
      "FT-103": { confidence: 0.74, isVerified: false },
      "SV-301": { confidence: 0.68, isVerified: false },
    },
  });
  await db.auditLog.create({
    data: {
      action: "create",
      entityType: "PidDrawing",
      entityId: pid2,
      newValues: JSON.stringify({ drawingNumber: "CW-LOOP-202", status: "review" }),
      timestamp: daysAgo(2),
    },
  });

  // ── P&ID #3 — AIR-DRY-301, uploaded only ────────────────────────
  const pid3 = SEED_PID_IDS.uploaded;
  const svg3 = buildPlaceholderSvg("AIR-DRY-301", "Instrument Air Dryer Skid");
  const originalPath3 = await saveOriginal(pid3, "svg", svg3);
  await db.pidDrawing.create({
    data: {
      id: pid3,
      drawingNumber: "AIR-DRY-301",
      title: "Instrument Air Dryer Skid",
      unit: "UNIT-300",
      area: "B",
      revision: "A",
      status: "uploaded",
      originalFilePath: originalPath3,
      qualityScore: null,
      metadata: "{}",
      createdAt: daysAgo(1),
    },
  });
  await db.auditLog.create({
    data: {
      action: "create",
      entityType: "PidDrawing",
      entityId: pid3,
      newValues: JSON.stringify({ drawingNumber: "AIR-DRY-301", status: "uploaded" }),
      timestamp: daysAgo(1),
    },
  });

  // ── Scenarios + runs ────────────────────────────────────────────
  for (const scenario of SEED_SCENARIOS) {
    await db.scenario.create({
      data: {
        id: scenario.id,
        name: scenario.name,
        description: scenario.description,
        pidId: scenario.pidId ?? pid1,
        difficultyLevel: scenario.difficultyLevel,
        initialStates: JSON.stringify(scenario.initialStates),
        events: JSON.stringify(scenario.events),
        learningObjectives: JSON.stringify(scenario.learningObjectives),
        quizzes: JSON.stringify(scenario.quizzes),
        createdAt: daysAgo(7),
        updatedAt: daysAgo(4),
      },
    });
    await db.auditLog.create({
      data: {
        action: "create",
        entityType: "Scenario",
        entityId: scenario.id,
        newValues: JSON.stringify({ name: scenario.name, pidId: scenario.pidId ?? pid1 }),
        timestamp: daysAgo(7),
      },
    });
  }

  const runSeeds: {
    id: string;
    scenarioId: string;
    traineeName: string;
    score: number;
    days: number;
    results: Record<string, unknown>;
    actions: { t: number; type: string; detail: string }[];
  }[] = [
    {
      id: "run-0001",
      scenarioId: "scn-cw-drill",
      traineeName: "M. Chen",
      score: 92,
      days: 1,
      results: { quizScore: 100, alarmAckScore: 80, passed: true },
      actions: [
        { t: 8, type: "ack", detail: "LT-202 low-level alarm acknowledged" },
        { t: 10, type: "quiz", detail: "q-drill-1 answered correctly" },
        { t: 17, type: "ack", detail: "FT-103 low-flow alarm acknowledged" },
        { t: 22, type: "quiz", detail: "q-drill-2 answered correctly" },
      ],
    },
    {
      id: "run-0002",
      scenarioId: "scn-cw-drill",
      traineeName: "R. Silva",
      score: 75,
      days: 3,
      results: { quizScore: 75, alarmAckScore: 75, passed: true },
      actions: [
        { t: 11, type: "ack", detail: "LT-202 low-level alarm acknowledged (late)" },
        { t: 10, type: "quiz", detail: "q-drill-1 answered correctly" },
        { t: 22, type: "quiz", detail: "q-drill-2 answered incorrectly" },
      ],
    },
    {
      id: "run-0003",
      scenarioId: "scn-suction-fault",
      traineeName: "T. Varga",
      score: 45,
      days: 2,
      results: { quizScore: 25, alarmAckScore: 75, passed: false },
      actions: [
        { t: 5, type: "ack", detail: "PT-104 low pressure alarm acknowledged" },
        { t: 14, type: "quiz", detail: "q-suction-1 answered incorrectly" },
        { t: 16, type: "valve", detail: "HV-101 reopened (late)" },
      ],
    },
    {
      id: "run-0004",
      scenarioId: "scn-cw-drill",
      traineeName: "J. Okafor",
      score: 88,
      days: 5,
      results: { quizScore: 100, alarmAckScore: 70, passed: true },
      actions: [
        { t: 8, type: "ack", detail: "LT-202 low-level alarm acknowledged" },
        { t: 10, type: "quiz", detail: "q-drill-1 answered correctly" },
        { t: 19, type: "ack", detail: "FT-103 low-flow alarm acknowledged (late)" },
        { t: 22, type: "quiz", detail: "q-drill-2 answered correctly" },
      ],
    },
  ];

  for (const run of runSeeds) {
    const completedAt = daysAgo(run.days);
    const startedAt = new Date(completedAt.getTime() - 25 * 60 * 1000);
    await db.scenarioRun.create({
      data: {
        id: run.id,
        scenarioId: run.scenarioId,
        traineeName: run.traineeName,
        startedAt,
        completedAt,
        score: run.score,
        userActions: JSON.stringify(run.actions),
        results: JSON.stringify(run.results),
      },
    });
  }

  // ── summary ─────────────────────────────────────────────────────
  const [pids, comps, conns, dexpi, stateRows, flows, scenarios, runs, audits] =
    await Promise.all([
      db.pidDrawing.count(),
      db.pidComponent.count(),
      db.pidConnection.count(),
      db.dexpiModel.count(),
      db.componentState.count(),
      db.flowResult.count(),
      db.scenario.count(),
      db.scenarioRun.count(),
      db.auditLog.count(),
    ]);
  console.log("✔ seed complete:");
  console.log(`  drawings=${pids} (approved=${pid1})`);
  console.log(
    `  components=${comps} connections=${conns} dexpi=${dexpi} states=${stateRows} flows=${flows}`,
  );
  console.log(`  scenarios=${scenarios} runs=${runs} audits=${audits}`);
  console.log(`  flow: converged=${solution.converged} Q=${solution.total_flow_m3s} m³/s`);
}

main()
  .catch((err: unknown) => {
    console.error("seed failed:", err);
    process.exitCode = 1;
  })
  .finally(() => {
    void db.$disconnect();
  });
