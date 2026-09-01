# TASK 2-b — PIDIAM Frontend Rebuild (Agent Spec)

You are Task Agent **2-b** (frontend) rebuilding PIDIAM after a sandbox reset. WRITE-CODE task. First read `/home/z/my-project/worklog.md` (Task 1 bootstrap done).

## Context

PIDIAM = P&ID Digitalization & Animated Learning Platform. Next.js 16.3.4 App Router + React 19 + TS strict + Tailwind CSS 4 (already configured). Project root `/home/z/my-project`:

- `src/lib/pidiam/types.ts` — **FROZEN shared contracts** (read first, NEVER modify; all API request/response types live there: PidSummary, DetectionResult, ComponentStateValue, FlowSolution, AnimationData, ScenarioDoc, ScenarioRunDoc, GraphData, ValidationReport, AnalyticsDashboard, etc.)
- `src/app/globals.css` — dark industrial theme done (oklch vars; classes available: `pid-blueprint`, `pid-grid-texture`, `pid-flow-line`, `pid-impeller`, `pid-pulse`; custom scrollbars)
- `src/app/layout.tsx` — root layout with sonner `<Toaster theme="dark" position="bottom-right"/>` done; do NOT touch
- `src/lib/utils.ts` — `cn`, `formatNumber`, `timeAgo` done
- Installed: @tanstack/react-query, framer-motion, lucide-react, radix-ui primitives, sonner, class-variance-authority, clsx, tailwind-merge. dev server RUNNING on :3000. **DO NOT start/kill dev servers. NO `bun run build`. NO git commits. NO test files. NO new npm packages. NO server-side data fetching — everything through API routes with TanStack Query.**

A parallel agent (2-a) is building the backend (`src/lib/pidiam/**`, `src/app/api/**`). **You MUST NOT touch `src/app/api/**`, `src/lib/pidiam/**`, `src/lib/db.ts`, `prisma/**`.** You own: `src/app/page.tsx`, `src/components/**`, `src/hooks/**`, `src/lib/api-client.ts`.

The API may not all exist yet while you work — build strictly to the contracts; final wiring is verified by the main agent after you.

## Design language (MANDATORY)

- Dark industrial: base `bg-background` (slate-950 feel), cards `bg-card` `border` `rounded-lg`, primary accent amber (`text-primary`, `bg-primary text-primary-foreground`). NEVER use blue/indigo/violet classes. Semantic colors: emerald for OK/running, amber for warnings/pending, red/rose for errors/alarms, slate for muted.
- App shell: fixed left sidebar 240px (desktop), logo "PIDIAM" with amber "PI" + slate "DIAM", subtitle "P&ID Learning Platform". Nav items: lucide icon + label; active item = amber left border (3px) + amber text + `bg-accent`; hover = subtle translate-x. Mobile (<md): sidebar hidden, hamburger in header opens overlay (fixed, backdrop blur, framer-motion slide).
- Header: current view title + breadcrumb, right side: health dot (green pulse / red), clock. Sticky top.
- Footer: sticky to bottom (`mt-auto` in a `min-h-screen flex flex-col` root) — "PIDIAM v1.0 · DEXPI 1.3 · ISA-5.1 · ISO 10628" + view count.
- View transitions: framer-motion AnimatePresence (opacity + y 12px, 0.16s ease-out).
- Lists: `max-h-96 overflow-y-auto` (or taller where sensible) + custom scrollbar already styled globally.
- Cards: `p-4`/`p-6`, grids `gap-4`/`gap-6`. KPI cards: icon in amber-tinted rounded square, big number, trend subtext.
- All mutations → sonner toast success/error. All async → loading skeletons/spinners (lucide Loader2 animate-spin). Empty states: icon + hint text.
- Tables: `text-sm`, header `text-muted-foreground uppercase text-xs tracking-wider`, row hover `hover:bg-accent/40`.
- a11y: aria-labels on icon buttons, semantic `main/nav/header/footer`, focus-visible rings.

## Architecture

### `src/lib/api-client.ts`
`api<T>(path, init?): Promise<T>` — fetch relative URL, JSON parse, throw `Error(detail||error)` on !ok. Export `api`.

