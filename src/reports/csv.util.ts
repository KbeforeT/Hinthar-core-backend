const FORMULA_PREFIX = /^[=+\-@\t\r]/

export function escapeCsvCell(value: unknown): string {
  let str = String(value ?? "")
  if (FORMULA_PREFIX.test(str)) {
    str = `'${str}`
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

/**
 * Builds an RFC 4180 CSV Buffer with UTF-8 BOM so Microsoft Excel
 * renders Myanmar and other Unicode characters properly.
 */
export function buildCsvBuffer(headers: string[], rows: unknown[][]): Buffer {
  const lines = [headers.map(escapeCsvCell).join(",")]
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(","))
  }
  return Buffer.from("\uFEFF" + lines.join("\r\n") + "\r\n", "utf8")
}
