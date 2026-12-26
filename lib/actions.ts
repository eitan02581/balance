"use server"

import { and, desc, eq, inArray, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"

import { db } from "@/db"
import { accounts, actionProgress, categories, goalAllocations, goals, insightDismissals, merchantRules, monthCloses, monthlyPlans, people, rewardEvents, rewardSettings, settlements, splitGroupMembers, splitGroups, transactionShares, transactions } from "@/db/schema"
import { checkPassword, createSessionToken, SESSION_COOKIE, sessionCookieOptions, verifySessionToken } from "@/lib/auth"
import { merchantKey } from "@/lib/classify/rules"
import { isDemo, isScraperSource } from "@/lib/demo"
import { env } from "@/lib/env"
import { CHECKIN_KINDS, PHYSIO_REWARD, type CheckinKind } from "@/lib/gym"
import { reclassify, runSync } from "@/lib/financy/sync"
import { deleteImport, importStatement, previewStatement } from "@/lib/import/run"
import { StatementError } from "@/lib/import/sheet"
import { canCloseMonth } from "@/lib/month"
import { addMonths, todayIL } from "@/lib/money"
import { parseOwner } from "@/lib/owners"
import { evenShares } from "@/lib/split"
import { getBaseline, getCategoryDetail, getCategoryHistory, getInsightTransactions, getMonthSummary, getNeedsReview, getPlan, getRefundCandidates } from "@/lib/queries"

function num(v: FormDataEntryValue | null, fallback = 0) {
  const n = Number(String(v ?? "").replace(/[^\d.-]/g, ""))
  return Number.isFinite(n) ? n : fallback
}

function revalidateAll() {
  revalidatePath("/", "layout")
}

/** Actions are reachable by direct POST, so each one checks the session itself instead of trusting proxy.ts alone. */
async function requireSession() {
  const jar = await cookies()
  if (!(await verifySessionToken(jar.get(SESSION_COOKIE)?.value))) throw new Error("unauthorized")
}

// ---------- auth ----------

export async function login(_prev: { error: string }, formData: FormData) {
  const password = String(formData.get("password") ?? "")
  if (!checkPassword(password)) {
    await new Promise((r) => setTimeout(r, 1000)) // slows down password guessing
    return { error: "הסיסמה לא נכונה, נסו שוב." }
  }
  const jar = await cookies()
  jar.set(SESSION_COOKIE, await createSessionToken(), sessionCookieOptions)
  redirect("/")
}

export async function logout() {
  const jar = await cookies()
  jar.delete(SESSION_COOKIE)
  redirect("/login")
}

// ---------- sync ----------

export async function syncNow() {
  await requireSession()
  try {
    if (isScraperSource()) {
      if (!process.env.GITHUB_DISPATCH_TOKEN) return { ok: false as const, error: "כפתור הרענון עוד לא מחובר ל-GitHub. הסריקה האוטומטית היומית רצה כרגיל" }
      // the scraper needs Chrome + bank logins, so it runs in GitHub Actions; this just starts a run
      const res = await fetch(`https://api.github.com/repos/${env("GITHUB_REPO")}/actions/workflows/scrape.yml/dispatches`, {
        method: "POST",
        headers: { Authorization: `Bearer ${env("GITHUB_DISPATCH_TOKEN")}`, Accept: "application/vnd.github+json" },
        body: JSON.stringify({ ref: "master" }),
      })
      if (!res.ok) throw new Error(`GitHub ${res.status}: ${await res.text()}`)
      return { ok: true as const, message: "הסריקה התחילה · הנתונים יתעדכנו בעוד כ-5 דקות" }
    }
    const r = await runSync()
    revalidateAll()
    return { ok: true as const, message: `סונכרן: ${r.txUpserted} עסקאות עודכנו` }
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : String(e) }
  }
}

// ---------- statement import ----------

/** Runs `work` on the uploaded file; a file we can't read comes back as a message, since thrown ones are hidden in production. */
async function withStatement<T>(formData: FormData, work: (file: { name: string; bytes: Uint8Array }, accountId: string | null) => Promise<T>) {
  await requireSession()
  if (isDemo()) return { ok: false as const, error: "בדמו אי אפשר לייבא קבצים" }
  const file = formData.get("file")
  if (!(file instanceof File)) return { ok: false as const, error: "לא נבחר קובץ" }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    return { ok: true as const, data: await work({ name: file.name, bytes }, String(formData.get("accountId") ?? "") || null) }
  } catch (e) {
    if (e instanceof StatementError) return { ok: false as const, error: e.message }
    console.error("statement import failed", e)
    return { ok: false as const, error: "משהו השתבש בקריאת הקובץ, לא נשמר כלום" }
  }
}

