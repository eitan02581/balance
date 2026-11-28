import Link from "next/link"
import { ArrowRight } from "lucide-react"

import { PageHeader } from "@/components/page-header"
import { GroupBuilder, type CandidateRow } from "@/components/split-group"
import { addDays, todayIL } from "@/lib/money"
import { getSplitCandidates, getSplitOverview } from "@/lib/queries"

export const dynamic = "force-dynamic"

const ISO = /^\d{4}-\d{2}-\d{2}$/

/** Charged abroad: Financy's original currency (or a still-pending charge in its own currency). */
function isForeign(tx: CandidateRow["tx"]) {
  const raw = tx.raw as { amount?: { originalAmount?: { currency?: string } } } | null
  const cur = raw?.amount?.originalAmount?.currency ?? tx.currency
  return !!cur && cur !== "ILS"
}

export default async function NewSplitGroupPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; group?: string }> }) {
  const sp = await searchParams
  const to = sp.to && ISO.test(sp.to) ? sp.to : todayIL()
  const from = sp.from && ISO.test(sp.from) ? sp.from : addDays(to, -14)
  const [rows, overview] = await Promise.all([getSplitCandidates(from, to), getSplitOverview()])
  const groupNames = new Map(overview.groups.map((g) => [g.group.id, g.group.name]))
  const target = sp.group ? overview.groups.find((g) => g.group.id === Number(sp.group))?.group ?? null : null
  const candidates: CandidateRow[] = rows.map((r) => ({ ...r, foreign: isForeign(r.tx), groupName: r.tx.splitGroupId ? (groupNames.get(r.tx.splitGroupId) ?? null) : null }))
  return (
    <>
      <PageHeader title={target ? `הוספה ל${target.name}` : "טיול / אירוע חדש"} sub={target ? "סמנו עוד הוצאות שהיו משותפות." : "בוחרים עם מי, איך מחלקים, ומסמנים את ההוצאות. רק החלק שלך ייספר בהוצאות."}>
        <Link href={target ? `/split/${target.id}` : "/split"} className="flex items-center gap-1.5 text-sm font-bold text-green hover:text-green-deep">
          <ArrowRight className="size-4" /> חזרה
        </Link>
      </PageHeader>
      <GroupBuilder rows={candidates} people={overview.people} from={from} to={to} group={target ? { id: target.id, name: target.name } : null} />
    </>
  )
}
