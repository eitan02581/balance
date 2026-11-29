import { describe, expect, it } from "vitest"

import { evenShares, myAmount, openBalances, owed, ratioFromMyPart } from "@/lib/split"

describe("myAmount", () => {
  it("keeps only my part of a debit", () => {
    expect(myAmount(-600.5, 0.5)).toBe(-300.25)
    expect(myAmount(-600.55, 0)).toBe(-600.55)
    expect(myAmount(-100, 1)).toBe(0)
  })
})

describe("evenShares", () => {
  it("splits what is not mine evenly between the people", () => {
    expect(evenShares(0.5, [7])).toEqual([{ personId: 7, ratio: 0.5 }])
    const three = evenShares(1 / 3, [1, 2])
    expect(three.map((s) => s.personId)).toEqual([1, 2])
    expect(three[0].ratio).toBeCloseTo(1 / 3, 6)
  })
  it("returns nothing when nobody else pays or I pay it all", () => {
    expect(evenShares(0.5, [])).toEqual([])
    expect(evenShares(1, [1])).toEqual([])
  })
})

describe("ratioFromMyPart", () => {
  it("turns a typed ₪ amount into my ratio, clamped to 0..1", () => {
    expect(ratioFromMyPart(-200, 50)).toBe(0.25)
    expect(ratioFromMyPart(-200, 500)).toBe(1)
    expect(ratioFromMyPart(-200, -5)).toBe(0)
    expect(ratioFromMyPart(0, 10)).toBe(1)
  })
})

describe("owed", () => {
  it("is the person's ratio of what the bank charged", () => {
    expect(owed(0.5, -600.5)).toBe(300.25)
    expect(owed(0.5, 20)).toBe(-10) // a shared refund comes off what they owe
  })
})

describe("openBalances", () => {
  it("owed minus paid back, per person and per group", () => {
    const r = openBalances(
      [
        { transactionId: "a", personId: 1, groupId: 9, ratio: 0.5, charged: -3000 },
        { transactionId: "b", personId: 1, groupId: 9, ratio: 0.5, charged: -600 },
        { transactionId: "c", personId: 1, groupId: null, ratio: 0.5, charged: -100 },
        { transactionId: "b", personId: 2, groupId: 9, ratio: 0.25, charged: -600 },
      ],
      [
        { personId: 1, groupId: 9, amount: 1000 },
        { personId: 2, groupId: null, amount: 150 },
      ],
    )
    expect(r.people.get(1)).toEqual({ owed: 1850, paid: 1000, open: 850, n: 3 })
    expect(r.people.get(2)).toEqual({ owed: 150, paid: 150, open: 0, n: 1 })
    expect(r.groups.get(9)).toEqual({ owed: 1950, paid: 1000, open: 950, n: 2 })
    expect(r.total).toBe(850)
  })
  it("never shows a negative open amount when someone paid back extra", () => {
    const r = openBalances([{ transactionId: "a", personId: 1, groupId: null, ratio: 0.5, charged: -100 }], [{ personId: 1, groupId: null, amount: 80 }])
    expect(r.people.get(1)?.open).toBe(0)
    expect(r.total).toBe(0)
  })
})

describe("owed with my rounded part", () => {
  it("adds up to exactly charged − mine (no agora drift)", () => {
    const charged = -100.01
    const mine = -50.01 // my part as Postgres stored it (round half away from zero)
    expect(owed(0.5, charged, mine, 0.5)).toBe(50)
    const r = openBalances([{ transactionId: "a", personId: 1, groupId: null, ratio: 0.5, charged, mine, sharedRatio: 0.5 }], [])
    expect(r.total).toBe(50)
  })
})

describe("shared refund", () => {
  it("their part of a deposit that came back comes off what they owe", () => {
    const r = openBalances(
      [
        { transactionId: "rent", personId: 1, groupId: 9, ratio: 0.5, charged: -1500 },
        { transactionId: "deposit-back", personId: 1, groupId: 9, ratio: 0.5, charged: 500 },
      ],
      [],
    )
    expect(r.people.get(1)).toEqual({ owed: 500, paid: 0, open: 500, n: 2 })
    expect(myAmount(500, 0.5)).toBe(250) // only my half of the refund counts
  })
})
