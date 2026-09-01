# TASK 2-a — PIDIAM Backend Rebuild (Agent Spec)

You are Task Agent **2-a** (backend) rebuilding PIDIAM after a sandbox reset. WRITE-CODE task. First read `/home/z/my-project/worklog.md` (Task 1 bootstrap done).

## Context

PIDIAM = P&ID Digitalization & Animated Learning Platform. Next.js 16.3.4 App Router + React 19 + TS strict + Prisma 6 (SQLite `db/custom.db`) already bootstrapped at `/home/z/my-project`:

- `src/lib/pidiam/types.ts` — **FROZEN shared contracts** (read first, NEVER modify; field names are law)
- `src/lib/db.ts` — Prisma singleton (`import { db } from '@/lib/db'`)
- `prisma/schema.prisma` — 9 models already pushed (PidDrawing, PidComponent, PidConnection, DexpiModel, ComponentState, FlowResult, Scenario, ScenarioRun, AuditLog; JSON as String columns)
- `/api/v1/health` works; dev server ALREADY RUNNING on :3000. **DO NOT start/kill dev servers. NO `bun run build`. NO git commits. NO test files. NO new npm packages.**

Parallel agent (2-b) builds frontend at `src/app/page.tsx` + `src/components/`. **You MUST NOT touch `src/app/page.tsx`, `src/app/layout.tsx`, `src/components/**`, `src/hooks/**`.** You own: `src/lib/pidiam/**` (except types.ts), `prisma/seed.ts`, `src/app/api/**`.

## Files to create

### 1. `src/lib/pidiam/seed-pid.ts`
Canonical fixture P&ID **"CW-LOOP-201 — Cooling Water Recirculation"**, coordinate space 1200×800. Export `SEED_PID` + `SEED_SCENARIOS` with EXACTLY this topology (pos = center):

Components: T-201 atmospheric_tank (150,400) level 62%; LT-202 level_transmitter (150,230); HV-101 gate_valve (330,300) OPEN; P-101A centrifugal_pump (450,300) RUNNING; P-101B centrifugal_pump (450,480) STANDBY; PT-104 pressure_transmitter (520,210); CV-102 check_valve (570,300); CV-103 check_valve (570,480); J-1 junction (640,380); FT-103 flow_transmitter (680,300); FIC-201 controller (720,210); FV-201 control_valve (720,380) 75% open; SV-301 safety_valve (845,290); E-301 heat_exchanger (940,380).

Process connections (process_pipe with polyline paths): T-201→HV-101, HV-101→P-101A, HV-101→P-101B, P-101A→CV-102, P-101B→CV-103, CV-102→J-1, CV-103→J-1, J-1→FV-201, FV-201→E-301, E-301→T-201 (return path (940,470)→(940,640)→(90,640)→(90,400)). Signal connections (type "signal"): LT-202→T-201, PT-104→P-101A, FT-103→FIC-201, FIC-201→FV-201, plus FV-201 line→SV-301 process stub.

Hydraulics: suction T-201→HV-101→P-101A: L=8m D=0.20m, HV-101 gate open K=0.2; P-101B branch L=6 D=0.15; CV-102/CV-103 K=2.0; header J-1→FV-201→E-301 L=14 D=0.15; FV-201@75% K=6.0; E-301 K=8.0; return L=18 D=0.15. Pump P-101A: H(Q)=32−4800·Q² meters. Water ρ=1000, μ=0.001, ε=4.5e-5, g=9.81.

`SEED_SCENARIOS` (ScenarioDoc-shaped, ids "scn-cw-drill", "scn-suction-fault"):
1. **"CW-LOOP Response Drill"** (intermediate): events: t=3 Info "Inlet temperature rising on E-301 — cooling demand increased"; t=7 Alarm target LT-202 "Tank T-201 level falling below 45%"; t=12 ValveAction target FV-201 payload {to:40}; t=16 Alarm target FT-103 "Header flow dropped below 60% of setpoint"; t=20 Info "System stabilized". Quizzes (weights 60/40, pass 60): t=10 "The tank level is falling while the pump runs. What is the FIRST correct operator action?" options ["Close HV-101 to save the pump","Open FV-201 to increase cooling flow","Start standby pump P-101B","Trip the unit"] correct_index 2, explanation re standby pump; t=22 "Why does closing FV-201 increase pump discharge pressure?" options ["Flow decreases so friction losses drop","The pump speeds up automatically","The tank level rises","The check valve blocks reverse flow"] correct_index 0, explanation re friction.
2. **"Suction Valve Fault Diagnosis"** (beginner): events t=4 Alarm "P-101A discharge pressure low"; t=8 Info "Investigate suction path: HV-101 reported closed"; t=12 ValveAction HV-101 open. Quiz: "Closing HV-101 with P-101A running causes…" options ["Nothing changes","Near-zero flow and dry-run risk","The tank overflows","Higher cooling flow"] correct_index 1.

