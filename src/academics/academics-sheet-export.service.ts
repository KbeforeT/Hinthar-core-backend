import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common"
import ExcelJS from "exceljs"
import { buildCsvBuffer } from "../reports/csv.util"
import { AcademicsSheetsService, type YearSheetRow } from "./academics-sheets.service"

const HEADER_FILL: ExcelJS.FillPattern = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FF1B365D" }, // Dark navy blue header like Google Sheet
}

const HEADER_FONT: Partial<ExcelJS.Font> = {
  name: "Calibri",
  size: 11,
  bold: true,
  color: { argb: "FFFFFFFF" }, // White bold text
}

const INACTIVE_FILL: ExcelJS.FillPattern = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFF4F4F5" }, // Soft grey row for Inactive students
}

const FROZEN_FILL: ExcelJS.FillPattern = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFFFFBEB" }, // Soft warm amber tint for Frozen students
}

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFE4E4E7" } },
  left: { style: "thin", color: { argb: "FFE4E4E7" } },
  bottom: { style: "thin", color: { argb: "FFE4E4E7" } },
  right: { style: "thin", color: { argb: "FFE4E4E7" } },
}

function sanitizeSheetName(raw: string, usedNames: Set<string>): string {
  const cleaned = raw.replace(/[*?:\\/[\]]/g, " ").trim().slice(0, 31) || "Sheet"
  let candidate = cleaned
  let suffix = 2
  while (usedNames.has(candidate.toLowerCase())) {
    const base = cleaned.slice(0, Math.max(1, 31 - ` (${suffix})`.length))
    candidate = `${base} (${suffix})`
    suffix++
  }
  usedNames.add(candidate.toLowerCase())
  return candidate
}

function sanitizeFilenamePart(raw: string): string {
  return raw
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60) || "Academic_Year"
}

function styleHeaderRow(sheet: ExcelJS.Worksheet, columnCount: number) {
  const headerRow = sheet.getRow(1)
  headerRow.height = 24
  for (let col = 1; col <= columnCount; col++) {
    const cell = headerRow.getCell(col)
    cell.fill = HEADER_FILL
    cell.font = HEADER_FONT
    cell.alignment = { vertical: "middle", horizontal: col === 1 ? "center" : "left" }
    cell.border = THIN_BORDER
  }
  sheet.views = [{ state: "frozen", ySplit: 1 }]
}

function styleStudentDataRow(
  row: ExcelJS.Row,
  columnCount: number,
  status: YearSheetRow["status"],
) {
  row.height = 20
  for (let col = 1; col <= columnCount; col++) {
    const cell = row.getCell(col)
    cell.border = THIN_BORDER
    cell.alignment = {
      vertical: "middle",
      horizontal: col === 1 ? "center" : "left",
      wrapText: col === 4 || col === 5,
    }
    if (status === "INACTIVE") {
      cell.fill = INACTIVE_FILL
      cell.font = { name: "Calibri", size: 10.5, color: { argb: "FF71717A" }, italic: true }
    } else if (status === "FROZEN") {
      cell.fill = FROZEN_FILL
      cell.font = { name: "Calibri", size: 10.5, color: { argb: "FF92400E" } }
    } else {
      cell.font = { name: "Calibri", size: 10.5, color: { argb: "FF18181B" } }
    }
  }
}

function formatStatusLabel(status: YearSheetRow["status"]): string {
  if (status === "INACTIVE") return "Inactive"
  if (status === "FROZEN") return "Frozen"
  return "Active"
}

@Injectable()
export class AcademicsSheetExportService {
  constructor(private readonly sheetsService: AcademicsSheetsService) {}

