/**
 * Privacy mode (showing the app to a friend): every ₪ amount is multiplied by one factor, so totals still add up.
 * The factor makes this month's income read ₪10,000, so every other number shows its size relative to income.
 */
export const PRIVACY_COOKIE = "privacy"
export const PRIVACY_INCOME = 10_000

/** Scale so `income` shows as ₪10,000; null when there's no income to scale by (the cookie's random factor is used then). */
export function incomeFactor(income: number) {
  return income > 0 ? PRIVACY_INCOME / income : null
}

const nf = new Intl.NumberFormat("he-IL", { maximumFractionDigits: 0 })

/** 0.45–0.85 or 1.15–1.75: never close enough to 1 that the shown numbers are roughly the real ones. */
export function randomFactor() {
  const r = Math.random()
  const f = r < 0.5 ? 0.45 + r * 0.8 : 1.15 + (r - 0.5) * 1.2
  return Math.round(f * 1000) / 1000
}

export function parseFactor(v: string | undefined) {
  const f = Number(v)
  return Number.isFinite(f) && f > 0 ? f : null
}

/** "שילמת ₪1,234" → "שילמת ₪1,690" for factor 1.37. Only digits right after ₪ change. */
export function maskAmounts(text: string, factor: number) {
  return text.replace(/₪([\d,]+)/g, (_, digits: string) => `₪${nf.format(Math.round(Number(digits.replace(/,/g, "")) * factor))}`)
}
