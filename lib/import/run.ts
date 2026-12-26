import { randomUUID } from "node:crypto"
import { and, asc, desc, eq, gte, inArray, isNotNull, like, lte, sql } from "drizzle-orm"

import { db } from "@/db"
import { accounts, settlements, transactions } from "@/db/schema"
import { classifyRows, reclassify, toRows } from "@/lib/financy/sync"
import { addDays, todayIL } from "@/lib/money"
import { accountLabel } from "@/lib/providers"
import { IMPORT_PREFIX, planImport, toFinancy, type PlannedRow } from "./plan"
import { readSheets } from "./sheet"
import { parseStatement } from "./statement"

type StatementFile = { name: string; bytes: Uint8Array }

const BATCH = 200
const importId = sql<string>`${transactions.raw}->'import'->>'id'`

/** Accounts a statement can belong to. */
export async function getImportAccounts() {
  const rows = await db
    .select()
    .from(accounts)
    .where(and(inArray(accounts.accountType, ["CARD", "CHECKING"]), eq(accounts.isDuplicate, false)))
    .orderBy(asc(accounts.accountType), asc(accounts.providerId), asc(accounts.accountNumber), asc(accounts.id))
  return rows.map((a) => ({ id: a.id, providerId: a.providerId, accountType: a.accountType, accountNumber: a.accountNumber, label: accountLabel(a) }))
}

async function plan(file: StatementFile, chosenAccountId: string | null) {
  const statement = parseStatement(await readSheets(file.bytes))
  const accountList = await getImportAccounts()
  const dates = statement.rows.map((r) => r.date).sort()
  const existing = dates.length
    ? await db
        .select({ id: transactions.id, accountId: transactions.accountId, transactionDate: transactions.transactionDate, amount: transactions.amount, chargedAmount: transactions.chargedAmount, installmentNumber: transactions.installmentNumber, merchantName: transactions.merchantName, description: transactions.description, merchantKey: transactions.merchantKey })
        .from(transactions)
        .where(and(gte(transactions.transactionDate, addDays(dates[0], -3)), lte(transactions.transactionDate, addDays(dates[dates.length - 1], 3))))
    : []
  return { statement, accountList, ...planImport({ rows: statement.rows, accounts: accountList, chosenAccountId, existing, today: todayIL() }) }
}

const count = (rows: PlannedRow[], status: PlannedRow["status"]) => rows.filter((p) => p.status === status).length

export type StatementPreview = Awaited<ReturnType<typeof previewStatement>>

export async function previewStatement(file: StatementFile, chosenAccountId: string | null) {
  const { statement, accountList, planned, unassigned } = await plan(file, chosenAccountId)
  const groups = accountList.flatMap((a) => {
    const rows = planned.filter((p) => p.account.id === a.id)
    if (rows.length === 0) return []
    const fresh = rows.filter((p) => p.status === "new")
    const dates = fresh.map((p) => p.row.date).sort()
    const ils = fresh.filter((p) => p.row.chargedCurrency === "ILS").map((p) => p.row.charged)
    return [
      {
        accountId: a.id,
        label: a.label,
        fresh: fresh.length,
        from: dates[0] ?? null,
        to: dates[dates.length - 1] ?? null,
        out: ils.filter((n) => n < 0).reduce((s, n) => s - n, 0),
        in: ils.filter((n) => n > 0).reduce((s, n) => s + n, 0),
        foreign: fresh.length - ils.length,
        duplicates: count(rows, "duplicate"),
        recent: count(rows, "recent"),
      },
    ]
  })
  const suspects = planned.filter((p) => p.status === "suspect").map((p) => ({ id: p.id, date: p.row.date, name: p.row.description, amount: p.row.charged, matchDate: p.match!.transactionDate, matchName: p.match!.merchantName ?? p.match!.description ?? "" }))
  return { groups, suspects, unassigned, pending: statement.pending, unread: statement.unread }
}

/** Plans again from the file (never trusts the preview), then adds the missing rows, all or nothing. */
export async function importStatement(file: StatementFile, chosenAccountId: string | null, include: string[]) {
  const { planned } = await plan(file, chosenAccountId)
  const chosen = new Set(include)
  const wanted = planned.filter((p) => p.status === "new" || (p.status === "suspect" && chosen.has(p.id)))
  if (wanted.length === 0) return { imported: 0 }

  const tag = { id: randomUUID(), file: file.name.slice(0, 120), at: new Date().toISOString() }
  const rows = await toRows(wanted.map((p) => toFinancy(p, tag)), new Map(wanted.map((p) => [p.account.id, p.account.accountType])))

  // a merchant the source has already categorised keeps that category; the issuer's own one is second best
  const keys = [...new Set(rows.map((r) => r.merchantKey).filter((k): k is string => !!k))]
  const known = keys.length
    ? await db
        .selectDistinctOn([transactions.merchantKey], { key: transactions.merchantKey, main: transactions.financyMain, sub: transactions.financySub })
        .from(transactions)
        .where(and(inArray(transactions.merchantKey, keys), isNotNull(transactions.financyMain), sql`${transactions.id} not like ${`${IMPORT_PREFIX}%`}`))
        .orderBy(transactions.merchantKey, desc(transactions.transactionDate))
    : []
  const byKey = new Map(known.map((k) => [k.key, k]))
  const values = rows.map((r) => {
    const k = byKey.get(r.merchantKey)
    return { ...r, financyMain: (k ? k.main : r.financyMain) ?? null, financySub: (k ? k.sub : r.financySub) ?? null }
  })

  // Classified before they are stored, so a card bill never counts as spending even if the step below is cut short.
  const classes = await classifyRows(values)
  const inserts = Array.from({ length: Math.ceil(values.length / BATCH) }, (_, i) => db.insert(transactions).values(values.slice(i * BATCH, (i + 1) * BATCH).map((v) => ({ ...v, ...classes.get(v.id) }))).onConflictDoNothing())
  await db.batch(inserts as [(typeof inserts)[number], ...typeof inserts])

  // the other half of a transfer may have been here already
  const since = values.map((v) => v.transactionDate).reduce((a, b) => (b < a ? b : a))
  await reclassify({ since: addDays(since, -3) })
  return { imported: values.length }
}

/** Every file imported so far, newest first. */
export async function getImports() {
  return db
    .select({ id: importId, file: sql<string>`min(${transactions.raw}->'import'->>'file')`, at: sql<string>`min(${transactions.raw}->'import'->>'at')`, count: sql<number>`count(*)::int`, from: sql<string>`min(${transactions.transactionDate})`, to: sql<string>`max(${transactions.transactionDate})` })
    .from(transactions)
    .where(like(transactions.id, `${IMPORT_PREFIX}%`))
    .groupBy(importId)
    .orderBy(sql`3 desc`)
}

/** Take one imported file back out. Synced rows are never touched. */
export async function deleteImport(id: string) {
  const mine = and(like(transactions.id, `${IMPORT_PREFIX}%`), eq(importId, id))
  const rows = await db.select({ id: transactions.id, date: transactions.transactionDate }).from(transactions).where(mine)
  if (rows.length === 0) return 0
  await db.batch([
    db.update(settlements).set({ transactionId: null }).where(inArray(settlements.transactionId, db.select({ id: transactions.id }).from(transactions).where(mine))),
    db.delete(transactions).where(mine),
  ])
  await reclassify({ since: addDays(rows.map((r) => r.date).sort()[0], -3) })
  return rows.length
}