  async exportYearWorkbook(academicYearId: string): Promise<{
    buffer: Buffer
    fileName: string
  }> {
    const data = await this.sheetsService.getYearSheet(academicYearId)
    const workbook = new ExcelJS.Workbook()
    workbook.creator = "Hinthar Education Dashboard"
    workbook.created = new Date()

    const usedTabNames = new Set<string>()

    // 1. "Students" tab (Master list matching Google Sheet structure + Code & Status)
    const studentsSheet = workbook.addWorksheet(sanitizeSheetName("Students", usedTabNames))
    studentsSheet.columns = [
      { header: "No", key: "no", width: 7 },
      { header: "Code", key: "code", width: 13 },
      { header: "Class", key: "classTitle", width: 13 },
      { header: "Student Name", key: "studentName", width: 28 },
      { header: "Subjects", key: "subjects", width: 46 },
      { header: "Address", key: "address", width: 28 },
      { header: "Remark", key: "remark", width: 26 },
      { header: "Status", key: "status", width: 13 },
    ]
    styleHeaderRow(studentsSheet, 8)
    studentsSheet.autoFilter = { from: "A1", to: "H1" }

    data.rows.forEach((r, idx) => {
      const excelRow = studentsSheet.addRow({
        no: idx + 1,
        code: r.studentCode,
        classTitle: r.classTitle,
        studentName: r.studentName,
        subjects: r.subjects.map((s) => s.title).join(", "),
        address: r.address || "",
        remark: r.remark || "",
        status: formatStatusLabel(r.status),
      })
      styleStudentDataRow(excelRow, 8, r.status)
    })

    // 2. One tab per class (e.g. L1, L2A, L2B, L3, L4, L Online)
    for (const cls of data.classes) {
      const tabName = sanitizeSheetName(cls.title, usedTabNames)
      const classSheet = workbook.addWorksheet(tabName)
      classSheet.columns = [
        { header: "No", key: "no", width: 7 },
        { header: "Code", key: "code", width: 13 },
        { header: "Student Name", key: "studentName", width: 28 },
        { header: "Subjects", key: "subjects", width: 46 },
        { header: "Address", key: "address", width: 28 },
        { header: "Remark", key: "remark", width: 26 },
        { header: "Status", key: "status", width: 13 },
      ]
      styleHeaderRow(classSheet, 7)
      classSheet.autoFilter = { from: "A1", to: "G1" }

      const classRows = data.rows.filter(
        (r) => (r.classId || `unassigned:${r.classTitle}`) === cls.id,
      )
      classRows.forEach((r, idx) => {
        const excelRow = classSheet.addRow({
          no: r.seatNo ?? idx + 1,
          code: r.studentCode,
          studentName: r.studentName,
          subjects: r.subjects.map((s) => s.title).join(", "),
          address: r.address || "",
          remark: r.remark || "",
          status: formatStatusLabel(r.status),
        })
        styleStudentDataRow(excelRow, 7, r.status)
      })
    }

    // 3. "Subjects" tab (Lookup list of the 37 subjects)
    const subjectsSheet = workbook.addWorksheet(sanitizeSheetName("Subjects", usedTabNames))
    subjectsSheet.columns = [
      { header: "No", key: "no", width: 7 },
      { header: "Subject Code", key: "courseCode", width: 18 },
      { header: "Subject Name", key: "title", width: 34 },
      { header: "Level", key: "levelTitle", width: 24 },
    ]
    styleHeaderRow(subjectsSheet, 4)
    data.subjectsCatalog.forEach((subj, idx) => {
      const row = subjectsSheet.addRow({
        no: idx + 1,
        courseCode: subj.courseCode,
        title: subj.title,
        levelTitle: subj.levelTitle || "",
      })
      row.height = 19
      for (let col = 1; col <= 4; col++) {
        row.getCell(col).border = THIN_BORDER
      }
    })

    // 4. "Class" tab (Lookup list of classes in this batch)
    const classesLookupSheet = workbook.addWorksheet(sanitizeSheetName("Class", usedTabNames))
    classesLookupSheet.columns = [
      { header: "No", key: "no", width: 7 },
      { header: "Class Code", key: "classCode", width: 16 },
      { header: "Class Name", key: "title", width: 20 },
      { header: "Mode", key: "deliveryMode", width: 14 },
      { header: "Active", key: "active", width: 10 },
      { header: "Frozen", key: "frozen", width: 10 },
      { header: "Inactive", key: "inactive", width: 10 },
      { header: "Total", key: "total", width: 10 },
    ]
    styleHeaderRow(classesLookupSheet, 8)
    data.classes.forEach((c, idx) => {
      const row = classesLookupSheet.addRow({
        no: idx + 1,
        classCode: c.classCode,
        title: c.title,
        deliveryMode: c.deliveryMode,
        active: c.active,
        frozen: c.frozen,
        inactive: c.inactive,
        total: c.total,
      })
      row.height = 19
      for (let col = 1; col <= 8; col++) {
        row.getCell(col).border = THIN_BORDER
      }
    })

    // 5. "Dashboard" tab (Counts & summary)
    const dashSheet = workbook.addWorksheet(sanitizeSheetName("Dashboard", usedTabNames))
    dashSheet.columns = [
      { header: "Metric / Class", key: "metric", width: 28 },
      { header: "Active", key: "active", width: 12 },
      { header: "Frozen", key: "frozen", width: 12 },
      { header: "Inactive", key: "inactive", width: 12 },
      { header: "Total", key: "total", width: 12 },
      { header: "Batch Status", key: "notes", width: 28 },
    ]
    styleHeaderRow(dashSheet, 6)

    const totalSummaryRow = dashSheet.addRow({
      metric: `TOTAL (${data.academicYear.label})`,
      active: data.dashboard.activeStudents,
      frozen: data.dashboard.frozenStudents,
      inactive: data.dashboard.inactiveStudents,
      total: data.dashboard.totalStudents,
      notes: data.academicYear.isClosed ? "CLOSED (READ-ONLY ARCHIVE)" : "OPEN",
    })
    totalSummaryRow.font = { name: "Calibri", size: 11, bold: true }
    for (let col = 1; col <= 6; col++) totalSummaryRow.getCell(col).border = THIN_BORDER

    for (const cls of data.dashboard.byClass) {
      const r = dashSheet.addRow({
        metric: cls.title,
        active: cls.active,
        frozen: cls.frozen,
        inactive: cls.inactive,
        total: cls.total,
        notes: cls.deliveryMode,
      })
      for (let col = 1; col <= 6; col++) r.getCell(col).border = THIN_BORDER
    }

    const rawBytes = await workbook.xlsx.writeBuffer()
    const buffer = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes)
    const statusSuffix = data.academicYear.isClosed ? "_CLOSED" : ""
    const fileName = `Student_Database_${sanitizeFilenamePart(data.academicYear.label)}${statusSuffix}.xlsx`

