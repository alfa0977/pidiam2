import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

function levelClass(level: string): string {
  const l = level.toLowerCase();
  if (l.includes("beginner") || l.includes("easy") || l.includes("basic"))
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-400";
  if (l.includes("advanced") || l.includes("hard") || l.includes("expert"))
    return "border-rose-500/30 bg-rose-500/10 text-rose-400";
  if (l.includes("intermediate") || l.includes("medium"))
    return "border-amber-500/30 bg-amber-500/10 text-amber-400";
  return "border-slate-500/30 bg-slate-500/10 text-slate-300";
}

export function DifficultyBadge({
  level,
  className,
}: {
  level: string;
  className?: string;
}) {
  return (
    <Badge
      variant="outline"
      className={cn("capitalize", levelClass(level), className)}
    >
      {level}
    </Badge>
  );
}
