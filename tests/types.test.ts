import { describe, expect, it } from "vitest"

import { fxRates, needsFx, pendingTwins, txAmount, txAmountIls, txAmountInfo, withoutSupersededPending, type FinancyTransaction } from "@/lib/financy/types"

describe("txAmount", () => {
  it("uses the charged amount, and treats an empty charged amount as ₪0 (full discount)", () => {
    expect(txAmount({ id: "a", accountId: "x", providerId: "max", amount: { chargedAmount: { amount: -17.9 }, originalAmount: { amount: -15.17 } } })).toBe(-17.9)
    expect(txAmount({ id: "b", accountId: "x", providerId: "isracard", amount: { chargedAmount: { amount: "" as unknown as number }, originalAmount: { amount: -17.9 } } })).toBe(0)
    expect(txAmount({ id: "c", accountId: "x", providerId: "cal", amount: { originalAmount: { amount: -50 } } })).toBe(-50)
  })
})

describe("withoutSupersededPending", () => {
  const tx = (id: string, status: string, date: string, orig: number, accountId = "amex"): FinancyTransaction => ({
    id,
    accountId,
    providerId: "americanExpress",
    status,
    amount: { chargedAmount: { amount: orig * 3.03 }, originalAmount: { amount: orig } },
    date: { transactionDate: date },
  })

  it("drops a PENDING item whose BOOKED twin (same account + original amount, ≤3 days apart) is in the same fetch", () => {
    const pending = tx("p", "PENDING", "2026-09-21", -100)
    const booked = tx("b", "BOOKED", "2026-09-22", -100)
    expect(withoutSupersededPending([pending, booked]).map((t) => t.id)).toEqual(["b"])
  })

  it("keeps a PENDING item with no twin, and never drops BOOKED items", () => {
    const items = [tx("p", "PENDING", "2026-09-21", -100), tx("other-account", "BOOKED", "2026-09-21", -100, "cal"), tx("other-amount", "BOOKED", "2026-09-21", -25), tx("too-old", "BOOKED", "2026-09-10", -100)]
    expect(withoutSupersededPending(items).map((t) => t.id)).toEqual(["p", "other-account", "other-amount", "too-old"])
  })
})

describe("pendingTwins", () => {
  const tx = (id: string, status: string, date: string, orig: number): FinancyTransaction => ({ id, accountId: "cal", providerId: "cal", status, amount: { chargedAmount: { amount: orig }, originalAmount: { amount: orig } }, date: { transactionDate: date } })
  it("maps a superseded pending id to the booked id that replaced it", () => {
    const m = pendingTwins([tx("p", "PENDING", "2026-10-05", -129), tx("b", "BOOKED", "2026-10-06", -129), tx("q", "PENDING", "2026-10-05", -7)])
    expect([...m]).toEqual([["p", "b"]])
  })
})

describe("fxRates / txAmountIls", () => {
  const booked = (orig: number, ils: number, currency = "EUR"): FinancyTransaction => ({ id: `b${orig}`, accountId: "cal", providerId: "cal", status: "BOOKED", amount: { chargedAmount: { amount: ils, currency: "ILS" }, originalAmount: { amount: orig, currency } } })
  const pending: FinancyTransaction = { id: "p", accountId: "cal", providerId: "cal", status: "PENDING", amount: { chargedAmount: { amount: -129, currency: "EUR" }, originalAmount: { amount: -129, currency: "EUR" } } }
  it("learns ₪ per unit (fees included) from booked foreign charges, median per currency", () => {
    const r = fxRates([booked(-100, -350), booked(-10, -36), booked(-2, -6.9), booked(-5, -18, "USD")])
    expect(r.get("EUR")).toBe(3.5)
    expect(r.get("USD")).toBe(3.6)
  })
  it("converts a pending foreign charge to an estimated ₪ amount; ₪ rows unchanged", () => {
    const rates = new Map([["EUR", 3.5]])
    expect(txAmountIls(pending, rates)).toBe(-451.5)
    expect(txAmountIls(booked(-100, -350), rates)).toBe(-350)
    expect(txAmountIls(pending, new Map(), { EUR: 3.6 })).toBe(-464.4) // no booked EUR in the fetch: Bank of Israel rate
    const unknown: FinancyTransaction = { ...pending, amount: { chargedAmount: { amount: -129, currency: "XYZ" } } }
    expect(txAmountIls(unknown, new Map(), {})).toBe(0) // no rate at all: ₪0, never the raw foreign number
  })
})

describe("yen (JPY) charges", () => {
  const boi = { JPY: 0.021026 }
  const jpy = (amount: FinancyTransaction["amount"], status = "PENDING"): FinancyTransaction => ({ id: "j", accountId: "cal", providerId: "cal", status, amount })

  it("converts a pending Cal/Max hold reported in yen with the BOI rate when the fetch has no booked yen charge", () => {
    const t = jpy({ chargedAmount: { amount: -19200, currency: "JPY" }, originalAmount: { amount: -19200, currency: "JPY" } })
    expect(txAmountInfo(t, new Map(), boi)).toEqual({ amount: -403.7, sourceCurrency: "JPY", converted: true })
    expect(txAmountIls(t, new Map(), boi)).toBe(-403.7)
    expect(needsFx(t, new Map())).toBe(true)
    expect(needsFx(t, new Map([["JPY", 0.0213]]))).toBe(false)
  })

  it("prefers the rate learned from booked yen charges (card fee included)", () => {
    const t = jpy({ chargedAmount: { amount: -10000, currency: "JPY" } })
    expect(txAmountIls(t, new Map([["JPY", 0.0215]]), boi)).toBe(-215)
  })

  it("keeps the issuer's ₪ charge on an Amex yen purchase, and converts original-only or ₪0-placeholder yen rows", () => {
    expect(txAmountIls(jpy({ chargedAmount: { amount: -605.06, currency: "ILS" }, originalAmount: { amount: -28840, currency: "JPY" } }), new Map(), boi)).toBe(-605.06)
    expect(txAmountIls(jpy({ originalAmount: { amount: -5000, currency: "JPY" } }), new Map(), boi)).toBe(-105.13)
    expect(txAmountIls(jpy({ chargedAmount: { amount: 0, currency: "ILS" }, originalAmount: { amount: -5000, currency: "JPY" } }), new Map(), boi)).toBe(-105.13)
  })

  it("uses the built-in fallback table by default, so yen never counts as shekels", () => {
    const v = txAmountIls(jpy({ chargedAmount: { amount: -10000, currency: "JPY" } }), new Map())
    expect(v).toBeLessThan(-100)
    expect(v).toBeGreaterThan(-400)
  })
})
