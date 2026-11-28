import { DashboardSkeleton, HeaderSkeleton } from "@/components/page-skeleton"

/** Route-level skeleton: shown instantly while the next page's data loads. */
export default function Loading() {
  return (
    <div className="animate-in fade-in duration-200">
      <HeaderSkeleton />
      <DashboardSkeleton />
    </div>
  )
}
