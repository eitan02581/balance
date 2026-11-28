"use client"

import { useEffect, useOptimistic, useTransition } from "react"
import { useRouter } from "next/navigation"

import { INCLUDE_NOT_COUNTED_COOKIE } from "@/lib/month"
import { formatILS } from "@/lib/money"
import { cn } from "@/lib/utils"
import { Spinner } from "@/components/ui/spinner"

/** Checkbox: also count purchases set to "not counted". A cookie, so the choice holds across pages and months. */
export function NotCountedToggle({ on, amount, className }: { on: boolean; amount: number; className?: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [checked, setChecked] = useOptimistic(on)
  // the new numbers take a moment (server refresh): dim the page until they land (globals.css: main[data-pending])
  useEffect(() => {
    const main = document.querySelector("main")
    main?.toggleAttribute("data-pending", pending)
    return () => main?.removeAttribute("data-pending")
  }, [pending])
  return (
    <label aria-busy={pending} className={cn("inline-flex cursor-pointer items-center gap-2 text-[13px] font-semibold text-muted-foreground", className)}>
      {pending ? <Spinner className="text-green" /> : null}
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => {
          const next = e.target.checked
          document.cookie = next ? `${INCLUDE_NOT_COUNTED_COOKIE}=1; path=/; max-age=31536000; samesite=lax` : `${INCLUDE_NOT_COUNTED_COOKIE}=; path=/; max-age=0`
          start(() => {
            setChecked(next)
            router.refresh()
          })
        }}
        className={cn("size-4 accent-green", pending && "hidden")}
      />
      לכלול קניות שסימנתם &quot;לא נספר&quot; ({formatILS(amount)}){pending ? " · מעדכן…" : ""}
    </label>
  )
}