### 2. `src/lib/pidiam/detection.ts`
Mock detection (TRAINING-DEFERRED stub): `buildDetectionResult(seed): DetectionResult` — symbols (bbox 64×64 centered on pos, confidence 0.78–0.97 varied, connection_points at bbox edges), texts (tags near symbols, EQUIPMENT_TAG/INSTRUMENT_TAG; line numbers "200-CSG-101-B1" LINE_NUMBER; title "CW-LOOP-201" TITLE), lines from connection paths with from/to symbol idx. `model_version: "mock-detector-v1.2"`, processing_time_ms ≈1800.

### 3. `src/lib/pidiam/dexpi.ts`
- `buildDexpiXml(meta, components, connections): string` — DEXPI 1.3 XML, `<DEXPI:model>` root, Equipment/Piping/Instrumentation elements, class mapping (centrifugal_pump→CentrifugalPump, gate_valve→GateValve, check_valve→CheckValve, control_valve→ControlValve, safety_valve→SafetyValve, atmospheric_tank→AtmosphericTank, heat_exchanger→HeatExchanger, *_transmitter→XTransmitter, controller→Controller, junction→PipingJunction), Connection elements. Pretty-printed, deterministic.
- `validateDexpi(components, connections): ValidationReport` — rules: no isolated equipment; pumps need suction+discharge (in+out degree); control valves need signal connection (warning); ISA-5.1 tag `^[A-Z]{1,2}-\d+[A-Z]?$` (warning); dead ends. Seed passes with ≤2 minor warnings.

### 4. `src/lib/pidiam/graph.ts`
`graphData(components, connections, level: "full"|"process"|"conceptual"): GraphData` — full=all nodes; process=equipment/valves/pumps (instruments collapsed); conceptual=pumps/vessels/exchangers. Stats: node_count, edge_count, connected_components (BFS), loops=E−V+CC, avg_degree.

### 5. `src/lib/pidiam/states.ts`
`inferStates(components, connections): ComponentStateValue[]`: HV-101 open 100% type_default conf 0.85; FV-201 partial 75% signal conf 0.92 (FIC-201 output 75%); CV-102/103 open conf 0.7; SV-301 closed type_default conf 0.9; P-101A running speed 1.0 graph conf 0.88; P-101B standby conf 0.8; T-201 stable, level 62%, conf 0.75. Each with 3–4 reasoning strings (UI displays them).

### 6. `src/lib/pidiam/hydraulics.ts`
`solveFlow(components, connections, overrides?: Record<string, {state?: string; percentage?: number; status?: string}>): FlowSolution`
- Main loop: T-201→HV-101→P-101A→CV-102→J-1→FV-201→E-301→T-201; P-101B standby branch flow 0.
- Real Hardy Cross: Q₀=0.02 m³/s; ΔQ=−Σh/Σ(∂h/∂Q); converge |ΔQ|<1e-4, max 100 iter. Swamee–Jain f=0.25/[log10(ε/(3.7D)+5.74/Re^0.9)]²; Darcy–Weisbach h_f=f·(L/D)·v²/2g; fittings h=K·v²/2g; pump H=32−4800Q².
- Overrides: open→design K; closed→K=1e6; partial→K·(100/pct)²; pump stopped→no head.
- Per segment: flow_rate_m3s (signed), velocity_ms, reynolds, friction_factor, head_loss_m, pressure_drop_pa. node_pressures_pa (tank 101325 boundary, propagate along path). Warnings: velocity>4 ("erosion risk"); Q<0.002 ("Near-zero net flow in main loop"); pump running+Q<0.002 ("P-101A running with no net flow — dry-run / cavitation risk"); Re<2300 laminar note; dead-leg info for standby branch.
- total_flow_m3s, pump_head_m. Operating point must ACTUALLY converge (Q≈0.02–0.03 m³/s, v≈1.1–1.7 m/s at D=0.15) — implement the real iteration, NO fake numbers.