/** What importing the file would do. Writes nothing. */
export async function previewStatementFile(formData: FormData) {
  return withStatement(formData, (file, accountId) => previewStatement(file, accountId))
}

/** `include` = ids of the "maybe already here" rows the user chose to import anyway. */
export async function importStatementFile(formData: FormData) {
  const r = await withStatement(formData, (file, accountId) => importStatement(file, accountId, formData.getAll("include").map(String)))
  if (r.ok) revalidateAll()
  return r
}

export async function undoImport(importId: string) {
  await requireSession()
  const removed = await deleteImport(importId)
  revalidateAll()
  return removed
}

// ---------- transactions ----------

/**
 * choice: "cat:<id>" → category (counts as spending), or "ex:<reason>" → excluded.
 * remember (default in the UI): the same choice is applied to EVERY transaction of this merchant, in every month,
 * and stored as a rule for future syncs. "manual" (לא נספר) keeps the category so "ספור שוב" can restore it.
 */
export async function classifyTransaction(input: { id: string; choice: string; remember: boolean; note?: string }) {
  await requireSession()
  const [kind, value] = input.choice.split(":")
  // cat:<id> = expense category · inc:<id> = income bucket (excluded from spending, reason "income") · ex:<reason> = other exclusion
  const patch =
    kind === "cat"
      ? { balanceCategoryId: Number(value), isExcluded: false, exclusionReason: null }
      : kind === "inc"
        ? { balanceCategoryId: Number(value), isExcluded: true, exclusionReason: "income" }
        : value === "manual"
          ? { isExcluded: true, exclusionReason: "manual" }
          : { balanceCategoryId: null, isExcluded: true, exclusionReason: value }
  const notePatch = input.note !== undefined ? { note: input.note.trim() || null } : {}
  const [row] = await db
    .update(transactions)
    .set({ ...patch, ...notePatch, categorySource: "manual", needsReview: false, manualLock: true })
    .where(eq(transactions.id, input.id))
    .returning({ merchantName: transactions.merchantName, description: transactions.description, details: transactions.details, merchantKey: transactions.merchantKey })
  const key = row?.merchantKey || (row ? merchantKey(row.merchantName, row.description, row.details) : "")
  // "Not counted" is a per-transaction decision (a reimbursed kitchen, a one-off); everything else propagates by merchant.
  if (row && input.remember && key && value !== "manual") {
    const rule = { merchantKey: key, categoryId: kind === "ex" ? null : Number(value), isExcluded: kind !== "cat", exclusionReason: kind === "ex" ? value : kind === "inc" ? "income" : null }
    await db.insert(merchantRules).values(rule).onConflictDoUpdate({ target: merchantRules.merchantKey, set: rule })
    await db
      .update(transactions)
      .set({ balanceCategoryId: rule.categoryId, isExcluded: rule.isExcluded, exclusionReason: rule.exclusionReason, categorySource: "merchant_rule", needsReview: false, manualLock: true })
      .where(and(eq(transactions.merchantKey, key), sql`${transactions.id} <> ${input.id}`))
  }
  revalidateAll()
}

/** Reverse "לא נספר": count the row again in its previous category (or send it to review if it had none). */
export async function recountTransaction(id: string) {
  await requireSession()
  const [row] = await db
    .select({ balanceCategoryId: transactions.balanceCategoryId, kind: categories.kind })
    .from(transactions)
    .leftJoin(categories, eq(transactions.balanceCategoryId, categories.id))
    .where(eq(transactions.id, id))
  // Income / savings rows come back as such (still out of spending); an expense row comes back into its category.
  const back = row?.kind === "income" ? { isExcluded: true, exclusionReason: "income" } : row?.kind === "savings" ? { isExcluded: true, exclusionReason: "savings" } : { isExcluded: false, exclusionReason: null }
  await db
    .update(transactions)
    .set({ ...back, manualLock: true, categorySource: "manual", needsReview: row?.balanceCategoryId == null })
    .where(eq(transactions.id, id))
  revalidateAll()
}

