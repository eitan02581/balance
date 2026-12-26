import { and, eq, gte, inArray, like } from "drizzle-orm"

import { db } from "@/db"
import { settlements, transactionShares, transactions, type Transaction } from "@/db/schema"
import { IMPORT_PREFIX } from "@/lib/import/plan"
import { addDays } from "@/lib/money"

type Row = Pick<Transaction, "id" | "accountId" | "transactionDate" | "amount" | "chargedAmount" | "installmentNumber">

const isScraped = (id: string) => id.startsWith("scr:")
const charged = (r: Row) => Math.round((r.chargedAmount ?? r.amount) * 100)
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000

/** Financy row → the scraped row for the same charge: same account, ₪ charged and installment, within 3 days (closest wins, 1:1). */
export function pairRows(financy: Row[], scraped: Row[], maxDays = 3) {
  const used = new Set<string>()
  const pairs = new Map<string, string>()
  for (const f of [...financy].sort((a, b) => a.transactionDate.localeCompare(b.transactionDate))) {
    const hit = scraped
      .filter((s) => !used.has(s.id) && s.accountId === f.accountId && charged(s) === charged(f) && s.installmentNumber === f.installmentNumber && daysApart(s.transactionDate, f.transactionDate) <= maxDays)
      .sort((a, b) => daysApart(a.transactionDate, f.transactionDate) - daysApart(b.transactionDate, f.transactionDate))[0]
    if (!hit) continue
    used.add(hit.id)
    pairs.set(f.id, hit.id)
  }
  return pairs
}

/**
 * The Financy rows of the scraped window are replaced by their scraped twins: my note, split, trip and manual category
 * move to the scraped row, then the Financy row is dropped. Unmatched Financy rows stay (scripts/compare-sources lists them).
 * `since` = the oldest scraped date: an installment charged this month carries its purchase date from months ago.
 */
export async function adoptFinancyRows(since: string, accountIds: string[]) {
  if (accountIds.length === 0) return { adopted: 0, unmatched: 0 }
  const rows = await db
    .select()
    .from(transactions)
    .where(and(gte(transactions.transactionDate, addDays(since, -3)), inArray(transactions.accountId, accountIds)))
  const financy = rows.filter((r) => !isScraped(r.id))
  const byId = new Map(rows.map((r) => [r.id, r]))
  const pairs = pairRows(financy, rows.filter((r) => isScraped(r.id)))
  await handOver(pairs, byId)
  return { adopted: pairs.size, unmatched: financy.filter((f) => f.transactionDate >= since && !pairs.has(f.id)).length }
}

/**
 * Rows imported from a statement file (lib/import) step aside when a wider sync brings the same charge from the source.
 * Call before the upsert; the returned function runs after it. Only rows this sync adds can replace an imported one:
 * whatever was already here when the file was imported has been compared with it then.
 */
export async function importedInWindow(incoming: Row[], dateFrom: string) {
  const accountIds = [...new Set(incoming.map((r) => r.accountId))]
  const nothing = async () => 0
  if (accountIds.length === 0) return nothing
  const oldest = incoming.map((r) => r.transactionDate).reduce((a, b) => (b < a ? b : a))
  const imported = await db
    .select()
    .from(transactions)
    .where(and(like(transactions.id, `${IMPORT_PREFIX}%`), gte(transactions.transactionDate, addDays(oldest, -3)), inArray(transactions.accountId, accountIds)))
  if (imported.length === 0) return nothing
  const present = new Set((await db.select({ id: transactions.id }).from(transactions).where(and(gte(transactions.transactionDate, oldest), inArray(transactions.accountId, accountIds)))).map((r) => r.id))
  const added = incoming.filter((r) => !present.has(r.id))
  return async () => {
    const pairs = pairImported(imported, added, dateFrom)
    if (pairs.size === 0) return 0
    const fresh = await db.select().from(transactions).where(inArray(transactions.id, [...pairs.values()]))
    const stored = new Set(fresh.map((r) => r.id))
    const live = new Map([...pairs].filter(([, id]) => stored.has(id)))
    await handOver(live, new Map([...imported, ...fresh].map((r) => [r.id, r])))
    return live.size
  }
}

/** Same day first; a neighbouring day only inside the synced window, where the source would have returned the row itself. */
export function pairImported(imported: Row[], added: Row[], dateFrom: string) {
  const exact = pairRows(imported, added, 0)
  const used = new Set(exact.values())
  const near = pairRows(imported.filter((r) => !exact.has(r.id) && r.transactionDate >= dateFrom), added.filter((r) => !used.has(r.id)))
  return new Map([...exact, ...near])
}

/** Old row → its replacement: my note, split, trip and manual category move over, then the old row is dropped. */
async function handOver(pairs: Map<string, string>, byId: Map<string, Transaction>) {
  for (const [fid, sid] of pairs) {
    const f = byId.get(fid)!
    const s = byId.get(sid)!
    const takeSplit = s.sharedRatio === 0 && f.sharedRatio > 0
    const sharedRatio = takeSplit ? f.sharedRatio : s.sharedRatio
    await db.batch([
      db
        .update(transactions)
        .set({
          note: s.note ?? f.note,
          sharedRatio,
          splitGroupId: s.splitGroupId ?? f.splitGroupId,
          amount: Math.round((s.chargedAmount ?? s.amount) * (1 - sharedRatio) * 100) / 100,
          ...(f.manualLock && !s.manualLock
            ? { balanceCategoryId: f.balanceCategoryId, categorySource: f.categorySource, isExcluded: f.isExcluded, exclusionReason: f.exclusionReason, needsReview: false, manualLock: true }
            : {}),
        })
        .where(eq(transactions.id, sid)),
      // move shares before the delete below: deleting the Financy row cascades its transaction_shares
      ...(takeSplit ? [db.update(transactionShares).set({ transactionId: sid }).where(eq(transactionShares.transactionId, fid))] : []),
      db.update(settlements).set({ transactionId: sid }).where(eq(settlements.transactionId, fid)),
      db.delete(transactions).where(eq(transactions.id, fid)),
    ])
  }
}
