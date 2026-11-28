"use client"

import { useEffect, useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { ArrowLeft, Check, HandCoins, Trash2, Undo2, X } from "lucide-react"
import { toast } from "sonner"

import type { Account, Category, Person, Transaction } from "@/db/schema"
import { addToSplitGroup, createSplitGroup, deletePerson, deleteSplitGroup, loadRefundCandidates, removeFromSplitGroup, settleUp, undoSettlement } from "@/lib/actions"
import { dateLabelHe, formatILS } from "@/lib/money"
import { accountLabel } from "@/lib/providers"
import { cn } from "@/lib/utils"
import { ResponsivePanel } from "@/components/responsive-panel"
import { RowsSkeleton } from "@/components/page-skeleton"
import { PeoplePicker, ShareControl, shareRatio } from "@/components/split-panel"
import { SELECT_CLS } from "@/components/transaction-row"
import { LoadingLine, Spinner } from "@/components/ui/spinner"

export type CandidateRow = { tx: Transaction; category: Category | null; account: Account | null; foreign: boolean; groupName: string | null }

/** Pick transactions for a trip / event (new or existing), with people and my part when it is new. */
export function GroupBuilder({ rows, people: initialPeople, from, to, group }: { rows: CandidateRow[]; people: Person[]; from: string; to: string; group: { id: number; name: string } | null }) {
  const router = useRouter()
  const [people, setPeople] = useState(initialPeople)
  const [name, setName] = useState("")
  const [personIds, setPersonIds] = useState<number[]>([])
  const [mode, setMode] = useState<"equal" | "theirs" | "custom">("equal")
  const [myPart, setMyPart] = useState(0)
  const [onlyForeign, setOnlyForeign] = useState(rows.some((r) => r.foreign))
  const [picked, setPicked] = useState<Set<string>>(() => new Set(rows.filter((r) => r.foreign && !r.groupName).map((r) => r.tx.id)))
  const [pending, start] = useTransition()
  const [loadingRange, startRange] = useTransition()

  useEffect(() => setPicked(new Set(rows.filter((r) => r.foreign && !r.groupName).map((r) => r.tx.id))), [rows])

  const visible = onlyForeign ? rows.filter((r) => r.foreign || picked.has(r.tx.id)) : rows
  const charged = (t: Transaction) => t.chargedAmount ?? t.amount
  const total = useMemo(() => rows.filter((r) => picked.has(r.tx.id)).reduce((s, r) => s + charged(r.tx), 0), [rows, picked])
  const toggle = (id: string) => setPicked((p) => (p.has(id) ? new Set([...p].filter((x) => x !== id)) : new Set([...p, id])))
  const setRange = (f: string, t: string) => startRange(() => router.replace(`?${new URLSearchParams({ from: f, to: t, ...(group ? { group: String(group.id) } : {}) })}`, { scroll: false }))
  const ready = picked.size > 0 && (group || (name.trim() && personIds.length > 0))

  const submit = () =>
    start(async () => {
      if (group) {
        await addToSplitGroup(group.id, [...picked])
        toast.success(`נוספו ${picked.size} עסקאות ל${group.name}`)
        router.push(`/split/${group.id}`)
      } else {
        const id = await createSplitGroup({ name, personIds, myRatio: shareRatio(mode, personIds.length, total, myPart), txIds: [...picked] })
        toast.success("נוצר. רק החלק שלך נספר בהוצאות")
        router.push(`/split/${id}`)
      }
    })

  return (
    <div className="flex flex-col gap-4 pb-28">
      {!group ? (
        <div className="grid gap-4 rounded-3xl border border-[#edf0ee] bg-card p-5 shadow-card lg:grid-cols-2">
          <label className="flex flex-col gap-2">
            <span className="text-[13px] font-bold text-muted-foreground">שם</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="למשל: חופשה בצפון" className={cn(SELECT_CLS, "w-full text-base")} />
          </label>
          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-bold text-muted-foreground">עם מי</span>
            <PeoplePicker
              people={people}
              selected={personIds}
              onToggle={(id) => setPersonIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))}
              onAdded={(p) => {
                setPeople((ps) => [...ps.filter((x) => x.id !== p.id), p])
                setPersonIds((s) => (s.includes(p.id) ? s : [...s, p.id]))
              }}
            />
          </div>
          {personIds.length ? (
            <div className="flex flex-col gap-2 lg:col-span-2">
              <span className="text-[13px] font-bold text-muted-foreground">איך מחלקים כל עסקה</span>
              <ShareControl
                charged={total || -100}
                peopleCount={personIds.length}
                mode={mode}
                myPart={myPart}
                onMode={(m) => {
                  if (m === "custom") setMyPart(Math.round(Math.abs(total) * shareRatio(mode, personIds.length, total, myPart) * 100) / 100)
                  setMode(m)
                }}
                onMyPart={setMyPart}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="rounded-3xl border border-[#edf0ee] bg-card p-5 shadow-card">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1.5 text-[13px] font-bold text-muted-foreground">
            מתאריך
            <input type="date" value={from} max={to} onChange={(e) => e.target.value && setRange(e.target.value, to)} className={SELECT_CLS} />
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] font-bold text-muted-foreground">
            עד
            <input type="date" value={to} min={from} onChange={(e) => e.target.value && setRange(from, e.target.value)} className={SELECT_CLS} />
          </label>
          <label className="flex h-10 items-center gap-2 text-sm font-semibold">
            <input type="checkbox" checked={onlyForeign} onChange={(e) => setOnlyForeign(e.target.checked)} className="size-4 accent-green" />
            רק חיובים במט״ח
          </label>
          {loadingRange ? <LoadingLine className="ms-auto" label="טוען עסקאות…" /> : <span className="ms-auto text-[13px] text-muted-foreground">{visible.length} עסקאות בטווח · סמנו מה היה משותף</span>}
        </div>

        {loadingRange ? (
          <div className="mt-3">
            <RowsSkeleton rows={6} />
          </div>
        ) : (
        <div className="mt-3 flex flex-col divide-y divide-border">
          {visible.length === 0 ? <div className="py-8 text-center text-sm text-muted-foreground">אין הוצאות בטווח הזה{onlyForeign ? " במט״ח" : ""}.</div> : null}
          {visible.map(({ tx, category, account, foreign, groupName }) => {
            const on = picked.has(tx.id)
            const inThis = group && tx.splitGroupId === group.id
            return (
              <button key={tx.id} type="button" disabled={!!inThis} aria-pressed={on} onClick={() => toggle(tx.id)} className={cn("flex min-h-16 items-center gap-3 px-1 py-3 text-start transition-colors duration-200 disabled:opacity-50", on ? "bg-soft/60" : "hover:bg-muted/40")}>
                <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-lg border-2 transition-colors", on ? "border-green bg-green text-white" : "border-border bg-card text-transparent")}>
                  <Check className="size-4" strokeWidth={3} />
                </span>
                <span className="min-w-0 grow">
                  <span className="block truncate font-bold">{tx.merchantName || tx.description || "—"}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">
                    <span>{dateLabelHe(tx.transactionDate)}</span>
                    <span>· {category ? `${category.emoji} ${category.nameHe}` : "לא מסווג"}</span>
                    {account ? <span>· {accountLabel(account)}</span> : null}
                    {foreign ? <span className="rounded-full bg-[#e6eefc] px-2 py-0.5 font-bold text-[#2c5ab0]">מט״ח</span> : null}
                    {inThis ? <span className="rounded-full bg-soft px-2 py-0.5 font-bold text-green-deep">כבר כאן</span> : groupName ? <span className="rounded-full bg-amber-soft px-2 py-0.5 font-bold text-amber-ink">ב{groupName}</span> : null}
                  </span>
                </span>
                <span className="shrink-0 font-black tabular-nums">{formatILS(Math.abs(charged(tx)))}</span>
              </button>
            )
          })}
        </div>
        )}
      </div>

      <div className="fixed inset-x-4 bottom-4 z-30 mx-auto flex max-w-xl items-center gap-3 rounded-3xl bg-primary px-5 py-3 text-primary-foreground shadow-[0_16px_30px_rgba(16,23,18,0.3)] lg:ms-[calc(252px+1rem)]">
        <div className="grow">
          <div className="text-[13px] text-white/70">{picked.size} נבחרו</div>
          <div className="text-xl font-black tabular-nums">{formatILS(Math.abs(total))}</div>
        </div>
        <button type="button" disabled={!ready || pending} onClick={submit} className="flex h-12 items-center gap-2 rounded-2xl bg-lime px-5 font-bold text-primary transition-opacity hover:opacity-90 disabled:opacity-40">
          {group ? `הוספה ל${group.name}` : "יצירה"} {pending ? <Spinner /> : <ArrowLeft className="size-4" />}
        </button>
      </div>
    </div>
  )
}

/** "Got the money": who, how much, and which incoming transfer it was (so it is not counted as income). */
export function SettleButton({ people, groupId, label = "קיבלתי את הכסף", className }: { people: { id: number; name: string; open: number }[]; groupId: number | null; label?: string; className?: string }) {
  const [open, setOpen] = useState(false)
  const owing = people.filter((p) => p.open > 0)
  if (owing.length === 0) return null
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={cn("flex h-12 items-center justify-center gap-2 rounded-2xl bg-lime px-5 font-bold text-primary transition-opacity hover:opacity-90", className)}>
        <HandCoins className="size-5" /> {label}
      </button>
      <ResponsivePanel open={open} onOpenChange={setOpen} title="קיבלתי את הכסף" description="בחרו את ההעברה שנכנסה. היא תסומן כהחזר ולא תיספר כהכנסה.">
        {open ? <SettleForm people={owing} groupId={groupId} onDone={() => setOpen(false)} /> : null}
      </ResponsivePanel>
    </>
  )
}

function SettleForm({ people, groupId, onDone }: { people: { id: number; name: string; open: number }[]; groupId: number | null; onDone: () => void }) {
  const [personId, setPersonId] = useState(people[0].id)
  const person = people.find((p) => p.id === personId)!
  const [amount, setAmount] = useState(person.open)
  const [txId, setTxId] = useState<string | null>(null)
  const [candidates, setCandidates] = useState<Awaited<ReturnType<typeof loadRefundCandidates>> | null>(null)
  const [pending, start] = useTransition()
  useEffect(() => {
    loadRefundCandidates().then(setCandidates)
  }, [])
  // closest amounts first, then anything that mentions the person
  const sorted = useMemo(() => {
    const score = (r: { tx: Transaction }) => Math.abs(r.tx.amount - person.open) - (`${r.tx.merchantName ?? ""} ${r.tx.description ?? ""} ${r.tx.details ?? ""}`.includes(person.name) ? 1e6 : 0)
    return [...(candidates ?? [])].sort((a, b) => score(a) - score(b))
  }, [candidates, person])

  const save = () =>
    start(async () => {
      await settleUp({ personId, groupId, amount, transactionId: txId })
      toast.success(`נרשם: ${person.name} החזיר ${formatILS(amount)}`)
      onDone()
    })

  return (
    <div className="flex flex-col gap-5">
      {people.length > 1 ? (
        <div className="flex flex-wrap gap-2">
          {people.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setPersonId(p.id)
                setAmount(p.open)
              }}
              className={cn("flex h-10 items-center rounded-xl border px-3.5 text-sm font-semibold", p.id === personId ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card")}
            >
              {p.name} · {formatILS(p.open)}
            </button>
          ))}
        </div>
      ) : null}
      <label className="flex flex-wrap items-center gap-2 text-sm font-semibold">
        {person.name} החזיר
        <span className="relative">
          <input type="number" inputMode="decimal" min={0} step="0.01" value={amount} onChange={(e) => setAmount(Number(e.target.value))} className={cn(SELECT_CLS, "w-36 ps-7 text-base tabular-nums")} />
          <span className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground">₪</span>
        </span>
        <span className="text-muted-foreground">מתוך {formatILS(person.open)} פתוחים</span>
      </label>

      <div className="flex flex-col gap-2">
        <div className="text-[13px] font-bold text-muted-foreground">איך הכסף הגיע</div>
        <div className="flex max-h-[42vh] flex-col divide-y divide-border overflow-y-auto rounded-2xl border border-border">
          <RefundOption on={txId == null} onClick={() => setTxId(null)} title="בלי העברה (מזומן או אחר)" sub="רק מסמן שהחוב נסגר" />
          {candidates == null ? <LoadingLine className="p-4" label="טוען העברות…" /> : null}
          {sorted.map(({ tx, account }) => (
            <RefundOption
              key={tx.id}
              on={txId === tx.id}
              onClick={() => {
                setTxId(tx.id)
                setAmount(Math.min(tx.amount, person.open)) // a bigger transfer may cover other things too
              }}
              title={tx.details || tx.merchantName || tx.description || "העברה"}
              sub={`${dateLabelHe(tx.transactionDate)}${account ? ` · ${accountLabel(account)}` : ""}`}
              amount={tx.amount}
            />
          ))}
        </div>
      </div>

      <button type="button" disabled={pending || !(amount > 0)} onClick={save} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-primary text-base font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50">
        {pending ? <Spinner className="size-5" /> : <Check className="size-5" />} שמירה
      </button>
    </div>
  )
}

