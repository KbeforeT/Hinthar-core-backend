import ExcelJS from "exceljs"
import { getSchoolTimeParts, schoolDate } from "../common/utils/date.util"
import { buildReportPdfBuffer, type PdfSection } from "../reports/simple-pdf.util"
import type {
  TeachingHoursClassTable,
  TeachingHoursReport,
  TeachingHoursTeacherReport,
} from "./teaching-hours-report"
import type { TeachingHoursStatus } from "./teaching-hours.calculator"

export interface TeachingHoursExport {
  filename: string
  buffer: Buffer
}

const STATUS_LABELS: Record<TeachingHoursStatus, string> = {
  PRESENT: "PRESENT",
  LATE: "LATE",
  SUBSTITUTE: "SUBSTITUTE",
  ABSENT: "ABSENT",
  LEAVE: "LEAVE",
  EXCUSED: "EXCUSED",
  UNKNOWN: "NOT MARKED",
}

const HEADER_FILL: ExcelJS.FillPattern = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FF1B365D" },
}

const HEADER_FONT: Partial<ExcelJS.Font> = {
  name: "Calibri",
  size: 11,
  bold: true,
  color: { argb: "FFFFFFFF" },
}

const TITLE_FILL: ExcelJS.FillPattern = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFF4F4F5" },
}

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFE4E4E7" } },
  left: { style: "thin", color: { argb: "FFE4E4E7" } },
  bottom: { style: "thin", color: { argb: "FFE4E4E7" } },
  right: { style: "thin", color: { argb: "FFE4E4E7" } },
}

function schoolTimestamp(): string {
  const date = schoolDate()
  const parts = getSchoolTimeParts()
  const hh = String(parts.hour).padStart(2, "0")
  const mm = String(parts.minute).padStart(2, "0")
  return `${date} ${hh}:${mm} (Asia/Yangon)`
}

function sanitizeFilenamePart(value: string): string {
  return (
    value
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "report"
  )
}

/** The zero-dependency PDF writer only supports printable ASCII. */
function pdfText(value: string | null | undefined): string {
  return String(value ?? "-")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
}

function statusLabel(status: TeachingHoursStatus): string {
  return STATUS_LABELS[status] ?? status
}

function subjectLabel(row: TeachingHoursClassTable["rows"][number]): string {
  const cover = row.substitutedForTeacherName ? ` (cover for ${row.substitutedForTeacherName})` : ""
  return `${row.subjectTitle}${cover}`
}

function periodLabel(report: TeachingHoursReport): string {
  if (report.window.month) {
    const rule = report.window.monthMode === "CUTOFF_26_25" ? "26th-25th cutoff" : "calendar month"
    return `${report.window.month} (${rule}) ${report.window.from} to ${report.window.to}`
  }
  return `${report.window.from} to ${report.window.to}`
}

function fileStem(report: TeachingHoursReport): string {
  const period = report.window.month
    ? report.window.month
    : `${report.window.from}_${report.window.to}`
  const teacher =
    report.teachers.length === 1
      ? report.teachers[0].teacherCode || report.teachers[0].teacherName
      : `${report.teachers.length}-teachers`
  return `teaching-hours_${sanitizeFilenamePart(teacher)}_${sanitizeFilenamePart(period)}`
}

function teacherClassSections(teacher: TeachingHoursTeacherReport): PdfSection[] {
  return teacher.classes.map((table) => ({
    title: pdfText(table.title),
    headers: ["Date", "Time", "Subject", "Status", "Hours"],
    columnWidths: [1.1, 1.0, 2.6, 1.1, 0.8],
    rows: [
      ...table.rows.map((row) => [
        row.date,
        pdfText(row.timeLabel),
        pdfText(subjectLabel(row)),
        row.counted ? statusLabel(row.status) : `${statusLabel(row.status)} (0h)`,
        row.counted ? row.hoursLabel : "0h",
      ]),
      ["Class subtotal", "", "", "", table.hoursLabel],
    ],
    emptyMessage: "No sessions for this class in the period.",
  }))
}