### `src/hooks/use-pidiam.ts`
TanStack Query hooks (staleTime 15s): `usePids`, `usePid(id)`, `useDetections(id)`, `useDexpi(id)`, `useGraph(id, level)`, `useStates(id)`, `useFlow(id)`, `useAnimation(id, overrides?)` (overrides → GET `…/animation?overrides=<encodeURIComponent(JSON.stringify(overrides))>`), `useValidation(id)`, `useAnalytics`, `useScenarios`, `useScenario(id)`, `useRuns(scenarioId)`. Mutations: `useProcessPid`, `useUpdateDetections`, `useOverrideState`, `useRecalcStates`, `useSolveFlow`, `useWhatIf` (mutate: POST `pids/{id}/flow/what-if` body `{overrides}`), `useRecordRun`, `useUploadPid` (FormData POST `pids`), `useDeletePid`. All invalidate relevant queries.

### `src/app/page.tsx` — THE ONLY ROUTE (single-page hash router)
`'use client'`. Providers: QueryClientProvider. Hash router: `useHashRoute()` hook — read `window.location.hash` (`#/dashboard` etc.), listen `hashchange`, default `#/dashboard`. Views:
`dashboard | digitize | review | model | states | flow | animation | scenarios | analytics`
Selected pid stored in `useState` (default: first approved pid from `usePids`) + a small pid `Select` in header ("Active drawing") shared by review/model/states/flow/animation/scenarios. Sidebar nav sets hash; scenario runner can be deep-linked `#/scenarios?run=<id>` (parse query part of hash).

### Shared components (`src/components/pidiam/`)
- `pid-canvas.tsx` — THE reusable SVG P&ID renderer (props: components: AnimationComponent[], connections: AnimationConnection[], options {showLabels, showConfidence, flowAnimation, selectedId, onSelect, minConfidence?, interactive?}). ViewBox 0 0 1200 800, `pid-blueprint` bg class. Draw per type:
  - atmospheric_tank: rect 130×170 (centered), fill level rect (amber-tinted, height = level%), roof line, level % text
  - centrifugal_pump: circle r=22 + inner triangle (rotates via `pid-impeller` class when running), base pedestal; running=amber stroke + pulse, standby=slate + "SB" label
  - gate_valve: bowtie (two triangles) + stem; open=emerald, closed=rose fill, partial=amber + % label
  - check_valve: bowtie + arrow line; flow direction arrow
  - control_valve: bowtie + actuator (small rect on stem) + % label
  - safety_valve: angled bowtie + spring zigzag + up discharge arrow
  - heat_exchanger: horizontal rounded rect + internal zigzag + in/out nozzles
  - *_transmitter/controller/indicator: circle r=14 + tag text (ISA style, e.g. "FT" over "103"), controller = square-in-circle
  - junction: small filled circle r=4
  - Connection paths: polyline stroke slate-500; process = solid 2.5px; signal = dashed 1.5px (4 4); when flowAnimation && flow: `pid-flow-line` class, stroke color maps to speed (slate-400 slow → amber-500 fast), direction via animation direction + arrowhead marker; thickness by |flow|. Flow≈0 → static faint line. Label line_spec on process lines (tiny text).
  - selection: amber ring; confidence <0.75 badge (tiny amber pill "0.68").
  - Click empty = deselect. Memoize symbol rendering.
- `kpi-card.tsx` — icon/label/value/sub.
- `stat-table.tsx` — sortable-ish simple table w/ loading skeleton rows.
- `view-header.tsx` — title + description + right-side actions slot.
- `severity-badge.tsx`, `status-pill.tsx` (drawing status), `method-badge.tsx` (inference method), `difficulty-badge.tsx`.
- `pid-symbol-svg.tsx` if you want to split the symbol drawing (recommended: keep in pid-canvas.tsx one file is fine).

### The 9 views (`src/components/pidiam/views/`)

