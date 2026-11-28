import { FALLBACK_ILS_RATES, isIls, toIls, type FxRates } from "@/lib/fx"

export type FinancyPage<T> = { count?: number; nextPage?: string | null; items: T[] }

export type FinancyConnection = {
  id: string
  providerId: string
  status: string
  mode?: string
  accounts?: number
  cards?: number
  expiryDate?: string | null
  lastFetchedAt?: string | null
  lastFetchedDataDate?: string | null
  createdAt?: string
}

export type FinancyBalance =
  | { amount: number; currency?: string }
  | { balanceType?: string; balanceAmount: { amount: number; currency?: string }; referenceDate?: string }

export type FinancyAccount = {
  id: string
  connectionId?: string
  providerId: string
  accountType: string
  accountName?: string
  currency?: string
  balances?: FinancyBalance[]
  creditLimit?: number | { amount: number } | null
  cardDueDate?: string | null
  accountNumber?: string | null
  isDuplicate?: boolean
  transactions?: number
}

export type FinancyCategory = { main?: string | null; sub?: string | null; categorizedBy?: string }

export type FinancyTransaction = {
  id: string
  details?: string | null
  creditorName?: string | null
  debtorName?: string | null
  categoryCode?: string | null
  SK?: string
  accountId: string
  providerId: string
  type?: string // NORMAL | INSTALLMENT
  status?: string // PENDING | BOOKED
  merchantName?: string | null
  amount?: {
    chargedAmount?: { amount: number; currency?: string }
    originalAmount?: { amount: number; currency?: string }
  }
  description?: { description?: string | null; additionalInfo?: string | null } | string | null
  category?: FinancyCategory | null
  changedCategory?: FinancyCategory | null
  classification?: { type?: string; source?: string } | null
  date?: { transactionDate?: string; bookingDate?: string; valueDate?: string }
  installments?: { number?: number; total?: number } | null
  isDuplicate?: boolean
  balancePerEndDay?: number
}

/** Financy sometimes sends "" or null where a number is expected. */
export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export function balanceAmount(b: FinancyBalance | undefined): number | null {
  if (!b) return null
  if ("balanceAmount" in b && b.balanceAmount) return num(b.balanceAmount.amount)
  if ("amount" in b) return num(b.amount)
  return null
}

/**
 * What actually left the account. Issuers report a fully-discounted fee as chargedAmount "" with the list price in
 * originalAmount (Isracard/AMEX/CAL "דמי כרטיס", CAL CashPro info lines): that is a ₪0 charge, not the list price.
 */
export function txAmount(t: FinancyTransaction) {
  const charged = t.amount?.chargedAmount
  if (charged && (charged.amount as unknown) === "") return 0
  return num(charged?.amount) ?? num(t.amount?.originalAmount?.amount) ?? 0
}

/** Day of the transaction, YYYY-MM-DD. Bank rows come with transactionDate=null; bookingDate is the day the money moved. */
export function txDate(t: FinancyTransaction) {
  return (t.date?.transactionDate || t.date?.bookingDate || t.date?.valueDate)?.slice(0, 10) ?? null
}

/**
 * Card issuers report an authorization as a PENDING record, then book the charge under a NEW id (often with a
 * different merchant string and FX amount). Drop a pending item whose booked twin is in the same fetch.
 */
export function withoutSupersededPending(items: FinancyTransaction[]) {
  const twins = pendingTwins(items)
  return items.filter((t) => !twins.has(t.id))
}

/** pending id → the booked id that replaced it (so splits / notes on the hold can move to the real charge). */
export function pendingTwins(items: FinancyTransaction[]) {
  const booked = items.filter((t) => t.status === "BOOKED")
  const out = new Map<string, string>()
  for (const t of items) {
    if (t.status !== "PENDING") continue
    const twin = booked.find((b) => isTwin(t, b))
    if (twin) out.set(t.id, twin.id)
  }
  return out
}

/** ₪ per unit of foreign currency (card FX fee included), median over the booked charges in this fetch. */
export function fxRates(items: FinancyTransaction[]) {
  const seen = new Map<string, number[]>()
  for (const t of items) {
    const o = t.amount?.originalAmount
    const c = t.amount?.chargedAmount
    const oa = num(o?.amount)
    const ca = num(c?.amount)
    if (t.status !== "BOOKED" || !o?.currency || o.currency === "ILS" || c?.currency !== "ILS" || !oa || !ca) continue
    seen.set(o.currency, [...(seen.get(o.currency) ?? []), ca / oa])
  }
  return new Map([...seen].map(([cur, rs]) => [cur, Math.round(rs.sort((a, b) => a - b)[Math.floor(rs.length / 2)] * 10000) / 10000]))
}

