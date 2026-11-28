import { describe, expect, it } from "vitest"

import { evenShares, myAmount, openBalances, owed, ratioFromMyPart } from "@/lib/split"

describe("myAmount", () => {
  it("keeps only my part of a debit", () => {
    expect(myAmount(-630.7, 0.5)).toBe(-315.35)
    expect(myAmount(-630.73, 0)).toBe(-630.73)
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
    expect(owed(0.5, -630.7)).toBe(315.35)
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
    const charged = -182.49
    const mine = -91.25 // my part as Postgres stored it (round half away from zero)
    expect(owed(0.5, charged, mine, 0.5)).toBe(91.24)
    const r = openBalances([{ transactionId: "a", personId: 1, groupId: null, ratio: 0.5, charged, mine, sharedRatio: 0.5 }], [])
    expect(r.total).toBe(91.24)
  })
})

describe("shared refund", () => {
  it("their part of a deposit that came back comes off what they owe", () => {
    const r = openBalances(
      [
        { transactionId: "rent", personId: 1, groupId: 9, ratio: 0.5, charged: -1500 },
        { transactionId: "deposit-back", personId: 1, groupId: 9, ratio: 0.5, charged: 565 },
      ],
      [],
    )
    expect(r.people.get(1)).toEqual({ owed: 467.5, paid: 0, open: 467.5, n: 2 })
    expect(myAmount(565, 0.5)).toBe(282.5) // only my half counts against the car category
  })
})
