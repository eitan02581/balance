/**
 * Validation while both sources run: Financy (prod db) vs israeli-bank-scrapers (balance_scraper db) over a window.
 * Per account and per category totals side by side, then every row that exists on one side only.
 *   npx tsx scripts/compare-sources.ts            # last 30 days
 *   npx tsx scripts/compare-sources.ts --days 60
 */
import nextEnv from "@next/env"
nextEnv.loadEnvConfig(process.cwd())

async function main() {
  const { neon } = await import("@neondatabase/serverless")
  const { drizzle } = await import("drizzle-orm/neon-http")
  const { and, gte, like } = await import("drizzle-orm")
  const schema = await import("@/db/schema")
  const { pairRows } = await import("@/lib/scraper/adopt")
  const { accountLabel } = await import("@/lib/providers")
  const { addDays, todayIL } = await import("@/lib/money")

  const args = process.argv.slice(2)
  const daysIdx = args.indexOf("--days")
  const since = addDays(todayIL(), -(daysIdx >= 0 ? Number(args[daysIdx + 1]) : 30))
  const scraperUrl = new URL(process.env.DATABASE_URL!)
  scraperUrl.pathname = "/balance_scraper"
  const fin = drizzle(neon(process.env.DATABASE_URL!), { schema })
  const scr = drizzle(neon(scraperUrl.toString()), { schema })
  const { transactions: tx, accounts, categories } = schema

  const [a, b, accs, cats] = await Promise.all([
    fin.select().from(tx).where(gte(tx.transactionDate, since)),
    scr.select().from(tx).where(and(gte(tx.transactionDate, since), like(tx.id, "scr:%"))),
    scr.select().from(accounts),
    scr.select().from(categories),
  ])
  // only accounts the scraper covers, so an account it doesn't fetch (loans, securities) isn't reported 95 times
  const covered = new Set(b.map((r) => r.accountId))
  const fa = a.filter((r) => covered.has(r.accountId))
  const accName = new Map(accs.map((x) => [x.id, accountLabel(x)]))
  const catName = new Map(cats.map((c) => [c.id, c.nameHe]))
  const money = (n: number) => n.toLocaleString("he-IL", { maximumFractionDigits: 0 })
  const charged = (r: (typeof a)[number]) => r.chargedAmount ?? r.amount
  const counted = (rows: typeof a) => rows.filter((r) => !r.isExcluded).reduce((s, r) => s + r.amount, 0)

  console.log(`\nwindow ${since} → ${todayIL()} · Financy ${fa.length} rows · scraper ${b.length} rows`)
  console.log(`counted (spending + refunds): Financy ${money(counted(fa))} · scraper ${money(counted(b))}\n`)

  const table = (title: string, key: (r: (typeof a)[number]) => string, value: (rows: typeof a) => number) => {
    console.log(title)
    const keys = [...new Set([...fa, ...b].map(key))].sort()
    for (const k of keys) {
      const x = value(fa.filter((r) => key(r) === k))
      const y = value(b.filter((r) => key(r) === k))
      console.log(`  ${Math.abs(x - y) < 1 ? "✓" : "✗"} ${k.padEnd(34)} ${money(x).padStart(10)} ${money(y).padStart(10)}`)
    }
    console.log()
  }
  table("per account (₪ charged)        Financy    scraper", (r) => accName.get(r.accountId) ?? r.accountId, (rows) => rows.reduce((s, r) => s + charged(r), 0))
  table("per category (counted ₪)       Financy    scraper", (r) => (r.isExcluded ? `לא נספר · ${r.exclusionReason}` : (catName.get(r.balanceCategoryId ?? -1) ?? "ללא קטגוריה")), (rows) => rows.filter((r) => !r.isExcluded).reduce((s, r) => s + r.amount, 0) || rows.reduce((s, r) => s + charged(r), 0))

  const pairs = pairRows(fa, b)
  const matched = new Set(pairs.values())
  const line = (r: (typeof a)[number]) => `  ${r.transactionDate} ${money(charged(r)).padStart(8)}  ${(r.merchantName ?? r.description ?? "").slice(0, 32).padEnd(32)} ${accName.get(r.accountId) ?? r.accountId}${(r.raw as { status?: string } | null)?.status === "PENDING" ? " (pending)" : ""}`
  const onlyFin = fa.filter((r) => !pairs.has(r.id))
  const onlyScr = b.filter((r) => !matched.has(r.id))
  console.log(`matched ${pairs.size} · only in Financy ${onlyFin.length} · only in scraper ${onlyScr.length}`)
  if (onlyFin.length) console.log("\nonly in Financy:\n" + onlyFin.map(line).join("\n"))
  if (onlyScr.length) console.log("\nonly in scraper:\n" + onlyScr.map(line).join("\n"))
  const catDiff = [...pairs].map(([f, s]) => [fa.find((r) => r.id === f)!, b.find((r) => r.id === s)!]).filter(([f, s]) => f.balanceCategoryId !== s.balanceCategoryId || f.isExcluded !== s.isExcluded)
  if (catDiff.length) console.log(`\nsame transaction, different classification (${catDiff.length}):\n` + catDiff.map(([f, s]) => `${line(f)}\n      Financy: ${f.isExcluded ? `לא נספר/${f.exclusionReason}` : catName.get(f.balanceCategoryId ?? -1)} → scraper: ${s.isExcluded ? `לא נספר/${s.exclusionReason}` : catName.get(s.balanceCategoryId ?? -1)}`).join("\n"))
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
