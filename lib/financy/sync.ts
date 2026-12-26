import { and, desc, eq, gt, gte, inArray, isNotNull, lt, notInArray, or, sql } from "drizzle-orm"

import { db } from "@/db"
import { accounts, categories, connections, merchantRules, syncRuns, transactionShares, transactions } from "@/db/schema"
import { classifyAll, type Classification, type TxLike } from "@/lib/classify/classify"
import { isDemo, isScraperSource } from "@/lib/demo"
import { merchantKey } from "@/lib/classify/rules"
import { addDays, monthKey, todayIL } from "@/lib/money"
import { importedInWindow } from "@/lib/scraper/adopt"
import { fetchAll } from "./client"
import { fetchBoiRates, FALLBACK_ILS_RATES } from "@/lib/fx"
import { openInstallmentDates } from "./installments"
import { balanceAmount, fxRates, needsFx, num, pendingTwins, txAmountInfo, txCategory, txDate, txDescription, txDetails, withoutSupersededPending, type FinancyAccount, type FinancyConnection, type FinancyTransaction } from "./types"

export type SyncResult = { runId: number; connections: number; accounts: number; txUpserted: number; reclassified: number; dateFrom: string; dateTo: string }

const CHUNK_DAYS = 90
const BATCH = 200

function chunks<T>(arr: T[], size: number) {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

/** Pull connections, accounts and transactions from Financy into Postgres, then (re)classify. Idempotent. */
export async function runSync({ days = 45, full = false }: { days?: number; full?: boolean } = {}): Promise<SyncResult> {
  // the scraper copy is filled by GitHub Actions (scripts/scrape.ts), never by Financy
  if (isDemo() || isScraperSource()) return { runId: 0, connections: 0, accounts: 0, txUpserted: 0, reclassified: 0, dateFrom: "", dateTo: "" }
  const dateTo = todayIL()
  const dateFrom = addDays(dateTo, -(full ? 365 : days))
  return ingest({ dateFrom, dateTo }, async () => {
    const conns = await fetchAll<FinancyConnection>("/connections")
    const accs = await fetchAll<FinancyAccount>("/data/accounts")
    // Transactions, fetched in date chunks
    const items: FinancyTransaction[] = []
    for (let from = dateFrom; from <= dateTo; from = addDays(from, CHUNK_DAYS)) {
      const to = addDays(from, CHUNK_DAYS - 1) < dateTo ? addDays(from, CHUNK_DAYS - 1) : dateTo
      items.push(...(await fetchAll<FinancyTransaction>("/data/transactions", { dateFrom: from, dateTo: to, includeDuplicates: 0 })))
    }
    // Later payments of older purchases, which the window above can't see
    const paid = await db
      .select({ accountId: transactions.accountId, transactionDate: transactions.transactionDate, merchantKey: transactions.merchantKey, installmentNumber: transactions.installmentNumber, installmentTotal: transactions.installmentTotal })
      .from(transactions)
      .where(and(gt(transactions.installmentTotal, 1), lt(transactions.transactionDate, dateFrom)))
    for (const days of chunks(openInstallmentDates(paid, dateFrom, dateTo), 5)) {
      const found = await Promise.all(days.map((day) => fetchAll<FinancyTransaction>("/data/transactions", { dateFrom: day, dateTo: day, includeDuplicates: 0 })))
      items.push(...found.flat().filter((t) => (t.installments?.total ?? 0) > 1))
    }
    return { conns, accs, items }
  })
}

export type SourceData = { conns: FinancyConnection[]; accs: FinancyAccount[]; items: FinancyTransaction[] }

/**
 * Write one source's connections, accounts and transactions (Financy-shaped) into Postgres, then (re)classify.
 * `load` runs inside the sync_runs record so a failed fetch is logged too. Pending cleanup only touches the accounts
 * that `load` returned, so a bank that failed to scrape keeps its rows.
 */
export async function ingest({ dateFrom, dateTo }: { dateFrom: string; dateTo: string }, load: () => Promise<SourceData>): Promise<SyncResult> {
  const [run] = await db.insert(syncRuns).values({}).returning({ id: syncRuns.id })
  try {
    const { conns, accs, items } = await load()

    // 1. Connections
    for (const c of conns) {
      await db
        .insert(connections)
        .values({
          id: c.id,
          providerId: c.providerId,
          status: c.status,
          expiryDate: c.expiryDate ? new Date(c.expiryDate) : null,
          lastFetchedAt: c.lastFetchedAt ? new Date(c.lastFetchedAt) : null,
          raw: c,
          syncedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: connections.id,
          set: { providerId: c.providerId, status: c.status, expiryDate: c.expiryDate ? new Date(c.expiryDate) : null, lastFetchedAt: c.lastFetchedAt ? new Date(c.lastFetchedAt) : null, raw: c, syncedAt: new Date() },
        })
    }

    // 2. Accounts (never overwrite displayName / role)
    for (const a of accs) {
      const values = {
        id: a.id,
        connectionId: a.connectionId ?? null,
        providerId: a.providerId,
        accountType: a.accountType,
        accountName: a.accountName ?? null,
        currency: a.currency ?? null,
        balance: balanceAmount(a.balances?.[0]),
        creditLimit: num(typeof a.creditLimit === "object" && a.creditLimit ? a.creditLimit.amount : a.creditLimit),
        cardDueDate: a.cardDueDate ?? null,
        accountNumber: a.accountNumber ?? null,
        isDuplicate: a.isDuplicate ?? false,
        raw: a,
        updatedAt: new Date(),
      }
      // role is set only on first sight; the user can change it later and we never overwrite it.
      const role = a.accountType === "SECURITIES" || a.accountType === "SAVINGS" ? "savings" : a.accountType === "LOAN" ? "ignore" : "spending"
      await db.insert(accounts).values({ ...values, role }).onConflictDoUpdate({ target: accounts.id, set: values })
    }
    const accountTypeById = new Map(accs.map((a) => [a.id, a.accountType]))

    // 3. Transactions
    const rows = await toRows(items, accountTypeById)
    const adoptImported = await importedInWindow(rows, dateFrom)
    let txUpserted = 0
    for (const batch of chunks(rows, BATCH)) {
      await db
        .insert(transactions)
        .values(batch)
        .onConflictDoUpdate({
          target: transactions.id,
          set: {
            accountType: sql`excluded.account_type`,
            txType: sql`excluded.tx_type`,
            merchantName: sql`excluded.merchant_name`,
            description: sql`excluded.description`,
            details: sql`excluded.details`,
            merchantKey: sql`excluded.merchant_key`,
            chargedAmount: sql`excluded.charged_amount`,
            amount: sql`round(excluded.charged_amount * (1 - ${transactions.sharedRatio}), 2)`, // a split keeps only my part
            currency: sql`excluded.currency`,
            transactionDate: sql`excluded.transaction_date`,
            bookingDate: sql`excluded.booking_date`,
            month: sql`excluded.month`,
            financyMain: sql`excluded.financy_main`,
            financySub: sql`excluded.financy_sub`,
            installmentNumber: sql`excluded.installment_number`,
            installmentTotal: sql`excluded.installment_total`,
            isDuplicate: sql`excluded.is_duplicate`,
            raw: sql`excluded.raw`,
            syncedAt: sql`excluded.synced_at`,
          },
        })
      txUpserted += batch.length
    }
    await carryOverToBooked(pendingTwins(items))
    await adoptImported()
    // A pending hold the source no longer returns (it booked under a new id, or was released) must not linger as a second row.
    const keptIds = rows.map((r) => r.id)
    await db
      .delete(transactions)
      .where(and(sql`${transactions.raw}->>'status' = 'PENDING'`, gte(transactions.transactionDate, dateFrom), inArray(transactions.accountId, accs.map((a) => a.id)), keptIds.length ? notInArray(transactions.id, keptIds) : undefined))

    // 4. Classification over the window
    const late = rows.filter((r) => r.transactionDate < dateFrom).map((r) => r.id)
    const reclassified = (await reclassify({ since: dateFrom })) + (late.length ? await reclassify({ since: dateFrom, onlyIds: late }) : 0)

    await db.update(syncRuns).set({ finishedAt: new Date(), status: "ok", txUpserted }).where(eq(syncRuns.id, run.id))
    return { runId: run.id, connections: conns.length, accounts: accs.length, txUpserted, reclassified, dateFrom, dateTo }
  } catch (e) {
    await db
      .update(syncRuns)
      .set({ finishedAt: new Date(), status: "error", error: e instanceof Error ? e.message : String(e) })
      .where(eq(syncRuns.id, run.id))
    throw e
  }
}

/** Financy-shaped transactions → rows of our transactions table (₪ amounts, details, merchant key). */
export async function toRows(items: FinancyTransaction[], accountTypeById: Map<string, string>) {
  const rates = fxRates(items)
  // A currency with no booked charge in this fetch (e.g. the first days abroad) uses today's Bank of Israel rate.
  const fallback = items.some((t) => needsFx(t, rates)) ? await fetchBoiRates() : FALLBACK_ILS_RATES
  return withoutSupersededPending(items)
    .filter((t) => t.id && t.accountId && txDate(t))
    .map((t) => {
      const cat = txCategory(t)
      const date = txDate(t)!
      const money = txAmountInfo(t, rates, fallback)
      return {
        id: t.id,
        accountId: t.accountId,
        providerId: t.providerId,
        accountType: accountTypeById.get(t.accountId) ?? "CHECKING",
        txType: t.type ?? null,
        merchantName: t.merchantName ?? null,
        description: txDescription(t),
        details: txDetails(t),
        merchantKey: merchantKey(t.merchantName, txDescription(t), txDetails(t)) || null,
        amount: money.amount,
        chargedAmount: money.amount,
        // the foreign currency an estimated amount was converted from, else what the issuer reported
        currency: money.converted ? money.sourceCurrency : (t.amount?.chargedAmount?.currency ?? null),
        transactionDate: date,
        bookingDate: t.date?.bookingDate?.slice(0, 10) ?? null,
        month: monthKey(date),
        financyMain: cat.main,
        financySub: cat.sub,
        installmentNumber: num(t.installments?.number),
        installmentTotal: num(t.installments?.total),
        isDuplicate: t.isDuplicate ?? false,
        raw: t,
        syncedAt: new Date(),
      }
    })
}

/** A pending hold is replaced by its booked twin under a new id: move my split, trip and note onto the booked row. */
async function carryOverToBooked(twins: Map<string, string>) {
  if (twins.size === 0) return
  const held = await db
    .select({ id: transactions.id, sharedRatio: transactions.sharedRatio, splitGroupId: transactions.splitGroupId, note: transactions.note })
    .from(transactions)
    .where(and(inArray(transactions.id, [...twins.keys()]), or(gt(transactions.sharedRatio, 0), isNotNull(transactions.splitGroupId), isNotNull(transactions.note))))
  for (const p of held) {
    const bookedId = twins.get(p.id)!
    await db.batch([
      db.update(transactionShares).set({ transactionId: bookedId }).where(eq(transactionShares.transactionId, p.id)),
      db
        .update(transactions)
        .set({ sharedRatio: p.sharedRatio, splitGroupId: p.splitGroupId, note: sql`coalesce(${transactions.note}, ${p.note})`, amount: sql`round(${transactions.chargedAmount} * (1 - ${p.sharedRatio}), 2)` })
        .where(eq(transactions.id, bookedId)),
    ])
  }
}

/** Re-run the classifier over unlocked rows since `since` (YYYY-MM-DD) and persist what changed. */
export async function reclassify({ since, onlyIds }: { since: string; onlyIds?: string[] } = { since: "1970-01-01" }) {
  const where = onlyIds ? inArray(transactions.id, onlyIds) : gte(transactions.transactionDate, since)
  const rows = await db.select().from(transactions).where(where)
  const result = await classifyRows(rows)

  let changed = 0
  for (const row of rows) {
    const c = result.get(row.id)
    if (!c || same(row, c)) continue
    await db.update(transactions).set(c).where(and(eq(transactions.id, row.id), eq(transactions.manualLock, false)))
    changed++
  }
  return changed
}

/** Run the classifier over rows (stored or about to be) with the household's accounts, rules and categories. */
export async function classifyRows(rows: (Omit<TxLike, "manualLock"> & { chargedAmount?: number | null; manualLock?: boolean })[]) {
  const [accountList, rules, cats] = await Promise.all([
    db.select({ id: accounts.id, accountType: accounts.accountType, role: accounts.role }).from(accounts),
    db.select().from(merchantRules),
    db.select({ id: categories.id, slug: categories.slug }).from(categories),
  ])
  const categoryIds = Object.fromEntries(cats.map((c) => [c.slug, c.id]))
  // classify by what the bank charged, not by my part of a split (an all-theirs split is not a "₪0 line")
  return classifyAll(rows.map((r) => ({ ...r, amount: r.chargedAmount ?? r.amount, manualLock: r.manualLock ?? false })), accountList, rules, categoryIds)
}

function same(row: typeof transactions.$inferSelect, c: Classification) {
  return (
    row.balanceCategoryId === c.balanceCategoryId &&
    row.categorySource === c.categorySource &&
    row.isExcluded === c.isExcluded &&
    row.exclusionReason === c.exclusionReason &&
    row.needsReview === c.needsReview
  )
}

/** Sync on visit when the last successful sync is older than `hours`. Never throws. */
export async function syncIfStale(hours = 3) {
  try {
    const [last] = await db.select({ finishedAt: syncRuns.finishedAt }).from(syncRuns).where(eq(syncRuns.status, "ok")).orderBy(desc(syncRuns.finishedAt)).limit(1)
    const [running] = await db.select({ startedAt: syncRuns.startedAt }).from(syncRuns).where(eq(syncRuns.status, "running")).orderBy(desc(syncRuns.startedAt)).limit(1)
    if (running && Date.now() - running.startedAt.getTime() < 5 * 60_000) return
    if (last?.finishedAt && Date.now() - last.finishedAt.getTime() < hours * 3_600_000) return
    await runSync()
  } catch (e) {
    console.error("syncIfStale failed", e)
  }
}