/**
 * The ₪ amount of a transaction, and the currency it was taken from.
 * A foreign purchase the issuer has not billed in ₪ yet (typically PENDING) arrives with chargedAmount in its own
 * currency (e.g. JPY), or with only a foreign originalAmount. Convert it with `rates` (learned from this fetch's booked
 * charges, card fee included); when the fetch has none for that currency, fall back to the Bank of Israel rate
 * (`fallback`), never to the raw foreign number (that made ¥10,000 count as ₪10,000).
 */
export function txAmountInfo(
  t: FinancyTransaction,
  rates: Map<string, number> = new Map(),
  fallback: FxRates = FALLBACK_ILS_RATES
): { amount: number; sourceCurrency: string; converted: boolean } {
  const charged = t.amount?.chargedAmount
  const original = t.amount?.originalAmount
  if (charged && (charged.amount as unknown) === "") return { amount: 0, sourceCurrency: "ILS", converted: false }
  const c = num(charged?.amount)
  const o = num(original?.amount)
  const originalForeign = o !== null && o !== 0 && !isIls(original?.currency)
  const convert = (amount: number, currency: string) => {
    const code = currency.trim().toUpperCase()
    const rate = rates.get(code)
    const ils = rate ? Math.round(amount * rate * 100) / 100 : toIls(amount, code, fallback)
    if (ils === null) console.warn(`No ILS rate for ${code}; counting the transaction as ₪0 until it is billed in ILS`)
    return { amount: ils ?? 0, sourceCurrency: code, converted: true }
  }
  // Charged in ₪ is the truth, except a ₪0 placeholder on a foreign purchase not yet billed.
  if (c !== null && isIls(charged?.currency) && !(c === 0 && originalForeign)) return { amount: c, sourceCurrency: "ILS", converted: false }
  if (c !== null && c !== 0 && !isIls(charged?.currency)) return convert(c, charged!.currency!)
  if (o !== null) return originalForeign ? convert(o, original!.currency!) : { amount: o, sourceCurrency: "ILS", converted: false }
  return { amount: c ?? 0, sourceCurrency: "ILS", converted: false }
}

/** txAmount in ₪: a pending foreign hold arrives in its own currency, so estimate it until it books. */
export function txAmountIls(t: FinancyTransaction, rates: Map<string, number>, fallback: FxRates = FALLBACK_ILS_RATES) {
  return txAmountInfo(t, rates, fallback).amount
}

/** True when the transaction has no ₪ charge yet and the fetch's own rates don't cover its currency. */
export function needsFx(t: FinancyTransaction, rates: Map<string, number> = new Map()) {
  const i = txAmountInfo(t, rates, {})
  return i.converted && !rates.has(i.sourceCurrency)
}

function isTwin(a: FinancyTransaction, b: FinancyTransaction) {
  const da = txDate(a)
  const db = txDate(b)
  if (a.accountId !== b.accountId || !da || !db) return false
  const amountA = num(a.amount?.originalAmount?.amount) ?? txAmount(a)
  const amountB = num(b.amount?.originalAmount?.amount) ?? txAmount(b)
  return amountA === amountB && Math.abs(Date.parse(da) - Date.parse(db)) <= 3 * 86_400_000
}

export function txDescription(t: FinancyTransaction) {
  if (!t.description) return null
  if (typeof t.description === "string") return t.description
  return t.description.description ?? null
}

/** Effective Financy category: the user's override inside Financy wins. */
export function txCategory(t: FinancyTransaction): FinancyCategory {
  const c = t.changedCategory?.main ? t.changedCategory : t.category
  return { main: c?.main ?? null, sub: c?.sub ?? null }
}

/** Human-useful context: Bit/Paybox payee, transfer purpose, counterparty. Empty string when nothing. */
export function txDetails(t: FinancyTransaction): string | null {
  const parts: string[] = []
  const raw = typeof t.description === "object" && t.description ? t.description : null
  if (t.details) {
    const cleaned = t.details
      .replace(/\s+/g, " ")
      .split(/\s*\.\s*(?=[^.]*:)|\s*\.\s*$/) // "סוג עסקה: חיוב. שם משלם: X. מטרת העברה: Y"
      .map((seg) => seg.replace(/^[.:\s]+|[.:\s]+$/g, ""))
      .filter((seg) => seg && !/^סוג עסקה/.test(seg) && !/^מטרת העברה$/.test(seg))
    parts.push(...cleaned)
  }
  if (raw?.additionalInfo) {
    try {
      const ai = JSON.parse(raw.additionalInfo) as Record<string, string | undefined>
      for (const k of ["purposeDescription", "specialDetails"]) if (ai[k] && !/^\d{2}-\d{3}-\d+$/.test(ai[k]!)) parts.push(ai[k]!.trim())
    } catch {
      /* not JSON */
    }
  }
  if (t.creditorName) parts.push(`אל: ${t.creditorName}`)
  if (t.debtorName) parts.push(`מאת: ${t.debtorName}`)
  const out = [...new Set(parts.filter(Boolean))].join(" · ")
  return out || null
}
