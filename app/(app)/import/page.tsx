import { Card } from "@/components/cards"
import { PageHeader, SectionTitle } from "@/components/page-header"
import { StatementImport, UndoImport } from "@/components/statement-import"
import { RECENT_DAYS } from "@/lib/import/plan"
import { getImportAccounts, getImports } from "@/lib/import/run"

export const dynamic = "force-dynamic"
export const maxDuration = 60 // the import actions run under this page

const day = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/")

export default async function ImportPage() {
  const [accounts, imports] = await Promise.all([getImportAccounts(), getImports()])
  return (
    <>
      <PageHeader title="ייבוא היסטוריה" sub="החיבור לבנקים מביא עד שנה אחורה. את מה שלפני כן מוסיפים מקובץ הפירוט של הבנק או חברת האשראי." />
      <Card>
        <StatementImport accounts={accounts.map((a) => ({ id: a.id, label: a.label, last4: a.accountNumber?.slice(-4) ?? null }))} />
      </Card>
      {imports.length > 0 ? (
        <>
          <SectionTitle title="קבצים שיובאו" />
          <Card className="flex flex-col divide-y divide-border">
            {imports.map((i) => (
              <div key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <div className="truncate font-bold" dir="auto">{i.file}</div>
                  <div className="text-[13px] text-muted-foreground">
                    {i.count} עסקאות · {day(i.from)} עד {day(i.to)} · יובא ב־{day(i.at)}
                  </div>
                </div>
                <UndoImport id={i.id} count={i.count} />
              </div>
            ))}
          </Card>
        </>
      ) : null}
      <SectionTitle title="איך זה עובד" />
      <Card className="text-sm leading-relaxed text-muted-foreground">
        <ul className="list-disc space-y-1 ps-5">
          <li>מורידים מהאתר של הבנק או חברת האשראי את פירוט העסקאות כאקסל או CSV, ובוחרים אותו כאן. אפשר כמה קבצים יחד.</li>
          <li>קודם רואים מה ייכנס, ורק אחרי אישור העסקאות נשמרות.</li>
          <li>עסקה שכבר נמצאת באפליקציה לא נכנסת שוב. אם משהו רק דומה, אתם מחליטים.</li>
          <li>את {RECENT_DAYS} הימים האחרונים מביא הסנכרון הרגיל, ולכן הם לא מיובאים מקובץ.</li>
          <li>אפשר לבטל ייבוא של קובץ בכל רגע. עסקאות שהגיעו מהסנכרון לא נמחקות.</li>
        </ul>
      </Card>
    </>
  )
}