/**
 * PDF export: same layout as the screen.
 * Teacher summary -> one small table per class (level in the title) -> appendix.
 * No rates, pay, or MMK values are ever written here.
 */
export function buildTeachingHoursPdf(
  report: TeachingHoursReport,
  actorLabel: string,
): TeachingHoursExport {
  const generated = schoolTimestamp()
  const sections: PdfSection[] = []

  for (const teacher of report.teachers) {
    const levelBreakdownText =
      teacher.hoursByLevel.length > 0
        ? `Hours by level: ${teacher.hoursByLevel.map((lvl) => `${lvl.levelTitle} ${lvl.sessions} session(s) - ${lvl.hoursLabel} (${lvl.hours}h)`).join(" | ")}`
        : "Hours by level: -"

    sections.push({
      title: pdfText(`${teacher.teacherName} (${teacher.teacherCode ?? "-"}) - ${teacher.hoursLabel}`),
      rows: [
        [
          `${teacher.tableCount} class table(s) | ${teacher.classCount} class(es) | ` +
            `${teacher.sessions} counted session(s)`,
        ],
        [pdfText(levelBreakdownText)],
      ],
    })
    sections.push(...teacherClassSections(teacher))
  }

  const teacherNames =
    report.teachers.length === 1
      ? `${report.teachers[0].teacherName} (${report.teachers[0].teacherCode ?? "-"})`
      : `${report.teachers.length} teachers`

  const buffer = buildReportPdfBuffer({
    title: "Hinthar Education - Teaching Hours",
    subtitle: `${teacherNames}  |  ${periodLabel(report)}`,
    badge: "TEACHING HOURS",
    metaPairs: [
      { label: "Teacher(s)", value: teacherNames },
      { label: "Period", value: periodLabel(report) },
      { label: "Class tables", value: String(report.summary.classCount) },
      { label: "Counted sessions", value: String(report.summary.totalSessions) },
      { label: "Total hours", value: `${report.summary.totalHoursLabel} (${report.summary.totalHours})` },
    ],
    sections,
    footerNote: pdfText(`Prepared by ${actorLabel} on ${generated}.`),
  })

  return { filename: `${fileStem(report)}.pdf`, buffer }
}

function writeTableBlock(
  sheet: ExcelJS.Worksheet,
  table: TeachingHoursClassTable,
): number {
  const titleRow = sheet.addRow([table.title])
  sheet.mergeCells(titleRow.number, 1, titleRow.number, 5)
  titleRow.font = { bold: true, size: 12, color: { argb: "FF1B365D" } }
  titleRow.fill = TITLE_FILL
  titleRow.getCell(1).alignment = { vertical: "middle" }
  titleRow.height = 22

  const headerRow = sheet.addRow(["Date", "Time", "Subject", "Status", "Hours"])
  headerRow.eachCell((cell) => {
    cell.fill = HEADER_FILL
    cell.font = HEADER_FONT
    cell.border = THIN_BORDER
    cell.alignment = { vertical: "middle" }
  })

  if (table.rows.length === 0) {
    const empty = sheet.addRow(["No sessions for this class in the period.", "", "", "", ""])
    sheet.mergeCells(empty.number, 1, empty.number, 5)
    empty.font = { italic: true, color: { argb: "FF71717A" } }
  }

  for (const row of table.rows) {
    const line = sheet.addRow([
      row.date,
      row.timeLabel,
      subjectLabel(row),
      statusLabel(row.status),
      row.counted ? row.hours : 0,
    ])
    line.eachCell((cell, col) => {
      cell.border = THIN_BORDER
      if (col === 5) {
        cell.numFmt = "0.00"
        cell.alignment = { horizontal: "right" }
      }
      if (!row.counted) {
        cell.font = { color: { argb: "FF71717A" } }
      }
    })
  }

  const subtotal = sheet.addRow(["Class subtotal", "", "", "", table.hours])
  sheet.mergeCells(subtotal.number, 1, subtotal.number, 4)
  subtotal.font = { bold: true }
  subtotal.getCell(1).alignment = { horizontal: "left" }
  subtotal.getCell(5).numFmt = "0.00"
  subtotal.getCell(5).alignment = { horizontal: "right" }
  subtotal.eachCell((cell) => {
    cell.border = THIN_BORDER
    cell.fill = TITLE_FILL
  })

  sheet.addRow([])
  return sheet.rowCount
}

