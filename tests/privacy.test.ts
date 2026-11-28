import { describe, expect, it } from "vitest"

import { formatILS } from "@/lib/money"
import { incomeFactor, maskAmounts, parseFactor, randomFactor } from "@/lib/privacy"

describe("maskAmounts", () => {
  it("scales every ₪ amount by the factor, keeping the format", () => {
    expect(maskAmounts("הכנסה ₪10,000 והוצאה ₪250", 1.5)).toBe("הכנסה ₪15,000 והוצאה ₪375")
  })

  it("keeps signs and LTR isolation from formatILS", () => {
    expect(maskAmounts(formatILS(-303), 2)).toBe(formatILS(-606))
    expect(maskAmounts(formatILS(120, { sign: true }), 2)).toBe(formatILS(240, { sign: true }))
  })

  it("leaves text without amounts alone", () => {
    expect(maskAmounts("80% מהתקרה · 3 ימים", 1.7)).toBe("80% מהתקרה · 3 ימים")
  })
})

describe("factor", () => {
  it("is never 1 or close to it, and parses back from the cookie", () => {
    for (let i = 0; i < 100; i++) {
      const f = randomFactor()
      expect(f).toBeGreaterThanOrEqual(0.45)
      expect(f).toBeLessThanOrEqual(1.75)
      expect(Math.abs(f - 1)).toBeGreaterThanOrEqual(0.15 - 1e-9) // 1.15 - 1 is 0.1499… in floating point
      expect(parseFactor(String(f))).toBe(f)
    }
    expect(parseFactor(undefined)).toBeNull()
    expect(parseFactor("abc")).toBeNull()
    expect(parseFactor("0")).toBeNull()
  })
})

describe("incomeFactor", () => {
  it("makes the income read ₪10,000 and scales everything else with it", () => {
    const f = incomeFactor(25_000)!
    expect(maskAmounts("נכנס ₪25,000 · יצא ₪12,500", f)).toBe("נכנס ₪10,000 · יצא ₪5,000")
    expect(incomeFactor(0)).toBeNull()
  })
})
