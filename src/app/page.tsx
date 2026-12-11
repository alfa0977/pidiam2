"use client";

import * as React from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  Boxes,
  ChartColumn,
  Crosshair,
  FileUp,
  Film,
  GraduationCap,
  LayoutDashboard,
  Menu,
  PenTool,
  Waves,
  X,
} from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { StatusPill } from "@/components/pidiam/status-pill";
import type { ViewKey } from "@/components/pidiam/view-props";
import { DashboardView } from "@/components/pidiam/views/dashboard-view";
import { DigitizeView } from "@/components/pidiam/views/digitize-view";
import { ReviewView } from "@/components/pidiam/views/review-view";
import { EditorView } from "@/components/pidiam/views/editor-view";
import { ModelView } from "@/components/pidiam/views/model-view";
import { StatesView } from "@/components/pidiam/views/states-view";
import { FlowView } from "@/components/pidiam/views/flow-view";
import { AnimationView } from "@/components/pidiam/views/animation-view";
import { ScenariosView } from "@/components/pidiam/views/scenarios-view";
import { AnalyticsView } from "@/components/pidiam/views/analytics-view";
import { useHealth, usePids } from "@/hooks/use-pidiam";
import { cn } from "@/lib/utils";

const NAV: { key: ViewKey; label: string; icon: typeof LayoutDashboard }[] = [
  { key: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { key: "digitize", label: "Digitize", icon: FileUp },
  { key: "review", label: "Review", icon: Crosshair },
  { key: "editor", label: "Editor", icon: PenTool },
  { key: "model", label: "DEXPI model", icon: Boxes },
  { key: "states", label: "States", icon: Activity },
  { key: "flow", label: "Hydraulics", icon: Waves },
  { key: "animation", label: "Animation", icon: Film },
  { key: "scenarios", label: "Training", icon: GraduationCap },
  { key: "analytics", label: "Analytics", icon: ChartColumn },
];

const VIEW_TITLES: Record<ViewKey, string> = {
  dashboard: "Dashboard",
  digitize: "Digitize",
  review: "Review detections",
  editor: "P&ID editor",
  model: "DEXPI model",
  states: "State inference",
  flow: "Hydraulic flow",
  animation: "Animation",
  scenarios: "Training scenarios",
  analytics: "Analytics",
};

const PID_VIEWS: ViewKey[] = [
  "review",
  "editor",
  "model",
  "states",
  "flow",
  "animation",
];

const VIEW_KEYS: string[] = NAV.map((n) => n.key);

interface HashRoute {
  view: ViewKey;
  params: URLSearchParams;
}

function useHashRoute(): HashRoute {
  const [route, setRoute] = React.useState<HashRoute>({
    view: "dashboard",
    params: new URLSearchParams(),
  });
  React.useEffect(() => {
    const parse = (): void => {
      const raw = window.location.hash.replace(/^#/, "");
      const [pathPart = "", queryPart = ""] = raw.split("?");
      const seg = pathPart.replace(/^\//, "").split("/")[0] ?? "";
      const view = (VIEW_KEYS.includes(seg) ? seg : "dashboard") as ViewKey;
      setRoute({ view, params: new URLSearchParams(queryPart) });
    };
    parse();
    window.addEventListener("hashchange", parse);
    return () => window.removeEventListener("hashchange", parse);
  }, []);
  return route;
}

function Logo() {
  return (
    <div className="px-4 py-5">
      <p className="text-lg font-bold tracking-tight">
        <span className="text-primary">PI</span>
        <span className="text-slate-300">DIAM</span>
      </p>
      <p className="text-[11px] leading-tight text-muted-foreground">
        P&amp;ID Learning Platform
      </p>
    </div>
  );
}

function NavList({
  view,
  onNavigate,
}: {
  view: ViewKey;
  onNavigate: (v: ViewKey) => void;
}) {
  return (
    <nav aria-label="Main navigation" className="flex-1 space-y-1 overflow-y-auto px-3 py-2">
      {NAV.map((item, idx) => {
        const active = view === item.key;
        return (
          <button
            key={item.key}
            type="button"
            onClick={() => onNavigate(item.key)}
            aria-current={active ? "page" : undefined}
            title={`${item.label} (key ${idx + 1})`}
            className={cn(
              "flex w-full items-center gap-3 rounded-md border-l-[3px] px-3 py-2.5 text-sm transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "border-primary bg-accent text-primary"
                : "border-transparent text-muted-foreground hover:translate-x-0.5 hover:bg-accent/40 hover:text-foreground",
            )}
          >
            <item.icon className="h-4 w-4 shrink-0" aria-hidden />
            {item.label}
            <span
              aria-hidden
              className={cn(
                "ml-auto rounded border px-1.5 font-mono text-[10px] leading-4 tabular-nums",
                active
                  ? "border-primary/40 text-primary/80"
                  : "border-border text-muted-foreground/70",
              )}
            >
              {idx + 1}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

function HealthDot() {
  const health = useHealth();
  const ok = !health.isError && health.data !== undefined;
  return (
    <span
      className={cn(
        "inline-flex h-2 w-2 rounded-full",
        ok ? "bg-emerald-400 animate-pulse" : "bg-rose-500",
      )}
      role="status"
      aria-label={ok ? "API healthy" : "API unreachable"}
      title={ok ? "API healthy" : "API unreachable"}
    />
  );
}

function Clock() {
  const [now, setNow] = React.useState<Date | null>(null);
  React.useEffect(() => {
    setNow(new Date());
    const iv = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(iv);
  }, []);
  return (
    <span className="hidden font-mono text-xs tabular-nums text-muted-foreground sm:inline">
      {now
        ? now.toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })
        : "--:--:--"}
    </span>
  );
}

function PidSelect({
  pidId,
  onChange,
}: {
  pidId: string | null;
  onChange: (id: string) => void;
}) {
  const pidsQ = usePids();
  const pids = pidsQ.data ?? [];
  const selected = pids.find((p) => p.id === pidId) ?? null;
  return (
    <div className="flex items-center gap-2">
      <span className="hidden text-xs text-muted-foreground lg:inline">
        Active drawing
      </span>
      <Select
        value={pidId ?? ""}
        onValueChange={(v) => {
          if (v) onChange(v);
        }}
      >
        <SelectTrigger
          className="h-8 w-44 font-mono text-xs sm:w-56"
          aria-label="Active drawing selector"
        >
          <SelectValue placeholder="No drawing selected">
            {selected ? selected.drawingNumber : "No drawing"}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {pids.length === 0 ? (
            <div className="px-2 py-1.5 text-xs text-muted-foreground">
              No drawings yet
            </div>
          ) : (
            pids.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                <span className="flex items-center gap-2">
                  <span className="font-mono">{p.drawingNumber}</span>
                  <StatusPill status={p.status} className="scale-90" />
                </span>
              </SelectItem>
            ))
          )}
        </SelectContent>
      </Select>
    </div>
  );
}

function Shell() {
  const { view, params } = useHashRoute();
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const pidsQ = usePids();
  const queryClient = useQueryClient();

  const [activePidId, setActivePidId] = React.useState<string | null>(null);

  // restore session-persisted selection (after hydration to avoid mismatch)
  React.useEffect(() => {
    try {
      const stored = window.sessionStorage.getItem("pidiam.activePid");
      if (stored) setActivePidId(stored);
    } catch {
      // sessionStorage unavailable — ignore
    }
  }, []);

  const setActivePid = React.useCallback((id: string) => {
    setActivePidId(id);
    try {
      window.sessionStorage.setItem("pidiam.activePid", id);
    } catch {
      // sessionStorage unavailable — ignore
    }
  }, []);

  // default to first approved drawing (fallback: first drawing)
  React.useEffect(() => {
    const pids = pidsQ.data;
    if (!pids || pids.length === 0) return;
    if (activePidId && pids.some((p) => p.id === activePidId)) return;
    const preferred = pids.find((p) => p.status === "approved") ?? pids[0];
    setActivePid(preferred.id);
  }, [pidsQ.data, activePidId, setActivePid]);

  const navigate = React.useCallback((v: ViewKey) => {
    window.location.hash = `#/${v}`;
    setMobileOpen(false);
  }, []);

  // global keyboard shortcuts: digits 1–9 jump between views
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      )
        return;
      const idx = Number.parseInt(e.key, 10);
      if (Number.isInteger(idx) && idx >= 1 && idx <= NAV.length) {
        const item = NAV[idx - 1];
        if (item) {
          e.preventDefault();
          navigate(item.key);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);

  // scroll to top when switching views
  React.useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [view]);

  const showPidSelect = PID_VIEWS.includes(view) || view === "scenarios";

  const viewProps = {
    pidId: activePidId,
    navigate,
    setActivePid,
    params,
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r bg-card md:flex">
        <Logo />
        <NavList view={view} onNavigate={navigate} />
        <div className="mt-auto whitespace-nowrap border-t p-4 text-[11px] leading-relaxed text-muted-foreground">
          <p>DEXPI 2.0.1 · ISA-5.1</p>
          <p>ISO 10628 symbols</p>
        </div>
      </aside>

      {/* mobile overlay sidebar */}
      <AnimatePresence>
        {mobileOpen ? (
          <React.Fragment key="mobile-nav">
            <motion.div
              className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm md:hidden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              onClick={() => setMobileOpen(false)}
              aria-hidden
            />
            <motion.aside
              className="fixed inset-y-0 left-0 z-50 flex w-60 flex-col border-r bg-card md:hidden"
              initial={{ x: -240 }}
              animate={{ x: 0 }}
              exit={{ x: -240 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              role="dialog"
              aria-label="Navigation menu"
            >
              <div className="flex items-center justify-between pr-3">
                <Logo />
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  className="rounded-md p-2 text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label="Close navigation menu"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <NavList view={view} onNavigate={navigate} />
            </motion.aside>
          </React.Fragment>
        ) : null}
      </AnimatePresence>

      {/* main column */}
      <div className="flex min-h-screen flex-1 flex-col md:pl-60">
        <header className="sticky top-0 z-20 border-b bg-background/85 backdrop-blur">
          <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
            <button
              type="button"
              className="rounded-md p-2 text-muted-foreground hover:bg-accent md:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0 flex-1">
              <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="font-semibold text-primary">PIDIAM</span>
                <span aria-hidden>/</span>
                <span className="truncate">{VIEW_TITLES[view]}</span>
              </nav>
              <h1 className="truncate text-sm font-semibold">
                {VIEW_TITLES[view]}
              </h1>
            </div>
            {showPidSelect ? (
              <PidSelect pidId={activePidId} onChange={setActivePid} />
            ) : null}
            <HealthDot />
            <Clock />
            <Badge variant="outline" className="hidden xl:inline-flex">
              {pidsQ.data?.length ?? 0} drawings
            </Badge>
          </div>
        </header>

        <main className="flex-1 px-4 py-5 sm:px-6 lg:px-8">
          <AnimatePresence mode="wait">
            <motion.div
              key={view}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.16, ease: "easeOut" }}
            >
              {view === "dashboard" ? <DashboardView {...viewProps} /> : null}
              {view === "digitize" ? <DigitizeView {...viewProps} /> : null}
              {view === "review" ? <ReviewView {...viewProps} /> : null}
              {view === "editor" ? <EditorView {...viewProps} /> : null}
              {view === "model" ? <ModelView {...viewProps} /> : null}
              {view === "states" ? <StatesView {...viewProps} /> : null}
              {view === "flow" ? <FlowView {...viewProps} /> : null}
              {view === "animation" ? <AnimationView {...viewProps} /> : null}
              {view === "scenarios" ? <ScenariosView {...viewProps} /> : null}
              {view === "analytics" ? <AnalyticsView {...viewProps} /> : null}
            </motion.div>
          </AnimatePresence>
        </main>

        <footer className="mt-auto border-t px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <p>PIDIAM v1.0 · DEXPI 2.0.1 · ISA-5.1 · ISO 10628</p>
            <p>
              {NAV.length} views · keys 1–9 ·{" "}
              {queryClient.getQueryCache().getAll().length} cached queries
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default function Page() {
  const [queryClient] = React.useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
          mutations: {
            retry: 0,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <Shell />
    </QueryClientProvider>
  );
}
