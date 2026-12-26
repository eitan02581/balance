import { StatementError, type Cell, type Sheet } from "./sheet"

/** One transaction as a statement file lists it, amounts already signed like ours (negative = money out). */
export type StatementRow = {
  kind: "card" | "bank"
  last4: string | null // the card the row belongs to, when the file says so
  date: string // YYYY-MM-DD
  bookingDate: string | null
  description: string
  details: string | null
  charged: number
  chargedCurrency: string
  original: number | null
  originalCurrency: string
  installment: { number: number; total: number } | null
  issuerCategory: string | null
}

/** pending: listed without a ₪ charge (still open, or billed in foreign currency). unread: looks like a transaction, but its date or amount made no sense. */
export type Statement = { rows: StatementRow[]; pending: number; unread: number }

type Field = "date" | "bookingDate" | "merchant" | "charged" | "original" | "signed" | "debit" | "credit" | "chargedCurrency" | "originalCurrency" | "card" | "category" | "type" | "notes" | "payee" | "purpose"

/** Column titles by meaning, not by issuer: כאל, מקס, ישראכרט / אמריקן אקספרס and the banks word the same columns differently, and change them. */
const HEADERS: [Field, RegExp][] = [
  ["date", /^תאריך( ה?(עסקה|רכישה|קנייה|פעולה|תנועה))?$/],
  ["bookingDate", /^(תאריך|מועד|יום) (ה?חיוב|ה?ערך)$/],
  ["merchant", /^((שם )?ה?בית ה?עסק|שם ה?עסק|ה?פעולה|(תיאור|תאור)( ה?(פעולה|תנועה|עסקה))?)$/],
  ["charged", /^סכום (ה?חיוב|לחיוב|בשח|ה?חיוב בשח|לחיוב בשח)$/],
  ["original", /^סכום( ה?(עסקה|קנייה|רכישה))?( ה?מקורי)?$/],
  ["signed", /^(₪ )?(זכות חובה|חובה זכות)( ₪| בשח)?$/],
  ["debit", /^(ב?חובה)( ₪| בשח)?$/],
  ["credit", /^(ב?זכות)( ₪| בשח)?$/],
  ["chargedCurrency", /^מטבע ל?ה?חיוב$/],
  ["originalCurrency", /^מטבע( ה?(עסקה|מקור|מקורי|קנייה))?( מקורי)?$/],
  ["card", /(ספרות אחרונות|^(מספר|מס) ה?כרטיס$|^כרטיס$)/],
  ["category", /^(קטגוריה|ענף)$/],
  ["type", /^סוג ה?עסקה$/],
  ["notes", /^(הערות|הערה|פירוט נוסף|פרטים)$/],
  ["payee", /^לטובת$/],
  ["purpose", /^עבור$/],
  // our own table: one CSV with several cards and issuers, for charges collected some other way than an issuer's export
  ["date", /^purchase_date$/],
  ["merchant", /^merchant$/],
  ["charged", /^charged_amount$/],
  ["chargedCurrency", /^charged_currency$/],
  ["original", /^original_amount$/],
  ["originalCurrency", /^original_currency$/],
  ["card", /^card_last4$/],
  ["notes", /^note$/],
]

const BIDI = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g
const text = (c: Cell | undefined) => (c == null ? "" : String(c instanceof Date ? c.toISOString().slice(0, 10) : c).replace(BIDI, "").replace(/\s+/g, " ").trim())
const title = (c: Cell) => text(c).replace(/["'״׳]/g, "").replace(/[/\\()\-:.]/g, " ").replace(/\s+/g, " ").trim()

/** YYYY-MM-DD from a date cell or an Israeli day-first string; null when it is not a real date. */
export function parseDate(c: Cell | undefined): string | null {
  if (c instanceof Date) return Number.isNaN(c.getTime()) ? null : c.toISOString().slice(0, 10)
  const s = text(c)
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/)
  const il = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:$| )/)
  if (!iso && !il) return null
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : [il![3].length === 2 ? `20${il![3]}` : il![3], il![2], il![1]]
  const out = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`
  const date = new Date(`${out}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === out ? out : null
}

const SYMBOLS: [RegExp, string][] = [[/₪|ש["״']?ח|\bNIS\b/i, "ILS"], [/\$|דולר/, "USD"], [/€|אירו|יורו/, "EUR"], [/£|ליש["״]?ט/, "GBP"]]

function parseCurrency(...cells: (Cell | undefined)[]) {
  for (const s of cells.map(text)) {
    const known = SYMBOLS.find(([re]) => re.test(s))?.[1] ?? s.match(/\b[A-Z]{3}\b/)?.[0]
    if (known) return known
  }
  return "ILS"
}

