import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

import { planImport, type ExistingRow, type ImportAccount } from "@/lib/import/plan"
import { parseCsv, readSheets, StatementError, type Sheet } from "@/lib/import/sheet"
import { mapIssuerCategory, parseAmount, parseDate, parseInstallment, parseStatement, type StatementRow } from "@/lib/import/statement"
import { pairImported } from "@/lib/scraper/adopt"

const bytes = (s: string) => new TextEncoder().encode(s)

describe("readSheets", () => {
  it("reads a real xlsx: day-first strings, date cells, card digits, installments", async () => {
    const s = parseStatement(await readSheets(readFileSync(new URL("./fixtures/statement.xlsx", import.meta.url))))
    expect(s).toMatchObject({ pending: 0, unread: 0 })
    expect(s.rows).toMatchObject([
      { kind: "card", last4: "0101", date: "2025-03-05", bookingDate: "2025-04-02", description: "מאפיית הדוגמה", charged: -42.5, chargedCurrency: "ILS", installment: null },
      { date: "2025-03-09", bookingDate: "2025-04-02", charged: -100, original: -300, installment: { number: 1, total: 3 } },
    ])
  })
  it("reads an HTML table saved as .xls", async () => {
    const [sheet] = await readSheets(bytes("<table><tr><th>תאריך</th><th>תיאור</th></tr><tr><td class=x>01/02/2025</td><td>א&amp;ב <b>בע&quot;מ</b></td></tr></table>"))
    expect(sheet).toEqual([["תאריך", "תיאור"], ["01/02/2025", 'א&ב בע"מ']])
  })
  it("reads CSV in the Windows Hebrew encoding, and quotes inside a word", async () => {
    expect((await readSheets(new Uint8Array([0xe0, 0xe1, 0x2c, 0x31])))[0]).toEqual([["אב", "1"]])
    expect(parseCsv('חברה בע"מ,"1,234.50",ש"ח\r\n"א ""ב""",2,3')).toEqual([['חברה בע"מ', "1,234.50", 'ש"ח'], ['א "ב"', "2", "3"]])
  })
  it("explains files it can't read", async () => {
    await expect(readSheets(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).rejects.toThrow(StatementError)
    await expect(readSheets(bytes("%PDF-1.7"))).rejects.toThrow(StatementError)
    await expect(readSheets(new Uint8Array([0x50, 0x4b, 3, 4, 0]))).rejects.toThrow(StatementError)
    expect(() => parseStatement([[["שלום"]]])).toThrow(StatementError)
  })
})

describe("cells", () => {
  it("dates are day first and must exist", () => {
    expect(["1/2/2025", "01.02.25", "01-02-2025", "2025-02-01"].map(parseDate)).toEqual(Array(4).fill("2025-02-01"))
    expect(["31/02/2025", "02/13/2025", "סה״כ", ""].map(parseDate)).toEqual([null, null, null, null])
  })
  it("amounts", () => {
    expect(["1,234.50 ₪", "-20", "20-", "(20)", "₪ -7.5", 'ש"ח 5', "\u200e-3.20", 0.1 + 0.2].map(parseAmount)).toEqual([1234.5, -20, -20, -20, -7.5, 5, -3.2, 0.3])
    expect(["", "abc", "12/3", null].map(parseAmount)).toEqual([null, null, null, null])
  })
  it("installments", () => {
    expect(parseInstallment("תשלום 2 מתוך 12")).toEqual({ number: 2, total: 12 })
    expect(parseInstallment("תשלום 2/12")).toEqual({ number: 2, total: 12 })
    expect(parseInstallment("הנחה 5/10")).toBeNull()
  })
  it("issuer categories", () => {
    expect(mapIssuerCategory("מסעדות, קפה וברים")).toEqual({ main: "FOOD_&_DRINKS", sub: "RESTAURANT" })
    expect(mapIssuerCategory("שונות")).toBeNull()
  })
})

describe("parseStatement", () => {
  it("one card named in the title, line breaks in column names, a refund, a charge still open, a total line", () => {
    const sheet: Sheet = [
      ["פירוט עסקאות לכרטיס ויזה המסתיים ב-0102"],
      ["עסקאות לחיוב ב-02/04/2025: 80 ₪"],
      ["תאריך\nעסקה", "שם בית עסק", "סכום\nעסקה", "סכום\nחיוב", "סוג\nעסקה", "ענף", "הערות"],
      ["3/3/25", "חנות א", "₪ 100", "₪ 100", "רגילה", "אופנה", ""],
      ["4/3/25", "חנות א", "-₪ 20", "-₪ 20", "זיכוי", "אופנה", ""],
      ["5/3/25", "חנות ב", "₪ 30", "", "רגילה", "אופנה", ""],
      ["45/3/25", "חנות ג", "₪ 30", "₪ 30", "רגילה", "אופנה", ""],
      ["", 'סה"כ', "", "₪ 80", "", "", ""],
    ]
    const s = parseStatement([sheet])
    expect(s.rows.map((r) => [r.last4, r.date, r.bookingDate, r.charged])).toEqual([["0102", "2025-03-03", "2025-04-02", -100], ["0102", "2025-03-04", "2025-04-02", 20]])
    expect(s).toMatchObject({ pending: 1, unread: 1 })
  })
  it("one file for all cards, with a ₪ column, foreign amounts in the notes and unnumbered payments", () => {
    const pay = ["7/2/25", "רהיטי הדוגמה", 100, "ויזה 0105", "", "תשלומים", "", "", "עסקה ב-2 תשלומים"]
    const lone = ["8/2/25", "רהיטי הדוגמה", 70, "ויזה 0105", "", "תשלומים", "", "", "עסקה ב-3 תשלומים"]
    const s = parseStatement([
      [
        ["פירוט עסקאות לדוגמה"],
        ["תאריך\r\nעסקה", "שם בית עסק", 'סכום\r\nבש"ח', "כרטיס", "מועד\r\nחיוב", "סוג\r\nעסקה", "מזהה כרטיס\r\nבארנק דיגילטי", "הנחה", "הערות"],
        ["6/2/25", "SAMPLE SHOP", 37.2, "ויזה 0105", "2/3/25", "רגילה", "", "", "סכום העסקה הוא 10 $\nעסקה בחיוב מיידי"],
        pay,
        pay,
        lone,
        [null, 'סה"כ עסקאות בגיליון זה:', 307.2, "הסכום אינו כולל עסקאות שחויבו במט\"ח"],
      ],
    ])
    expect(s).toMatchObject({ pending: 0, unread: 0 })
    expect(s.rows.map((r) => [r.kind, r.last4, r.charged, r.original, r.originalCurrency, r.installment?.number ?? null])).toEqual([["card", "0105", -37.2, -10, "USD", null], ["card", "0105", -100, null, "ILS", 1], ["card", "0105", -100, null, "ILS", 2], ["card", "0105", -70, null, "ILS", null]])
  })
  it("our own table with several cards and issuers", async () => {
    const csv = `\ufeffissuer,card_last4,purchase_date,billing_month,merchant,charged_amount,charged_currency,original_amount,original_currency,issuer_transaction_id,note
amex,0101,2025-02-03,2025-03,SAMPLE SHOP,37.2,ILS,10,USD,t1,
cal,0202,2025-02-04,2025-03,רהיטי הדוגמה,100,ILS,200,ILS,t2,תשלום 1 מתוך 2
cal,0202,2025-02-04,2025-04,רהיטי הדוגמה,100,ILS,200,ILS,t2,תשלום 2 מתוך 2
cal,0202,2025-02-05,2025-03,SAMPLE CLOUD,5,USD,5,USD,t3,
`
    const s = parseStatement(await readSheets(new TextEncoder().encode(csv)))
    expect(s).toMatchObject({ pending: 0, unread: 0 })
    expect(s.rows.map((r) => [r.kind, r.last4, r.charged, r.chargedCurrency, r.original, r.originalCurrency, r.installment?.number ?? null])).toEqual([["card", "0101", -37.2, "ILS", -10, "USD", null], ["card", "0202", -100, "ILS", -200, "ILS", 1], ["card", "0202", -100, "ILS", -200, "ILS", 2], ["card", "0202", -5, "USD", -5, "USD", null]])
  })
  it("several cards one under the other, with a foreign section that has its own columns", () => {
    const s = parseStatement([
      [
        ["כרטיס זהב - 0103"],
        ["תאריך רכישה", "שם בית עסק", "סכום עסקה", "מטבע עסקה", "סכום חיוב", "מטבע חיוב", "מס' שובר", "פירוט נוסף"],
        ["10.01.25", "קיוסק", 15, "₪", 15, "₪", 123456789, ""],
        ["עסקאות בחו״ל"],
        ["תאריך רכישה", "תאריך חיוב", "שם בית עסק", "סכום מקורי", "מטבע מקור", "סכום חיוב", "מטבע חיוב"],
        ["11.01.25", "15.01.25", "SAMPLE SHOP", 10, "$", 37.2, "₪"],
        ["כרטיס כסף - 0104"],
        ["תאריך רכישה", "שם בית עסק", "סכום עסקה", "מטבע עסקה", "סכום חיוב", "מטבע חיוב", "מס' שובר", "פירוט נוסף"],
        ["12.01.25", "קיוסק", 15, "₪", 15, "₪", 1, "תשלום 2 מתוך 3"],
      ],
    ])
    expect(s.rows.map((r) => [r.last4, r.date, r.charged, r.originalCurrency, r.installment?.number ?? null])).toEqual([["0103", "2025-01-10", -15, "ILS", null], ["0103", "2025-01-11", -37.2, "USD", null], ["0104", "2025-01-12", -15, "ILS", 2]])
  })
  it("bank files: debit / credit columns, or one signed column", () => {
    const two = parseStatement([[["תאריך", "הפעולה", "פרטים", "אסמכתא", "חובה", "זכות", "יתרה בש''ח", "תאריך ערך", "לטובת", "עבור"], ["01/02/2025", "העברה", "", "99", "250.00", "", "1,000", "02/02/2025", "ישראל ישראלי", "מתנה"], ["03/02/2025", "זיכוי", "", "98", "", "80", "1,080", "03/02/2025", "", ""]]])
    expect(two.rows).toMatchObject([{ kind: "bank", charged: -250, bookingDate: "2025-02-02", details: "אל: ישראל ישראלי · מתנה" }, { charged: 80, details: null }])
    const one = parseStatement([[["תאריך", "תיאור התנועה", "₪ זכות/חובה"], ["01/02/2025", "חשמל", "-120.5"]]])
    expect(one.rows).toMatchObject([{ kind: "bank", charged: -120.5 }])
  })
})

describe("planImport", () => {
  const card: ImportAccount = { id: "card-a", providerId: "cal", accountType: "CARD", accountNumber: "458000xxxxxx0101" }
  const other: ImportAccount = { id: "card-b", providerId: "max", accountType: "CARD", accountNumber: "0202" }
  const bank: ImportAccount = { id: "bank-a", providerId: "leumi", accountType: "CHECKING", accountNumber: "12-345-0101" }
  const row = (over: Partial<StatementRow> = {}): StatementRow => ({ kind: "card", last4: "0101", date: "2025-03-05", bookingDate: null, description: "חנות לדוגמה", details: null, charged: -50, chargedCurrency: "ILS", original: null, originalCurrency: "ILS", installment: null, issuerCategory: null, ...over })
  const has = (over: Partial<ExistingRow> = {}): ExistingRow => ({ id: "fin-1", accountId: "card-a", transactionDate: "2025-03-05", amount: -50, chargedAmount: -50, installmentNumber: null, merchantName: "חנות לדוגמה בע״מ", description: null, merchantKey: "חנות לדוגמה", ...over })
  const plan = (rows: StatementRow[], existing: ExistingRow[] = [], chosenAccountId: string | null = null) => planImport({ rows, existing, chosenAccountId, accounts: [card, other, bank], today: "2026-01-01" })
  const statuses = (...a: Parameters<typeof plan>) => plan(...a).planned.map((p) => p.status)

  it("finds the account by card digits; unknown cards need a choice; a bank row never lands on a card", () => {
    expect(plan([row()]).planned[0].account.id).toBe("card-a")
    expect(plan([row({ last4: "9999" }), row({ last4: null })]).unassigned).toEqual([{ last4: "9999", count: 1 }, { last4: null, count: 1 }])
    expect(plan([row({ last4: "9999" }), row()], [], "card-b").planned.map((p) => p.account.id)).toEqual(["card-b", "card-a"])
    expect(plan([row({ kind: "bank", last4: null })], [], "card-b").planned).toEqual([])
    expect(plan([row({ kind: "bank", last4: null })], [], "bank-a").planned[0].account.id).toBe("bank-a")
  })
  it("skips what the sync already brought, one to one: the second identical purchase is still new", () => {
    expect(statuses([row(), row()], [has()])).toEqual(["duplicate", "new"])
    expect(statuses([row(), row()], [has(), has({ id: "fin-2" })])).toEqual(["duplicate", "duplicate"])
  })
  it("compares by what was charged, not by my part of a split", () => {
    expect(statuses([row()], [has({ amount: -25 })])).toEqual(["duplicate"])
  })
  it("the same file twice adds nothing, and ids stay stable", () => {
    const rows = [row(), row(), row({ description: "אחר" })]
    const first = plan(rows).planned
    expect(new Set(first.map((p) => p.id)).size).toBe(3)
    const stored = first.map((p) => has({ id: p.id, merchantName: p.row.description, merchantKey: null }))
    expect(statuses([...rows].reverse(), stored)).toEqual(["duplicate", "duplicate", "duplicate"])
  })
  it("asks when it only looks alike: another day nearby, or another name on the same day", () => {
    expect(statuses([row()], [has({ transactionDate: "2025-03-07" })])).toEqual(["suspect"])
    expect(statuses([row()], [has({ merchantName: "GROCERY", merchantKey: "grocery" })])).toEqual(["suspect"])
    expect(statuses([row()], [has({ transactionDate: "2025-03-09" })])).toEqual(["new"])
    expect(statuses([row()], [has({ accountId: "card-b" })])).toEqual(["new"])
  })
  it("the same bus fare on two days, from two imported monthly files, is two rides", () => {
    expect(statuses([row({ date: "2025-04-01" })], [has({ id: "imp:card-a:x", transactionDate: "2025-03-31" })])).toEqual(["new"])
  })
  it("payments of one purchase are told apart by their number", () => {
    const pay = (number: number) => row({ installment: { number, total: 3 } })
    expect(statuses([pay(1), pay(2)], [has({ installmentNumber: 2 })])).toEqual(["new", "duplicate"])
    expect(statuses([row()], [has({ installmentNumber: 2 })])).toEqual(["suspect"])
  })
  it("leaves the sync's own window alone, also for an old purchase billed lately", () => {
    expect(statuses([row({ date: "2025-12-20" }), row({ bookingDate: "2025-12-02" }), row({ date: "2025-11-17" })])).toEqual(["recent", "recent", "new"])
  })
  it("a charge with no ₪ amount is never compared by its foreign number", () => {
    expect(statuses([row({ chargedCurrency: "USD" })], [has({ merchantName: "אחר", merchantKey: "אחר" })])).toEqual(["new"])
    expect(statuses([row({ chargedCurrency: "USD" })], [has({ amount: -180, chargedAmount: -180 })])).toEqual(["suspect"])
  })
})

describe("pairImported", () => {
  const r = (id: string, date: string) => ({ id, accountId: "a", transactionDate: date, amount: -50, chargedAmount: -50, installmentNumber: null })
  it("the same day wins over a neighbouring one, and rows before the synced window need the exact day", () => {
    expect([...pairImported([r("imp:1", "2025-09-24"), r("imp:2", "2025-09-26")], [r("f", "2025-09-26")], "2025-09-25")]).toEqual([["imp:2", "f"]])
    expect([...pairImported([r("imp:1", "2025-09-27")], [r("f", "2025-09-26")], "2025-09-25")]).toEqual([["imp:1", "f"]])
  })
})
