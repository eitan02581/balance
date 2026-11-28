import Link from "next/link"
import { ChevronLeft, Plane, Plus, Users } from "lucide-react"

import { Card } from "@/components/cards"
import { PageHeader, SectionTitle } from "@/components/page-header"
import { DeletePersonButton, SettleButton, UndoSettlementButton } from "@/components/split-group"
import { SplitButton } from "@/components/split-panel"
import { TxActions, TxMeta } from "@/components/transaction-row"
import { Button } from "@/components/ui/button"
import { dateLabelHe, formatILS } from "@/lib/money"
import { accountLabel } from "@/lib/providers"
import { getSplitOverview } from "@/lib/queries"
import { owed } from "@/lib/split"
import { cn } from "@/lib/utils"

export const dynamic = "force-dynamic"

const shortDate = (iso: string) => iso.slice(8, 10).replace(/^0/, "") + "." + iso.slice(5, 7).replace(/^0/, "")

export default async function SplitPage() {
  const o = await getSplitOverview()
  const nameOf = new Map(o.people.map((p) => [p.id, p.name]))
  const people = o.people.map((p) => ({ ...p, balance: o.balances.people.get(p.id) ?? { owed: 0, paid: 0, open: 0, n: 0 } })).sort((a, b) => b.balance.open - a.balance.open)
  const owing = people.filter((p) => p.balance.open > 0)

  return (
    <>
      <PageHeader title="הוצאות משותפות" sub="מה שילמתי בשביל אחרים. בהוצאות נספר רק החלק שלי.">
        <Button asChild size="lg" className="rounded-xl font-bold">
          <Link href="/split/new">
            <Plus /> טיול / אירוע חדש
          </Link>
        </Button>
      </PageHeader>

      <section className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <div className="relative overflow-hidden rounded-3xl bg-linear-135 from-hero-from to-hero-to p-6 text-white shadow-[0_10px_30px_rgba(25,42,31,0.12)] sm:p-7">
          <div className="pointer-events-none absolute -bottom-28 -left-16 size-64 rounded-full bg-lime opacity-[0.14]" />
          <div className="text-[13px] font-bold text-white/75">חייבים לי עכשיו</div>
          <div className="mt-2 text-[42px] leading-none font-black text-lime tabular-nums sm:text-[50px]">{formatILS(o.balances.total)}</div>
          <div className="mt-3 text-[14px] text-white/80">{owing.length ? `${owing.length === 1 ? "אדם אחד" : `${owing.length} אנשים`} · ${owing.reduce((s, p) => s + p.balance.n, 0)} עסקאות פתוחות` : "אף אחד לא חייב כלום כרגע."}</div>
          {owing.length ? <SettleButton people={owing.map((p) => ({ id: p.id, name: p.name, open: p.balance.open }))} groupId={null} className="mt-5 w-full sm:w-auto" /> : null}
        </div>

        <Card className="flex flex-col gap-1">
          <div className="mb-1 flex items-center gap-2 font-extrabold">
            <Users className="size-4 text-muted-foreground" /> לפי אדם
          </div>
          {people.length === 0 ? <div className="py-2 text-sm text-muted-foreground">עוד לא פיצלת עם אף אחד. לחצו "פיצול" ליד כל הוצאה, או צרו טיול.</div> : null}
          {people.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-amber font-black text-[#4b3510]">{p.name.slice(0, 1)}</span>
              <div className="min-w-0 grow">
                <div className="font-bold">{p.name}</div>
                <div className="text-[13px] text-muted-foreground">
                  {p.balance.n} עסקאות · החזיר {formatILS(p.balance.paid)} מתוך {formatILS(p.balance.owed)}
                </div>
              </div>
              <div className={cn("text-lg font-black tabular-nums", p.balance.open > 0 ? "text-amber-ink" : "text-green")}>{p.balance.open > 0 ? formatILS(p.balance.open) : "סגור ✓"}</div>
              <DeletePersonButton id={p.id} name={p.name} open={p.balance.open} />
            </div>
          ))}
        </Card>
      </section>

      <SectionTitle title="טיולים ואירועים" />
      {o.groups.length === 0 ? (
        <Card className="text-sm text-muted-foreground">
          אין עדיין. <Link href="/split/new" className="font-bold text-green underline">צרו טיול</Link> ובחרו בבת אחת את כל ההוצאות שהיו משותפות.
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {o.groups.map(({ group, memberIds, span, balance }) => {
            const paidPct = balance && balance.owed > 0 ? Math.min(100, Math.round((balance.paid / balance.owed) * 100)) : 0
            return (
              <Link key={group.id} href={`/split/${group.id}`} className="group flex flex-col gap-3 rounded-3xl border border-[#edf0ee] bg-card p-5 shadow-card transition-colors duration-200 hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none">
                <div className="flex items-center gap-2.5">
                  <span className="flex size-10 items-center justify-center rounded-xl bg-[#f1ebfc] text-[#6a4bb0]">
                    <Plane className="size-5" />
                  </span>
                  <div className="min-w-0 grow">
                    <div className="truncate font-extrabold">{group.name}</div>
                    <div className="text-[13px] text-muted-foreground">
                      {span ? `${shortDate(span.from)} – ${shortDate(span.to)} · ` : ""}
                      {memberIds.map((id) => nameOf.get(id)).join(", ")}
                    </div>
                  </div>
                  <ChevronLeft className="size-4 text-muted-foreground" />
                </div>
                <div className="flex items-baseline justify-between">
                  <span className="text-[13px] text-muted-foreground">{balance && balance.open > 0 ? "חייבים לי" : "סגור"}</span>
                  <span className={cn("text-2xl font-black tabular-nums", balance && balance.open > 0 ? "text-amber-ink" : "text-green")}>{formatILS(balance?.open ?? 0)}</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted" aria-label={`הוחזר ${paidPct}%`}>
                  <div className="h-full rounded-full bg-green" style={{ width: `${paidPct}%` }} />
                </div>
                <div className="text-[12px] text-muted-foreground">
                  עלה {formatILS(span?.cost ?? 0)} · החלק שלי {formatILS(span?.mine ?? 0)} · {balance?.n ?? 0} עסקאות
                </div>
              </Link>
            )
          })}
        </div>
      )}

      {o.singles.length ? (
        <>
          <SectionTitle title="פיצולים בודדים" />
          <Card className="flex flex-col divide-y divide-border py-2">
            {o.singles.map(({ tx, share, account }) => (
              <div key={`${tx.id}-${share.personId}`} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 grow">
                  <div className="truncate font-bold">{tx.merchantName || tx.description || "—"}</div>
                  <TxMeta tx={tx} source={account ? accountLabel(account) : tx.providerId} />
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="text-[13px] text-amber-ink">
                    {nameOf.get(share.personId)} {(tx.chargedAmount ?? tx.amount) > 0 ? "מקבל מההחזר" : "חייב"} <b className="tabular-nums">{formatILS(Math.abs(owed(share.ratio, tx.chargedAmount ?? tx.amount, tx.amount, tx.sharedRatio)))}</b>
                  </span>
                  <SplitButton tx={tx} />
                  <TxActions tx={tx} source={account ? accountLabel(account) : tx.providerId} />
                </div>
              </div>
            ))}
          </Card>
        </>
      ) : null}

      {o.settlements.length ? (
        <>
          <SectionTitle title="החזרים שקיבלתי" />
          <Card className="flex flex-col divide-y divide-border py-2">
            {o.settlements.map((s) => (
              <div key={s.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 grow">
                  <div className="font-bold">{nameOf.get(s.personId)} החזיר</div>
                  <div className="text-[13px] text-muted-foreground">
                    {dateLabelHe(s.date)} · {s.transactionId ? "מקושר להעברה (לא נספר כהכנסה)" : "בלי העברה"}
                  </div>
                </div>
                <span className="font-black text-green tabular-nums">{formatILS(s.amount)}</span>
                <UndoSettlementButton id={s.id} />
              </div>
            ))}
          </Card>
        </>
      ) : null}
    </>
  )
}
