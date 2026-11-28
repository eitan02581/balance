/**
 * Financy categories stop arriving with the scraper: turn the categories Financy gave each card merchant into merchant
 * rules, so the same merchant lands in the same category. Never overwrites a rule you made. Run once per database:  DATABASE_URL=…/balance_scraper npx tsx scripts/learn-rules.ts
 */
import nextEnv from "@next/env"
nextEnv.loadEnvConfig(process.cwd())

async function main() {
  const { db } = await import("@/db")
  const { sql } = await import("drizzle-orm")
  // the category Financy gave a merchant most often (ties → the most recent); merchants with ₪0 lines (free card fee) are
  // skipped, a rule would beat the classifier's "₪0 is never counted"
  const r = await db.execute(sql`
    insert into merchant_rules (merchant_key, category_id, is_excluded)
    select distinct on (merchant_key) merchant_key, balance_category_id, false
    from (
      select merchant_key, balance_category_id, count(*) n, max(transaction_date) last
      from transactions
      where category_source in ('mapping', 'merchant_rule') and not is_excluded and account_type = 'CARD' and balance_category_id is not null and coalesce(merchant_key, '') <> ''
        and merchant_key not in (select merchant_key from transactions where amount = 0 and merchant_key is not null)
      group by 1, 2
    ) c
    order by merchant_key, n desc, last desc
    on conflict (merchant_key) do nothing`)
  console.log(`learned ${r.rowCount} merchant rules`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
