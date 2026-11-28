import type { Transaction } from "@/db/schema"
import { dateLabelHe, formatILS } from "@/lib/money"

export type ShareableTx = Pick<Transaction, "merchantName" | "description" | "amount" | "chargedAmount" | "transactionDate" | "month" | "note">

/** Link to /expenses filtered to this merchant in this month (there is no single-transaction page). */
export function txDeepLink(origin: string, tx: Pick<Transaction, "merchantName" | "description" | "month">) {
  const p = new URLSearchParams({ month: tx.month, show: "all" })
  const q = (tx.merchantName || tx.description || "").trim()
  if (q) p.set("q", q)
  return `${origin}/expenses?${p.toString()}`
}

/** Plain text for WhatsApp etc.: what, how much, when, which card, the note, and a link. */
export function buildShareText(tx: ShareableTx, source: string, link?: string) {
  const title = tx.merchantName || tx.description || "עסקה"
  // the full charge, not just "my part" of a split — that's what shows on the bill
  const charged = tx.chargedAmount ?? tx.amount
  const lines = [
    `💳 ${title}`,
    `${formatILS(Math.abs(charged))}${charged > 0 ? " · זיכוי" : ""}`,
    `📅 ${dateLabelHe(tx.transactionDate)}`,
    `🏦 ${source}`,
  ]
  const note = tx.note?.trim()
  if (note) lines.push(`📝 ${note}`)
  if (link) lines.push("", link)
  return lines.join("\n")
}