function RefundOption({ on, onClick, title, sub, amount }: { on: boolean; onClick: () => void; title: string; sub: string; amount?: number }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cn("flex min-h-14 items-center gap-3 px-3 py-2.5 text-start transition-colors", on ? "bg-soft" : "hover:bg-muted/50")}>
      <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-full border-2", on ? "border-green bg-green" : "border-border")}>{on ? <span className="size-2 rounded-full bg-white" /> : null}</span>
      <span className="min-w-0 grow">
        <span className="block truncate text-sm font-bold">{title}</span>
        <span className="block text-[12px] text-muted-foreground">{sub}</span>
      </span>
      {amount != null ? <span className="shrink-0 font-black text-green tabular-nums">{formatILS(amount)}</span> : null}
    </button>
  )
}

export function UndoSettlementButton({ id }: { id: number }) {
  const [pending, start] = useTransition()
  return (
    <button type="button" disabled={pending} title="ביטול ההחזר" aria-label="ביטול ההחזר" className="flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50" onClick={() => start(async () => undoSettlement(id))}>
      {pending ? <Spinner /> : <Undo2 className="size-4" />}
    </button>
  )
}

export function RemoveFromGroupButton({ txId }: { txId: string }) {
  const [pending, start] = useTransition()
  return (
    <button
      type="button"
      disabled={pending}
      title="הוצאה מהקבוצה (הכל שלי)"
      aria-label="הוצאה מהקבוצה"
      className="flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
      onClick={() =>
        start(async () => {
          await removeFromSplitGroup(txId)
          toast.success("הוצא מהקבוצה. העסקה כולה שלך")
        })
      }
    >
      {pending ? <Spinner /> : <X className="size-4" />}
    </button>
  )
}

