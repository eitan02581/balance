"use client"

import { useEffect, useState, useTransition } from "react"
import { Check, Plus, Split, X } from "lucide-react"
import { toast } from "sonner"

import type { Person, Transaction } from "@/db/schema"
import { addPerson, loadSplitOptions, loadTransactionShares, splitTransaction } from "@/lib/actions"
import { formatILS } from "@/lib/money"
import { myAmount, ratioFromMyPart } from "@/lib/split"
import { cn } from "@/lib/utils"
import { ResponsivePanel } from "@/components/responsive-panel"
import { SELECT_CLS } from "@/components/transaction-row"
import { LoadingLine, Spinner } from "@/components/ui/spinner"

type Options = Awaited<ReturnType<typeof loadSplitOptions>>
type Mode = "equal" | "theirs" | "custom"

const CHIP = "flex h-10 items-center gap-1.5 rounded-xl border px-3.5 text-sm font-semibold whitespace-nowrap transition-colors duration-200 disabled:opacity-50"
const chip = (on: boolean) => cn(CHIP, on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:border-green")

/** People chips with an inline "add someone". */
export function PeoplePicker({ people, selected, onToggle, onAdded }: { people: Person[]; selected: number[]; onToggle: (id: number) => void; onAdded: (p: Person) => void }) {
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState("")
  const [pending, start] = useTransition()
  const add = () =>
    start(async () => {
      if (!name.trim()) return
      const p = await addPerson(name)
      onAdded(p)
      setName("")
      setAdding(false)
    })
  return (
    <div className="flex flex-wrap gap-2">
      {people.map((p) => (
        <button key={p.id} type="button" aria-pressed={selected.includes(p.id)} className={chip(selected.includes(p.id))} onClick={() => onToggle(p.id)}>
          <span className={cn("flex size-6 items-center justify-center rounded-full text-[12px] font-black", selected.includes(p.id) ? "bg-lime text-primary" : "bg-amber text-[#4b3510]")}>{p.name.slice(0, 1)}</span>
          {p.name}
        </button>
      ))}
      {adding ? (
        <div className="flex items-center gap-1.5">
          <input
            autoFocus
            value={name}
            disabled={pending}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") add()
              if (e.key === "Escape") setAdding(false)
            }}
            placeholder="שם"
            aria-label="שם של מי שמתחלקים איתו"
            className={cn(SELECT_CLS, "w-32")}
          />
          <button type="button" disabled={pending || !name.trim()} className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-50" aria-label="הוספה" onClick={add}>
            {pending ? <Spinner /> : <Check className="size-4" />}
          </button>
          <button type="button" className="flex size-10 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground" aria-label="ביטול" onClick={() => setAdding(false)}>
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <button type="button" className={chip(false)} onClick={() => setAdding(true)}>
          <Plus className="size-4" /> {people.length ? "עוד מישהו" : "עם מי?"}
        </button>
      )}
    </div>
  )
}

