import { McpConsentForm } from "@/components/forms/mcp-consent-form"
import { googleConfigured } from "@/lib/mcp/google"
import { resolveClient } from "@/lib/mcp/oauth"

export const dynamic = "force-dynamic"

type Params = Record<string, string | undefined>

/** OAuth consent for Claude / ChatGPT. Bad requests stop here: we never redirect to a URI the client didn't register. */
export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams
  const client = p.client_id ? await resolveClient(p.client_id) : null
  const problem =
    p.response_type !== "code" ? "response_type חייב להיות code"
    : !client ? "האפליקציה שמבקשת גישה לא מוכרת"
    : !p.redirect_uri || !client.redirectUris.includes(p.redirect_uri) ? "כתובת החזרה לא מאושרת"
    : !p.code_challenge || p.code_challenge_method !== "S256" ? "חסר PKCE (S256)"
    : !googleConfigured() ? "הכניסה עם Google עוד לא הוגדרה בשרת"
    : null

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
        {problem || !client ? (
          <p className="text-sm text-destructive">לא ניתן לחבר: {problem}. התחילו את החיבור מחדש מתוך Claude או ChatGPT.</p>
        ) : (
          <>
            {/* the redirect host is verified (allowlist); the client name is whatever the app sent, so it's secondary */}
            <p className="mb-2 text-[15px] font-bold">{new URL(p.redirect_uri!).hostname} מבקש גישת קריאה לנתונים של Balance</p>
            <ul className="mb-5 list-disc space-y-1 ps-5 text-sm text-muted-foreground">
              <li>עסקאות, הוצאות, הכנסות, חשבונות וכרטיסים, יעדים ותובנות</li>
              <li>קריאה בלבד: אי אפשר לשנות דרכו כלום</li>
              <li>שם שהאפליקציה מסרה: {client.name}</li>
            </ul>
            <p className="mb-4 text-[13px] text-muted-foreground">אשרו רק אם התחלתם את החיבור בעצמכם עכשיו. בשלב הבא תתבקשו להיכנס עם Google, ורק החשבון המורשה יקבל גישה.</p>
            <McpConsentForm
              params={{ client_id: p.client_id!, redirect_uri: p.redirect_uri!, code_challenge: p.code_challenge!, state: p.state ?? "", resource: p.resource ?? "" }}
            />
          </>
        )}
      </div>
    </main>
  )
}