export async function unlockTransaction(id: string) {
  await requireSession()
  await db.update(transactions).set({ manualLock: false }).where(eq(transactions.id, id))
  await reclassify({ since: "1970-01-01", onlyIds: [id] })
  revalidateAll()
}

// ---------- accounts ----------

export async function updateAccount(formData: FormData) {
  await requireSession()
  const id = String(formData.get("id"))
  const role = String(formData.get("role") ?? "spending")
  const displayName = String(formData.get("displayName") ?? "").trim() || null
  const owner = parseOwner(formData.get("owner"))
  await db.update(accounts).set({ role, displayName, owner }).where(eq(accounts.id, id))
  await reclassify({ since: addMonths(new Date().toISOString().slice(0, 7), -12) + "-01" })
  revalidateAll()
}

// ---------- plan & categories ----------

export async function savePlan(formData: FormData) {
  await requireSession()
  const month = String(formData.get("month"))
  const values = {
    spendingTarget: num(formData.get("spendingTarget")),
    spendingFromCategories: formData.get("spendingFromCategories") === "on",
    savingsTarget: num(formData.get("savingsTarget")),
    defaultGoalId: formData.get("defaultGoalId") ? Number(formData.get("defaultGoalId")) : null,
    updatedAt: new Date(),
  }
  await db.insert(monthlyPlans).values({ month, ...values }).onConflictDoUpdate({ target: monthlyPlans.month, set: values })
  revalidateAll()
}

export async function saveCategoryTargets(formData: FormData) {
  await requireSession()
  for (const [k, v] of formData.entries()) {
    if (!k.startsWith("target_")) continue
    const id = Number(k.slice(7))
    const target = String(v).trim() === "" ? null : num(v)
    await db.update(categories).set({ monthlyTarget: target }).where(eq(categories.id, id))
  }
  revalidateAll()
}

// ---------- goals ----------

export async function createGoal(formData: FormData) {
  await requireSession()
  const initial = num(formData.get("initialAmount"))
  const [g] = await db
    .insert(goals)
    .values({ name: String(formData.get("name")).trim(), emoji: String(formData.get("emoji") || "🎯"), targetAmount: num(formData.get("targetAmount")), currentAmount: initial })
    .returning()
  if (initial > 0) await db.insert(goalAllocations).values({ goalId: g.id, month: new Date().toISOString().slice(0, 7), amount: initial, source: "manual" })
  if (formData.get("makeDefault")) {
    const month = new Date().toISOString().slice(0, 7)
    await getPlan(month)
    await db.update(monthlyPlans).set({ defaultGoalId: g.id }).where(eq(monthlyPlans.month, month))
  }
  revalidateAll()
  redirect(`/goals/${g.id}`)
}

export async function updateGoal(formData: FormData) {
  await requireSession()
  const id = Number(formData.get("id"))
  await db
    .update(goals)
    .set({ name: String(formData.get("name")).trim(), emoji: String(formData.get("emoji") || "🎯"), targetAmount: num(formData.get("targetAmount")) })
    .where(eq(goals.id, id))
  revalidateAll()
}

export async function archiveGoal(id: number) {
  await requireSession()
  await db.update(goals).set({ archivedAt: new Date() }).where(eq(goals.id, id))
  revalidateAll()
  redirect("/goals")
}

export async function setDefaultGoal(month: string, goalId: number) {
  await requireSession()
  await getPlan(month)
  await db.update(monthlyPlans).set({ defaultGoalId: goalId }).where(eq(monthlyPlans.month, month))
  revalidateAll()
}

// ---------- month close ----------

