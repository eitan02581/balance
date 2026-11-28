import { createHash } from "node:crypto"

import type { SourceData } from "@/lib/financy/sync"
import type { FinancyAccount, FinancyTransaction } from "@/lib/financy/types"

/** israeli-bank-scrapers output (only the fields we read). */
export type ScrapedTxn = {
  type: string // normal | installments
  identifier?: string | number
  date: string
  processedDate: string
  originalAmount: number
  originalCurrency: string
  chargedAmount: number
  chargedCurrency?: string
  description: string
  memo?: string
  status: string // completed | pending
  installments?: { number: number; total: number }
}
export type ScrapedAccount = { accountNumber: string; balance?: number; cardFrame?: number; currency?: string; savingsAccount?: boolean; txns: ScrapedTxn[] }
export type KnownAccount = { id: string; providerId: string; accountType: string; accountNumber: string | null; accountName: string | null }

/** Scraper company id → the providerId Financy used, so logos, labels and existing account rows keep working. */
const PROVIDER: Record<string, string> = { visaCal: "cal", amex: "americanExpress" }
const CARD_COMPANIES = new Set(["visaCal", "max", "isracard", "amex"])
const CURRENCY: Record<string, string> = { "₪": "ILS", NIS: "ILS", 'ש"ח': "ILS", "$": "USD", "€": "EUR", "£": "GBP" }

export const providerOf = (companyId: string) => PROVIDER[companyId] ?? companyId

/** The scrapers give ISO timestamps at Israel midnight (21:00/22:00 UTC the day before): take the Israeli day. */
export function ilDate(iso: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" })
}

export const last4 = (s: string) => s.replace(/\D/g, "").slice(-4)

function currency(c: string | undefined) {
  if (!c) return undefined
  return CURRENCY[c.trim()] ?? c.trim().toUpperCase()
}

/** One login's scrape → the Financy shape `ingest` already handles (pending twins, FX estimate, classification). */
export function toSourceData(login: { key: string; companyId: string }, scraped: ScrapedAccount[], known: KnownAccount[]): SourceData {
  const providerId = providerOf(login.companyId)
  const connectionId = `scr:${login.key}`
  const accs: FinancyAccount[] = []
  const items: FinancyTransaction[] = []

  for (const a of scraped) {
    const accountType = CARD_COMPANIES.has(login.companyId) ? "CARD" : a.savingsAccount ? "SECURITIES" : "CHECKING"
    // same institution + type + last 4 digits = the account Financy already created (keeps its name, role, splits)
    const match = known.filter((k) => k.providerId === providerId && k.accountType === accountType && last4(k.accountNumber ?? "") === last4(a.accountNumber)).sort((x, y) => x.id.localeCompare(y.id))[0]
    const accountId = match?.id ?? `scr:${providerId}:${a.accountNumber}`
    accs.push({
      id: accountId,
      connectionId,
      providerId,
      accountType,
      accountName: match?.accountName ?? undefined,
      accountNumber: match?.accountNumber ?? a.accountNumber,
      currency: a.currency ?? "ILS",
      balances: a.balance != null ? [{ amount: a.balance }] : undefined,
      creditLimit: a.cardFrame ?? null,
    })

    const seen = new Map<string, number>()
    for (const t of a.txns) {
      const pending = t.status === "pending"
      // a pending row sometimes has no charged amount yet: what will be charged is the original amount
      const useOriginal = pending && !t.chargedAmount && !!t.originalAmount
      const charged = useOriginal ? t.originalAmount : t.chargedAmount
      const chargedCurrency = currency(t.chargedCurrency) ?? (pending ? currency(t.originalCurrency) : undefined) ?? "ILS"
      const hash = createHash("sha1")
        .update(JSON.stringify([ilDate(t.date), t.chargedAmount, t.originalAmount, t.originalCurrency, t.description, t.identifier ?? null, t.status, t.installments?.number ?? null]))
        .digest("hex")
        .slice(0, 16)
      const n = (seen.get(hash) ?? 0) + 1
      seen.set(hash, n)
      items.push({
        id: `scr:${accountId}:${hash}${n > 1 ? `#${n}` : ""}`,
        accountId,
        providerId,
        type: t.type === "installments" ? "INSTALLMENT" : "NORMAL",
        status: pending ? "PENDING" : "BOOKED",
        merchantName: accountType === "CARD" ? t.description : null, // Financy: cards have a merchant, bank rows a description
        description: { description: t.description },
        details: t.memo?.trim() || null,
        amount: { chargedAmount: { amount: charged, currency: chargedCurrency }, originalAmount: { amount: t.originalAmount, currency: currency(t.originalCurrency) } },
        date: { transactionDate: ilDate(t.date), bookingDate: ilDate(t.processedDate) },
        installments: t.installments ?? null,
      })
    }
  }
  return { conns: [{ id: connectionId, providerId, status: "ACTIVE", lastFetchedAt: new Date().toISOString() }], accs, items }
}