1. **`dashboard-view.tsx`** — hero panel (`pid-grid-texture`, gradient amber accents): "P&ID Digitalization & Animated Learning" + pipeline diagram chips (Upload → Detect → Review → DEXPI → States → Flow → Animate → Train) with arrows. KPI row: Drawings, Approved, Scenarios, Avg run score. Middle: 2-col grid — left: drawings table (status pill, quality, components count, timeAgo, actions: set active / process if uploaded / delete); right column stack: pipeline health card (per-view nav shortcuts) + recent scenario runs list. Bottom: component type distribution mini bar chart (SVG, amber bars).
2. **`digitize-view.tsx`** — upload card: dropzone (drag-over state) + file input + drawingNumber Input + Upload button (`useUploadPid`) → on success auto-select + jump `#/review` after calling process. Processing card: stepper (Preprocess → Symbol detection → OCR → Line tracing → Merge → Persist) with animated progress (fake timed steps ~600ms each while real POST /process runs), then result summary: symbols/texts/lines counts, avg confidence, quality score + "Open review" button. Also list of existing drawings w/ status for context.
3. **`review-view.tsx`** — toolbar: confidence filter Slider (0–100, default 60), type filter Select, verified-only Switch, stats badges (counts). Canvas: `pid-canvas` (interactive, selection, confidence badges, minConfidence filter dims non-matching symbols to 25% opacity). Right panel (selected symbol): Correction form — type Select (all SymbolTypes), tag Input, confidence display, verified Switch, Delete (flag) + Confirm buttons → `useUpdateDetections` PUT + toast. Keyboard: Enter=confirm, Esc=deselect. Bottom: pending review queue count.
4. **`model-view.tsx`** — tabs: "DEXPI XML" (pre code block, mono font, subtle syntax coloring via regex spans — tags amber, strings emerald, attrs slate-300, scrollable max-h-[480px]), "Validation" (violation list: severity icon (X-circle rose / alert-triangle amber / info slate), rule, message, suggestion; summary pill "VALID" / "N issues"), "Meta" (version, status, counts). Download XML button (api `…/dexpi?download=1` → blob save) + copy button.
5. **`states-view.tsx`** — header actions: Recalculate button (`useRecalcStates`, loading state). Table rows per component state: tag, kind icon (valve/pump/tank), state badge, % / speed / level, confidence bar (tiny progress), method badge, reasoning (collapsible: ChevronRight rotates, ul of reasoning strings). Override controls inline: valves → Switch open/closed + Slider for %, pumps → Switch run/stop, tank → level Slider. Each change → `useOverrideState` PUT + toast; badge "OVERRIDE" (amber) on overridden rows. Note card explaining inference methods.
6. **`flow-view.tsx`** — summary cards: Converged (badge), Iterations, Total flow (m³/s), Pump head (m), max residual. What-if sandbox card: toggles for HV-101 / P-101A / P-101B / FV-201 (switch + slider) — every change → `useWhatIf` (debounced 300ms) → results update live + "diff" highlights (flow value color: increased emerald / decreased rose vs baseline `useFlow`). Segments table: id, flow (m³/s, 4 decimals, signed color), velocity, Re, f, head loss, ΔP (kPa). Node pressure bars (horizontal, amber, relative to min/max). Warnings panel: list w/ icons, rose/amber. Regenerate (POST solve) button.
7. **`animation-view.tsx`** — controls bar: Play/Pause button, speed Select (0.5×/1×/2×/4×), timeline scrubber (range input 0–30s) + event ticks, legend (flow color ramp, valve states, pump states). Canvas: `pid-canvas` with flowAnimation (uses `useAnimation`), animated via rAF or CSS (speed multiplier scales `animation-duration` style on `.pid-flow-line` elements — set CSS var `--flow-duration`). Click component → right InfoPanel: tag, type, state details, reasoning. Timeline events fire at time (Info/Alarm chips appear in an "event feed" strip below with timestamps).
8. **`scenarios-view.tsx`** — list: scenario cards (name, difficulty badge, events count, quizzes count, runs count, avg score, objectives list) + "Run drill" button → opens **TraineeRunner** (inline replaces list, back button). Runner: top bar: scenario name + timer (t counting up, amber mono) + score meter (progress). Left: `pid-canvas` with flowAnimation BUT flows driven by live overrides state → on any equipment toggle → `useWhatIf` POST → new solution → animation speeds/directions + warnings banner update LIVE (this is the core "dynamic flow re-solve" feature — make it prominent: a "Live hydraulics" card showing total flow + status). Equipment controls panel: HV-101 switch, P-101A/P-101B switches, FV-201 slider — each toggles override in local state + fires what-if (debounced 250ms) + toast on warning (e.g. dry-run). Timeline: event chips fire at their at_s (Info=slate, Alarm=rose pulsing, ValveAction=amber) — alarms must be "acknowledged" (button, <3s = full credit, later = 0). Quizzes open Dialog at their at_s: options radio, submit → correct/incorrect feedback + explanation, adds weight. End (t≥duration or all done) → results card: score breakdown (quiz 60% + alarms 40%), pass/fail badge (≥60), "Save run" button → `useRecordRun` POST + toast + back to list (list avg score updates). SCORM export button on scenario card → fetch `…/scorm` blob → objectURL download + toast.
9. **`analytics-view.tsx`** — 2×2 grid cards: (1) Digitization progress: SVG stacked/h-bar (uploaded/review/approved) + approval rate; (2) Component types: horizontal SVG bars (amber gradient) top 8; (3) Learning: avg score radial or big number + pass rate + recent runs table (trainee, score, pass badge, timeAgo); (4) Flow health: solved/converged pids, avg iterations + small sparkline-ish bars. Hand-rolled SVG charts ONLY (no chart lib).