export async function closeMonth(formData: FormData) {
  await requireSession()
  const month = String(formData.get("month"))
  const goalId = formData.get("goalId") ? Number(formData.get("goalId")) : null
  if (!canCloseMonth(month)) throw new Error("אי אפשר לסגור את החודש הזה עדיין")
  const [existing] = await db.select().from(monthCloses).where(eq(monthCloses.month, month))
  if (existing) redirect(`/history`)

  const summary = await getMonthSummary(month)
  const surplus = summary.remaining
  const allocated = goalId && surplus > 0 ? surplus : 0

  await db.insert(monthCloses).values({
    month,
    spendingTarget: summary.spendingTarget,
    savingsTarget: summary.savingsTarget,
    actualSpend: summary.spent,
    surplus,
    allocatedGoalId: allocated > 0 ? goalId : null,
    allocatedAmount: allocated,
  })
  if (allocated > 0 && goalId) {
    await db.insert(goalAllocations).values({ goalId, month, amount: allocated, source: "month_close" })
    await db
      .update(goals)
      .set({ currentAmount: sql`${goals.currentAmount} + ${allocated}` })
      .where(and(eq(goals.id, goalId)))
  }
  await getPlan(addMonths(month, 1)) // make sure next month has a plan
  revalidateAll()
  redirect(allocated > 0 && goalId ? `/goals/${goalId}?closed=${month}` : "/history")
}


// ---------- read actions for client sheets ----------

export async function loadCategoryDetail(month: string, categoryId: number | null) {
  await requireSession()
  return getCategoryDetail(month, categoryId)
}

export async function loadInsightTransactions(filter: Parameters<typeof getInsightTransactions>[0]) {
  await requireSession()
  return getInsightTransactions(filter)
}

export async function loadCategoryHistory(categoryId: number, months: string[]) {
  await requireSession()
  return getCategoryHistory(categoryId, months)
}

export async function loadReviewQueue() {
  await requireSession()
  return getNeedsReview()
}

/** Copy this year's per-category median into the category targets. */
export async function applyBaselineAsTargets() {
  await requireSession()
  const b = await getBaseline()
  for (const [categoryId, stat] of b.categories) {
    if (categoryId == null) continue
    await db.update(categories).set({ monthlyTarget: Math.round(stat.median) || null }).where(eq(categories.id, categoryId))
  }
  revalidateAll()
}

export async function setTransactionNote(id: string, note: string) {
  await requireSession()
  await db.update(transactions).set({ note: note.trim() || null }).where(eq(transactions.id, id))
  revalidateAll()
}

// ---------- insights ----------

/** Hide an insight until it recurs (a newer occurrence than the dismissal brings it back). */
export async function dismissInsight(key: string) {
  await requireSession()
  await db.insert(insightDismissals).values({ key, dismissedAt: new Date() }).onConflictDoUpdate({ target: insightDismissals.key, set: { dismissedAt: new Date() } })
  revalidateAll()
}

// ---------- gym rewards ----------

/** One check-in per kind per day (a workout and physio can share a day); `date` lets a past one be logged later (never a future day). Returns the reward earned, or 0 if already checked in. */
export async function gymCheckIn(date = todayIL(), kind: CheckinKind = "checkin") {
  await requireSession()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayIL() || !CHECKIN_KINDS.includes(kind)) return { ok: false as const, reward: 0 }
  const [settings] = await db.select().from(rewardSettings).where(eq(rewardSettings.id, 1))
  const reward = kind === "physio" ? PHYSIO_REWARD : (settings?.rewardPerVisit ?? 50)
  const [exists] = await db.select({ id: rewardEvents.id }).from(rewardEvents).where(and(eq(rewardEvents.kind, kind), eq(rewardEvents.date, date)))
  if (exists) return { ok: false as const, reward: 0 }
  await db.insert(rewardEvents).values({ kind, date, amount: reward })
  revalidatePath("/gym")
  return { ok: true as const, reward }
}

/** Calendar tap on a checked day: removes that day's check-in of that kind. */
export async function gymUndoDay(date: string, kind: CheckinKind = "checkin") {
  await requireSession()
  if (!CHECKIN_KINDS.includes(kind)) return
  await db.delete(rewardEvents).where(and(eq(rewardEvents.kind, kind), eq(rewardEvents.date, date)))
  revalidatePath("/gym")
}

export async function gymUndo(id: number) {
  await requireSession()
  await db.delete(rewardEvents).where(eq(rewardEvents.id, id))
  revalidatePath("/gym")
}

export async function gymSpend(formData: FormData) {
  await requireSession()
  const amount = num(formData.get("amount"))
  if (amount <= 0) return
  await db.insert(rewardEvents).values({ kind: "spend", date: todayIL(), amount: -amount, note: String(formData.get("note") ?? "").trim() || null })
  revalidatePath("/gym")
}

