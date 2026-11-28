/**
 * Demo sandbox: fake data, no login, no Financy. Requires DEMO_MODE=1 AND a DATABASE_URL pointing at a database named
 * `balance_demo`, so leaving DEMO_MODE on by mistake can never open a real household's data to the public.
 */
export function isDemo() {
  if (process.env.DEMO_MODE !== "1") return false
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.slice(1) === "balance_demo"
  } catch {
    return false
  }
}

/**
 * Scraper copy (validation phase): DATA_SOURCE=scraper AND a database named `balance_scraper`. Its data comes from
 * israeli-bank-scrapers in GitHub Actions, so Financy sync is off and "sync now" dispatches the workflow instead.
 */
export function isScraperSource() {
  if (process.env.DATA_SOURCE !== "scraper") return false
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.slice(1) === "balance_scraper"
  } catch {
    return false
  }
}
