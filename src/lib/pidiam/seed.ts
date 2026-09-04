/**
 * Demo data seeding — creates the three synthetic drawings, runs them through
 * the pipeline, and stages scenarios + runs so every view has real data.
 */

import { db } from "@/lib/db";
import { generateSyntheticPid } from "./synthetic";
import { buildSchematicSvg } from "./schematic";
import { PATHS, saveSvgAsPng } from "./storage";
import { persistModel } from "./process";
import { approveDrawing } from "./services";
import type { ScenarioEvent } from "./contracts";

export interface SeedSummary {
  created: boolean;
  drawings: { id: string; drawingNumber: string; title: string; status: string }[];
  scenarios: { id: string; name: string }[];
}

export async function seedDemoData(): Promise<SeedSummary> {
  const existing = await db.pidDrawing.count();
  if (existing > 0) {
    const drawings = await db.pidDrawing.findMany({
      orderBy: { createdAt: "asc" },
      select: { id: true, drawingNumber: true, title: true, status: true },
    });
    const scenarios = await db.scenario.findMany({ select: { id: true, name: true } });
    return {
      created: false,
      drawings: drawings.map((d) => ({ ...d, title: d.title ?? "" })),
      scenarios,
    };
  }

  const summary: SeedSummary = { created: true, drawings: [], scenarios: [] };

  // ─── Drawing 1: crude-transfer — fully processed golden path ───────────────
  const m1 = generateSyntheticPid("crude-transfer", "demo-alpha");
  const d1 = await db.pidDrawing.create({
    data: {
      drawingNumber: `${m1.meta.drawingNumber}`,
      title: m1.meta.title,
      unit: m1.meta.unit,
      area: m1.meta.area,
      revision: m1.meta.revision,
      status: "processing",
      metadataJson: JSON.stringify({ pipeline: { stage: "complete", progress: 100 }, template: "crude-transfer" }),
    },
  });
  await saveSvgAsPng(buildSchematicSvg(m1), PATHS.original(d1.id));
  await saveSvgAsPng(buildSchematicSvg(m1), PATHS.processed(d1.id));
  await persistModel(d1.id, m1, false);
  await db.pidDrawing.update({
    where: { id: d1.id },
    data: {
      originalFilePath: PATHS.original(d1.id),
      processedFilePath: PATHS.processed(d1.id),
      status: "review",
    },
  });
  await approveDrawing(d1.id);
  summary.drawings.push({
    id: d1.id,
    drawingNumber: d1.drawingNumber,
    title: d1.title ?? "",
    status: "approved",
  });

  // ─── Drawing 2: cooling-water — awaiting review ────────────────────────────
  const m2 = generateSyntheticPid("cooling-water", "demo-bravo");
  const d2 = await db.pidDrawing.create({
    data: {
      drawingNumber: m2.meta.drawingNumber,
      title: m2.meta.title,
      unit: m2.meta.unit,
      area: m2.meta.area,
      revision: m2.meta.revision,
      status: "review",
      metadataJson: JSON.stringify({ pipeline: { stage: "complete", progress: 100 }, template: "cooling-water" }),
    },
  });
  await saveSvgAsPng(buildSchematicSvg(m2), PATHS.original(d2.id));
  await saveSvgAsPng(buildSchematicSvg(m2), PATHS.processed(d2.id));
  await persistModel(d2.id, m2, false);
  await db.pidDrawing.update({
    where: { id: d2.id },
    data: {
      originalFilePath: PATHS.original(d2.id),
      processedFilePath: PATHS.processed(d2.id),
    },
  });
  summary.drawings.push({
    id: d2.id,
    drawingNumber: d2.drawingNumber,
    title: d2.title ?? "",
    status: "review",
  });

  // ─── Drawing 3: instrument-air — freshly uploaded ──────────────────────────
  const m3 = generateSyntheticPid("instrument-air", "demo-charlie");
  const d3 = await db.pidDrawing.create({
    data: {
      drawingNumber: m3.meta.drawingNumber,
      title: m3.meta.title,
      unit: m3.meta.unit,
      area: m3.meta.area,
      revision: m3.meta.revision,
      status: "uploaded",
      metadataJson: JSON.stringify({ pipeline: { stage: "queued", progress: 0 }, template: "instrument-air" }),
    },
  });
  summary.drawings.push({
    id: d3.id,
    drawingNumber: d3.drawingNumber,
    title: d3.title ?? "",
    status: "uploaded",
  });

  // ─── Component id helpers for scenarios ────────────────────────────────────
  const comp1 = (tag: string) => m1.components.find((c) => c.tag === tag)?.id ?? "";
  const comp2 = (tag: string) => m2.components.find((c) => c.tag === tag)?.id ?? "";

  // ─── Scenarios ─────────────────────────────────────────────────────────────
  const scenario1Events: ScenarioEvent[] = [
    { id: "s1-ev1", type: "Info", at: 2, title: "Shift handover",
      message: "You are the panel operator for Unit 100. P-101A is running, P-101B is on auto-standby. Watch the discharge header." },
    { id: "s1-ev2", type: "PumpAction", at: 6, title: "P-101A trips", severity: "critical",
      componentId: comp1("P-101A"), componentTag: "P-101A", target: { status: "stopped" },
      message: "Motor overload trip on P-101A — flow is being lost." },
    { id: "s1-ev3", type: "Alarm", at: 6.5, title: "LOW DISCHARGE PRESSURE — PD-201", severity: "critical",
      message: "Discharge pressure fell below 2.0 barg. Acknowledge the alarm, then bring the standby pump on line." },
    { id: "s1-ev4", type: "Info", at: 12, title: "Procedure — start the standby",
      message: "Confirm suction valve V-101B is open, then click pump P-101B on the diagram to start it." },
    { id: "s1-ev5", type: "Quiz", at: 18, title: "Check valve behavior",
      quiz: {
        question: "With P-101A stopped, what prevents back-flow spinning it in reverse?",
        options: [
          "Gate valve V-102A closes automatically",
          "Check valve CV-101A blocks reverse flow",
          "The pump impeller acts as a barrier",
          "Nothing — reverse flow will occur",
        ],
        correctIndex: 1,
        explanation: "Check valves (CV-101A) are installed on each discharge precisely to prevent reverse rotation and back-flow when a parallel pump stops.",
      } },
    { id: "s1-ev6", type: "PumpAction", at: 26, title: "Auto-start fallback: P-101B", severity: "info",
      componentId: comp1("P-101B"), componentTag: "P-101B", target: { status: "running" },
      message: "If the operator has not acted, auto-standby logic starts P-101B after 20 s." },
    { id: "s1-ev7", type: "Info", at: 30, title: "Flow restored",
      message: "Header flow is recovering. Monitor FT-201 until it reaches setpoint." },
    { id: "s1-ev8", type: "Quiz", at: 36, title: "NPSH awareness",
      quiz: {
        question: "Why must T-101 level be watched closely after a pump swap?",
        options: [
          "To keep NPSH above the pump requirement and avoid cavitation",
          "To reduce discharge pressure",
          "It only affects pump efficiency",
          "Level has no effect on the pump",
        ],
        correctIndex: 0,
        explanation: "Suction level sets NPSHa. If it falls too low the standby pump can cavitate — NPSHa must stay above NPSHr with margin.",
      } },
  ];

  const scenario2Events: ScenarioEvent[] = [
    { id: "s2-ev1", type: "Info", at: 2, title: "Situation",
      message: "Product tank T-201 level is climbing — the loading bay has reduced offtake." },
    { id: "s2-ev2", type: "Alarm", at: 5, title: "HIGH LEVEL — LAH-201 on T-201 (92%)", severity: "warning",
      message: "Tank T-201 approaching high level trip. Acknowledge and act." },
    { id: "s2-ev3", type: "Info", at: 9, title: "Procedure",
      message: "Open the product export valve V-302 fully — click it on the diagram." },
    { id: "s2-ev4", type: "Quiz", at: 16, title: "Confirm the trend",
      quiz: {
        question: "Which instrument confirms whether T-201 level is still rising?",
        options: ["LT-201 level transmitter", "FT-201 flow transmitter", "PT-301 pressure transmitter", "TIC-401 controller"],
        correctIndex: 0,
        explanation: "LT-201 is the level transmitter on T-201 — the level trend in the States panel is driven by it.",
      } },
    { id: "s2-ev5", type: "ValveAction", at: 24, title: "Export opened", severity: "info",
      componentId: comp1("V-302"), componentTag: "V-302", target: { percentage: 100 },
      message: "V-302 now fully open — offtake matches inflow and the level stabilizes." },
    { id: "s2-ev6", type: "Info", at: 30, title: "Stable",
      message: "Level stabilized at 88%. Continue monitoring for 10 minutes." },
  ];

  const scenario3Events: ScenarioEvent[] = [
    { id: "s3-ev1", type: "Info", at: 2, title: "Situation",
      message: "Return cooling water temperature is drifting up on the Unit 300 circuit." },
    { id: "s3-ev2", type: "Alarm", at: 6, title: "TT-401 HIGH — return 34.2 °C", severity: "critical",
      message: "Cooling capacity is down. One of the parallel cooler branches is likely throttled." },
    { id: "s3-ev3", type: "Quiz", at: 12, title: "Diagnose the branch",
      quiz: {
        question: "Both E-301 and E-302 are in parallel. What is the fastest way to spot the throttled branch?",
        options: [
          "Compare branch flows — the throttled branch carries less flow",
          "Compare pump speeds",
          "Check basin level",
          "Measure ambient temperature",
        ],
        correctIndex: 0,
        explanation: "In a parallel circuit the branches share the same head; a throttled valve (higher K) shows up as a visibly lower branch flow in the Flow view.",
      } },
    { id: "s3-ev4", type: "ValveAction", at: 20, title: "Open the throttled branch", severity: "info",
      componentId: comp2("V-302B"), componentTag: "V-302B", target: { percentage: 100 },
      message: "V-302B was found at 50% — now opened fully to rebalance the branches." },
    { id: "s3-ev5", type: "Info", at: 26, title: "Rebalanced",
      message: "Branch flows equalize and return temperature starts falling toward setpoint." },
    { id: "s3-ev6", type: "Quiz", at: 32, title: "Sustain the fix",
      quiz: {
        question: "Which control loop should keep return temperature at setpoint long-term?",
        options: ["TIC-401 on return temperature", "FIC-301 flow controller", "LT-301 basin level", "PSV-302 relief"],
        correctIndex: 0,
        explanation: "TIC-401 measures return temperature (TT-401) and cascades to flow setpoint to hold temperature.",
      } },
  ];

  const s1 = await db.scenario.create({
    data: {
      name: "Pump Trip Response — Crude Transfer",
      description: "P-101A trips at full load. Acknowledge the alarm, start the standby train, and restore header flow.",
      pidId: d1.id,
      difficultyLevel: "intermediate",
      initialStatesJson: "{}",
      eventsJson: JSON.stringify(scenario1Events),
      learningObjectivesJson: JSON.stringify([
        "Recognize pump trip alarms and respond within SLA",
        "Execute standby pump start-up sequence",
        "Understand check-valve protection on parallel pumps",
        "Appreciate NPSH margins after a pump swap",
      ]),
      createdBy: "seed",
    },
  });
  const s2 = await db.scenario.create({
    data: {
      name: "Tank High Level — Drain Response",
      description: "T-201 approaches high-level trip. Open the export path and verify the level trend.",
      pidId: d1.id,
      difficultyLevel: "beginner",
      initialStatesJson: JSON.stringify({ [comp1("T-201")]: { level_pct: 88 } }),
      eventsJson: JSON.stringify(scenario2Events),
      learningObjectivesJson: JSON.stringify([
        "Respond to high-level alarms",
        "Route flow to the loading bay",
        "Verify level trend from LT-201",
      ]),
      createdBy: "seed",
    },
  });
  const s3 = await db.scenario.create({
    data: {
      name: "Cooling Capacity Loss — Branch Diagnosis",
      description: "Return temperature high on the Unit 300 circuit. Diagnose the throttled parallel branch and rebalance.",
      pidId: d2.id,
      difficultyLevel: "advanced",
      initialStatesJson: JSON.stringify({ [comp2("V-302B")]: { percentage: 50 } }),
      eventsJson: JSON.stringify(scenario3Events),
      learningObjectivesJson: JSON.stringify([
        "Diagnose parallel-branch imbalance from flow data",
        "Rebalance cooling branches",
        "Understand TIC-401 cascade control",
      ]),
      createdBy: "seed",
    },
  });
  summary.scenarios = [
    { id: s1.id, name: s1.name },
    { id: s2.id, name: s2.name },
    { id: s3.id, name: s3.name },
  ];

  // ─── Historical runs (analytics) ───────────────────────────────────────────
  const now = Date.now();
  const day = 86400000;
  const runSeeds: { scenarioId: string; userId: string; score: number; daysAgo: number; durMin: number }[] = [
    { scenarioId: s1.id, userId: "trainee-1", score: 92, daysAgo: 13, durMin: 4.2 },
    { scenarioId: s1.id, userId: "trainee-2", score: 68, daysAgo: 9, durMin: 6.8 },
    { scenarioId: s1.id, userId: "trainee-1", score: 85, daysAgo: 5, durMin: 3.9 },
    { scenarioId: s2.id, userId: "trainee-3", score: 96, daysAgo: 7, durMin: 3.1 },
    { scenarioId: s3.id, userId: "trainee-2", score: 74, daysAgo: 4, durMin: 7.4 },
    { scenarioId: s3.id, userId: "trainee-1", score: 88, daysAgo: 1, durMin: 5.6 },
  ];
  for (const rs of runSeeds) {
    const started = new Date(now - rs.daysAgo * day);
    await db.scenarioRun.create({
      data: {
        scenarioId: rs.scenarioId,
        userId: rs.userId,
        startedAt: started,
        completedAt: new Date(started.getTime() + rs.durMin * 60000),
        score: rs.score,
        userActionsJson: "[]",
        resultsJson: JSON.stringify({
          breakdown: {
            quizzes: { earned: rs.score > 80 ? 2 : 1, possible: 2, detail: [] },
            alarms: { earned: rs.score > 75 ? 1 : 0.5, possible: 1, detail: [] },
            finalStates: { earned: rs.score > 85 ? 1 : 0, possible: 1, detail: [] },
          },
          durationMin: rs.durMin,
        }),
      },
    });
  }

  // demo users
  const userSeeds = [
    { username: "trainee-1", email: "trainee1@pidiam.local", fullName: "A. Trainee", role: "trainee" },
    { username: "trainee-2", email: "trainee2@pidiam.local", fullName: "B. Trainee", role: "trainee" },
    { username: "engineer-1", email: "eng1@pidiam.local", fullName: "C. Engineer", role: "engineer" },
  ];
  for (const u of userSeeds) {
    await db.user.upsert({ where: { username: u.username }, update: {}, create: u });
  }

  await db.auditLog.create({
    data: {
      action: "seed_demo_data",
      entityType: "system",
      entityId: "seed",
      newValuesJson: JSON.stringify({ drawings: 3, scenarios: 3, runs: runSeeds.length }),
    },
  });

  return summary;
}
