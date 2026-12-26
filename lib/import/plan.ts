import { createHash } from "node:crypto"

import type { Transaction } from "@/db/schema"
import { merchantKey } from "@/lib/classify/rules"
import type { FinancyTransaction } from "@/lib/financy/types"
import { addDays } from "@/lib/money"
import { mapIssuerCategory, type StatementRow } from "./statement"

/** The regular sync re-reads its last 45 days on every run, so newer rows are its job; importing them would race with holds that are still pending. */
export const RECENT_DAYS = 45
const NEAR_DAYS = 3

export const IMPORT_PREFIX = "imp:"

export type ImportAccount = { id: string; providerId: string; accountType: string; accountNumber: string | null }
export type ExistingRow = Pick<Transaction, "id" | "accountId" | "transactionDate" | "amount" | "chargedAmount" | "installmentNumber" | "merchantName" | "description" | "merchantKey">

/**
 * new: not in the app yet. duplicate: already there. recent: the sync covers it.
 * suspect: something very similar is there (same ₪ within 3 days, or the same day under another name), so a person decides.
 */
export type PlannedRow = { id: string; account: ImportAccount; row: StatementRow; status: "new" | "duplicate" | "suspect" | "recent"; match: ExistingRow | null }
export type ImportPlan = { planned: PlannedRow[]; unassigned: { last4: string | null; count: number }[] }

const digits4 = (s: string | null) => (s ?? "").replace(/\D/g, "").slice(-4)
const cents = (n: number) => Math.round(n * 100)
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000

/** The account a row belongs to: its own card when the app knows it, else the one the user picked (a replaced card, a bank file). */
function accountOf(row: StatementRow, accounts: ImportAccount[], chosen: ImportAccount | null) {
  const own = row.last4 ? accounts.filter((a) => a.accountType === "CARD" && digits4(a.accountNumber) === row.last4) : []
  if (own.length === 1) return own[0]
  return chosen && (chosen.accountType === "CARD") === (row.kind === "card") ? chosen : null
}

function sameName(row: StatementRow, e: ExistingRow) {
  const words = (s: string | null | undefined) => (s ?? "").split(" ").filter((w) => w.length > 1)
  const mine = words(merchantKey(row.description, null))
  const theirs = new Set([...words(e.merchantKey), ...words(merchantKey(e.merchantName, null)), ...words(merchantKey(null, e.description))])
  return mine.length === 0 || theirs.size === 0 || mine.some((w) => theirs.has(w))
}

export function planImport(input: { rows: StatementRow[]; accounts: ImportAccount[]; chosenAccountId: string | null; existing: ExistingRow[]; today: string }): ImportPlan {
  const chosen = input.accounts.find((a) => a.id === input.chosenAccountId) ?? null
  const recentFrom = addDays(input.today, -RECENT_DAYS)
  const planned: PlannedRow[] = []
  const unassigned = new Map<string | null, number>()
  const seen = new Map<string, number>()
  for (const row of input.rows) {
    const account = accountOf(row, input.accounts, chosen)
    if (!account) {
      unassigned.set(row.last4, (unassigned.get(row.last4) ?? 0) + 1)
      continue
    }
    const base = `${IMPORT_PREFIX}${account.id}:${createHash("sha1").update(JSON.stringify([row.date, cents(row.charged), row.chargedCurrency, row.description, row.installment?.number ?? null])).digest("hex").slice(0, 16)}`
    const n = (seen.get(base) ?? 0) + 1 // two identical purchases on one day are two purchases
    seen.set(base, n)
    const last = row.bookingDate && row.bookingDate > row.date ? row.bookingDate : row.date
    planned.push({ id: n > 1 ? `${base}#${n}` : base, account, row, status: last > recentFrom ? "recent" : "new", match: null })
  }

  // Pair the file with what the app has, one to one, surest match first, so one existing row never hides two purchases.
  const free = new Map<string, ExistingRow[]>()
  const bucket = (accountId: string, amount: number) => `${accountId}|${cents(amount)}`
  for (const e of input.existing) {
    const k = bucket(e.accountId, e.chargedAmount ?? e.amount)
    free.set(k, [...(free.get(k) ?? []), e])
  }
  // a charge the statement has only in foreign currency is stored as a ₪ estimate, so its amount can't be compared
  const isIls = (p: PlannedRow) => p.row.chargedCurrency === "ILS"
  const candidates = (p: PlannedRow) => (isIls(p) ? (free.get(bucket(p.account.id, p.row.charged)) ?? []) : [...free.values()].flat().filter((e) => e.accountId === p.account.id))
  const pass = (status: "duplicate" | "suspect", test: (p: PlannedRow, e: ExistingRow) => boolean) => {
    for (const p of planned) {
      if (p.status !== "new") continue
      const hit = candidates(p).filter((e) => test(p, e)).sort((a, b) => daysApart(a.transactionDate, p.row.date) - daysApart(b.transactionDate, p.row.date))[0]
      if (!hit) continue
      p.status = status
      p.match = hit
      const k = bucket(hit.accountId, hit.chargedAmount ?? hit.amount)
      free.set(k, (free.get(k) ?? []).filter((e) => e.id !== hit.id))
    }
  }
  const number = (p: PlannedRow) => p.row.installment?.number ?? null
  const sameDay = (p: PlannedRow, e: ExistingRow) => e.transactionDate === p.row.date
  pass("duplicate", (p, e) => e.id === p.id)
  pass("duplicate", (p, e) => isIls(p) && sameDay(p, e) && number(p) === e.installmentNumber && sameName(p.row, e))
  pass("suspect", (p, e) => sameDay(p, e) && (isIls(p) || sameName(p.row, e)) && (number(p) === e.installmentNumber || number(p) === null || e.installmentNumber === null))
  // rows of an earlier import carry the exact date of the statement, so a neighbouring day there is another purchase
  pass("suspect", (p, e) => isIls(p) && !e.id.startsWith(IMPORT_PREFIX) && number(p) === e.installmentNumber && daysApart(e.transactionDate, p.row.date) <= NEAR_DAYS)

  return { planned, unassigned: [...unassigned].map(([last4, count]) => ({ last4, count })) }
}

export type ImportTag = { id: string; file: string; at: string }

/** A statement row in the Financy shape, so amounts, FX and classification go through the same code as synced rows. */
export function toFinancy(p: PlannedRow, tag: ImportTag): FinancyTransaction & { import: ImportTag } {
  const { row, account } = p
  return {
    id: p.id,
    accountId: account.id,
    providerId: account.providerId,
    type: row.installment ? "INSTALLMENT" : "NORMAL",
    status: "BOOKED",
    merchantName: row.kind === "card" ? row.description : null, // like Financy: cards have a merchant, bank rows a description
    description: { description: row.description },
    details: row.details,
    amount: {
      chargedAmount: { amount: row.charged, currency: row.chargedCurrency },
      originalAmount: row.original === null ? undefined : { amount: row.original, currency: row.originalCurrency },
    },
    category: mapIssuerCategory(row.issuerCategory),
    date: { transactionDate: row.date, bookingDate: row.bookingDate ?? row.date },
    installments: row.installment,
    import: tag,
  }
}
