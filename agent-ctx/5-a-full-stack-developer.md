# Task 5-a — full-stack-developer (Task 5-a subagent)

**Task:** Review canvas + Model/Graph + States + Flow views (4 React view components for PIDIAM)

## Work record

Read first (context + patterns):
- `worklog.md` (Tasks 1–3 complete: domain lib, 20 API routes, seeded golden data)
- `src/lib/pidiam-api.ts`, `src/lib/pidiam-store.ts`, `src/components/pidiam/common/widgets.tsx`,
  `dashboard-view.tsx`, `animation-view.tsx`, `src/lib/pidiam/contracts.ts`
- API routes verified for exact payload shapes: `detections` (GET/PUT corrections),
  `graph?level&from&to`, `dexpi`, `states` (+history), `flow`/`solve`/`what-if`,
  `components/[id]/state` (override), `approve`. Endpoint smoke tests run with curl
  (detections/graph/path/states/flow/animation/what-if/dexpi all 200, shapes confirmed).

## Files written (only these 4; no other file modified)

1. **`src/components/pidiam/review-view.tsx`** — `ReviewView`
   - `ReviewView` (outer): resolves drawing from review/approved pool (defaults to review-status),
     PidSelector + StatusBadge + approved read-only banner (corrections disabled).
   - `ReviewWorkbench` (inner, keyed by pidId → state resets via remount, no effects):
     - Canvas: `<img src=/api/v1/pids/{id}/image?t={updatedAt}>` + SVG overlay (viewBox
       0 0 1600 1000) in an `aspect-[16/10]` container; wheel zoom 1–5× toward cursor,
       drag pan, dbl-click reset, zoom % + reset button, drag-guarded click selection.
     - Symbol overlays: rect per bbox, stroke by category hex (equipment amber / valve emerald /
       instrument violet / piping slate), rose border <0.7 confidence, dashed unverified,
       solid + ✓ badge verified, mono tag labels.
     - Line overlays from pathJson polylines: process solid sky 0.4 opacity, signal dashed slate,
       electrical dashed violet; endpoint junction dots.
     - Toolbar: confidence slider (0–1, step 0.05) + category ToggleGroup (All/Equipment/Valves/
       Instruments) filters.
     - Correction panel (right, 320px): selected → tag/type/verified editing (Input, Select with
       all 28 SYMBOL_TYPES, Switch), ConfidenceBar, bbox MetricRows, Save correction / Verify &
       next / Delete symbol; unselected → stats + "Needs attention" (<70% unverified, clickable).
     - Corrections accumulated client-side ({id, type?, tag?, isVerified, deleted?}) and submitted
       via `api.putCorrections(pidId, corrections, false)`; bulk "Verify all ≥90%";
       "Approve drawing" (engineer/admin, AlertDialog confirm) saves pending corrections then
       `api.approvePid`, invalidates, navigates `setView("model", {pidId})`.
     - Keyboard: Enter = save & next, Delete = mark delete, Esc = deselect (+ hint line).
     - Stats bar: symbols, verified X/Y + Track, texts, lines, pending count.

2. **`src/components/pidiam/model-view.tsx`** — `ModelView`
   - Tabs: Graph Explorer | DEXPI Model | Validation Report. PidSelector (approved/review).
   - Graph Explorer (`GraphExplorer`, keyed `${pidId}:${level}`): `api.getGraph(pidId, level)`
     with full/process/conceptual ToggleGroup; SVG 1600×1000 h-[560px]; node visuals by category
     (equipment rounded rect 64×44 amber + inner tag, valve diamond 28px emerald, instrument
     circle r=18 violet, piping dot r=5); labels below; edges center-to-center (#475569, signal
     dashed); hover/click highlights connected edges amber + selection ring; drag nodes (pointer
     events + viewBox→svg coordinate mapping); "Trace path" tool (two tag Selects + Find path →
     `api.getGraph(pidId, "full", from, to)`, emerald node/edge highlight + path list);
     stats chips (nodes/edges/equipment/valves/instruments/loops/subgraphs); legend.
   - DEXPI tab: status badge, version, line count, KB, generated date, Download XML anchor
     (`?format=xml`), syntax-highlighted XML (regex tokenizer: tags amber, attrs sky, strings
     emerald) in scrollable pre.
   - Validation tab: error/warning/info counts, "Re-validate" refetch, violation cards
     (severity left-border rose/amber/sky, rule mono badge, message, component tag, suggestion),
     success state "Model valid — no topological violations" when empty.

