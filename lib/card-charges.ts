/** What each credit card will take from the bank on its next billing day, from Financy's "interimBooked" card balance. */
import { num } from "@/lib/financy/types"

type RawBalance = { balanceType?: string; balanceAmount?: { amount?: string | number } }

/** null when the source doesn't report it (scraper data, demo cards without balances). */
export function nextCardCharge(raw: unknown): number | null {
  const balances = (raw as { balances?: RawBalance[] } | null)?.balances
  const b = Array.isArray(balances) ? balances.find((x) => x.balanceType === "interimBooked") : undefined
  return num(b?.balanceAmount?.amount)
}

/** Each partner's and everyone's (unassigned and joint cards count only in the total). */
export function chargesByOwner(cards: { owner: string | null; amount: number | null }[]) {
  const sum = (f: (c: (typeof cards)[number]) => boolean) => Math.round(cards.filter(f).reduce((s, c) => s + (c.amount ?? 0), 0) * 100) / 100
  return { total: sum(() => true), p1: sum((c) => c.owner === "p1"), p2: sum((c) => c.owner === "p2"), known: cards.some((c) => c.amount != null) }
}

export type BankAccountRow = { owner: string | null; label: string; balance: number | null; role: string; cardDebits: number }

/**
 * The bank account(s) each person's card bills come out of: the ones that received card debits lately,
 * else their everyday (spending) accounts. Their balance minus the upcoming card charges is what's left, e.g. for rent.
 */
export function leftAfterCards(banks: BankAccountRow[], charges: { p1: number; p2: number }) {
  return (["p1", "p2"] as const).map((owner) => {
    const own = banks.filter((b) => b.owner === owner)
    const payers = own.some((b) => b.cardDebits > 0) ? own.filter((b) => b.cardDebits > 0) : own.filter((b) => b.role === "spending")
    const balance = Math.round(payers.reduce((s, b) => s + (b.balance ?? 0), 0) * 100) / 100
    return { owner, accounts: payers.map((b) => b.label), balance, charge: charges[owner], left: Math.round((balance - charges[owner]) * 100) / 100, known: payers.some((b) => b.balance != null) }
  })
}

/** Days 1–4 of the month: cards are being billed, so some charges may already be out of the balance. */
export function isBillingWindow(today: string) {
  return Number(today.slice(8, 10)) <= 4
}

/** The month whose early-days billing the upcoming charge belongs to (this month while it's still being billed). */
export function billingMonthKey(today: string) {
  const month = today.slice(0, 7)
  if (isBillingWindow(today)) return month
  const [y, m] = month.split("-").map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`
}