/** Two-step delete, no browser dialog. */
export function DeleteGroupButton({ id }: { id: number }) {
  const [armed, setArmed] = useState(false)
  const [pending, start] = useTransition()
  if (!armed)
    return (
      <button type="button" onClick={() => setArmed(true)} className="flex h-10 items-center gap-1.5 rounded-xl px-3 text-[13px] font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">
        <Trash2 className="size-4" /> מחיקת הקבוצה
      </button>
    )
  return (
    <div className="flex items-center gap-2 text-[13px]">
      <span className="text-muted-foreground">העסקאות יחזרו להיות כולן שלך.</span>
      <button type="button" disabled={pending} onClick={() => start(async () => deleteSplitGroup(id))} className="flex h-10 items-center gap-1.5 rounded-xl bg-destructive px-3 font-bold text-white disabled:opacity-50">
        {pending ? <Spinner /> : null} מחיקה
      </button>
      <button type="button" onClick={() => setArmed(false)} className="h-10 rounded-xl px-3 font-semibold text-muted-foreground hover:bg-muted">
        ביטול
      </button>
    </div>
  )
}

/** Two-step delete of a person, no browser dialog. */
export function DeletePersonButton({ id, name, open }: { id: number; name: string; open: number }) {
  const [armed, setArmed] = useState(false)
  const [pending, start] = useTransition()
  if (!armed)
    return (
      <button type="button" title={`מחיקת ${name}`} aria-label={`מחיקת ${name}`} onClick={() => setArmed(true)} className="flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground">
        <Trash2 className="size-4" />
      </button>
    )
  return (
    <div className="flex basis-full flex-wrap items-center justify-end gap-2 rounded-xl bg-muted/60 p-2 text-[13px]">
      <span className="grow text-muted-foreground">{open > 0 ? `${name} עדיין חייב ${formatILS(open)}. במחיקה ההוצאות יחזרו להיספר כולן שלך.` : `ההוצאות שפוצלו עם ${name} יחזרו להיספר כולן שלך.`}</span>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            await deletePerson(id)
            toast.success(`${name} נמחק`)
          })
        }
        className="flex h-9 items-center gap-1.5 rounded-lg bg-destructive px-3 font-bold text-white disabled:opacity-50"
      >
        {pending ? <Spinner /> : null} מחיקה
      </button>
      <button type="button" onClick={() => setArmed(false)} className="h-9 rounded-lg px-3 font-semibold text-muted-foreground hover:bg-muted">
        ביטול
      </button>
    </div>
  )
}
