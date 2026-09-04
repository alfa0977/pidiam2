"use client";

/**
 * PIDIAM UI store (Zustand): active view (hash-routed), selected drawing,
 * role simulation, and cross-view notifications.
 */

import { create } from "zustand";

export type ViewId =
  | "dashboard"
  | "digitize"
  | "review"
  | "model"
  | "states"
  | "flow"
  | "animation"
  | "scenarios"
  | "analytics";

export type Role = "admin" | "engineer" | "operator" | "trainee" | "auditor";

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  admin: "Full access — manage drawings, scenarios, users",
  engineer: "Review & approve digitization, author scenarios",
  operator: "Run solver, what-if studies, override states",
  trainee: "Run training scenarios, view animation",
  auditor: "Read-only access to all analytics and audit trails",
};

export const VIEW_TITLES: Record<ViewId, string> = {
  dashboard: "Operations Dashboard",
  digitize: "Digitize P&ID",
  review: "Detection Review",
  model: "Model & Graph",
  states: "State Inference",
  flow: "Hydraulic Flow",
  animation: "Animation Studio",
  scenarios: "Training Scenarios",
  analytics: "Analytics",
};

interface PidiamState {
  view: ViewId;
  pidId: string | null;
  role: Role;
  sidebarOpen: boolean;
  setView: (v: ViewId, opts?: { pidId?: string | null }) => void;
  setPid: (pidId: string | null) => void;
  setRole: (role: Role) => void;
  toggleSidebar: () => void;
}

function viewFromHash(): ViewId {
  if (typeof window === "undefined") return "dashboard";
  const h = window.location.hash.replace(/^#\/?/, "").split("?")[0];
  const valid: ViewId[] = [
    "dashboard", "digitize", "review", "model", "states",
    "flow", "animation", "scenarios", "analytics",
  ];
  return (valid.includes(h as ViewId) ? h : "dashboard") as ViewId;
}

export function applyHash(view: ViewId, pidId?: string | null) {
  if (typeof window === "undefined") return;
  const q = pidId ? `?pid=${encodeURIComponent(pidId)}` : "";
  const target = `#/${view}${q}`;
  if (window.location.hash !== target) {
    window.history.replaceState(null, "", target);
  }
}

export const usePidiamStore = create<PidiamState>((set) => ({
  view: "dashboard",
  pidId: null,
  role: "engineer",
  sidebarOpen: false,
  setView: (v, opts) => {
    applyHash(v, opts?.pidId);
    set((s) => ({
      view: v,
      pidId: opts?.pidId !== undefined ? opts.pidId : s.pidId,
      sidebarOpen: false,
    }));
  },
  setPid: (pidId) => {
    applyHash(usePidiamStore.getState().view, pidId);
    set({ pidId });
  },
  setRole: (role) => set({ role }),
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
}));

// sync from hash on load / hashchange
if (typeof window !== "undefined") {
  const sync = () => {
    const v = viewFromHash();
    const pid = new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("pid");
    const st = usePidiamStore.getState();
    if (st.view !== v || (pid && pid !== st.pidId)) {
      usePidiamStore.setState({ view: v, pidId: pid ?? st.pidId });
    }
  };
  sync();
  window.addEventListener("hashchange", sync);
}
