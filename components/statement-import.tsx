"use client"

import { useRef, useState, useTransition } from "react"
import { FileUp } from "lucide-react"
import { toast } from "sonner"

import { importStatementFile, previewStatementFile, undoImport } from "@/lib/actions"
import type { StatementPreview } from "@/lib/import/run"
import { formatILS } from "@/lib/money"
import { cn } from "@/lib/utils"
import { SELECT_CLS } from "@/components/transaction-row"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

const MAX_BYTES = 1_000_000 // a server action takes 1MB; a year of one card is far below it

type Entry = { file: File; preview: StatementPreview | null; error: string | null }

const day = (iso: string) => iso.split("-").reverse().join("/")

function formOf(file: File, accountId: string, include: string[] = []) {
  const fd = new FormData()
  fd.set("file", file)
  fd.set("accountId", accountId)
  for (const id of include) fd.append("include", id)
  return fd
}

async function check(file: File, accountId: string): Promise<Entry> {
  if (file.size > MAX_BYTES) return { file, preview: null, error: "הקובץ גדול מדי (עד 1MB). הורידו תקופה קצרה יותר." }
  try {
    const r = await previewStatementFile(formOf(file, accountId))
    return r.ok ? { file, preview: r.data, error: null } : { file, preview: null, error: r.error }
  } catch {
    return { file, preview: null, error: "הבדיקה נכשלה, נסו שוב" }
  }
}

/** Pick statement files → see what each would add → confirm. Nothing is stored before the confirmation. */
export function StatementImport({ accounts }: { accounts: { id: string; label: string; last4: string | null }[] }) {
  const input = useRef<HTMLInputElement>(null)
  const [accountId, setAccountId] = useState("")
  const [entries, setEntries] = useState<Entry[]>([])
  const [include, setInclude] = useState<string[]>([])
  const [pending, start] = useTransition()

  const load = (files: File[], account: string) =>
    start(async () => {
      setInclude([])
      const out: Entry[] = []
      for (const f of files) out.push(await check(f, account))
      setEntries(out)
    })

  const ready = entries.filter((e) => e.preview)
  const total = ready.reduce((s, e) => s + e.preview!.groups.reduce((n, g) => n + g.fresh, 0), 0) + include.length

  const save = () =>
    start(async () => {
      let imported = 0
      const failed: Entry[] = []
      for (const e of ready) {
        try {
          const r = await importStatementFile(formOf(e.file, accountId, include))
          if (r.ok) imported += r.data.imported
          else failed.push({ ...e, preview: null, error: r.error })
        } catch {
          failed.push({ ...e, preview: null, error: "הייבוא של הקובץ נכשל. בחרו אותו שוב כדי לראות מה חסר." })
        }
      }
      if (imported > 0 || failed.length === 0) toast.success(`נוספו ${imported} עסקאות`)
      if (failed.length) toast.error(`${failed.length} קבצים לא יובאו`)
      setInclude([])
      setEntries(failed)
      if (input.current) input.current.value = ""
    })

  return (
    <div className="flex flex-col gap-4" aria-busy={pending}>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm font-bold">
          קובצי פירוט (xlsx, xls, csv)
          <input
            ref={input}
            type="file"
            multiple
            accept=".xlsx,.xls,.csv,.txt,.html"
            disabled={pending}
            onChange={(e) => load([...(e.target.files ?? [])], accountId)}
            className={cn(SELECT_CLS, "h-auto py-1.5 file:me-3 file:rounded-lg file:border-0 file:bg-soft file:px-3 file:py-1.5 file:font-bold file:text-green-deep")}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-bold">
          לאיזה חשבון
          <select
            value={accountId}
            disabled={pending}
            onChange={(e) => {
              setAccountId(e.target.value)
              load(entries.map((x) => x.file), e.target.value)
            }}
            className={SELECT_CLS}
          >
            <option value="">זיהוי לפי 4 הספרות שבקובץ</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
                {a.last4 && !a.label.includes(a.last4) ? ` ···${a.last4}` : ""}
              </option>
            ))}
          </select>
        </label>
      </div>

      {entries.map((e, i) => (
        <FileCard key={`${e.file.name}-${i}`} entry={e} include={include} toggle={(id) => setInclude((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]))} />
      ))}

      {pending ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> עובדים על זה…
        </div>
      ) : null}
      {ready.length > 0 ? (
        <Button onClick={save} disabled={pending || total === 0} className="self-start rounded-xl font-bold">
          <FileUp /> {total > 0 ? `ייבוא ${total} עסקאות` : "אין מה לייבא"}
        </Button>
      ) : null}
    </div>
  )
}