/** "Equal" / "all theirs" / "my part in ₪", with the result as two tiles. Returns my ratio through onChange. */
export function ShareControl({ charged, peopleCount, mode, myPart, onMode, onMyPart }: { charged: number; peopleCount: number; mode: Mode; myPart: number; onMode: (m: Mode) => void; onMyPart: (v: number) => void }) {
  const total = Math.abs(charged)
  const myRatio = shareRatio(mode, peopleCount, charged, myPart)
  const mine = Math.abs(myAmount(charged, 1 - myRatio))
  const theirs = charged > 0 ? "מגיע להם מההחזר" : "חייבים לי"
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={chip(mode === "equal")} onClick={() => onMode("equal")}>
          {peopleCount <= 1 ? "חצי־חצי" : `שווה בשווה (${peopleCount + 1})`}
        </button>
        <button type="button" className={chip(mode === "theirs")} onClick={() => onMode("theirs")}>
          הכל עליהם
        </button>
        <button type="button" className={chip(mode === "custom")} onClick={() => onMode("custom")}>
          סכום אחר
        </button>
      </div>
      {mode === "custom" ? (
        <label className="flex items-center gap-2 text-sm font-semibold">
          החלק שלי
          <span className="relative">
            <input type="number" inputMode="decimal" min={0} max={total} step="0.01" value={myPart} onChange={(e) => onMyPart(Number(e.target.value))} className={cn(SELECT_CLS, "w-32 ps-7 text-base tabular-nums")} />
            <span className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground">₪</span>
          </span>
          <span className="text-muted-foreground">מתוך {formatILS(total)}</span>
        </label>
      ) : null}
      <div className="flex h-3 overflow-hidden rounded-full bg-amber" aria-hidden>
        <div className="h-full bg-green transition-[width] duration-300" style={{ width: `${myRatio * 100}%` }} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-soft px-3 py-2.5 text-green-deep">
          <div className="text-[12px] font-bold">החלק שלי · נספר בהוצאות</div>
          <div className="text-xl font-black tabular-nums">{formatILS(mine)}</div>
        </div>
        <div className="rounded-2xl bg-amber-soft px-3 py-2.5 text-amber-ink">
          <div className="text-[12px] font-bold">{peopleCount > 1 ? `${theirs} (כל אחד ${formatILS((total - mine) / peopleCount)})` : theirs}</div>
          <div className="text-xl font-black tabular-nums">{formatILS(total - mine)}</div>
        </div>
      </div>
    </div>
  )
}

export function shareRatio(mode: Mode, peopleCount: number, charged: number, myPart: number) {
  if (mode === "theirs") return 0
  if (mode === "custom") return ratioFromMyPart(charged, myPart)
  return 1 / (peopleCount + 1)
}

