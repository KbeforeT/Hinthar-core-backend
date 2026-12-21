export type PdfRow = string[]

export interface PdfSection {
  title: string
  headers?: string[]
  columnWidths?: number[]
  rows: PdfRow[]
  emptyMessage?: string
}

export interface PdfKeyValue {
  label: string
  value: string
}

export interface PdfDocumentInput {
  title: string
  subtitle: string
  badge?: string
  metaPairs: PdfKeyValue[]
  sections: PdfSection[]
  footerNote: string
}

const PAGE_W = 595.28 // A4 width in pt
const PAGE_H = 841.89 // A4 height in pt
const MARGIN_X = 40
const CONTENT_W = PAGE_W - MARGIN_X * 2
const TOP_Y = PAGE_H - 42
const BOTTOM_MARGIN = 48

function sanitizeAscii(input: unknown): string {
  const raw = String(input ?? "-")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  // Helvetica base14 font only reliably supports printable ASCII (32..126)
  const ascii = raw.replace(/[^\x20-\x7E]/g, "?")
  return ascii.length > 0 ? ascii : "-"
}

function pdfEscape(text: string): string {
  return sanitizeAscii(text)
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
}

function truncateToWidth(text: string, maxWidthPt: number, fontSize: number): string {
  const clean = sanitizeAscii(text)
  const approxCharW = fontSize * 0.52
  const maxChars = Math.max(4, Math.floor((maxWidthPt - 6) / approxCharW))
  if (clean.length <= maxChars) return clean
  return clean.slice(0, Math.max(1, maxChars - 3)) + "..."
}

function lineCmd(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  gray = 0.85,
  width = 0.6,
): string {
  return `q ${gray} G ${width} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`
}

function rectFillCmd(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  g: number,
  b: number,
): string {
  return `q ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f Q`
}

function textCmd(
  text: string,
  x: number,
  y: number,
  font: "F1" | "F2",
  size: number,
  r = 0.1,
  g = 0.12,
  b = 0.16,
): string {
  return `BT /${font} ${size} Tf ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${pdfEscape(text)}) Tj ET`
}

/**
 * Pure TypeScript PDF 1.4 generator (zero external dependencies).
 * Produces valid multi-page A4 documents with Helvetica (F1) and Helvetica-Bold (F2).
 */
