import { Skeleton } from "@/components/ui/skeleton"
import { LoadingLine } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

/**
 * Loading scaffolds, shaped like the content they stand in for. Used by the route loading.tsx and by
 * <Suspense key={params}> boundaries, so changing a month / year / filter shows the skeleton again
 * instead of leaving the old numbers on screen.
 */

export function HeaderSkeleton() {
  return (
    <div className="mb-6 flex items-center justify-between">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-56 rounded-xl" />
        <Skeleton className="h-4 w-72 rounded-lg" />
      </div>
      <Skeleton className="h-11 w-40 rounded-full" />
    </div>
  )
}

export function KpiSkeleton({ count = 4, className }: { count?: number; className?: string }) {
  return (
    <div className={cn("grid grid-cols-2 gap-4 lg:grid-cols-4", className)}>
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} className="h-28 rounded-3xl" />
      ))}
    </div>
  )
}

/** Transaction-like rows: name + meta on one side, amount on the other. */
export function RowsSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="flex flex-col divide-y divide-border">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center justify-between gap-3 py-3">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-4 w-44 rounded-md" />
            <Skeleton className="h-3 w-28 rounded-md" />
          </div>
          <Skeleton className="h-4 w-16 rounded-md" />
        </div>
      ))}
    </div>
  )
}

export function PanelSkeleton({ rows = 6, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("rounded-3xl border border-[#edf0ee] bg-card p-5 shadow-card sm:p-6", className)}>
      <RowsSkeleton rows={rows} />
    </div>
  )
}

function TitleSkeleton() {
  return <Skeleton className="mt-7 mb-3 h-6 w-40 rounded-lg" />
}

/** Home page body (everything under the header). */
export function DashboardSkeleton() {
  return (
    <div className="animate-in fade-in duration-200">
      <LoadingLine className="mb-4" />
      <div className="grid gap-4 lg:grid-cols-[1.45fr_0.9fr_0.9fr]">
        <Skeleton className="h-52 rounded-3xl" />
        <Skeleton className="h-52 rounded-3xl" />
        <Skeleton className="h-52 rounded-3xl" />
      </div>
      <Skeleton className="mt-4 h-28 rounded-3xl" />
      <TitleSkeleton />
      <div className="grid gap-4 lg:grid-cols-[1.4fr_0.8fr]">
        <Skeleton className="h-[420px] rounded-3xl" />
        <div className="flex flex-col gap-4">
          <Skeleton className="h-40 rounded-3xl" />
          <Skeleton className="h-12 rounded-2xl" />
          <Skeleton className="h-24 rounded-3xl" />
        </div>
      </div>
    </div>
  )
}

/** Expenses page: KPI tiles + category cards. */
export function ExpensesSummarySkeleton() {
  return (
    <div className="animate-in fade-in duration-200">
      <LoadingLine className="mb-4" />
      <KpiSkeleton />
      <TitleSkeleton />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-36 rounded-3xl" />
        ))}
      </div>
    </div>
  )
}

/** History page body: KPI tiles + month rows. */
export function HistorySkeleton() {
  return (
    <div className="animate-in fade-in duration-200">
      <LoadingLine className="mb-4" />
      <KpiSkeleton />
      <PanelSkeleton className="mt-4" rows={6} />
    </div>
  )
}
