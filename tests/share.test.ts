import { describe, expect, it } from "vitest"

import { buildShareText, txDeepLink } from "@/lib/share"

const base = { merchantName: "שופרסל דיל", description: "SHUFERSAL", amount: -123.4, chargedAmount: null, transactionDate: "2026-11-12", month: "2026-11", note: null }

describe("share", () => {
  it("builds the text with merchant, amount, date, source, and no note line when empty", () => {
    const text = buildShareText(base, "MAX ···1234")
    expect(text.split("\n")).toEqual(["💳 שופרסל דיל", "₪123", "📅 יום ה׳ · 12 בנוב׳", "🏦 MAX ···1234"])
  })
  it("adds the note, a credit marker and the link", () => {
    const text = buildShareText({ ...base, amount: 50, note: "  החזר על המעיל " }, "Cal", "https://x.app/expenses?q=1")
    expect(text).toContain("₪50 · זיכוי")
    expect(text).toContain("📝 החזר על המעיל")
    expect(text.endsWith("\n\nhttps://x.app/expenses?q=1")).toBe(true)
  })
  it("uses the full charged amount of a split row, and falls back to the description", () => {
    const text = buildShareText({ ...base, merchantName: null, amount: -50, chargedAmount: -200 }, "Cal")
    expect(text.startsWith("💳 SHUFERSAL\n₪200\n")).toBe(true)
  })
  it("deep-links to the month filtered by merchant, including not-counted rows", () => {
    const url = new URL(txDeepLink("https://x.app", base))
    expect(url.pathname).toBe("/expenses")
    expect(Object.fromEntries(url.searchParams)).toEqual({ month: "2026-11", show: "all", q: "שופרסל דיל" })
    expect(new URL(txDeepLink("https://x.app", { ...base, merchantName: "", description: null })).searchParams.has("q")).toBe(false)
  })
})
