import { cookies } from "next/headers"
import Link from "next/link"
import { CreditCard, ExternalLink, FileUp } from "lucide-react"

import { Card } from "@/components/cards"
import { AccountForm } from "@/components/forms/account-form"
import { NotCountedToggle } from "@/components/not-counted-toggle"
import { PageHeader, SectionTitle } from "@/components/page-header"
import { ProviderLogo } from "@/components/provider-logo"
import { SyncButton } from "@/components/sync-button"
import { billingMonthKey, chargesByOwner, nextCardCharge } from "@/lib/card-charges"
import { INCLUDE_NOT_COUNTED_COOKIE } from "@/lib/month"
import { formatILS, monthKey, monthNameHe, relativeTimeHe, todayIL } from "@/lib/money"
import { matchesOwner, OWNER_FILTERS, OWNERS, parseOwner, parseOwnerFilter } from "@/lib/owners"
import { accountLabel, ACCOUNT_TYPE_HE, connectionHealth, providerHe } from "@/lib/providers"
import { getAccountsWithHealth, getLastSync } from "@/lib/queries"
import { cn } from "@/lib/utils"

export const dynamic = "force-dynamic"

const TONE = { ok: "bg-soft text-green-deep", warn: "bg-amber-soft text-amber-ink", bad: "bg-[#fde8e6] text-[#a13a31]" }


