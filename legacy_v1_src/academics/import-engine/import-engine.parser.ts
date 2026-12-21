import { BadRequestException } from "@nestjs/common"
import ExcelJS from "exceljs"
import { parseCsvRows } from "../academics-sheet-import.service"
import {
  ImportFileInput,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  normKey,
  sha256Hex,
} from "./import-engine.types"

export interface ParsedTab {
  sheetName: string
  rows: string[][]
}

export interface ParsedImportPayload {
  fileName: string
  fileHash: string
  byteLength: number
  totalDataRows: number
  tabs: ParsedTab[]
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return ""
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10)
  }
  if (typeof val === "object") {
    const obj = val as Record<string, unknown>
    if (obj.text !== undefined) return String(obj.text).trim()
    if (obj.result !== undefined) return cellToString(obj.result)
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((r: { text?: string }) => r.text ?? "").join("").trim()
    }
  }
  return String(val).trim()
}

export async function parseImportPayload(
  input: ImportFileInput,
  defaultName = "import.csv",
): Promise<ParsedImportPayload> {
  const fileName = (input.fileName || input.filename || defaultName).trim()
  const rawBase64 = (input.contentBase64 || input.fileBase64 || "").trim()
  const rawCsv = (input.csvText || "").trim()

  if (!rawBase64 && !rawCsv) {
    throw new BadRequestException("Upload an .xlsx / .csv file or paste CSV text.")
  }

  let buffer: Buffer
  if (rawBase64) {
    const stripped = rawBase64.includes(",") ? rawBase64.split(",")[1] || "" : rawBase64
    buffer = Buffer.from(stripped, "base64")
  } else {
    buffer = Buffer.from(rawCsv, "utf8")
  }

  if (buffer.length === 0) {
    throw new BadRequestException("Uploaded file is empty.")
  }
  if (buffer.length > MAX_IMPORT_FILE_BYTES) {
    throw new BadRequestException(
      `File exceeds maximum size of ${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB.`,
    )
  }

  const fileHash = sha256Hex(buffer)
  const lower = fileName.toLowerCase()
  const tabs: ParsedTab[] = []

  if (rawCsv || lower.endsWith(".csv")) {
    const rows = parseCsvRows(buffer.toString("utf8"))
    if (rows.length > 0) {
      tabs.push({ sheetName: "Sheet1", rows })
    }
  } else {
    const wb = new ExcelJS.Workbook()
    try {
      await wb.xlsx.load(buffer as unknown as ArrayBuffer)
    } catch {
      // Fallback: if a .csv was uploaded without .csv extension
      const text = buffer.toString("utf8")
      const rows = parseCsvRows(text)
      if (rows.length === 0) {
        throw new BadRequestException("Unable to read workbook. Upload a valid .xlsx or .csv file.")
      }
      tabs.push({ sheetName: "Sheet1", rows })
    }
    if (tabs.length === 0) {
      wb.eachSheet((ws) => {
        const rows: string[][] = []
        ws.eachRow({ includeEmpty: false }, (row) => {
          const vals = (row.values as unknown[]).slice(1).map(cellToString)
          if (vals.some((v) => v !== "")) rows.push(vals)
        })
        if (rows.length > 0) {
          tabs.push({ sheetName: ws.name, rows })
        }
      })
    }
  }

  const totalDataRows = tabs.reduce((sum, t) => sum + Math.max(0, t.rows.length - 1), 0)
  if (totalDataRows > MAX_IMPORT_ROWS) {
    throw new BadRequestException(
      `Import contains ${totalDataRows} rows, exceeding the maximum of ${MAX_IMPORT_ROWS} rows.`,
    )
  }

  return {
    fileName,
    fileHash,
    byteLength: buffer.length,
    totalDataRows,
    tabs,
  }
}

export function findHeaderColumns(
  rows: string[][],
  requiredTokens: string[],
): { idx: number; cols: Map<string, number> } | null {
  const limit = Math.min(rows.length, 15)
  for (let i = 0; i < limit; i++) {
    const cols = new Map<string, number>()
    rows[i].forEach((cell, cIdx) => {
      const k = normKey(cell)
      if (k && !cols.has(k)) cols.set(k, cIdx)
    })
    const keys = Array.from(cols.keys())
    if (requiredTokens.some((tok) => keys.some((k) => k === tok || k.includes(tok)))) {
      return { idx: i, cols }
    }
  }
  return null
}

export function pickColumn(
  row: string[],
  cols: Map<string, number>,
  aliases: string[],
): { present: boolean; value: string } {
  for (const alias of aliases) {
    const idx = cols.get(normKey(alias))
    if (idx !== undefined) {
      return { present: true, value: (row[idx] ?? "").trim() }
    }
  }
  return { present: false, value: "" }
}
