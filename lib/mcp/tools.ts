/** The MCP tools: everything Balance knows, read-only, for Claude / ChatGPT to answer questions about the household's money. */
import type { McpServer } from "@modelcontextprotocol/server"
import { z } from "zod"

import { billingMonthKey, chargesByOwner, isBillingWindow, nextCardCharge } from "@/lib/card-charges"
import { isIncome, isInvestment, sumInvested, summarizeIncome } from "@/lib/income"
import { getInsights } from "@/lib/insights"
import { groupTransactions, monthlyHistory, searchTransactions } from "@/lib/mcp/data"
import { isNotCountedSpend } from "@/lib/month"
import { addMonths, monthKey, todayIL } from "@/lib/money"
import { OWNERS } from "@/lib/owners"
import { PLAN_GROUPS, PLAN_ITEMS } from "@/lib/plan"
import { accountLabel, ACCOUNT_TYPE_HE, connectionHealth, providerHe } from "@/lib/providers"
import { getAccountsWithHealth, getActionProgress, getBaseline, getCardBillsPaid, getCategories, getGoals, getHistory, getLastSync, getLeftAfterCards, getMonthSummary, getPlan, getSplitOverview, getTransactions } from "@/lib/queries"

export const INSTRUCTIONS = `Balance is the household finance app of a couple in Israel: ${OWNERS.p1} (owner key "p1") and ${OWNERS.p2} (owner key "p2"). All amounts are in ILS (₪).
Conventions:
- Transaction amounts are signed: negative = money out, positive = money in. Split purchases store only the household's share in "amount"; "chargedAmount" is what the card charged.
- Months are "YYYY-MM", dates "YYYY-MM-DD", Israel time. Data syncs from the banks/cards a few times a day.
- "Spending" (spent) counts only transactions that are counted: it excludes credit-card bill payments in the bank (the card purchases are the spending), transfers between own accounts, savings/investments, income, and anything the user marked "not counted" (לא נספר).
- "Not counted" purchases are real money out that the user chose to leave out of spending (one-offs, move-in costs, etc.).
- Card charges: what each credit card will debit from the bank on its next billing day (usually the 2nd). It includes not-counted purchases and differs from the month's spending.
- Accounts have an owner: p1 (${OWNERS.p1}), p2 (${OWNERS.p2}), joint, or unset.
Early in a month there is little data yet (salaries usually land around the 10th): also look at the previous month.
Prefer get_overview for "how are we doing", search_transactions (with group_by) for any question about specific spending, get_monthly_history for trends. Answer in the user's language (often Hebrew).`

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] })
const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const
const month = z.string().regex(/^\d{4}-\d{2}$/).describe("Month as YYYY-MM. Defaults to the current month.")
const r0 = (n: number) => Math.round(n)

