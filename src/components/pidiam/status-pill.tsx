import type { DrawingStatus } from "@/lib/pidiam/types";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const STATUS_CLS: Record<DrawingStatus, { cls: string; dot: string; label: string }> = {
  uploaded: {
    cls: "border-slate-500/30 bg-slate-500/10 text-slate-300",
    dot: "bg-slate-400",
    label: "Uploaded",
  },
  processing: {
    cls: "border-amber-500/30 bg-amber-500/10 text-amber-400",
    dot: "bg-amber-400 animate-pulse",
    label: "Processing",
  },
  review: {
    cls: "border-amber-500/30 bg-amber-500/10 text-amber-400",
    dot: "bg-amber-400",
    label: "In review",
  },
  approved: {
    cls: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
    dot: "bg-emerald-400",
    label: "Approved",
  },
  rejected: {
    cls: "border-rose-500/30 bg-rose-500/10 text-rose-400",
    dot: "bg-rose-400",
    label: "Rejected",
  },
};

export function StatusPill({
  status,
  className,
}: {
  status: DrawingStatus;
  className?: string;
}) {
  const s = STATUS_CLS[status] ?? STATUS_CLS.uploaded;
  return (
    <Badge variant="outline" className={cn(s.cls, className)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", s.dot)} aria-hidden />
      {s.label}
    </Badge>
  );
}