export async function saveGymSettings(formData: FormData) {
  await requireSession()
  const values = { name: String(formData.get("name") ?? "").trim() || "הבונוס שלי", rewardPerVisit: num(formData.get("rewardPerVisit"), 50), weeklyGoal: Math.max(1, Math.round(num(formData.get("weeklyGoal"), 3))) }
  await db.insert(rewardSettings).values({ id: 1, ...values }).onConflictDoUpdate({ target: rewardSettings.id, set: values })
  revalidatePath("/gym")
}

// ---------- action plan ----------

export async function setActionDone(key: string, done: boolean) {
  await requireSession()
  await db
    .insert(actionProgress)
    .values({ key, done, doneAt: done ? new Date() : null })
    .onConflictDoUpdate({ target: actionProgress.key, set: { done, doneAt: done ? new Date() : null } })
  revalidatePath("/plan")
}

export async function setActionNote(key: string, note: string) {
  await requireSession()
  const v = note.trim() || null
  await db.insert(actionProgress).values({ key, note: v }).onConflictDoUpdate({ target: actionProgress.key, set: { note: v } })
  revalidatePath("/plan")
}

// ---------- splits ----------

/** Add someone to split with (or get them back by name). */
export async function addPerson(name: string) {
  await requireSession()
  const clean = name.trim().slice(0, 40)
  if (!clean) throw new Error("name required")
  const [p] = await db.insert(people).values({ name: clean }).onConflictDoUpdate({ target: people.name, set: { name: clean } }).returning()
  return p
}

export async function loadSplitOptions() {
  await requireSession()
  const [persons, groups, members] = await Promise.all([db.select().from(people).orderBy(people.name), db.select().from(splitGroups).orderBy(desc(splitGroups.createdAt)), db.select().from(splitGroupMembers)])
  return { people: persons, groups: groups.map((g) => ({ ...g, memberIds: members.filter((m) => m.groupId === g.id).map((m) => m.personId) })) }
}

export async function loadTransactionShares(id: string) {
  await requireSession()
  return db.select().from(transactionShares).where(eq(transactionShares.transactionId, id))
}

/** Statements that make `ids` split with `personIds` (evenly, I keep myRatio), or unsplit them when nobody is left. */
function splitStatements(ids: string[], personIds: number[], myRatio: number, groupId: number | null) {
  const shares = evenShares(myRatio, personIds)
  const shared = shares.reduce((s, x) => s + x.ratio, 0)
  return [
    db.delete(transactionShares).where(inArray(transactionShares.transactionId, ids)),
    ...(shares.length ? [db.insert(transactionShares).values(ids.flatMap((transactionId) => shares.map((s) => ({ transactionId, ...s }))))] : []),
    db
      .update(transactions)
      .set({
        chargedAmount: sql`coalesce(${transactions.chargedAmount}, ${transactions.amount})`,
        amount: sql`round(coalesce(${transactions.chargedAmount}, ${transactions.amount}) * ${1 - shared}, 2)`,
        sharedRatio: shared,
        splitGroupId: shares.length ? groupId : null,
      })
      .where(inArray(transactions.id, ids)),
  ] as const
}

/** Split one transaction: who shares it, my part (0..1), optional group and note. No people → back to all mine. */
export async function splitTransaction(input: { id: string; personIds: number[]; myRatio: number; groupId: number | null; note?: string }) {
  await requireSession()
  const myRatio = Math.min(1, Math.max(0, input.myRatio))
  await db.batch([...splitStatements([input.id], input.personIds, myRatio, input.groupId), ...(input.note !== undefined ? [db.update(transactions).set({ note: input.note.trim() || null }).where(eq(transactions.id, input.id))] : [])])
  revalidateAll()
}

/** New trip / event with its people, my part, and the transactions picked for it. */
export async function createSplitGroup(input: { name: string; note?: string; personIds: number[]; myRatio: number; txIds: string[] }) {
  await requireSession()
  const name = input.name.trim().slice(0, 60)
  if (!name || input.personIds.length === 0) throw new Error("name and people required")
  const myRatio = Math.min(1, Math.max(0, input.myRatio))
  const [g] = await db.insert(splitGroups).values({ name, note: input.note?.trim() || null, myRatio }).returning()
  await db.insert(splitGroupMembers).values(input.personIds.map((personId) => ({ groupId: g.id, personId })))
  if (input.txIds.length) await db.batch(splitStatements(input.txIds, input.personIds, myRatio, g.id))
  revalidateAll()
  return g.id
}

