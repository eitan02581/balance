import { describe, expect, it } from "vitest"

import { billingMonthKey, chargesByOwner, isBillingWindow, leftAfterCards, nextCardCharge } from "@/lib/card-charges"

describe("nextCardCharge", () => {
  it("reads the interimBooked balance, not the last bill", () => {
    const raw = {
      balances: [
        { balanceType: "closingBooked", balanceAmount: { amount: "20000.00", currency: "ILS" }, referenceDate: "2026-10-02" },
        { balanceType: "interimBooked", balanceAmount: { amount: "5000.5", currency: "ILS" }, referenceDate: "2026-11-02" },
      ],
    }
    expect(nextCardCharge(raw)).toBe(5000.5)
  })

  it("is null when the source has no such balance", () => {
    expect(nextCardCharge({ demo: true })).toBeNull()
    expect(nextCardCharge({ balances: [{ amount: 5 }] })).toBeNull()
    expect(nextCardCharge(null)).toBeNull()
  })
})

describe("chargesByOwner", () => {
  it("splits partner 1 / partner 2; joint and unassigned count only in the total", () => {
    const r = chargesByOwner([
      { owner: "p1", amount: 5000.5 },
      { owner: "p1", amount: 2000 },
      { owner: "p2", amount: 1000.25 },
      { owner: null, amount: 100 },
      { owner: "p2", amount: null },
    ])
    expect(r).toEqual({ total: 8100.75, p1: 7000.5, p2: 1000.25, known: true })
    expect(chargesByOwner([{ owner: "p1", amount: null }]).known).toBe(false)
  })
})

describe("leftAfterCards", () => {
  const banks = [
    { owner: "p1", label: "פועלים · 1", balance: 6000, role: "spending", cardDebits: 9 },
    { owner: "p1", label: "לאומי · 1", balance: 10, role: "spending", cardDebits: 0 }, // never pays card bills
    { owner: "joint", label: "פועלים משותף", balance: 34, role: "spending", cardDebits: 0 },
    { owner: "p2", label: "בנק · 2", balance: 2500, role: "spending", cardDebits: 4 },
  ]

  it("subtracts each person's card charges from the account that pays them", () => {
    const [p1, p2] = leftAfterCards(banks, { p1: 7000.5, p2: 1000.25 })
    expect(p1).toMatchObject({ owner: "p1", accounts: ["פועלים · 1"], balance: 6000, left: -1000.5, known: true })
    expect(p2).toMatchObject({ owner: "p2", accounts: ["בנק · 2"], left: 1499.75 })
  })

  it("falls back to everyday accounts when no card debits were seen", () => {
    const [p1] = leftAfterCards(banks.map((b) => ({ ...b, cardDebits: 0 })), { p1: 100, p2: 0 })
    expect(p1.accounts).toEqual(["פועלים · 1", "לאומי · 1"])
  })

  it("knows the billing window", () => {
    expect(isBillingWindow("2026-11-02")).toBe(true)
    expect(isBillingWindow("2026-11-05")).toBe(false)
  })
})

describe("billingMonthKey", () => {
  it("is this month while it's being billed, next month after", () => {
    expect(billingMonthKey("2026-11-02")).toBe("2026-11")
    expect(billingMonthKey("2026-11-20")).toBe("2026-12")
    expect(billingMonthKey("2026-12-20")).toBe("2027-01")
  })
})
