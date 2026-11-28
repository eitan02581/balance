"use client"

import { useTransition } from "react"
import { toast } from "sonner"

import type { Account } from "@/db/schema"
import { updateAccount } from "@/lib/actions"
import { OWNERS } from "@/lib/owners"
import { SELECT_CLS } from "@/components/transaction-row"
import { cn } from "@/lib/utils"
import { Spinner } from "@/components/ui/spinner"

export function AccountForm({ account }: { account: Account }) {
  const [pending, start] = useTransition()
  return (
    <form
      className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4"
      onSubmit={(e) => {
        e.preventDefault()
        const fd = new FormData(e.currentTarget)
        start(async () => {
          await updateAccount(fd)
          toast.success("נשמר")
        })
      }}
    >
      <input type="hidden" name="id" value={account.id} />
      <input name="displayName" defaultValue={account.displayName ?? ""} placeholder="כינוי (למשל: החשבון של רעות)" className={cn(SELECT_CLS, "min-w-0 grow")} />
      <select name="role" defaultValue={account.role} className={SELECT_CLS} aria-label="תפקיד החשבון">
        <option value="spending">חשבון שוטף</option>
        <option value="savings">חיסכון / השקעות (לא הוצאות)</option>
        <option value="ignore">להתעלם</option>
      </select>
      <select name="owner" defaultValue={account.owner ?? ""} className={SELECT_CLS} aria-label="של מי החשבון">
        <option value="">של מי?</option>
        {Object.entries(OWNERS).map(([k, he]) => (
          <option key={k} value={k}>
            {he}
          </option>
        ))}
      </select>
      <button type="submit" disabled={pending} className="flex h-10 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-sm font-bold hover:bg-muted disabled:opacity-50">
        {pending ? <Spinner /> : null} שמירה
      </button>
    </form>
  )
}