    return { buffer, fileName }
  }

  async exportSingleClass(
    academicYearId: string,
    classId: string,
    format: "xlsx" | "csv" = "xlsx",
  ): Promise<{
    buffer: Buffer
    fileName: string
    contentType: string
  }> {
    if (format !== "xlsx" && format !== "csv") {
      throw new BadRequestException("format must be xlsx or csv.")
    }

    const data = await this.sheetsService.getYearSheet(academicYearId)
    const targetClass = data.classes.find(
      (c) => c.id === classId || c.title.toLowerCase() === classId.toLowerCase(),
    )
    if (!targetClass) {
      throw new NotFoundException("Class not found in this academic year.")
    }

    const classRows = data.rows.filter(
      (r) => (r.classId || `unassigned:${r.classTitle}`) === targetClass.id,
    )

    const baseName = `${sanitizeFilenamePart(data.academicYear.label)}_${sanitizeFilenamePart(targetClass.title)}`

    if (format === "csv") {
      const headers = ["No", "Code", "Class", "Student Name", "Subjects", "Address", "Remark", "Status"]
      const csvRows = classRows.map((r, idx) => [
        String(r.seatNo ?? idx + 1),
        r.studentCode,
        r.classTitle,
        r.studentName,
        r.subjects.map((s) => s.title).join(", "),
        r.address || "",
        r.remark || "",
        formatStatusLabel(r.status),
      ])
      return {
        buffer: buildCsvBuffer(headers, csvRows),
        fileName: `${baseName}.csv`,
        contentType: "text/csv; charset=utf-8",
      }
    }

    const workbook = new ExcelJS.Workbook()
    workbook.creator = "Hinthar Education Dashboard"
    workbook.created = new Date()
    const used = new Set<string>()
    const sheet = workbook.addWorksheet(sanitizeSheetName(targetClass.title, used))
    sheet.columns = [
      { header: "No", key: "no", width: 7 },
      { header: "Code", key: "code", width: 13 },
      { header: "Class", key: "classTitle", width: 13 },
      { header: "Student Name", key: "studentName", width: 28 },
      { header: "Subjects", key: "subjects", width: 46 },
      { header: "Address", key: "address", width: 28 },
      { header: "Remark", key: "remark", width: 26 },
      { header: "Status", key: "status", width: 13 },
    ]
    styleHeaderRow(sheet, 8)
    sheet.autoFilter = { from: "A1", to: "H1" }

    classRows.forEach((r, idx) => {
      const excelRow = sheet.addRow({
        no: r.seatNo ?? idx + 1,
        code: r.studentCode,
        classTitle: r.classTitle,
        studentName: r.studentName,
        subjects: r.subjects.map((s) => s.title).join(", "),
        address: r.address || "",
        remark: r.remark || "",
        status: formatStatusLabel(r.status),
      })
      styleStudentDataRow(excelRow, 8, r.status)
    })

    const rawBytes = await workbook.xlsx.writeBuffer()
    const buffer = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes)
    return {
      buffer,
      fileName: `${baseName}.xlsx`,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }
  }
}
