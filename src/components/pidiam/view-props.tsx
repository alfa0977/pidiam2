import type { ReactNode } from "react";

/** Props shared by PIDIAM views (provided by the shell in page.tsx). */
export type ViewKey =
  | "dashboard"
  | "digitize"
  | "review"
  | "editor"
  | "model"
  | "states"
  | "flow"
  | "animation"
  | "scenarios"
  | "analytics";

export interface PidiamViewProps {
  /** Active drawing id (null while loading / none selected). */
  pidId: string | null;
  /** Hash navigation. */
  navigate: (view: ViewKey) => void;
  /** Change the active drawing (header select / dashboard actions). */
  setActivePid: (id: string) => void;
  /** Query params from the hash (e.g. #/scenarios?run=xxx). */
  params: URLSearchParams;
}

export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-lg border border-dashed p-8 text-center">
      <p className="text-sm font-medium text-foreground">{title}</p>
      {hint ? <p className="max-w-sm text-xs text-muted-foreground">{hint}</p> : null}
      {action}
    </div>
  );
}