export function buildReportPdfBuffer(doc: PdfDocumentInput): Buffer {
  const pages: string[][] = []
  let cmds: string[] = []
  let y = TOP_Y

  const pushPage = () => {
    if (cmds.length > 0) pages.push(cmds)
    cmds = []
    y = TOP_Y
  }

  const ensureSpace = (needed: number) => {
    if (y - needed < BOTTOM_MARGIN) {
      pushPage()
      // Compact continuation header
      cmds.push(textCmd(doc.title, MARGIN_X, y, "F2", 10, 0.25, 0.3, 0.38))
      if (doc.badge) {
        cmds.push(textCmd(doc.badge, PAGE_W - MARGIN_X - 95, y, "F2", 8.5, 0.0, 0.42, 0.8))
      }
      y -= 8
      cmds.push(lineCmd(MARGIN_X, y, PAGE_W - MARGIN_X, y, 0.78, 0.7))
      y -= 16
    }
  }

  // --- Header Banner ---
  const bannerH = 54
  cmds.push(rectFillCmd(MARGIN_X, y - bannerH + 10, CONTENT_W, bannerH, 0.055, 0.125, 0.24))
  cmds.push(textCmd(doc.title, MARGIN_X + 14, y - 10, "F2", 16, 1, 1, 1))
  cmds.push(textCmd(doc.subtitle, MARGIN_X + 14, y - 28, "F1", 9.5, 0.82, 0.87, 0.94))
  if (doc.badge) {
    cmds.push(rectFillCmd(PAGE_W - MARGIN_X - 110, y - 24, 96, 18, 0.0, 0.478, 1.0))
    cmds.push(
      textCmd(
        truncateToWidth(doc.badge, 90, 8),
        PAGE_W - MARGIN_X - 102,
        y - 18,
        "F2",
        8,
        1,
        1,
        1,
      ),
    )
  }
  y -= bannerH + 10

  // --- Metadata Key-Value Grid (2 columns) ---
  if (doc.metaPairs.length > 0) {
    const colW = CONTENT_W / 2
    const rowH = 18
    const rows = Math.ceil(doc.metaPairs.length / 2)
    const boxH = rows * rowH + 12
    ensureSpace(boxH + 10)
    cmds.push(rectFillCmd(MARGIN_X, y - boxH + 12, CONTENT_W, boxH, 0.96, 0.97, 0.985))
    cmds.push(lineCmd(MARGIN_X, y + 12, PAGE_W - MARGIN_X, y + 12, 0.85, 0.6))
    cmds.push(lineCmd(MARGIN_X, y - boxH + 12, PAGE_W - MARGIN_X, y - boxH + 12, 0.85, 0.6))

    for (let i = 0; i < doc.metaPairs.length; i++) {
      const pair = doc.metaPairs[i]
      const col = i % 2
      const row = Math.floor(i / 2)
      const px = MARGIN_X + 12 + col * colW
      const py = y - 4 - row * rowH
      cmds.push(textCmd(truncateToWidth(pair.label + ":", 96, 8.5), px, py, "F2", 8.5, 0.35, 0.4, 0.48))
      cmds.push(
        textCmd(
          truncateToWidth(pair.value, colW - 115, 8.5),
          px + 98,
          py,
          "F1",
          8.5,
          0.1,
          0.12,
          0.16,
        ),
      )
    }
    y -= boxH + 12
  }

  // --- Sections ---
  for (const section of doc.sections) {
    ensureSpace(44)
    cmds.push(textCmd(section.title, MARGIN_X, y, "F2", 11, 0.055, 0.125, 0.24))
    y -= 6
    cmds.push(lineCmd(MARGIN_X, y, PAGE_W - MARGIN_X, y, 0.2, 0.8))
    y -= 14

    const headers = section.headers ?? []
    const colCount = Math.max(headers.length, section.rows[0]?.length ?? 1)
    const rawWidths =
      section.columnWidths && section.columnWidths.length === colCount
        ? section.columnWidths
        : Array.from({ length: colCount }, () => CONTENT_W / colCount)
    const totalRaw = rawWidths.reduce((a, b) => a + b, 0) || 1
    const colWidths = rawWidths.map((w) => (w / totalRaw) * CONTENT_W)

    const drawHeader = () => {
      if (headers.length === 0) return
      cmds.push(rectFillCmd(MARGIN_X, y - 5, CONTENT_W, 18, 0.92, 0.94, 0.965))
      let cx = MARGIN_X + 5
      for (let c = 0; c < headers.length; c++) {
        cmds.push(textCmd(truncateToWidth(headers[c], colWidths[c], 8), cx, y, "F2", 8, 0.18, 0.22, 0.3))
        cx += colWidths[c]
      }
      y -= 19
    }

    if (headers.length > 0) drawHeader()

    if (section.rows.length === 0) {
      ensureSpace(20)
      cmds.push(
        textCmd(
          section.emptyMessage || "No records found for this selection.",
          MARGIN_X + 6,
          y,
          "F1",
          8.5,
          0.45,
          0.49,
          0.56,
        ),
      )
      y -= 20
      continue
    }

    for (let r = 0; r < section.rows.length; r++) {
      if (y - 18 < BOTTOM_MARGIN) {
        pushPage()
        cmds.push(textCmd(`${section.title} (continued)`, MARGIN_X, y, "F2", 10, 0.25, 0.3, 0.38))
        y -= 16
        if (headers.length > 0) drawHeader()
      }
      if (r % 2 === 1) {
        cmds.push(rectFillCmd(MARGIN_X, y - 4, CONTENT_W, 15.5, 0.98, 0.985, 0.992))
      }
      const row = section.rows[r]
      let cx = MARGIN_X + 5
      for (let c = 0; c < colCount; c++) {
        cmds.push(
          textCmd(
            truncateToWidth(row[c] ?? "-", colWidths[c], 8),
            cx,
            y,
            c === 0 ? "F2" : "F1",
            8,
            0.12,
            0.14,
            0.18,
          ),
        )
        cx += colWidths[c]
      }
      y -= 16
    }

    y -= 10
  }

  pushPage()

  // --- Stamp Footer on Every Page ---
  const totalPages = pages.length
  const stampedPages = pages.map((pageCmds, idx) => {
    const footer: string[] = [
      lineCmd(MARGIN_X, 34, PAGE_W - MARGIN_X, 34, 0.8, 0.6),
      textCmd(truncateToWidth(doc.footerNote, CONTENT_W - 75, 7.5), MARGIN_X, 22, "F1", 7.5, 0.45, 0.48, 0.54),
      textCmd(`Page ${idx + 1} of ${totalPages}`, PAGE_W - MARGIN_X - 52, 22, "F1", 7.5, 0.45, 0.48, 0.54),
    ]
    return [...pageCmds, ...footer].join("\n")
  })

  // --- Assemble PDF 1.4 Objects ---
  const objects: string[] = []
  const addObj = (body: string): number => {
    objects.push(body)
    return objects.length
  }

  const catalogId = addObj("") // placeholder 1
  const pagesId = addObj("") // placeholder 2
  const f1Id = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
  const f2Id = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")

  const pageIds: number[] = []
  for (const stream of stampedPages) {
    const len = Buffer.byteLength(stream, "utf8")
    const contentId = addObj(`<< /Length ${len} >>\nstream\n${stream}\nendstream`)
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(2)}] ` +
        `/Resources << /Font << /F1 ${f1Id} 0 R /F2 ${f2Id} 0 R >> >> /Contents ${contentId} 0 R >>`,
    )
    pageIds.push(pageId)
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`

  let pdf = "%PDF-1.4\n"
  const offsets: number[] = [0]
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, "utf8"))
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`
  }

  const xrefOffset = Buffer.byteLength(pdf, "utf8")
  pdf += `xref\n0 ${objects.length + 1}\n`
  pdf += "0000000000 65535 f \n"
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(pdf, "utf8")
}
