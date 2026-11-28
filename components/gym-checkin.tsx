"use client"

import { useState, useTransition } from "react"
import { Check, Dumbbell, HeartPulse } from "lucide-react"
import { toast } from "sonner"

import { gymCheckIn, gymUndoDay } from "@/lib/actions"
import type { CheckinKind } from "@/lib/gym"
import { formatILS } from "@/lib/money"
import { cn } from "@/lib/utils"
import { Spinner } from "@/components/ui/spinner"

const PIECES = ["💪", "✨", "🏋️", "🎉", "💚", "⭐", "🔥", "🏆"]

const COPY: Record<CheckinKind, { label: string; done: string; again: string }> = {
  checkin: { label: "הייתי באימון", done: "האימון של היום נרשם", again: "היום כבר נרשם. נתראה מחר 💪" },
  physio: { label: "הייתי בפיזיו", done: "הפיזיו של היום נרשם", again: "הפיזיו של היום כבר נרשם 🩺" },
}

/** The big workout button; kind="physio" is the smaller one under it (can be checked the same day). */
export function GymCheckIn({ todayChecked, reward, kind = "checkin" }: { todayChecked: boolean; reward: number; kind?: CheckinKind }) {
  const physio = kind === "physio"
  const [pending, start] = useTransition()
  const [burst, setBurst] = useState<number | null>(null)
  // from the server, so a calendar tap on today keeps the button in sync
  const done = todayChecked
  return (
    <div className="relative">
      <button
        type="button"
        disabled={pending || done}
        onClick={() =>
          start(async () => {
            const r = await gymCheckIn(undefined, kind)
            if (r.ok) {
              setBurst(Date.now())
              toast.success(`כל הכבוד! ${formatILS(r.reward, { sign: true })} לפינוק 🎉`)
            } else toast(COPY[kind].again)
          })
        }
        className={cn(
          "relative flex w-full items-center justify-center gap-3 font-black transition-all",
          physio ? "rounded-2xl px-5 py-3.5 text-base" : "rounded-3xl px-6 py-6 text-xl",
          physio
            ? done
              ? "bg-white/10 text-white/70"
              : "border border-white/30 bg-white/15 text-white hover:bg-white/25 active:scale-[0.99]"
            : done
              ? "bg-soft text-green-deep"
              : "bg-lime text-sidebar-dark shadow-[0_10px_30px_rgba(201,236,134,0.5)] hover:brightness-95 active:scale-[0.99]",
        )}
      >
        {pending ? <Spinner className={physio ? "size-5" : "size-6"} /> : done ? <Check className={physio ? "size-5" : "size-6"} /> : physio ? <HeartPulse className="size-5" /> : <Dumbbell className="size-6" />}
        {done ? COPY[kind].done : `${COPY[kind].label} · ${formatILS(reward, { sign: true })}`}
      </button>
      {burst ? (
        <div key={burst} className="balance-burst pointer-events-none absolute inset-0 overflow-visible text-2xl" aria-hidden>
          {Array.from({ length: 16 }).map((_, i) => {
            const angle = (i / 16) * Math.PI * 2
            const dist = 90 + (i % 3) * 40
            return (
              <span key={i} style={{ "--dx": `${Math.cos(angle) * dist}px`, "--dy": `${Math.sin(angle) * dist - 40}px`, "--rot": `${(i % 2 ? 1 : -1) * 120}deg`, animationDelay: `${(i % 4) * 40}ms` } as React.CSSProperties}>
                {PIECES[i % PIECES.length]}
              </span>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

type Day = { iso: string; day: number; checked: boolean; physio: boolean; future: boolean; today: boolean }

/**
 * Month grid. The switch picks what a tap logs: a workout (💪) or physio (🩺). Tap a past or current day to log one you
 * forgot; tap it again to remove it. A day can have both.
 */
export function GymCalendar({ days, firstDow, reward, physioReward }: { days: Day[]; firstDow: number; reward: number; physioReward: number }) {
  const [pending, start] = useTransition()
  const [busy, setBusy] = useState<string | null>(null)
  const [mode, setMode] = useState<CheckinKind>("checkin")
  const physioMode = mode === "physio"
  const what = physioMode ? "פיזיו" : "אימון"
  const toggle = (d: Day) => {
    const on = physioMode ? d.physio : d.checked
    setBusy(d.iso)
    start(async () => {
      if (on) {
        await gymUndoDay(d.iso, mode)
        toast(`ה${what} הוסר`)
      } else {
        const r = await gymCheckIn(d.iso, mode)
        if (r.ok) toast.success(`נרשם ${what} ל־${d.day} בחודש · ${formatILS(r.reward, { sign: true })}`)
      }
      setBusy(null)
    })
  }
  return (
    <>
      <div className="mb-3 flex rounded-full bg-muted p-0.5 text-[13px] font-bold">
        {(["checkin", "physio"] as const).map((k) => (
          <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)} className={cn("grow rounded-full px-3 py-1.5 transition-colors", mode === k ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground")}>
            {k === "checkin" ? `💪 אימון · ${formatILS(reward)}` : `🩺 פיזיו · ${formatILS(physioReward)}`}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold text-muted-foreground">
        {DAY_HEADS.map((h) => (
          <div key={h}>{h}</div>
        ))}
      </div>
      <div className="mt-1.5 grid grid-cols-7 gap-1.5">
        {Array.from({ length: firstDow }).map((_, i) => (
          <div key={`pad-${i}`} />
        ))}
        {days.map((d) => {
          const on = physioMode ? d.physio : d.checked
          return (
            <button
              key={d.iso}
              type="button"
              disabled={d.future || pending}
              onClick={() => toggle(d)}
              aria-pressed={on}
              aria-label={on ? `הסרת ה${what} של ה־${d.day}` : `רישום ${what} ל־${d.day} (${formatILS(physioMode ? physioReward : reward, { sign: true })})`}
              className={cn(
                "relative flex aspect-square items-center justify-center rounded-xl text-sm font-bold transition-colors",
                d.checked ? "bg-green text-white hover:bg-green-deep" : d.physio ? "bg-[#e6eefc] text-[#2c5ab0] hover:bg-[#d8e5fb]" : d.future ? "bg-muted/40 text-muted-foreground/50" : "cursor-pointer bg-muted text-muted-foreground hover:bg-soft hover:text-green-deep",
                d.today && !d.checked && !d.physio && "ring-2 ring-lime",
              )}
            >
              {busy === d.iso ? <Spinner /> : d.checked ? "💪" : d.physio ? "🩺" : d.day}
              {d.checked && d.physio && busy !== d.iso ? <span className="absolute -top-1 -end-1 flex size-5 items-center justify-center rounded-full bg-card text-[11px] shadow-sm">🩺</span> : null}
            </button>
          )
        })}
      </div>
    </>
  )
}

const DAY_HEADS = ["א", "ב", "ג", "ד", "ה", "ו", "ש"]