/** The split editor for one transaction: people, my part, group, note. */
function SplitEditor({ tx, onDone }: { tx: Transaction; onDone: () => void }) {
  const charged = tx.chargedAmount ?? tx.amount
  const [opts, setOpts] = useState<Options | null>(null)
  const [personIds, setPersonIds] = useState<number[]>([])
  const [groupId, setGroupId] = useState<number | null>(tx.splitGroupId)
  const [mode, setMode] = useState<Mode>("equal")
  const [myPart, setMyPart] = useState(Math.abs(tx.amount))
  const [note, setNote] = useState(tx.note ?? "")
  const [pending, start] = useTransition()

  useEffect(() => {
    Promise.all([loadSplitOptions(), loadTransactionShares(tx.id)]).then(([o, shares]) => {
      setOpts(o)
      const ids = shares.map((s) => s.personId)
      setPersonIds(ids)
      if (ids.length) setMode(Math.abs(1 - tx.sharedRatio - 1 / (ids.length + 1)) < 0.001 ? "equal" : tx.sharedRatio >= 0.999 ? "theirs" : "custom")
    })
  }, [tx.id, tx.sharedRatio])

  if (!opts) return <LoadingLine className="justify-center py-10" />

  const pickGroup = (id: number | null) => {
    setGroupId(id)
    const g = opts.groups.find((x) => x.id === id)
    if (!g) return
    setPersonIds(g.memberIds)
    const equal = Math.abs(g.myRatio - 1 / (g.memberIds.length + 1)) < 0.001
    setMode(g.myRatio === 0 ? "theirs" : equal ? "equal" : "custom")
    setMyPart(Math.round(Math.abs(charged) * g.myRatio * 100) / 100)
  }
  const save = (unsplit = false) =>
    start(async () => {
      await splitTransaction({ id: tx.id, personIds: unsplit ? [] : personIds, myRatio: shareRatio(mode, personIds.length, charged, myPart), groupId: unsplit ? null : groupId, note })
      toast.success(unsplit ? "הפיצול בוטל, הכל שלך" : personIds.length ? "פוצל. רק החלק שלך נספר" : "נשמר")
      onDone()
    })

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-baseline justify-between gap-3 rounded-2xl bg-muted/60 px-4 py-3">
        <div className="min-w-0 truncate font-bold">{tx.merchantName || tx.description || "—"}</div>
        <div className="shrink-0 text-lg font-black tabular-nums">{formatILS(Math.abs(charged))}</div>
      </div>

      <section className="flex flex-col gap-2">
        <div className="text-[13px] font-bold text-muted-foreground">עם מי</div>
        <PeoplePicker
          people={opts.people}
          selected={personIds}
          onToggle={(id) => setPersonIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))}
          onAdded={(p) => {
            setOpts({ ...opts, people: [...opts.people.filter((x) => x.id !== p.id), p] })
            setPersonIds((s) => (s.includes(p.id) ? s : [...s, p.id]))
          }}
        />
      </section>

      {personIds.length ? (
        <section className="flex flex-col gap-2">
          <div className="text-[13px] font-bold text-muted-foreground">איך מחלקים</div>
          <ShareControl
            charged={charged}
            peopleCount={personIds.length}
            mode={mode}
            myPart={myPart}
            onMode={(m) => {
              if (m === "custom") setMyPart(Math.round(Math.abs(charged) * shareRatio(mode, personIds.length, charged, myPart) * 100) / 100) // start from what was shown
              setMode(m)
            }}
            onMyPart={setMyPart}
          />
        </section>
      ) : null}

      {personIds.length && opts.groups.length ? (
        <section className="flex flex-col gap-2">
          <div className="text-[13px] font-bold text-muted-foreground">שייך לטיול / אירוע</div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={chip(groupId == null)} onClick={() => setGroupId(null)}>
              בלי
            </button>
            {opts.groups.map((g) => (
              <button key={g.id} type="button" className={chip(groupId === g.id)} onClick={() => pickGroup(g.id)}>
                {g.name}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <label className="flex flex-col gap-2">
        <span className="text-[13px] font-bold text-muted-foreground">הערה</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="למשל: ארוחת ערב" className={cn(SELECT_CLS, "w-full")} />
      </label>

      <div className="flex flex-col gap-2">
        <button type="button" disabled={pending} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-primary text-base font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50" onClick={() => save()}>
          {pending ? <Spinner className="size-5" /> : <Check className="size-5" />} שמירה
        </button>
        {tx.sharedRatio > 0 ? (
          <button type="button" disabled={pending} className="h-11 rounded-2xl text-sm font-bold text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50" onClick={() => save(true)}>
            <span className="inline-flex items-center gap-1.5">{pending ? <Spinner /> : null} ביטול הפיצול (הכל שלי)</span>
          </button>
        ) : null}
      </div>
    </div>
  )
}

/** Row button that opens the split editor. Refunds too: their part comes off what they owe. */
export function SplitButton({ tx, onDone }: { tx: Transaction; onDone?: () => void }) {
  const [open, setOpen] = useState(false)
  const charged = tx.chargedAmount ?? tx.amount
  if (charged === 0 || (charged > 0 && tx.isExcluded)) return null // income and transfers are not split
  const split = tx.sharedRatio > 0
  return (
    <>
      <button
        type="button"
        title={split ? "עריכת הפיצול" : "פיצול עם מישהו"}
        className={cn("flex h-10 items-center gap-1.5 rounded-xl border px-3 text-[13px] font-semibold transition-colors", split ? "border-amber bg-amber-soft text-amber-ink hover:bg-[#ffecc4]" : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground")}
        onClick={() => setOpen(true)}
      >
        <Split className="size-4" /> {split ? "פוצל" : "פיצול"}
      </button>
      <ResponsivePanel open={open} onOpenChange={setOpen} title="פיצול ועריכה" description="רק החלק שלך נספר בהוצאות. השאר נרשם כ״חייבים לי״ עד שמחזירים.">
        {open ? (
          <SplitEditor
            tx={tx}
            onDone={() => {
              setOpen(false)
              onDone?.()
            }}
          />
        ) : null}
      </ResponsivePanel>
    </>
  )
}
