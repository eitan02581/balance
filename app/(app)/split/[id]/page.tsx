import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowRight, MapPin, Plus } from "lucide-react"

import { Card } from "@/components/cards"
import { PageHeader, SectionTitle } from "@/components/page-header"
import { DeleteGroupButton, RemoveFromGroupButton, SettleButton, UndoSettlementButton } from "@/components/split-group"
import { SplitButton } from "@/components/split-panel"
import { TxActions, TxMeta } from "@/components/transaction-row"
import { addDays, dateLabelHe, formatILS, todayIL } from "@/lib/money"
import { accountLabel } from "@/lib/providers"
import { getSplitGroup } from "@/lib/queries"

export const dynamic = "force-dynamic"

const shortDate = (iso: string) => iso.slice(8, 10).replace(/^0/, "") + "." + iso.slice(5, 7).replace(/^0/, "")

export default async function SplitGroupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const d = await getSplitGroup(Number(id))
  if (!d) notFound()
  const { group, members, rows, balance, settlements } = d
  const charged = (r: (typeof rows)[number]) => -(r.tx.chargedAmount ?? r.tx.amount)
  const cost = rows.reduce((s, r) => s + charged(r), 0)
  const mine = rows.reduce((s, r) => s - r.tx.amount, 0)
  const dates = rows.map((r) => r.tx.transactionDate).sort()
  const paidPct = balance && balance.owed > 0 ? Math.min(100, Math.round((balance.paid / balance.owed) * 100)) : 0
  const nameOf = new Map(members.map((m) => [m.id, m.name]))

  const byCat = new Map<string, { label: string; n: number; total: number }>()
  for (const r of rows) {
    const key = r.category?.slug ?? "none"
    const e = byCat.get(key) ?? { label: r.category ? `${r.category.emoji} ${r.category.nameHe}` : "❔ לא מסווג", n: 0, total: 0 }
    e.n++
    e.total += charged(r)
    byCat.set(key, e)
  }
  const cats = [...byCat.values()].sort((a, b) => b.total - a.total)
  const addHref = `/split/new?${new URLSearchParams({ group: String(group.id), from: dates[0] ?? addDays(todayIL(), -14), to: dates.at(-1) ?? todayIL() })}`

  return (
    <>
      <PageHeader title={group.name} sub={`החלק שלי בכל הוצאה: ${Math.round(group.myRatio * 100)}% · עם ${members.map((m) => m.name).join(", ")}`}>
        <Link href="/split" className="flex items-center gap-1.5 text-sm font-bold text-green hover:text-green-deep">
          <ArrowRight className="size-4" /> כל הפיצולים
        </Link>
      </PageHeader>

      <section className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <div className="relative overflow-hidden rounded-3xl bg-linear-135 from-hero-from to-hero-to p-6 text-white shadow-[0_10px_30px_rgba(25,42,31,0.12)] sm:p-7">
          <div className="pointer-events-none absolute -bottom-28 -left-16 size-64 rounded-full bg-lime opacity-[0.14]" />
          {dates.length ? (
            <div className="flex items-center gap-1.5 text-[13px] font-bold text-lime">
              <MapPin className="size-4" /> {shortDate(dates[0])} – {shortDate(dates.at(-1)!)}
            </div>
          ) : null}
          <div className="mt-3 flex flex-col gap-2">
            {members.map((m) => (
              <div key={m.id} className="flex items-center gap-3 rounded-2xl bg-white/10 p-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-amber font-black text-[#4b3510]">{m.name.slice(0, 1)}</span>
                <div className="grow">
                  <div className="text-[13px] text-white/75">{m.balance.open > 0 ? `${m.name} חייב לי` : `${m.name} סגר הכל`}</div>
                  <div className="text-[28px] leading-tight font-black tabular-nums">{formatILS(m.balance.open)}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {[
              ["עלות כוללת", formatILS(cost)],
              ["החלק שלי", formatILS(mine)],
              ["עסקאות", String(rows.length)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-2xl bg-white/8 px-3 py-2">
                <div className="text-[12px] text-white/65">{k}</div>
                <div className="font-bold tabular-nums">{v}</div>
              </div>
            ))}
          </div>
          <div className="mt-4">
            <div className="mb-1.5 flex justify-between text-[13px] text-white/75">
              <span>הוחזר</span>
              <span className="tabular-nums">{paidPct}%</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-white/15">
              <div className="h-full rounded-full bg-lime" style={{ width: `${paidPct}%` }} />
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <SettleButton people={members.map((m) => ({ id: m.id, name: m.name, open: m.balance.open }))} groupId={group.id} className="grow" />
            <Link href={addHref} className="flex h-12 grow items-center justify-center gap-2 rounded-2xl border border-border bg-card px-5 font-bold transition-colors hover:bg-muted">
              <Plus className="size-5" /> הוספת הוצאות
            </Link>
          </div>
          <Card className="flex flex-col gap-1 py-3">
            <div className="mb-1 font-extrabold">לפי סוג</div>
            {cats.map((c) => (
              <div key={c.label} className="flex items-center justify-between gap-3 py-1.5">
                <div>
                  <div className="font-semibold">{c.label}</div>
                  <div className="text-[12px] text-muted-foreground">{c.n} עסקאות</div>
                </div>
                <div className="font-black tabular-nums">{formatILS(c.total)}</div>
              </div>
            ))}
            {cats.length === 0 ? <div className="text-sm text-muted-foreground">אין עדיין הוצאות בקבוצה.</div> : null}
          </Card>
        </div>
      </section>

      <SectionTitle title={`ההוצאות (${rows.length})`} />
      <Card className="flex flex-col divide-y divide-border py-2">
        {rows.map(({ tx, account }) => (
          <div key={tx.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 grow">
              <div className="truncate font-bold">{tx.merchantName || tx.description || "—"}</div>
              <TxMeta tx={tx} source={account ? accountLabel(account) : tx.providerId} />
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <div className="text-end">
                <div className="font-black tabular-nums">{formatILS(-tx.amount)}</div>
                <div className="text-[12px] text-muted-foreground tabular-nums">מתוך {formatILS(-(tx.chargedAmount ?? tx.amount))}</div>
              </div>
              <SplitButton tx={tx} />
              <TxActions tx={tx} source={account ? accountLabel(account) : tx.providerId} />
              <RemoveFromGroupButton txId={tx.id} />
            </div>
          </div>
        ))}
        {rows.length === 0 ? <div className="py-4 text-sm text-muted-foreground">אין הוצאות. הוסיפו מהכפתור למעלה.</div> : null}
      </Card>

      {settlements.length ? (
        <>
          <SectionTitle title="החזרים" />
          <Card className="flex flex-col divide-y divide-border py-2">
            {settlements.map((s) => (
              <div key={s.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 grow">
                  <div className="font-bold">{nameOf.get(s.personId) ?? "—"} החזיר</div>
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

      <div className="mt-8 flex justify-end">
        <DeleteGroupButton id={group.id} />
      </div>
    </>
  )
}
