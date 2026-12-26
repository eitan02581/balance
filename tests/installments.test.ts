import { describe, expect, it } from "vitest"

import { openInstallmentDates, type InstallmentRow } from "@/lib/financy/installments"

const row = (transactionDate: string, installmentNumber: number | null, installmentTotal: number | null, merchantKey = "חנות לדוגמה", accountId = "card"): InstallmentRow => ({ accountId, transactionDate, merchantKey, installmentNumber, installmentTotal })
const open = (rows: InstallmentRow[]) => openInstallmentDates(rows, "2026-05-01", "2026-06-15")

describe("purchases whose next payments the sync window can't see", () => {
  it("asks for an older purchase until all its payments are here", () => {
    expect(open([row("2026-02-03", 1, 4), row("2026-02-03", 2, 4)])).toEqual(["2026-02-03"])
    expect(open([1, 2, 3].map((n) => row("2026-02-03", n, 3)))).toEqual([])
  })
  it("leaves the window itself, and rows without payments, alone", () => {
    expect(open([row("2026-05-01", 1, 4), row("2026-02-03", null, null)])).toEqual([])
  })
  it("keeps two purchases of one day apart and asks for the day once", () => {
    expect(open([...[1, 2].map((n) => row("2026-02-03", n, 2)), row("2026-02-03", 1, 6, "חנות אחרת"), row("2026-02-03", 1, 6, "חנות אחרת", "card2")])).toEqual(["2026-02-03"])
  })
  it("gives up once the last payment is long past", () => {
    expect(open([row("2025-12-20", 1, 3)])).toEqual(["2025-12-20"])
    expect(open([row("2025-11-20", 1, 3)])).toEqual([])
  })
})
