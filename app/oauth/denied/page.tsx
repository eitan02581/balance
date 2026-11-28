const REASONS: Record<string, string> = {
  account: "החשבון הזה לא מורשה לגשת לנתונים של Balance. רק חשבון Google מאושר יכול לחבר עוזר AI.",
  expired: "פג תוקף החיבור או שהוא התחיל בדפדפן אחר. התחילו את החיבור מחדש מתוך Claude או ChatGPT.",
  cancelled: "הכניסה עם Google בוטלה.",
}

export default async function DeniedPage({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const { reason } = await searchParams
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-3xl bg-card p-8 shadow-card">
        <div className="mb-6 flex items-center gap-3">
          <img src="/icon.svg" alt="" className="size-10 rounded-xl" />
          <div>
            <div className="text-xl font-extrabold">Balance</div>
            <div className="text-sm text-muted-foreground">חיבור עוזר AI</div>
          </div>
        </div>
        <p className="text-sm text-destructive">{REASONS[reason ?? ""] ?? REASONS.expired}</p>
      </div>
    </main>
  )
}
