import { cookies } from "next/headers"

import { AppShell } from "@/components/app-shell"
import { isDemo, isScraperSource } from "@/lib/demo"
import { getInsightCount } from "@/lib/insights"
import { addMonths, monthKey } from "@/lib/money"
import { incomeFactor, parseFactor, PRIVACY_COOKIE } from "@/lib/privacy"
import { getMonthIncome } from "@/lib/queries"

export const dynamic = "force-dynamic"

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const insightCount = await getInsightCount()
  const fallback = parseFactor((await cookies()).get(PRIVACY_COOKIE)?.value)
  // early in the month the salary may not be in yet: scale by last month's income then
  const month = monthKey()
  const income = fallback ? (await getMonthIncome(month)) || (await getMonthIncome(addMonths(month, -1))) : 0
  const privacy = fallback ? (incomeFactor(income) ?? fallback) : null
  return <AppShell insightCount={insightCount} demo={isDemo()} scraper={isScraperSource()} switchUrl={process.env.SOURCE_SWITCH_URL} privacy={privacy}>{children}</AppShell>
}
