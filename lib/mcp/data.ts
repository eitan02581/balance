/** Read-only data access for the MCP tools: compact, AI-friendly rows (no raw provider payloads). */
import { and, asc, desc, eq, gte, ilike, lte, or, sql, type SQL } from "drizzle-orm"

import { db } from "@/db"
import { accounts, categories, transactions } from "@/db/schema"
import { isIncome } from "@/lib/income"
import { isNotCountedSpend } from "@/lib/month"
import { accountLabel, EXCLUSION_LABELS } from "@/lib/providers"

export type TxSearch = {
  from?: string // YYYY-MM-DD
  to?: string
  query?: string
  category?: string // slug or Hebrew name
  accountId?: string
  owner?: "p1" | "p2" | "joint"
  source?: "card" | "bank"
  direction?: "out" | "in"
  minAmount?: number // absolute ₪
  maxAmount?: number
  status?: "counted" | "not_counted" | "all"
  limit?: number
  sort?: "date" | "amount"
}

export async function searchTransactions(f: TxSearch, cap = 5000) {
  const conds: SQL[] = [eq(transactions.isDuplicate, false)]
  if (f.from) conds.push(gte(transactions.transactionDate, f.from))
  if (f.to) conds.push(lte(transactions.transactionDate, f.to))
  if (f.query) {
    const like = `%${f.query}%`
    conds.push(or(ilike(transactions.merchantName, like), ilike(transactions.description, like), ilike(transactions.details, like), ilike(transactions.note, like))!)
  }
  if (f.category) conds.push(or(eq(categories.slug, f.category), eq(categories.nameHe, f.category))!)
  if (f.accountId) conds.push(eq(transactions.accountId, f.accountId))
  if (f.owner) conds.push(eq(accounts.owner, f.owner))
  if (f.source) conds.push(f.source === "card" ? eq(transactions.accountType, "CARD") : sql`${transactions.accountType} <> 'CARD'`)
  if (f.direction) conds.push(f.direction === "out" ? sql`${transactions.amount} < 0` : sql`${transactions.amount} > 0`)
  if (f.minAmount != null) conds.push(sql`abs(${transactions.amount}) >= ${f.minAmount}`)
  if (f.maxAmount != null) conds.push(sql`abs(${transactions.amount}) <= ${f.maxAmount}`)
  if ((f.status ?? "counted") === "counted") conds.push(eq(transactions.isExcluded, false))
  if (f.status === "not_counted") conds.push(eq(transactions.isExcluded, true))
  const rows = await db
    .select({ tx: transactions, category: categories, account: accounts })
    .from(transactions)
    .leftJoin(categories, eq(transactions.balanceCategoryId, categories.id))
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(and(...conds))
    .orderBy(f.sort === "amount" ? asc(transactions.amount) : desc(transactions.transactionDate), desc(transactions.id))
    .limit(cap)
  return rows.map(({ tx, category, account }) => ({
    id: tx.id,
    date: tx.transactionDate,
    amount: tx.amount, // ₪, negative = money out; your share when the purchase was split
    chargedAmount: tx.chargedAmount ?? tx.amount,
    merchant: tx.merchantName ?? tx.description,
    details: tx.details,
    note: tx.note,
    category: category?.nameHe ?? null,
    categorySlug: category?.slug ?? null,
    account: account ? accountLabel(account) : tx.accountId,
    accountId: tx.accountId,
    source: tx.accountType === "CARD" ? "card" : "bank",
    owner: account?.owner ?? null,
    counted: !tx.isExcluded,
    excludedAs: tx.isExcluded ? (EXCLUSION_LABELS[tx.exclusionReason ?? ""] ?? tx.exclusionReason) : null,
    installment: tx.installmentTotal && tx.installmentTotal > 1 ? `${tx.installmentNumber}/${tx.installmentTotal}` : null,
  }))
}

export type TxRow = Awaited<ReturnType<typeof searchTransactions>>[number]

/** Totals per merchant / category / month / account / owner, biggest spend first. */
export function groupTransactions(rows: TxRow[], by: "merchant" | "category" | "month" | "account" | "owner") {
  const keyOf = (r: TxRow) => (by === "merchant" ? r.merchant : by === "category" ? r.category : by === "month" ? r.date.slice(0, 7) : by === "account" ? r.account : r.owner) ?? "(none)"
  const groups = new Map<string, { key: string; out: number; in: number; net: number; count: number }>()
  for (const r of rows) {
    const k = keyOf(r)
    const g = groups.get(k) ?? { key: k, out: 0, in: 0, net: 0, count: 0 }
    if (r.amount < 0) g.out += -r.amount
    else g.in += r.amount
    g.net += r.amount
    g.count += 1
    groups.set(k, g)
  }
  const round = (n: number) => Math.round(n * 100) / 100
  const list = [...groups.values()].map((g) => ({ ...g, out: round(g.out), in: round(g.in), net: round(g.net) }))
  return by === "month" ? list.sort((a, b) => a.key.localeCompare(b.key)) : list.sort((a, b) => b.out - a.out)
}

/** Month by month: counted spending, income, not-counted purchases, and spending per category. */
export async function monthlyHistory(fromMonth: string, toMonth: string) {
  const rows = await db
    .select({
      month: transactions.month,
      category: categories.nameHe,
      amount: transactions.amount,
      isExcluded: transactions.isExcluded,
      exclusionReason: transactions.exclusionReason,
      accountType: transactions.accountType,
      balanceCategoryId: transactions.balanceCategoryId,
    })
    .from(transactions)
    .leftJoin(categories, eq(transactions.balanceCategoryId, categories.id))
    .where(and(gte(transactions.month, fromMonth), lte(transactions.month, toMonth), eq(transactions.isDuplicate, false)))
  const months = new Map<string, { month: string; spent: number; income: number; notCounted: number; byCategory: Record<string, number> }>()
  for (const r of rows) {
    const m = months.get(r.month) ?? { month: r.month, spent: 0, income: 0, notCounted: 0, byCategory: {} }
    if (!r.isExcluded && r.accountType !== "SAVINGS") {
      m.spent -= r.amount
      const c = r.category ?? "ללא קטגוריה"
      m.byCategory[c] = (m.byCategory[c] ?? 0) - r.amount
    } else if (isIncome(r)) m.income += r.amount
    else if (isNotCountedSpend(r)) m.notCounted -= r.amount
    months.set(r.month, m)
  }
  const round = (n: number) => Math.round(n)
  return [...months.values()]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((m) => ({ ...m, spent: round(m.spent), income: round(m.income), notCounted: round(m.notCounted), byCategory: Object.fromEntries(Object.entries(m.byCategory).map(([k, v]) => [k, round(v)]).sort((a, b) => (b[1] as number) - (a[1] as number))) }))
}
