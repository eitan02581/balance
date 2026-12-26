import { addMonths } from "@/lib/money"

export type InstallmentRow = { accountId: string; transactionDate: string; merchantKey: string | null; installmentNumber: number | null; installmentTotal: number | null }

/** Payments may be billed a little later than one a month; after that a purchase with missing payments is given up on (paid early, cancelled). */
const SPARE_MONTHS = 3

/**
 * Purchase dates before the sync window that still have payments to come. Financy filters by purchase date, so payment 3
 * of a purchase from months ago is never inside "the last 45 days" and has to be asked for by the day it was bought.
 */
export function openInstallmentDates(rows: InstallmentRow[], dateFrom: string, today: string) {
  const purchases = new Map<string, { date: string; total: number; numbers: Set<number> }>()
  for (const r of rows) {
    if (!r.installmentNumber || !r.installmentTotal || r.transactionDate >= dateFrom) continue
    const k = JSON.stringify([r.accountId, r.transactionDate, r.merchantKey, r.installmentTotal])
    const p = purchases.get(k) ?? { date: r.transactionDate, total: r.installmentTotal, numbers: new Set<number>() }
    p.numbers.add(r.installmentNumber)
    purchases.set(k, p)
  }
  const open = [...purchases.values()].filter((p) => p.numbers.size < p.total && addMonths(p.date.slice(0, 7), p.total + SPARE_MONTHS) >= today.slice(0, 7))
  return [...new Set(open.map((p) => p.date))].sort()
}