/** Add transactions to a group with its people and my part. */
export async function addToSplitGroup(groupId: number, txIds: string[]) {
  await requireSession()
  const [g] = await db.select().from(splitGroups).where(eq(splitGroups.id, groupId))
  const members = await db.select().from(splitGroupMembers).where(eq(splitGroupMembers.groupId, groupId))
  if (!g || txIds.length === 0) return
  await db.batch(splitStatements(txIds, members.map((m) => m.personId), g.myRatio, groupId))
  revalidateAll()
}

/** Take a transaction out of its group: it is all mine again. */
export async function removeFromSplitGroup(txId: string) {
  await requireSession()
  await db.batch(splitStatements([txId], [], 1, null))
  revalidateAll()
}

/** Delete a group: its transactions go back to being all mine. Pay-backs stay with the person. */
export async function deleteSplitGroup(groupId: number) {
  await requireSession()
  const ids = (await db.select({ id: transactions.id }).from(transactions).where(eq(transactions.splitGroupId, groupId))).map((r) => r.id)
  if (ids.length) await db.batch(splitStatements(ids, [], 1, null))
  await db.delete(splitGroups).where(eq(splitGroups.id, groupId))
  revalidateAll()
  redirect("/split")
}

/** "He paid me back". A linked incoming transfer stops counting as income (it only clears the debt). */
export async function settleUp(input: { personId: number; groupId: number | null; amount: number; transactionId: string | null; note?: string }) {
  await requireSession()
  if (!(input.amount > 0)) throw new Error("amount must be positive")
  let date = todayIL()
  if (input.transactionId) {
    const [tx] = await db.select({ date: transactions.transactionDate }).from(transactions).where(eq(transactions.id, input.transactionId))
    if (tx) date = tx.date
  }
  await db.batch([
    db.insert(settlements).values({ personId: input.personId, groupId: input.groupId, amount: Math.round(input.amount * 100) / 100, date, transactionId: input.transactionId, note: input.note?.trim() || null }),
    ...(input.transactionId ? [db.update(transactions).set({ isExcluded: true, exclusionReason: "reimbursement", categorySource: "manual", needsReview: false, manualLock: true }).where(eq(transactions.id, input.transactionId))] : []),
  ])
  revalidateAll()
}

export async function undoSettlement(id: number) {
  await requireSession()
  const [s] = await db.delete(settlements).where(eq(settlements.id, id)).returning()
  if (s?.transactionId) {
    await db.update(transactions).set({ manualLock: false }).where(eq(transactions.id, s.transactionId))
    await reclassify({ since: "1970-01-01", onlyIds: [s.transactionId] })
  }
  revalidateAll()
}

export async function loadRefundCandidates() {
  await requireSession()
  return getRefundCandidates()
}

/** Remove a person: their shares go away, so those transactions count more as mine again; their pay-backs go too. */
export async function deletePerson(personId: number) {
  await requireSession()
  const ids = (await db.select({ id: transactionShares.transactionId }).from(transactionShares).where(eq(transactionShares.personId, personId))).map((r) => r.id)
  const paidTx = (await db.select({ id: settlements.transactionId }).from(settlements).where(eq(settlements.personId, personId))).map((r) => r.id).filter((x): x is string => !!x)
  await db.delete(people).where(eq(people.id, personId)) // cascades shares, memberships, settlements
  if (ids.length) {
    const left = sql`coalesce((select sum(${transactionShares.ratio}) from ${transactionShares} where ${transactionShares.transactionId} = ${transactions.id}), 0)`
    await db
      .update(transactions)
      .set({ sharedRatio: left, amount: sql`round(coalesce(${transactions.chargedAmount}, ${transactions.amount}) * (1 - ${left}), 2)`, splitGroupId: sql`case when ${left} > 0 then ${transactions.splitGroupId} end` })
      .where(inArray(transactions.id, ids))
  }
  // a linked refund from them is ordinary money in again
  if (paidTx.length) {
    await db.update(transactions).set({ manualLock: false }).where(inArray(transactions.id, paidTx))
    await reclassify({ since: "1970-01-01", onlyIds: paidTx })
  }
  revalidateAll()
}