3. **`src/components/pidiam/states-view.tsx`** — `StatesView`
   - PidSelector (approved), Recalculate button (`api.recalculateStates` + invalidate).
   - VALVES / PUMPS / TANKS sections, `grid gap-4 md:grid-cols-2 xl:grid-cols-3` cards:
     tag (mono), type/state/trend badges (open emerald, partial amber, closed rose, running
     emerald pulse dot, standby amber, rising sky, falling rose…), percentage Track, method badge
     (explicit/signal/graph/type_default/override), ConfidenceBar, reasoning chain bullets with
     left border.
   - Valve override (role operator/engineer/admin): slider 0–100% + Apply →
     `api.overrideState(componentId, "valve_position", {full ValveState object with
     inference_method: "override", confidence: 1})` → invalidate + toast.
   - Method precedence legend (explicit → signal → graph → type_default).
   - Collapsible temporal history: tag, method, confidence, validFrom→validTo
     (date-fns formatDistanceToNow), current row (validTo null) highlighted emerald.

4. **`src/components/pidiam/flow-view.tsx`** — `FlowView`
   - `FlowView` outer (approved pool + SectionHeader) / `FlowWorkbench` keyed by pidId.
   - No solution → EmptyState + "Solve network" (`api.solveFlow` → invalidate + toast).
   - KPI row: Converged (emerald/rose), Iterations, Max residual, Solver card (assumptions.solver
     + tolerance), Segments (+pumps/runs), Warnings.
   - Pump cards: Q (m³/s + m³/h), head, NPSHa (+rose warning icon <4 m), deadheaded badge.
   - Segments table: Segment (lineSpec), From → To, D, L, Q (colored by `flowColor(|v|/3.5)`),
     v (rose >4), Re (compact), f, h_loss, ΔP kPa; Q-magnitude sort toggle; sticky thead;
     `max-h-[420px] overflow-auto pidiam-scroll`; flow color legend.
   - What-if panel (right): valve sliders / pump switches from `api.getAnimation` components
     (defaults from animation state), modified count, Run what-if (`api.whatIf(pidId, overrides)`)
     → Dialog with new pump operating points + top-5 |ΔQ| comparison table + "not persisted — for
     study only" note; reset overrides button.
   - Warnings card with severity icons (velocity → Gauge amber, cavitation/deadhead →
     AlertTriangle rose, dead leg → Info sky). Assumptions Collapsible (fluid, density,
     viscosity, roughness, solver, tolerance, paths).

## Lint/React-Compiler fixes applied
- Removed ref-writes-during-render and setState-in-effect patterns flagged by the new
  React Compiler rules by restructuring all 3 stateful views into keyed inner components
  (remount resets state; no reset effects) and selecting symbols via a `select()` helper that
  sets id + draft together.
- Fixed `useMemo` dependency inference (`[dexpi]` instead of `[dexpi?.xml]`).

## Verification
- `bunx tsc --noEmit`: **0 errors** in `src/components/pidiam/*` and all project sources
  (only pre-existing `skills/stock-analysis-skill` error remains — out of scope).
- `bun run lint`: **0 errors / 0 warnings** for the 4 files.
- dev.log: clean compiles, `GET / 200`; endpoint smoke tests via curl all OK
  (detections, graph+path, states, flow, animation, what-if closing V-301 → P-101A
  0.0366 m³/s @ 21.3 m — matches solver golden path from Task 2).