/**
 * Excel export: a stacked class-table layout on the "Summary" sheet and the
 * flat session list on a separate "Appendix" sheet, never added twice.
 */
export function buildTeachingHoursWorkbook(report: TeachingHoursReport): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = "Hinthar Education"
  workbook.created = new Date()

  const summary = workbook.addWorksheet("Summary", {
    views: [{ state: "frozen", ySplit: 1 }],
  })
  summary.columns = [
    { width: 13 },
    { width: 14 },
    { width: 34 },
    { width: 13 },
    { width: 10 },
  ]

  const banner = summary.addRow(["Teaching Hours by Teacher and Class"])
  summary.mergeCells(banner.number, 1, banner.number, 5)
  banner.font = { bold: true, size: 14, color: { argb: "FFFFFFFF" } }
  banner.fill = HEADER_FILL
  banner.height = 26

  const period = summary.addRow([`Period: ${periodLabel(report)}`])
  summary.mergeCells(period.number, 1, period.number, 5)
  period.font = { size: 10, color: { argb: "FF52525B" } }

  summary.addRow([])

  if (report.teachers.length === 0) {
    const empty = summary.addRow(["No teaching sessions in the selected period."])
    summary.mergeCells(empty.number, 1, empty.number, 5)
    empty.font = { italic: true, color: { argb: "FF71717A" } }
  }

  for (const teacher of report.teachers) {
    const teacherRow = summary.addRow([
      `${teacher.teacherName} (${teacher.teacherCode ?? "-"}) - total ${teacher.hoursLabel}`,
    ])
    summary.mergeCells(teacherRow.number, 1, teacherRow.number, 5)
    teacherRow.font = { bold: true, size: 12, color: { argb: "FF1B365D" } }

    const meta = summary.addRow([
      `${teacher.classCount} class(es) | ${teacher.tableCount} class table(s) | ` +
        `${teacher.sessions} counted session(s)`,
    ])
    summary.mergeCells(meta.number, 1, meta.number, 5)
    meta.font = { size: 10, color: { argb: "FF52525B" } }

    if (teacher.hoursByLevel.length > 0) {
      const levelSummary = summary.addRow([
        `Hours by level: ${teacher.hoursByLevel.map((lvl) => `${lvl.levelTitle} ${lvl.sessions} session(s) - ${lvl.hoursLabel}`).join(" | ")}`,
      ])
      summary.mergeCells(levelSummary.number, 1, levelSummary.number, 5)
      levelSummary.font = { bold: true, size: 10, color: { argb: "FF1B365D" } }
    }

    summary.addRow([])

    for (const table of teacher.classes) {
      writeTableBlock(summary, table)
    }

    const total = summary.addRow(["Teacher total", "", "", "", teacher.hours])
    summary.mergeCells(total.number, 1, total.number, 4)
    total.font = { bold: true, size: 12 }
    total.getCell(5).numFmt = "0.00"
    total.getCell(5).alignment = { horizontal: "right" }
    total.eachCell((cell) => {
      cell.border = THIN_BORDER
      cell.fill = TITLE_FILL
    })

    summary.addRow([])
    summary.addRow([])
  }

  return workbook
}

export async function buildTeachingHoursExcel(
  report: TeachingHoursReport,
): Promise<TeachingHoursExport> {
  const workbook = buildTeachingHoursWorkbook(report)
  const data = await workbook.xlsx.writeBuffer()
  return {
    filename: `${fileStem(report)}.xlsx`,
    buffer: Buffer.from(data as ArrayBuffer),
  }
}
