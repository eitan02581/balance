/**
 * Scrape every bank / card login with israeli-bank-scrapers and write it through the same ingest as the Financy sync,
 * then hand the matched Financy rows' notes / splits / manual categories over to the scraped rows.
 * Runs in GitHub Actions (.github/workflows/scrape.yml).
 *   DATABASE_URL     the balance_scraper database (refuses anything else unless --allow-prod)
 *   SCRAPER_LOGINS   JSON: [{ "key": "hapoalim", "companyId": "hapoalim", "credentials": { "userCode": "…", "password": "…" } }, …]
 *   npx tsx scripts/scrape.ts            # last 45 days
 *   npx tsx scripts/scrape.ts --days 90
 */
import nextEnv from "@next/env"
import type { SourceData } from "@/lib/financy/sync"
nextEnv.loadEnvConfig(process.cwd())

type Login = { key: string; companyId: string; credentials: Record<string, string> }

async function main() {
  const args = process.argv.slice(2)
  const dbName = new URL(process.env.DATABASE_URL ?? "postgres://x/none").pathname.slice(1)
  if (dbName !== "balance_scraper" && !args.includes("--allow-prod")) throw new Error(`refusing to write to database "${dbName}" (expected balance_scraper)`)
  const logins = JSON.parse(process.env.SCRAPER_LOGINS ?? "[]") as Login[]
  if (logins.length === 0) throw new Error("SCRAPER_LOGINS is empty")

  const { createScraper } = await import("israeli-bank-scrapers")
  const { db } = await import("@/db")
  const { accounts } = await import("@/db/schema")
  const { ingest } = await import("@/lib/financy/sync")
  const { toSourceData } = await import("@/lib/scraper/adapt")
  const { adoptFinancyRows } = await import("@/lib/scraper/adopt")
  const { addDays, todayIL } = await import("@/lib/money")

  const daysIdx = args.indexOf("--days")
  const days = daysIdx >= 0 ? Number(args[daysIdx + 1]) : 45
  const dateTo = todayIL()
  const dateFrom = addDays(dateTo, -days)
  const known = await db.select({ id: accounts.id, providerId: accounts.providerId, accountType: accounts.accountType, accountNumber: accounts.accountNumber, accountName: accounts.accountName }).from(accounts)

  const failed: string[] = []
  let scraped: SourceData = { conns: [], accs: [], items: [] }
  const t0 = Date.now()
  const result = await ingest({ dateFrom, dateTo }, async () => {
    for (const login of logins) {
      const t = Date.now()
      try {
        const scraper = createScraper({
          companyId: login.companyId as never,
          startDate: new Date(dateFrom),
          combineInstallments: false,
          additionalTransactionInformation: true, // Hapoalim: payee / purpose on transfers (Financy's "details")
          args: ["--no-sandbox", "--disable-dev-shm-usage"],
          defaultTimeout: 120_000,
        })
        const r = await scraper.scrape(login.credentials as never)
        if (!r.success) throw new Error(`${r.errorType}${r.errorMessage ? `: ${r.errorMessage}` : ""}`)
        const d = toSourceData(login, r.accounts ?? [], known)
        scraped = { conns: [...scraped.conns, ...d.conns], accs: [...scraped.accs, ...d.accs], items: [...scraped.items, ...d.items] }
        console.log(`✓ ${login.key}: ${d.accs.length} accounts, ${d.items.length} transactions (${((Date.now() - t) / 1000).toFixed(0)}s)`)
      } catch (e) {
        failed.push(login.key)
        console.error(`✗ ${login.key}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (scraped.accs.length === 0) throw new Error(`every login failed: ${failed.join(", ")}`)
    return scraped
  })

  const oldest = scraped.items.map((i) => i.date?.transactionDate ?? dateFrom).reduce((a, b) => (b < a ? b : a), dateFrom)
  const adopt = await adoptFinancyRows(oldest, scraped.accs.map((a) => a.id))
  console.log(JSON.stringify({ ...result, ...adopt, failed }, null, 2), `\n${((Date.now() - t0) / 1000).toFixed(0)}s`)
  if (failed.length) process.exitCode = 1 // the others are saved; a red run tells you which bank needs attention
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