### 7. `src/lib/pidiam/animation.ts`
`buildAnimationData(pidId, components, connections, states, flow?): AnimationData` — connections get flow {direction ±1|0, speed 0–1 (v/4 clamp)} matched from segments by from/to tag; components carry position+state; timeline {duration_s:30, events: SEED events}.

### 8. `src/lib/pidiam/scorm.ts`
Zero-dependency SCORM 1.2 ZIP:
- `crc32(buf)` — reflected poly 0xEDB88320, table-based, init/final XOR 0xFFFFFFFF.
- Local-file-header + central-directory + EOCD writer, **store** method (compression 0), UTF-8 flag 0x0800, little-endian DataView. DOS date fixed 2026-01-01.
- `buildScormPackage(scenario, quizzes): Uint8Array<ArrayBuffer>` — files: `imsmanifest.xml` (SCORM 1.2 manifest, identifier "PIDIAM-SCENARIO-<id>", resource webcontent adlcp:scormtype="sco" href="sco.html"); `sco.html` self-contained (inline CSS/JS; timeline + interactive quizzes; scoring: quiz 60% + alarm ack 40%, pass ≥60; SCORM 1.2 API LMSInitialize/LMSSetValue(cmi.core.score.raw,…)/LMSCommit/LMSFinish with standalone fallback showing final score; dark+amber styling); `adlcp_rootv1p2.dtd` tiny stub.
- Sizes/CRC must be exact — verified with `python3 -m zipfile -t`.