const FILTER_HE = { all: "כולם", p1: OWNERS.p1, p2: OWNERS.p2 }

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ owner?: string }> }) {
  const filter = parseOwnerFilter((await searchParams).owner)
  const includeNotCounted = (await cookies()).has(INCLUDE_NOT_COUNTED_COOKIE)
  const month = monthKey()
  const [all, sync] = await Promise.all([getAccountsWithHealth(month), getLastSync()])
  const rows = all.filter((r) => matchesOwner(r.account.owner, filter))
  const banks = rows.filter((r) => r.account.accountType === "CHECKING" || r.account.accountType === "SAVINGS")
  const cards = rows.filter((r) => r.account.accountType === "CARD")
  const others = rows.filter((r) => !banks.includes(r) && !cards.includes(r)) // loans, securities…
  const cardNotCounted = cards.reduce((s, r) => s + r.monthNotCounted, 0)
  const spendOf = (r: (typeof rows)[number]) => r.monthSpend + (includeNotCounted ? r.monthNotCounted : 0)
  const cardSpend = cards.reduce((s, r) => s + spendOf(r), 0)
  const cardTxCount = cards.reduce((s, r) => s + r.monthTxCount, 0)
  const nextCharge = chargesByOwner(cards.map((r) => ({ owner: r.account.owner, amount: nextCardCharge(r.account.raw) })))
  const billingMonth = monthNameHe(billingMonthKey(todayIL()))

  const Item = ({ r, card }: { r: (typeof rows)[number]; card: boolean }) => {
    const h = connectionHealth(r.connection?.status, r.connection?.expiryDate)
    const owner = parseOwner(r.account.owner)
    const charge = card ? nextCardCharge(r.account.raw) : null
    return (
      <Card className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <ProviderLogo providerId={r.account.providerId} size={44} />
            <div>
            <div className="text-xs font-bold text-muted-foreground">{providerHe(r.account.providerId)}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2">
              <span className="text-lg font-extrabold">{accountLabel(r.account)}</span>
              {owner ? <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold text-muted-foreground">{OWNERS[owner]}</span> : null}
            </div>
            <div className="mt-0.5 text-[13px] text-muted-foreground">
              {ACCOUNT_TYPE_HE[r.account.accountType] ?? r.account.accountType}
              {r.account.accountNumber ? ` · ···${r.account.accountNumber.slice(-4)}` : ""}
              {r.account.role === "savings" ? " · מסומן כחיסכון" : r.account.role === "ignore" ? " · מתעלמים" : ""}
            </div>
            </div>
          </div>
          <span className={cn("rounded-full px-3 py-1 text-xs font-bold", TONE[h.tone])}>{h.label}</span>
        </div>
        {card ? (
          <>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <Stat tone="charge" label={`יחויב ב${billingMonth}`} value={charge != null ? formatILS(charge) : "—"} />
              <Stat label={`הוצאות ${monthNameHe(month)}`} value={formatILS(spendOf(r))} sub={`${r.monthTxCount} עסקאות${r.monthNotCounted > 0 ? (includeNotCounted ? ` · כולל ${formatILS(r.monthNotCounted)} לא נספר` : ` · ועוד ${formatILS(r.monthNotCounted)} לא נספר`) : ""}`} />
            </div>
            <div className="mt-2 text-[12px] text-muted-foreground">הבנק עודכן {relativeTimeHe(r.connection?.lastFetchedAt)}</div>
          </>
        ) : (
          <div className="mt-4 flex items-end justify-between">
            <div>
              <div className="text-xs text-muted-foreground">יתרה</div>
              <div className="text-2xl font-black">{r.account.balance != null ? formatILS(r.account.balance) : "—"}</div>
            </div>
            <div className="text-end text-[13px] text-muted-foreground">הבנק עודכן {relativeTimeHe(r.connection?.lastFetchedAt)}</div>
          </div>
        )}
        <AccountForm account={r.account} />
      </Card>
    )
  }

  return (
    <>
      <PageHeader title="חשבונות וכרטיסים" sub="כל מקורות המידע המחוברים דרך Open Finance.">
        <SyncButton label={sync.lastOkAt ? `Balance עודכן ${relativeTimeHe(sync.lastOkAt)}` : "עדיין לא סונכרן"} />
      </PageHeader>

      {all.length > 0 ? (
        <Card className="p-5 sm:p-6">
          <nav className="flex gap-2" aria-label="של מי">
            {OWNER_FILTERS.map((f) => (
              <Link
                key={f}
                href={f === "all" ? "/accounts" : `/accounts?owner=${f}`}
                aria-current={f === filter ? "page" : undefined}
                className={cn("rounded-full border px-4 py-1.5 text-sm font-bold", f === filter ? "border-green bg-soft text-green-deep" : "border-border bg-card text-muted-foreground hover:bg-muted")}
              >
                {FILTER_HE[f]}
              </Link>
            ))}
          </nav>
          {cards.length > 0 ? (
            <>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {nextCharge.known ? (
                  <Stat big tone="charge" icon label={`יירד מהבנק בתחילת ${billingMonth}`} value={formatILS(nextCharge.total)} sub="מה שחברות האשראי יחייבו, כולל הכל" />
                ) : null}
                <Stat big label={`הוצאות ${monthNameHe(month)} בכרטיסים${includeNotCounted ? " · כולל לא נספר" : ""}`} value={formatILS(cardSpend)} sub={`${cardTxCount} עסקאות ב־${cards.filter((r) => r.monthTxCount > 0).length} כרטיסים`} />
              </div>
              {cardNotCounted > 0 ? <NotCountedToggle on={includeNotCounted} amount={cardNotCounted} className="mt-4" /> : null}
              {nextCharge.known ? (
                <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
                  {cardNotCounted > 0 && !includeNotCounted
                    ? `למה החיוב גבוה מההוצאות? ${formatILS(cardNotCounted)} בקניות שסימנתם "לא נספר" עדיין מחויבים בכרטיס. `
                    : ""}
                  שאר ההפרש: עסקאות מהימים האחרונים שעוד לא נקלטו, תשלומים מחודשים קודמים וזיכויים.
                </p>
              ) : null}
            </>
          ) : null}
        </Card>
      ) : null}

      {all.length === 0 ? <Card className="text-sm text-muted-foreground">עדיין אין חשבונות. לחצו על סנכרון כדי למשוך אותם מ־Financy.</Card> : null}
      {all.length > 0 && rows.length === 0 ? <Card className="mt-4 text-sm text-muted-foreground">אין חשבונות של {FILTER_HE[filter]}. אפשר לשייך חשבון בבחירת &quot;של מי?&quot; בכרטיס שלו.</Card> : null}

      {banks.length > 0 ? (
        <>
          <SectionTitle title="חשבונות בנק" />
          <section className="grid gap-4 md:grid-cols-2">
            {banks.map((r) => (
              <Item key={r.account.id} r={r} card={false} />
            ))}
          </section>
        </>
      ) : null}

      {cards.length > 0 ? (
        <>
          <SectionTitle title="כרטיסי אשראי" />
          <section className="grid gap-4 md:grid-cols-2">
            {cards.map((r) => (
              <Item key={r.account.id} r={r} card />
            ))}
          </section>
        </>
      ) : null}

      {others.length > 0 ? (
        <>
          <SectionTitle title="הלוואות והשקעות (לא נספרות כהוצאה)" />
          <section className="grid gap-4 md:grid-cols-2">
            {others.map((r) => (
              <Item key={r.account.id} r={r} card={false} />
            ))}
          </section>
        </>
      ) : null}

      <SectionTitle title="כללי ניקוי נתונים" />
      <Card className="text-sm leading-relaxed text-muted-foreground">
        <ul className="list-disc space-y-1 ps-5">
          <li>החיוב החודשי של כרטיס האשראי בחשבון הבנק לא נספר. העסקאות בכרטיס הן ההוצאה.</li>
          <li>העברות בין החשבונות שלכם (סכום זהה, עד 3 ימים הפרש) אינן הוצאה ואינן הכנסה.</li>
          <li>חשבון שמסומן כ"חיסכון / השקעות" נחשב לחיסכון, לא לצריכה.</li>
          <li>זיכויים בכרטיס מקטינים את ההוצאה בקטגוריה שלהם.</li>
        </ul>
        <Link href="/import" className="mt-4 me-6 inline-flex items-center gap-1.5 font-bold text-green hover:text-green-deep">
          <FileUp className="size-4" /> ייבוא היסטוריה מקובץ
        </Link>
        <a href="https://open-finance.ai" target="_blank" rel="noreferrer" className="mt-4 inline-flex items-center gap-1.5 font-bold text-green hover:text-green-deep">
          חיבור או חידוש חשבון באפליקציית Financy <ExternalLink className="size-4" />
        </a>
      </Card>
    </>
  )
}

function Stat({ label, value, sub, big = false, icon = false, tone }: { label: string; value: string; sub?: string; big?: boolean; icon?: boolean; tone?: "charge" }) {
  return (
    <div className={cn("rounded-2xl p-4", tone === "charge" ? "bg-amber-soft" : "bg-muted/60")}>
      <div className={cn("flex items-center gap-1.5 text-[13px] font-bold", tone === "charge" ? "text-amber-ink" : "text-muted-foreground")}>
        {icon ? <CreditCard className="size-4" aria-hidden /> : null}
        {label}
      </div>
      <div className={cn("mt-1 font-black tabular-nums", big ? "text-[28px] leading-tight sm:text-[32px]" : "text-xl")}>{value}</div>
      {sub ? <div className="mt-0.5 text-[12px] text-muted-foreground">{sub}</div> : null}
    </div>
  )
}
