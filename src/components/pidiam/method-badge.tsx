import type { InferenceMethod } from "@/lib/pidiam/types";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const METHODS: Record<InferenceMethod, string> = {
  explicit: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
  signal: "border-amber-500/30 bg-amber-500/10 text-amber-400",
  graph: "border-slate-500/30 bg-slate-500/10 text-slate-300",
  type_default: "border-slate-500/30 bg-slate-500/10 text-slate-400",
  override: "border-amber-400/50 bg-amber-400/15 text-amber-300",
};

export function MethodBadge({
  method,
  className,
}: {
  method: InferenceMethod;
  className?: string;
}) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "font-mono text-[10px] tracking-wide",
        METHODS[method] ?? METHODS.type_default,
        className,
      )}
    >
      {method === "type_default" ? "default" : method}
    </Badge>
  );
}
