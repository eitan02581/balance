import { Loader2 } from "lucide-react"

import { cn } from "@/lib/utils"

/** Small spinning indicator for anything waiting on the server. Same size as the icons it replaces. */
export function Spinner({ className }: { className?: string }) {
  return <Loader2 role="status" aria-label="טוען" className={cn("size-4 shrink-0 animate-spin motion-reduce:animate-[spin_1.5s_linear_infinite]", className)} />
}

/** "Loading…" with a spinner, for panels and pages while their data arrives. */
export function LoadingLine({ label = "טוען…", className }: { label?: string; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2 text-sm font-semibold text-muted-foreground", className)}>
      <Spinner className="text-green" /> {label}
    </div>
  )
}
