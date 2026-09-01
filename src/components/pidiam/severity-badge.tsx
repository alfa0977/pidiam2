import type { ValidationViolation } from "@/lib/pidiam/types";
import { CircleX, Info, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

export function SeverityBadge({
  severity,
  className,
}: {
  severity: ValidationViolation["severity"];
  className?: string;
}) {
  if (severity === "error") {
    return (
      <span
        role="img"
        aria-label="Error"
        className={cn("inline-flex text-rose-400", className)}
      >
        <CircleX className="h-4 w-4" />
      </span>
    );
  }
  if (severity === "warning") {
    return (
      <span
        role="img"
        aria-label="Warning"
        className={cn("inline-flex text-amber-400", className)}
      >
        <TriangleAlert className="h-4 w-4" />
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label="Info"
      className={cn("inline-flex text-slate-400", className)}
    >
      <Info className="h-4 w-4" />
    </span>
  );
}