### 9. `src/lib/pidiam/storage.ts` + `prisma/seed.ts`
storage.ts: ensureDir, pidDir(id), saveOriginal(id, ext, data), readOriginal — fs/promises, storage root `/home/z/my-project/db/storage`.
seed.ts (`bun run db:seed`, idempotent — wipe all rows first):
- P&ID #1 "CW-LOOP-201" "Cooling Water Recirculation" unit "UNIT-200" area "A" status approved: components/connections from SEED_PID (positions, bboxes, confidences, tags, is_verified true), original SVG at `db/storage/<id>/original.svg` (hand-rolled 1200×800 blueprint-style SVG string builder: dark bg, tank rect, pump circles w/ triangle, valve bowties, instrument circles with tags, polylines, title block "CW-LOOP-201 REV A" bottom-right), dexpi.xml written + DexpiModel row (validationStatus from validateDexpi), ComponentState rows (inferStates), FlowResult (solveFlow converged).
- P&ID #2 "CW-LOOP-202" status review: same fixture, FT-103 confidence 0.74 unverified, SV-301 0.68 unverified; no dexpi/flow.
- P&ID #3 "AIR-DRY-301" status uploaded: original only, no components.
- Scenarios SEED_SCENARIOS (pidId → #1) + 4 ScenarioRun rows scores [92,75,45,88] completedAt spread over recent days, traineeName varied.
- AuditLog rows for creations.

### 10. API routes (`src/app/api/v1/...`) — NextResponse.json; errors {error, detail} + proper status; try/catch everywhere. **Next 16: route context params is a Promise — `export async function GET(req: Request, { params }: { params: Promise<{ id: string }> })` then `const { id } = await params;` MANDATORY.**
- `pids/route.ts` — GET list (PidSummary: component/connection counts, hasDexpi, hasFlow; createdAt desc); POST multipart (field "file", optional drawingNumber): save original, create row status "uploaded", AuditLog.
- `pids/[id]/route.ts` — GET detail (summary + detection summary + current states + last flow); DELETE (row + storage dir).
- `pids/[id]/process/route.ts` — POST: status processing → pipeline (detection, persist components/connections, dexpi, states, flow) → status review, qualityScore 0.88 → {ok, processing_time_ms, counts}.
- `pids/[id]/detections/route.ts` — GET (DetectionResult from DB rows); PUT {symbols:[{id, symbol_type?, tag?, is_verified?}]} → update + AuditLog.
- `pids/[id]/image/route.ts` — GET: serve file with content-type (image/svg+xml, image/png, …), 404 if missing.
- `pids/[id]/dexpi/route.ts` — GET: ?download=1 → XML attachment; default {xml, validation, version}.
- `pids/[id]/graph/route.ts` — GET ?level=full|process|conceptual → GraphData.
- `pids/[id]/states/route.ts` — GET current states + component tag/type; PUT {componentId, patch} → close old row (validTo=now) + insert override row (inference_method "override") + AuditLog; DELETE ?componentId → clear that override.
- `pids/[id]/states/recalculate/route.ts` — POST: clear overrides, re-infer, persist, return list.
- `pids/[id]/flow/route.ts` — GET latest FlowResult (parsed JSON).
- `pids/[id]/flow/solve/route.ts` — POST: solve with effective (override-aware) states, persist, return FlowSolution.
- `pids/[id]/flow/what-if/route.ts` — POST {overrides: Record<tag,{state?,percentage?,status?}>} → NOT persisted, return {solution, changed}.
- `pids/[id]/animation/route.ts` — GET ?overrides=<urlencoded JSON> → AnimationData (what-if solution when overrides present).
- `pids/[id]/validate/route.ts` — GET ValidationReport.
- `scenarios/route.ts` — GET list (run counts, avg score, parsed JSON fields); POST create (ScenarioDoc minus id/timestamps; store events/learningObjectives/initialStates as JSON strings, quizzes as JSON string — **add ONE Prisma field `quizzes String @default("[]")` on Scenario model then run `bun run db:push` — the ONLY schema change allowed**).
- `scenarios/[id]/route.ts` — GET full parsed ScenarioDoc incl. quizzes; PUT; DELETE.
- `scenarios/[id]/runs/route.ts` — GET (newest first); POST {traineeName, score, completed, userActions, results} → create + AuditLog.
- `scenarios/[id]/scorm/route.ts` — GET: buildScormPackage → `new Blob([zip])` (TS 5.9 BodyInit needs Blob, NOT raw Uint8Array) → headers `Content-Type: application/zip`, `Content-Disposition: attachment; filename="scenario-<id>-scorm.zip"`.
- `analytics/dashboard/route.ts` — GET: AnalyticsDashboard contract (aggregates, byType top 8, recentRuns 8).
- health/route.ts already exists — leave it.

### 11. Verification (ALL, in order)
1. `bun run db:seed` → exit 0, prints counts.
2. `curl -s localhost:3000/api/v1/health`.
3. From pids list grab approved pid id; curl: detail, detections, dexpi, graph?level=process, states, flow, animation, validate, analytics/dashboard, scenarios, scenario detail + runs.
4. `curl -s -X POST localhost:3000/api/v1/pids/<id>/flow/what-if -H 'content-type: application/json' -d '{"overrides":{"HV-101":{"state":"closed"}}}'` → converged, near-zero flow + dry-run warning. Also test `{"overrides":{"P-101A":{"status":"stopped"}}}` and `{"overrides":{"FV-201":{"state":"open"}}}`.
5. SCORM: `curl -s -o /tmp/scorm.zip localhost:3000/api/v1/scenarios/<sid>/scorm && python3 -m zipfile -t /tmp/scorm.zip` → no errors; `python3 -m zipfile -l /tmp/scorm.zip` lists 3 files.
6. Upload+process+delete E2E: `echo test > /tmp/t.svg && curl -s -F "file=@/tmp/t.svg" -F "drawingNumber=TEST-1" localhost:3000/api/v1/pids` → POST process → DELETE.
7. `bunx tsc --noEmit` — fix YOUR files only (ignore errors in page.tsx / src/components/** — parallel agent owns them).
8. If a route 500s, check `tail -50 /tmp/dev-server.log` and fix.

### 12. Worklog (MANDATORY)
Append (do NOT overwrite) to `/home/z/my-project/worklog.md` a section starting with a line containing exactly `---`:
```
---
Task ID: 2-a
Agent: full-stack-developer (backend)
Task: <one line>
Work Log:
- <steps>
Stage Summary:
- <routes, verification results, SCORM check, gaps>
```

## Style
TS strict, no `any` (unknown+narrowing), named exports, JSDoc on exports, try/catch → 500 {error:"internal_error"} / 404 {error:"not_found"}. Comments like `// R12: contracts are law`. No tests. No new packages.

Final message back: files created, verification results per step, contract mismatches found (report — don't edit types.ts), seeded approved pid id.
