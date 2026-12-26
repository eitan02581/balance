import readWorkbook from "read-excel-file/universal-single-thread"

export type Cell = string | number | boolean | Date | null
export type Sheet = Cell[][]

/** A file we can't read, with a message for the user (shown as is). */
export class StatementError extends Error {}

/**
 * A bank / card export → its sheets as rows of cells. Besides real .xlsx, Israeli banks serve CSV and HTML tables named .xls,
 * so the content decides, not the file name.
 */
export async function readSheets(bytes: Uint8Array): Promise<Sheet[]> {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    try {
      const book = await readWorkbook(bytes.slice().buffer as ArrayBuffer)
      return book.map((s) => s.data as Sheet)
    } catch {
      throw new StatementError("לא הצלחנו לפתוח את קובץ האקסל. נסו להוריד אותו שוב מהאתר.")
    }
  }
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new StatementError("זה קובץ אקסל בפורמט ישן או קובץ נעול בסיסמה. פתחו אותו באקסל ושמרו כ־xlsx בלי סיסמה.")
  if (bytes[0] === 0x25 && bytes[1] === 0x50) throw new StatementError("קובץ PDF לא נתמך. הורידו את הפירוט כאקסל או CSV.")
  const text = decode(bytes)
  return /<t[rdh][\s>]/i.test(text) ? parseHtmlTables(text) : [parseCsv(text)]
}

/** UTF-8, UTF-16 with a BOM, or the Hebrew Windows encoding older exports still use. */
function decode(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes)
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder("windows-1255").decode(bytes)
  }
}

export function parseCsv(text: string): Sheet {
  const head = text.split(/\r?\n/).slice(0, 30).join("\n")
  const delimiter = ["\t", ";", ","].map((d) => ({ d, n: head.split(d).length })).sort((a, b) => b.n - a.n)[0].d
  const rows: string[][] = [[]]
  let cell = ""
  let quoted = false
  const endCell = () => {
    rows[rows.length - 1].push(cell.trim())
    cell = ""
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (text[i + 1] === '"') cell += text[++i]
      else quoted = false
    } else if (ch === '"' && cell.trim() === "") {
      // a quote opens a quoted cell only at its start: ש"ח and בע"מ have one in the middle
      quoted = true
      cell = ""
    } else if (ch === delimiter) endCell()
    else if (ch === "\n") {
      endCell()
      rows.push([])
    } else cell += ch
  }
  endCell()
  return rows
}

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }

function parseHtmlTables(html: string): Sheet[] {
  const text = (s: string) =>
    s
      .replace(/<[^>]*>/g, " ")
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
      .replace(/&(\w+);/g, (m, n) => ENTITIES[n] ?? m)
      .replace(/\s+/g, " ")
      .trim()
  return [html.split(/<tr[\s>]/i).slice(1).map((row) => row.split(/<t[dh](?=[\s>])/i).slice(1).map((c) => text(`<td${c.replace(/<\/t[dhr]>[\s\S]*$/i, "")}`)))]
}
