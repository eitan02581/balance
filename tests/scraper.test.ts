import { describe, expect, it } from "vitest"

import { ilDate, last4, toSourceData, type KnownAccount } from "@/lib/scraper/adapt"
import { pairRows } from "@/lib/scraper/adopt"

const known: KnownAccount[] = [
  { id: "fin-cal-1234", providerId: "cal", accountType: "CARD", accountNumber: "1234", accountName: null },
  { id: "fin-leumi-8901", providerId: "leumi", accountType: "CHECKING", accountNumber: "12345678901", accountName: "123-456789/01" },
  { id: "fin-leumi-loan", providerId: "leumi", accountType: "LOAN", accountNumber: "12345678901", accountName: "חריגה" },
]

const txn = (over: Record<string, unknown> = {}) => ({
  type: "normal",
  date: "2026-10-20T21:00:00.000Z",
  processedDate: "2026-11-01T22:00:00.000Z",
  originalAmount: -50,
  originalCurrency: "ILS",
  chargedAmount: -50,
  description: "שופרסל דיל",
  status: "completed",
  ...over,
})

describe("ilDate", () => {
  it("reads the day in Israel, not UTC (midnight IL is 21:00/22:00 UTC the day before)", () => {
    expect(ilDate("2026-10-20T21:00:00.000Z")).toBe("2026-10-21")
    expect(ilDate("2026-01-14T22:00:00.000Z")).toBe("2026-01-15")
    expect(ilDate("2026-10-21")).toBe("2026-10-21")
  })
})

describe("last4", () => {
  it("compares digits only", () => {
    expect(last4("123-456789_01")).toBe("8901")
    expect(last4("12-345-671234")).toBe("1234")
  })
})

describe("toSourceData", () => {
  it("maps provider ids and keeps the existing account row (and its name) when the last 4 digits match", () => {
    const d = toSourceData({ key: "cal-p1", companyId: "visaCal" }, [{ accountNumber: "1234", txns: [txn()] }], known)
    expect(d.accs[0]).toMatchObject({ id: "fin-cal-1234", providerId: "cal", accountType: "CARD", accountNumber: "1234" })
    expect(d.items[0]).toMatchObject({ accountId: "fin-cal-1234", providerId: "cal", status: "BOOKED", merchantName: "שופרסל דיל", date: { transactionDate: "2026-10-21", bookingDate: "2026-11-02" } })
    const leumi = toSourceData({ key: "leumi-p2", companyId: "leumi" }, [{ accountNumber: "123-456789_01", txns: [] }], known)
    expect(leumi.accs[0]).toMatchObject({ id: "fin-leumi-8901", accountType: "CHECKING", accountName: "123-456789/01" })
  })

  it("creates a new account id when nothing matches", () => {
    const d = toSourceData({ key: "amex", companyId: "amex" }, [{ accountNumber: "9999", txns: [] }], known)
    expect(d.accs[0]).toMatchObject({ id: "scr:americanExpress:9999", providerId: "americanExpress" })
  })

  it("bank rows have no merchant name (same as Financy), memo becomes details", () => {
    const d = toSourceData({ key: "leumi-p2", companyId: "leumi" }, [{ accountNumber: "123-456789_01", txns: [txn({ description: "העברה-נייד", memo: "מאת: ישראל ישראלי" })] }], known)
    expect(d.items[0]).toMatchObject({ merchantName: null, description: { description: "העברה-נייד" }, details: "מאת: ישראל ישראלי" })
  })

  it("ids are stable across runs and identical rows on the same day stay distinct", () => {
    const run = () => toSourceData({ key: "cal-p1", companyId: "visaCal" }, [{ accountNumber: "1234", txns: [txn(), txn(), txn({ chargedAmount: -12 })] }], known).items.map((t) => t.id)
    const a = run()
    expect(new Set(a).size).toBe(3)
    const inst = (n: number) => txn({ type: "installments", installments: { number: n, total: 3 } })
    const ids = (txns: ReturnType<typeof txn>[]) => toSourceData({ key: "cal-p1", companyId: "visaCal" }, [{ accountNumber: "1234", txns }], known).items.map((t) => t.id)
    expect(ids([inst(2)])[0]).toBe(ids([inst(1), inst(2)])[1]) // a wider window must not renumber installment 2
    expect(run()).toEqual(a)
  })

  it("a pending foreign hold keeps its own currency (sync estimates ₪), a pending with no charged amount uses the original", () => {
    const d = toSourceData({ key: "cal-p1", companyId: "visaCal" }, [{ accountNumber: "1234", txns: [
      txn({ status: "pending", originalAmount: -20, originalCurrency: "EUR", chargedAmount: -20 }),
      txn({ status: "pending", originalAmount: -30, chargedAmount: 0 }),
      txn({ originalAmount: -20, originalCurrency: "€", chargedAmount: -78.4, chargedCurrency: "₪", type: "installments", installments: { number: 2, total: 3 } }),
    ] }], known)
    expect(d.items[0]).toMatchObject({ status: "PENDING", amount: { chargedAmount: { amount: -20, currency: "EUR" } } })
    expect(d.items[1].amount?.chargedAmount).toEqual({ amount: -30, currency: "ILS" })
    expect(d.items[2]).toMatchObject({ type: "INSTALLMENT", installments: { number: 2, total: 3 }, amount: { chargedAmount: { amount: -78.4, currency: "ILS" }, originalAmount: { amount: -20, currency: "EUR" } } })
  })
})

describe("pairRows", () => {
  const row = (id: string, accountId: string, date: string, amount: number, installmentNumber: number | null = null) => ({ id, accountId, transactionDate: date, amount, chargedAmount: amount, installmentNumber })
  it("pairs same account + same ₪ within 3 days, closest first, one to one", () => {
    const pairs = pairRows(
      [row("f1", "a", "2026-10-01", -50), row("f2", "a", "2026-10-01", -50), row("f3", "b", "2026-10-01", -50), row("f4", "a", "2026-10-01", -99)],
      [row("s1", "a", "2026-10-03", -50), row("s2", "a", "2026-10-01", -50), row("s3", "a", "2026-10-09", -99)],
    )
    expect([...pairs]).toEqual([["f1", "s2"], ["f2", "s1"]])
  })
  it("never pairs different installments of one purchase", () => {
    const pairs = pairRows([row("f2", "a", "2026-08-05", -300, 2)], [row("s3", "a", "2026-08-05", -300, 3), row("s2", "a", "2026-08-05", -300, 2)])
    expect([...pairs]).toEqual([["f2", "s2"]])
  })
})