export function registerTools(server: McpServer) {
  server.registerTool(
    "get_overview",
    {
      title: "Month overview",
      description: "The month at a glance: income (by source), counted spending vs the monthly cap, what's left, invested, not-counted purchases, spending per category with targets, comparison to a typical month, the credit card bills actually debited from the bank that month (cardBillsPaidThisMonth), and (for the current month) the upcoming card charges.",
      inputSchema: z.object({ month: month.optional() }),
      annotations: READ_ONLY,
    },
    async ({ month: m }) => {
      const mo = m ?? monthKey()
      const [summary, rows, baseline, plan, cards, cats, billsPaid] = await Promise.all([getMonthSummary(mo), getTransactions({ month: mo, limit: 10000 }), getBaseline(mo), getPlan(mo), getAccountsWithHealth(mo), getCategories(), getCardBillsPaid(mo)])
      const income = summarizeIncome(rows.filter((r) => isIncome(r.tx)).map((r) => r.tx), cats)
      const notCounted = rows.filter((r) => isNotCountedSpend(r.tx)).reduce((s, r) => s - r.tx.amount, 0)
      const charges = chargesByOwner(cards.filter((c) => c.account.accountType === "CARD").map((c) => ({ owner: c.account.owner, amount: nextCardCharge(c.account.raw) })))
      return json({
        month: mo,
        isCurrentMonth: mo === monthKey(),
        daysLeft: summary.daysLeft,
        income: { total: income.total, bySource: income.buckets.map((b) => ({ source: b.nameHe, amount: b.amount, count: b.n })) },
        spent: summary.spent,
        spendingCap: summary.spendingTarget,
        leftUnderCap: summary.remaining,
        leftOfIncome: Math.round((income.total - summary.spent) * 100) / 100,
        invested: sumInvested(rows.filter((r) => isInvestment(r.tx, r.account))),
        savingsTarget: plan.savingsTarget,
        notCountedPurchases: Math.round(notCounted * 100) / 100,
        typicalMonthSpend: r0(baseline.total.median),
        needsReview: summary.needsReviewCount,
        categories: summary.categories.filter((c) => c.spent > 0 || c.monthlyTarget).map((c) => ({ name: c.nameHe, slug: c.slug, spent: c.spent, target: c.monthlyTarget, typical: r0(baseline.categories.get(c.id)?.median ?? 0), state: c.state })),
        uncategorised: summary.uncategorised,
        cardBillsPaidThisMonth: { total: billsPaid.total, p1: billsPaid.p1, p2: billsPaid.p2, bills: billsPaid.bills },
        upcomingCardCharges: mo === monthKey() && charges.known ? { total: charges.total, p1: charges.p1, p2: charges.p2, billedEarly: addMonths(mo, 1) } : null,
      })
    },
  )

  server.registerTool(
    "search_transactions",
    {
      title: "Search transactions",
      description:
        "Find transactions by date range, text (merchant, description, payee, note), category, account, owner, card vs bank, direction and amount. With group_by it returns totals per merchant / category / month / account / owner instead of rows (use it for 'how much did we spend on X', 'top merchants', 'per month'). By default only counted transactions; status='all' includes card bill payments, transfers, income, savings and not-counted.",
      inputSchema: z.object({
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Start date YYYY-MM-DD (inclusive). Default: 90 days ago."),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("End date YYYY-MM-DD (inclusive). Default: today."),
        query: z.string().optional().describe("Text to look for, e.g. 'וולט', 'Netflix', 'שופרסל'."),
        category: z.string().optional().describe("Category slug or Hebrew name (see get_categories)."),
        account_id: z.string().optional().describe("An account id from get_accounts."),
        owner: z.enum(["p1", "p2", "joint"]).optional().describe("Only accounts of this owner."),
        source: z.enum(["card", "bank"]).optional(),
        direction: z.enum(["out", "in"]).optional(),
        min_amount: z.number().optional().describe("Minimum absolute amount in ₪."),
        max_amount: z.number().optional(),
        status: z.enum(["counted", "not_counted", "all"]).optional(),
        group_by: z.enum(["merchant", "category", "month", "account", "owner"]).optional(),
        sort: z.enum(["date", "amount"]).optional().describe("date = newest first, amount = biggest out first."),
        limit: z.number().int().min(1).max(500).optional().describe("Max rows returned (default 100). Totals always cover every match."),
      }),
      annotations: READ_ONLY,
    },
    async (a) => {
      const today = todayIL()
      const from = a.from ?? new Date(Date.parse(today) - 90 * 86_400_000).toISOString().slice(0, 10)
      const rows = await searchTransactions({ from, to: a.to ?? today, query: a.query, category: a.category, accountId: a.account_id, owner: a.owner, source: a.source, direction: a.direction, minAmount: a.min_amount, maxAmount: a.max_amount, status: a.status, sort: a.sort })
      const totals = groupTransactions(rows, "owner").reduce((t, g) => ({ out: t.out + g.out, in: t.in + g.in, count: t.count + g.count }), { out: 0, in: 0, count: 0 })
      const summary = { from, to: a.to ?? today, matches: rows.length, totalOut: Math.round(totals.out * 100) / 100, totalIn: Math.round(totals.in * 100) / 100, truncated: rows.length >= 5000 }
      if (a.group_by) return json({ ...summary, groupedBy: a.group_by, groups: groupTransactions(rows, a.group_by).slice(0, a.limit ?? 100) })
      return json({ ...summary, transactions: rows.slice(0, a.limit ?? 100) })
    },
  )

  server.registerTool(
    "get_accounts",
    {
      title: "Accounts and cards",
      description: "Every bank account, credit card, loan and investment account: owner, type, balance, this month's card spending and not-counted purchases, the card's next charge, and connection health.",
      inputSchema: z.object({ month: month.optional() }),
      annotations: READ_ONLY,
    },
    async ({ month: m }) => {
      const [rows, sync] = await Promise.all([getAccountsWithHealth(m ?? monthKey()), getLastSync()])
      return json({
        lastSync: sync.lastOkAt,
        accounts: rows.map(({ account: a, connection, monthSpend, monthTxCount, monthNotCounted }) => ({
          id: a.id,
          name: accountLabel(a),
          provider: providerHe(a.providerId),
          type: ACCOUNT_TYPE_HE[a.accountType] ?? a.accountType,
          last4: a.accountNumber?.slice(-4) ?? null,
          owner: a.owner,
          role: a.role, // spending | savings | ignore
          balance: a.balance,
          creditLimit: a.creditLimit,
          ...(a.accountType === "CARD" ? { monthSpend, monthTxCount, monthNotCounted, nextCharge: nextCardCharge(a.raw) } : {}),
          connection: connectionHealth(connection?.status, connection?.expiryDate).label,
          lastFetchedAt: connection?.lastFetchedAt ?? null,
        })),
      })
    },
  )

  server.registerTool(
    "get_card_charges",
    {
      title: "Upcoming credit card charges",
      description: "What every credit card will take from the bank on its next billing day (early in the month), per card and in total, per partner and for everyone, plus leftAfterCards: each person's bill-paying bank balance minus their card charges (what's free e.g. for rent; negative = short). During billing days (1st–4th) some charges may already be out of the balance. Use it for 'how much will the cards charge', 'how much is left for rent'.",
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    async () => {
      const rows = (await getAccountsWithHealth()).filter((r) => r.account.accountType === "CARD")
      const cards = rows.map((r) => ({ card: accountLabel(r.account), last4: r.account.accountNumber?.slice(-4) ?? null, owner: r.account.owner, amount: nextCardCharge(r.account.raw) }))
      const charges = chargesByOwner(cards)
      return json({ ...charges, billedEarly: billingMonthKey(todayIL()), billingDaysNow: isBillingWindow(todayIL()), leftAfterCards: await getLeftAfterCards(charges), cards: cards.filter((c) => c.amount).sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0)) })
    },
  )

  server.registerTool(
    "get_monthly_history",
    {
      title: "Monthly history",
      description: "Month by month: counted spending, income, not-counted purchases and spending per category. For trends, comparisons between months and averages.",
      inputSchema: z.object({ from_month: month.optional().describe("First month YYYY-MM. Default: 11 months before to_month."), to_month: month.optional() }),
      annotations: READ_ONLY,
    },
    async ({ from_month, to_month }) => {
      const to = to_month ?? monthKey()
      return json(await monthlyHistory(from_month ?? addMonths(to, -11), to))
    },
  )

  server.registerTool(
    "get_categories",
    {
      title: "Categories",
      description: "Spending categories with their slugs, monthly targets and typical (median) monthly spend.",
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    async () => {
      const [cats, baseline] = await Promise.all([getCategories(), getBaseline()])
      return json(cats.map((c) => ({ slug: c.slug, name: c.nameHe, emoji: c.emoji, kind: c.kind, monthlyTarget: c.monthlyTarget, typicalMonth: r0(baseline.categories.get(c.id)?.median ?? 0) })))
    },
  )

  server.registerTool(
    "get_goals",
    {
      title: "Savings goals and month closes",
      description: "Savings goals (target, saved so far) and the history of closed months for a year (surplus, what went to which goal).",
      inputSchema: z.object({ year: z.number().int().optional().describe("Default: this year.") }),
      annotations: READ_ONLY,
    },
    async ({ year }) => {
      const [goals, history] = await Promise.all([getGoals(), getHistory(year ?? Number(monthKey().slice(0, 4)))])
      return json({
        goals: goals.map((g) => ({ name: g.name, emoji: g.emoji, target: g.targetAmount, saved: g.currentAmount, pct: g.targetAmount ? Math.round((g.currentAmount / g.targetAmount) * 100) : null })),
        monthsClosed: history.rows.map((r) => ({ month: r.close.month, surplus: r.close.surplus, allocated: r.close.allocatedAmount, goal: r.goal?.name ?? null })),
        extraThisYear: history.extraThisYear,
        streak: history.streak,
      })
    },
  )

  server.registerTool(
    "get_insights",
    {
      title: "Insights",
      description: "What the app flagged: card fees, interest, subscriptions, categories over target, connections about to expire, items to review.",
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    async () => json((await getInsights()).map((i) => ({ kind: i.kind, title: i.title, body: i.body, action: i.action ?? null, monthlyAmount: i.amount ?? null, latest: i.latest }))),
  )

  server.registerTool(
    "get_action_plan",
    {
      title: "Money action plan",
      description: "The household's action plan (close cards, cancel duplicate subscriptions, fees…) with each item's owner, steps, expected savings and whether it's done.",
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    async () => {
      const progress = await getActionProgress()
      return json(
        PLAN_GROUPS.map((g) => ({
          group: g.title,
          items: PLAN_ITEMS.filter((i) => i.group === g.key).map((i) => ({ title: i.title, owner: i.owner ?? null, why: i.why, steps: i.steps, savings: i.savings ?? null, done: progress.get(i.key)?.done ?? false, note: progress.get(i.key)?.note ?? null })),
        })),
      )
    },
  )

  server.registerTool(
    "get_shared_expenses",
    {
      title: "Shared expenses",
      description: "Expenses split with other people (trips, shared bills): who still owes how much, per person and per group.",
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    async () => {
      const o = await getSplitOverview()
      const name = new Map(o.people.map((p) => [p.id, p.name]))
      return json({
        totalOwedToUs: o.balances.total,
        people: [...o.balances.people].map(([id, b]) => ({ person: name.get(id) ?? id, ...b })),
        groups: o.groups.map((g) => ({ name: g.group.name, members: g.memberIds.map((id) => name.get(id) ?? id), from: g.span?.from ?? null, to: g.span?.to ?? null, totalCost: g.span?.cost ?? null, ourShare: g.span?.mine ?? null, balance: g.balance })),
      })
    },
  )
}