function FileCard({ entry: { file, preview, error }, include, toggle }: { entry: Entry; include: string[]; toggle: (id: string) => void }) {
  return (
    <div className="rounded-2xl border border-border p-4 text-sm">
      <div className="truncate font-extrabold" dir="auto">{file.name}</div>
      {error ? <p className="mt-1 text-destructive">{error}</p> : null}
      {preview?.groups.map((g) => (
        <div key={g.accountId} className="mt-3 rounded-xl bg-muted/60 p-3">
          <div className="font-bold">{g.label}</div>
          {g.fresh > 0 ? (
            <div className="mt-0.5">
              {g.fresh} עסקאות חדשות, {day(g.from!)} עד {day(g.to!)} · יצא {formatILS(g.out)}
              {g.in > 0 ? ` · נכנס או זוכה ${formatILS(g.in)}` : ""}
              {g.foreign > 0 ? ` · ועוד ${g.foreign} במטבע חוץ, לפי הערכה בשקלים` : ""}
            </div>
          ) : (
            <div className="mt-0.5">אין עסקאות חדשות</div>
          )}
          <div className="text-[13px] text-muted-foreground">{[g.duplicates > 0 ? `${g.duplicates} כבר באפליקציה` : "", g.recent > 0 ? `${g.recent} מהתקופה האחרונה, הסנכרון מביא אותן` : ""].filter(Boolean).join(" · ")}</div>
        </div>
      ))}
      {preview?.unassigned.map((u) => (
        <p key={u.last4 ?? "none"} className="mt-3 rounded-xl bg-amber-soft p-3 font-semibold text-amber-ink">
          {u.last4 ? `${u.count} עסקאות של כרטיס ${u.last4}, שלא קיים באפליקציה.` : `${u.count} עסקאות בלי מספר כרטיס או חשבון.`} כדי לייבא אותן, בחרו למעלה לאיזה חשבון הן שייכות.
        </p>
      ))}
      {preview && preview.suspects.length > 0 ? (
        <div className="mt-3 rounded-xl bg-amber-soft/60 p-3">
          <div className="font-bold text-amber-ink">אולי כבר קיימות. סמנו רק מה שבאמת חסר:</div>
          {preview.suspects.map((s) => (
            <label key={s.id} className="mt-2 flex items-start gap-2">
              <input type="checkbox" checked={include.includes(s.id)} onChange={() => toggle(s.id)} className="mt-0.5 size-4 accent-green" />
              <span>
                <b>{s.name}</b> · {day(s.date)} · {formatILS(s.amount)}
                <span className="block text-[13px] text-muted-foreground">
                  באפליקציה: {s.matchName} · {day(s.matchDate)}
                </span>
              </span>
            </label>
          ))}
        </div>
      ) : null}
      {preview && preview.pending > 0 ? <p className="mt-2 text-[13px] text-muted-foreground">{preview.pending} עסקאות בלי סכום חיוב בשקלים (עוד לא חויבו, או חויבו במטבע חוץ) לא ייובאו.</p> : null}
      {preview && preview.unread > 0 ? <p className="mt-2 font-semibold text-destructive">{preview.unread} שורות לא הצלחנו לקרוא, והן לא ייובאו.</p> : null}
    </div>
  )
}

export function UndoImport({ id, count }: { id: string; count: number }) {
  const [sure, setSure] = useState(false)
  const [pending, start] = useTransition()
  if (!sure)
    return (
      <Button variant="outline" size="sm" onClick={() => setSure(true)} className="rounded-xl font-bold">
        ביטול הייבוא
      </Button>
    )
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="destructive"
        size="sm"
        disabled={pending}
        className="rounded-xl font-bold"
        onClick={() =>
          start(async () => {
            try {
              toast.success(`הוסרו ${await undoImport(id)} עסקאות`)
            } catch {
              toast.error("הביטול נכשל, נסו שוב")
            }
          })
        }
      >
        {pending ? <Spinner /> : null} להסיר {count} עסקאות
      </Button>
      <Button variant="ghost" size="sm" disabled={pending} onClick={() => setSure(false)}>
        חזרה
      </Button>
    </div>
  )
}