### `src/components/ui/` — shadcn-style primitives you must write (New York style, CVA variants, forwardRef, `cn` from `@/lib/utils`):
`button.tsx` (default/secondary/outline/ghost/destructive/link + sizes sm/default/lg/icon), `card.tsx` (Card/CardHeader/CardTitle/CardDescription/CardContent/CardFooter), `badge.tsx` (default/secondary/outline/destructive + custom amber/emerald/rose/outline variants), `input.tsx`, `label.tsx`, `select.tsx` (radix Select full), `switch.tsx` (radix), `slider.tsx` (radix), `tabs.tsx` (radix), `dialog.tsx` (radix + overlay), `progress.tsx` (radix), `scroll-area.tsx` (radix), `separator.tsx` (radix), `tooltip.tsx` (radix + provider), `table.tsx` (Table/THead/TBody/Row/Head/Cell). Tailwind classes use the theme tokens (`bg-background`, `text-foreground`, `border-input` etc). Buttons: default = `bg-primary text-primary-foreground hover:opacity-90`, outline, ghost, destructive, sizes sm h-8 / default h-9 / lg h-10 / icon size-9.

## Verification (do ALL)
1. `bunx tsc --noEmit` — fix YOUR files (ignore errors in `src/app/api/**`, `src/lib/pidiam/**`, `prisma/**` — parallel backend agent owns them).
2. `bun run lint` — must pass for your files (add `eslint-disable` only if a rule is unfixable).
3. Visit `http://localhost:3000/` with curl to confirm page compiles: `curl -s -o /dev/null -w "%{http_code}" localhost:3000/` → 200. If backend routes aren't ready yet, the UI must still render (loading skeletons / error states, NO crash, NO unhandled rejections).
4. Check tail of `/tmp/dev-server.log` for compile errors on your files and fix.

## Worklog (MANDATORY)
Append (do NOT overwrite) to `/home/z/my-project/worklog.md` a section starting with a line containing exactly `---`:
```
---
Task ID: 2-b
Agent: full-stack-developer (frontend)
Task: <one line>
Work Log:
- <steps>
Stage Summary:
- <views/components created, verification results, gaps>
```

## Style
TS strict, no `any` (use proper types from contracts; `unknown` + narrowing), named exports, 'use client' on all interactive files, aria-labels, keyboard: Enter/Esc in review, Space/Arrows on runner timeline optional. No tests. No new packages.

Final message back: files created, verification results, any contract mismatches found (report — don't edit types.ts).