/** A number from "1,234.50 ₪", "-20", "20-" or "(20)"; null when the cell holds anything else. */
export function parseAmount(c: Cell | undefined): number | null {
  if (typeof c === "number") return Number.isFinite(c) ? Math.round(c * 100) / 100 : null
  const s = text(c).replace(/ש["״']?ח|\b[A-Z]{3}\b|[₪$€£,\s]/g, "").replace(/[−–]/g, "-")
  const m = s.match(/^(-|\+|\()?(\d*\.?\d+|\d+\.)(-|\))?$/)
  if (!m) return null
  const negative = m[1] === "-" || m[1] === "(" || m[3] === "-"
  return Math.round(Number(m[2]) * 100 * (negative ? -1 : 1)) / 100 || 0
}

export function parseInstallment(s: string) {
  const m = s.match(/תשלום\s*(\d+)\s*(?:מתוך|מ-?|\/)\s*(\d+)/) ?? s.match(/(\d+)\s*מתוך\s*(\d+)/)
  if (!m) return null
  const [number, total] = [Number(m[1]), Number(m[2])]
  return number >= 1 && number <= total ? { number, total } : null
}

/** כאל has no column for a foreign purchase's own amount, only a note: "סכום העסקה הוא 10.50 $". */
function originalInNotes(notes: string) {
  const m = notes.match(/סכום העסקה הוא\s*(-?[\d,.]+)\s*([$€£]|[A-Z]{3})/)
  const amount = m && parseAmount(m[1])
  return amount ? { amount, currency: parseCurrency(m![2]) } : null
}

/**
 * כאל lists every payment as the same line, marked only "עסקה ב-3 תשלומים". When all of a purchase's payments are in the
 * file they are numbered here; with some missing we can't tell which ones these are, so they stay without a number.
 */
function numberPayments(rows: StatementRow[]) {
  const groups = new Map<string, StatementRow[]>()
  for (const r of rows) {
    if (r.installment || !/עסקה ב-?\s*\d+\s*תשלומים/.test(r.details ?? "")) continue
    const k = JSON.stringify([r.last4, r.date, r.description, r.charged, r.details])
    groups.set(k, [...(groups.get(k) ?? []), r])
  }
  for (const group of groups.values()) {
    const total = Number(group[0].details!.match(/עסקה ב-?\s*(\d+)\s*תשלומים/)![1])
    if (group.length === total) group.forEach((r, i) => (r.installment = { number: i + 1, total }))
  }
}

function headerOf(row: Cell[]): Map<Field, number> | null {
  const cols = new Map<Field, number>()
  row.forEach((c, i) => {
    const t = typeof c === "string" ? title(c) : ""
    const field = t && HEADERS.find(([, re]) => re.test(t))?.[0]
    if (field && !cols.has(field)) cols.set(field, i)
  })
  const hasMoney = (["charged", "original", "signed", "debit", "credit"] as const).some((f) => cols.has(f))
  return cols.has("date") && cols.has("merchant") && hasMoney ? cols : null
}

/** Debit / credit columns are a bank's. With one plain amount column, only a card statement talks about a "בית עסק". */
function kindOf(cols: Map<Field, number>, header: Cell[]): "card" | "bank" {
  if (cols.has("signed") || cols.has("debit") || cols.has("credit")) return "bank"
  if (cols.has("card") || cols.has("category") || (cols.has("charged") && /חיוב/.test(title(header[cols.get("charged")!])))) return "card"
  return /עסק$/.test(title(header[cols.get("merchant")!])) ? "card" : "bank"
}

/** "…המסתיים ב-1234", "גולד - מסטרקארד - 1234": the card a section of the file is about. */
function cardInTitle(s: string) {
  return (s.match(/(?:מסתיים|המסתיימת|ספרות)\D*(\d{4})(?!\d)/) ?? s.match(/[^\d/.\s]\s*-\s*(\d{4})$/))?.[1] ?? null
}

export function parseStatement(sheets: Sheet[]): Statement {
  const out: Statement = { rows: [], pending: 0, unread: 0 }
  let sawHeader = false
  for (const sheet of sheets) {
    let cols: Map<Field, number> | null = null
    let kind: "card" | "bank" = "card"
    let sectionCard: string | null = null
    let sectionBooking: string | null = null
    for (const row of sheet) {
      const header = headerOf(row)
      if (header) {
        cols = header
        kind = kindOf(header, row)
        sawHeader = true
        continue
      }
      const at = (f: Field) => (cols?.has(f) ? row[cols.get(f)!] : undefined)
      const date = parseDate(at("date"))
      if (!cols || !date) {
        for (const c of row) {
          const s = text(c)
          sectionCard = cardInTitle(s) ?? sectionCard
          sectionBooking = parseDate(s.match(/חיוב\D*(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})/)?.[1]) ?? sectionBooking
        }
        // a total line has no date at all; a filled-in date we could not read is a row we would otherwise lose
        if (cols && text(at("date")) && text(at("merchant"))) out.unread++
        continue
      }
      const description = text(at("merchant"))

      let charged: number | null
      if (cols.has("signed")) charged = parseAmount(at("signed"))
      else if (cols.has("debit") || cols.has("credit")) {
        const [debit, credit] = [parseAmount(at("debit")), parseAmount(at("credit"))]
        charged = debit === null && credit === null ? null : Math.round((Math.abs(credit ?? 0) - Math.abs(debit ?? 0)) * 100) / 100
      } else {
        const cell = cols.has("charged") ? at("charged") : at("original")
        if (cols.has("charged") && text(cell) === "" && description) {
          out.pending++
          continue
        }
        charged = parseAmount(cell)
        if (charged !== null && kind === "card") charged = -charged || 0 // cards list a purchase as a positive number
      }
      if (charged === null || !description) {
        out.unread++
        continue
      }
      const notes = text(at("notes"))
      const noted = originalInNotes(notes)
      const original = noted ? noted.amount * (charged > 0 && noted.amount > 0 ? -1 : 1) : cols.has("charged") ? parseAmount(at("original")) : null
      const originalCurrency = noted?.currency ?? parseCurrency(at("originalCurrency"), at("original"))
      const details = [notes, text(at("payee")) && `אל: ${text(at("payee"))}`, text(at("purpose"))].filter(Boolean).join(" · ")
      out.rows.push({
        kind,
        last4: text(at("card")).replace(/\D/g, "").slice(-4).padStart(4, "0").replace(/^0000$/, "") || sectionCard,
        date,
        bookingDate: parseDate(at("bookingDate")) ?? sectionBooking,
        description,
        details: details || null,
        charged,
        chargedCurrency: parseCurrency(at("chargedCurrency"), cols.has("charged") ? at("charged") : undefined),
        original: original === null ? null : kind === "card" ? -original || 0 : original,
        originalCurrency,
        installment: parseInstallment(`${notes} ${text(at("type"))}`),
        issuerCategory: text(at("category")) || null,
      })
    }
  }
  numberPayments(out.rows)
  if (!sawHeader) throw new StatementError("לא מצאנו בקובץ טבלת עסקאות. צריך קובץ עם עמודות של תאריך, שם בית העסק או תיאור, וסכום.")
  return out
}

/** The issuer's own category → the (main, sub) the classifier knows. Only what is unambiguous; the rest goes to review as usual. */
const ISSUER_CATEGORIES: [RegExp, string, string | null][] = [
  [/מסעד|בתי? קפה|קפה/, "FOOD_&_DRINKS", "RESTAURANT"],
  [/מזון|סופר|מרכול/, "FOOD_&_DRINKS", "GROCERIES"],
  [/ביטוח/, "INSURANCE", null],
  [/דלק|רכב|תחבורה/, "TRANSPORT", "CAR_&_FUEL"],
  [/אופנה|הלבשה|ביגוד/, "SHOPPING", "CLOTHING"],
  [/תקשורת/, "HOUSEHOLD_&_SERVICES", "COMMUNICATIONS"],
  [/חשמל ומחשבים|אלקטרוניקה|מחשבים/, "SHOPPING", "ELECTRONICS"],
  [/עיצוב הבית|ריהוט|לבית/, "HOUSEHOLD_&_SERVICES", "FURNITURE_&_INTERIOR"],
  [/קוסמטיקה|טיפוח/, "HEALTH_&_BEAUTY", "BEAUTY"],
  [/רפוא|מרקחת|בריאות/, "HEALTH_&_BEAUTY", "HEALTHCARE"],
  [/תיירות|טיסות|מלונ|נופש/, "LEISURE", "VACATION"],
  [/פנאי|בידור|ספורט/, "LEISURE", "LEISURE_OTHER"],
  [/ממשל|עירי/, "HOUSEHOLD_&_SERVICES", "GOVERNMENT_SERVICES"],
  [/חיות/, "OTHER", "PETS"],
  [/ספרים/, "SHOPPING", "BOOKS_&_GAMES"],
  [/חינוך|השכלה/, "OTHER", "EDUCATION"],
]

export function mapIssuerCategory(name: string | null) {
  const hit = name && ISSUER_CATEGORIES.find(([re]) => re.test(name))
  return hit ? { main: hit[1], sub: hit[2] } : null
}
