import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common"
import crypto from "crypto"
import ExcelJS from "exceljs"
import { AuditService } from "../audit/audit.service"
import { assertAcademicYearOpen } from "../common/utils/academic-year-lock.util"
import { PrismaService } from "../prisma/prisma.service"
import { parseCsvRows } from "./academics-sheet-import.service"

export interface BulkImportActor {
  actorId?: number | null
  actorEmail?: string | null
  actorRole?: string | null
  campusId?: string | null
  ip?: string | null
}

export interface BulkImportInput {
  fileName?: string
  fileBase64?: string
  filename?: string
  contentBase64?: string
  dryRun?: boolean
}

export interface TeacherImportPreviewRow {
  rowNumber: number
  action: "CREATE" | "UPDATE" | "ERROR"
  matchedTeacherId: string | null
  teacherCode: string
  fullName: string
  email: string
  phone: string
  specialty: string
  hourlyRate: number | null
  status: string
  errors: string[]
}

export interface TimetableImportPreviewRow {
  sourceTab: string
  rowNumber: number
  action: "CREATE" | "SKIP_DUPLICATE" | "ERROR"
  classId: string | null
  className: string
  courseId: string | null
  courseTitle: string
  teacherId: string | null
  teacherName: string
  dayOfWeek: number | null
  startTime: string
  endTime: string
  room: string
  errors: string[]
}

function norm(val: string): string {
  return val.replace(/\s+/g, " ").trim()
}

function normKey(val: string): string {
  return norm(val).toLowerCase()
}

function cellText(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return ""
  if (typeof val === "string") return val.trim()
  if (typeof val === "number" || typeof val === "boolean") return String(val)
  if (val instanceof Date) return val.toISOString().slice(0, 10)
  if (typeof val === "object") {
    if ("richText" in val && Array.isArray(val.richText)) {
      return val.richText.map((rt) => rt.text || "").join("").trim()
    }
    if ("result" in val && val.result !== undefined && val.result !== null) {
      return String(val.result).trim()
    }
    if ("text" in val && typeof val.text === "string") return val.text.trim()
  }
  return ""
}

const DAY_MAP: Record<string, number> = {
  "1": 1, mon: 1, monday: 1,
  "2": 2, tue: 2, tues: 2, tuesday: 2,
  "3": 3, wed: 3, wednesday: 3,
  "4": 4, thu: 4, thur: 4, thurs: 4, thursday: 4,
  "5": 5, fri: 5, friday: 5,
  "6": 6, sat: 6, saturday: 6,
  "7": 7, sun: 7, sunday: 7,
}

function parseDayOfWeek(raw: string): number | null {
  return DAY_MAP[normKey(raw)] ?? null
}

function normalizeTimeHHMM(raw: string): string | null {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/)
  if (!m) return null
  const hh = Number(m[1])
  const mm = Number(m[2])
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`
}

async function readWorkbookTabs(
  filename: string,
  contentBase64: string,
): Promise<Array<{ name: string; rows: string[][] }>> {
  const cleanB64 = contentBase64.includes(",") ? contentBase64.split(",").pop() || "" : contentBase64
  const buffer = Buffer.from(cleanB64, "base64")
  if (!buffer.length) throw new BadRequestException("Uploaded file is empty.")

  const lower = filename.toLowerCase()
  if (lower.endsWith(".csv")) {
    return [{ name: "CSV", rows: parseCsvRows(buffer.toString("utf8")) }]
  }
  if (!lower.endsWith(".xlsx")) {
    throw new BadRequestException("Only .xlsx and .csv files are supported.")
  }

  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer as unknown as ArrayBuffer)
  const tabs: Array<{ name: string; rows: string[][] }> = []
  wb.eachSheet((ws) => {
    const rows: string[][] = []
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals = (row.values as ExcelJS.CellValue[]).slice(1).map(cellText)
      if (vals.some((v) => v !== "")) rows.push(vals)
    })
    if (rows.length > 0) tabs.push({ name: ws.name, rows })
  })
  return tabs
}

function findHeaderRow(rows: string[][], requiredAny: string[]): { idx: number; cols: Record<string, number> } | null {
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const cols: Record<string, number> = {}
    rows[i].forEach((cell, cIdx) => {
      const k = normKey(cell)
      if (k) cols[k] = cIdx
    })
    if (requiredAny.some((req) => Object.keys(cols).some((k) => k.includes(req)))) {
      return { idx: i, cols }
    }
  }
  return null
}

function pickCol(row: string[], cols: Record<string, number>, aliases: string[]): string {
  for (const alias of aliases) {
    for (const [k, idx] of Object.entries(cols)) {
      if (k === alias || k.includes(alias)) {
        const val = row[idx]
        if (val !== undefined) return norm(val)
      }
    }
  }
  return ""
}

@Injectable()
export class AcademicsBulkImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async importTeachers(dto: BulkImportInput, actor: BulkImportActor) {
    const filename = dto.filename || dto.fileName || "import.xlsx"
    const contentBase64 = dto.contentBase64 || dto.fileBase64 || ""
    const tabs = await readWorkbookTabs(filename, contentBase64)
    const dryRun = dto.dryRun !== false

    const existingTeachers = await this.prisma.teacher.findMany({
      where: { deletedAt: null },
      select: { id: true, teacherCode: true, fullName: true, email: true },
    })

    const byCode = new Map(existingTeachers.map((t) => [normKey(t.teacherCode), t]))
    const byEmail = new Map(
      existingTeachers.filter((t) => t.email).map((t) => [normKey(t.email!), t]),
    )
    const byName = new Map(existingTeachers.map((t) => [normKey(t.fullName), t]))

    const previewRows: TeacherImportPreviewRow[] = []
    let nextAutoSeq = existingTeachers.length + 1

    for (const tab of tabs) {
      const hdr = findHeaderRow(tab.rows, ["name", "teacher"])
      if (!hdr) continue

      for (let r = hdr.idx + 1; r < tab.rows.length; r++) {
        const row = tab.rows[r]
        const fullName = pickCol(row, hdr.cols, ["full name", "teacher name", "name"])
        const email = pickCol(row, hdr.cols, ["email"]).toLowerCase()
        const phone = pickCol(row, hdr.cols, ["phone", "mobile", "contact"])
        const specialty = pickCol(row, hdr.cols, ["specialty", "subject", "subjects", "department"])
        const rateRaw = pickCol(row, hdr.cols, ["hourly rate", "rate"])
        const statusRaw = pickCol(row, hdr.cols, ["status"]).toUpperCase()
        let teacherCode = pickCol(row, hdr.cols, ["teacher code", "code"])

        if (!fullName && !email && !teacherCode) continue

        const errors: string[] = []
        if (!fullName) errors.push("Teacher name is required.")

        const hourlyRate = rateRaw ? Number(rateRaw.replace(/,/g, "")) : null
        if (rateRaw && (!Number.isFinite(hourlyRate) || (hourlyRate ?? 0) < 0)) {
          errors.push(`Invalid hourly rate: "${rateRaw}".`)
        }

        const matched =
          (teacherCode && byCode.get(normKey(teacherCode))) ||
          (email && byEmail.get(normKey(email))) ||
          (fullName && byName.get(normKey(fullName))) ||
          null

        if (!teacherCode) {
          teacherCode = matched?.teacherCode || `TCH-${String(nextAutoSeq++).padStart(4, "0")}`
        }

        const status = statusRaw === "INACTIVE" || statusRaw === "ARCHIVED" ? statusRaw : "ACTIVE"
        const action: TeacherImportPreviewRow["action"] = errors.length
          ? "ERROR"
          : matched
            ? "UPDATE"
            : "CREATE"

        previewRows.push({
          rowNumber: r + 1,
          action,
          matchedTeacherId: matched?.id ?? null,
          teacherCode,
          fullName,
          email,
          phone,
          specialty,
          hourlyRate,
          status,
          errors,
        })
      }
    }

    const counts = {
      total: previewRows.length,
      create: previewRows.filter((r) => r.action === "CREATE").length,
      update: previewRows.filter((r) => r.action === "UPDATE").length,
      error: previewRows.filter((r) => r.action === "ERROR").length,
    }

    if (dryRun || counts.error > 0) {
      return { dryRun: true, counts, rows: previewRows }
    }

    await this.prisma.$transaction(async (tx) => {
      for (const row of previewRows) {
        if (row.action === "UPDATE" && row.matchedTeacherId) {
          await tx.teacher.update({
            where: { id: row.matchedTeacherId },
            data: {
              fullName: row.fullName,
              name: row.fullName,
              ...(row.email ? { email: row.email } : {}),
              ...(row.phone ? { phone: row.phone } : {}),
              ...(row.specialty ? { specialty: row.specialty } : {}),
              ...(row.hourlyRate !== null ? { hourlyRate: Math.round(row.hourlyRate) } : {}),
              status: row.status,
            },
          })
        } else if (row.action === "CREATE") {
          await tx.teacher.create({
            data: {
              teacherCode: row.teacherCode,
              fullName: row.fullName,
              name: row.fullName,
              email: row.email || null,
              phone: row.phone || null,
              specialty: row.specialty || null,
              hourlyRate: row.hourlyRate !== null ? Math.round(row.hourlyRate) : null,
              status: row.status,
              campusId: actor.campusId ?? null,
            },
          })
        }
      }
    })

    await this.audit.record({
      actorId: actor.actorId ?? null,
      actorEmail: actor.actorEmail ?? null,
      actorRole: actor.actorRole ?? null,
      campusId: actor.campusId ?? null,
      method: "POST",
      path: "/api/v1/academics/import/teachers",
      action: "IMPORT_TEACHERS_SHEET",
      entity: "Teacher",
      ip: actor.ip ?? null,
      payloadJson: JSON.stringify({ filename, ...counts }),
    })

    return { dryRun: false, counts, rows: previewRows }
  }

  async importTimetable(academicYearId: string, dto: BulkImportInput, actor: BulkImportActor) {
    await assertAcademicYearOpen(this.prisma, academicYearId)
    const year = await this.prisma.academicYear.findUnique({ where: { id: academicYearId } })
    if (!year) throw new NotFoundException("Academic year not found.")

    const filename = dto.filename || dto.fileName || "timetable.xlsx"
    const contentBase64 = dto.contentBase64 || dto.fileBase64 || ""
    const tabs = await readWorkbookTabs(filename, contentBase64)
    const dryRun = dto.dryRun !== false

    const [classes, courses, teachers, existingSchedules] = await Promise.all([
      this.prisma.classGroup.findMany({
        where: { deletedAt: null, academicYearId },
        select: { id: true, classCode: true, title: true },
      }),
      this.prisma.course.findMany({
        where: { deletedAt: null },
        select: { id: true, courseCode: true, title: true },
      }),
      this.prisma.teacher.findMany({
        where: { deletedAt: null },
        select: { id: true, teacherCode: true, fullName: true, email: true },
      }),
      this.prisma.classSchedule.findMany({
        where: { deletedAt: null, isActive: true, classGroup: { academicYearId } },
        select: { classId: true, courseId: true, dayOfWeek: true, startTime: true, endTime: true },
      }),
    ])

    const classMap = new Map<string, { id: string; title: string }>()
    for (const c of classes) {
      classMap.set(normKey(c.classCode), c)
      classMap.set(normKey(c.title), c)
    }

    const courseMap = new Map<string, { id: string; title: string }>()
    for (const c of courses) {
      courseMap.set(normKey(c.courseCode), c)
      courseMap.set(normKey(c.title), c)
    }

    const teacherMap = new Map<string, { id: string; fullName: string }>()
    for (const t of teachers) {
      teacherMap.set(normKey(t.teacherCode), t)
      teacherMap.set(normKey(t.fullName), t)
      if (t.email) teacherMap.set(normKey(t.email), t)
    }

    const existingKeys = new Set(
      existingSchedules.map(
        (s) => `${s.classId}|${s.courseId ?? ""}|${s.dayOfWeek}|${s.startTime}|${s.endTime}`,
      ),
    )

    const previewRows: TimetableImportPreviewRow[] = []

    for (const tab of tabs) {
      const hdr = findHeaderRow(tab.rows, ["day", "subject", "course", "start"])
      if (!hdr) continue

      for (let r = hdr.idx + 1; r < tab.rows.length; r++) {
        const row = tab.rows[r]
        const classRaw = pickCol(row, hdr.cols, ["class name", "class code", "class"]) || (tab.name !== "CSV" ? tab.name : "")
        const subjectRaw = pickCol(row, hdr.cols, ["subject", "course"])
        const teacherRaw = pickCol(row, hdr.cols, ["teacher", "instructor"])
        const dayRaw = pickCol(row, hdr.cols, ["day of week", "day"])
        const startRaw = pickCol(row, hdr.cols, ["start time", "start"])
        const endRaw = pickCol(row, hdr.cols, ["end time", "end"])
        const room = pickCol(row, hdr.cols, ["room"]) || "TBD"

        if (!subjectRaw && !dayRaw && !startRaw) continue

        const errors: string[] = []
        const cls = classRaw ? classMap.get(normKey(classRaw)) ?? null : null
        if (!cls) errors.push(`Class "${classRaw}" not found in ${year.label}.`)

        const course = subjectRaw ? courseMap.get(normKey(subjectRaw)) ?? null : null
        if (!course) errors.push(`Subject/Course "${subjectRaw}" not found.`)

        const teacher = teacherRaw ? teacherMap.get(normKey(teacherRaw)) ?? null : null
        if (teacherRaw && !teacher) errors.push(`Teacher "${teacherRaw}" not found.`)

        const dayOfWeek = parseDayOfWeek(dayRaw)
        if (!dayOfWeek) errors.push(`Invalid day "${dayRaw}" (use Mon–Sun or 1–7).`)

        const startTime = normalizeTimeHHMM(startRaw)
        const endTime = normalizeTimeHHMM(endRaw)
        if (!startTime) errors.push(`Invalid start time "${startRaw}" (use HH:MM).`)
        if (!endTime) errors.push(`Invalid end time "${endRaw}" (use HH:MM).`)

        let action: TimetableImportPreviewRow["action"] = errors.length ? "ERROR" : "CREATE"
        if (!errors.length && cls && course && dayOfWeek && startTime && endTime) {
          const dupKey = `${cls.id}|${course.id}|${dayOfWeek}|${startTime}|${endTime}`
          if (existingKeys.has(dupKey)) {
            action = "SKIP_DUPLICATE"
          } else {
            existingKeys.add(dupKey)
          }
        }

        previewRows.push({
          sourceTab: tab.name,
          rowNumber: r + 1,
          action,
          classId: cls?.id ?? null,
          className: cls?.title ?? classRaw,
          courseId: course?.id ?? null,
          courseTitle: course?.title ?? subjectRaw,
          teacherId: teacher?.id ?? null,
          teacherName: teacher?.fullName ?? teacherRaw,
          dayOfWeek,
          startTime: startTime ?? startRaw,
          endTime: endTime ?? endRaw,
          room,
          errors,
        })
      }
    }

    const counts = {
      total: previewRows.length,
      create: previewRows.filter((r) => r.action === "CREATE").length,
      skipDuplicate: previewRows.filter((r) => r.action === "SKIP_DUPLICATE").length,
      error: previewRows.filter((r) => r.action === "ERROR").length,
    }

    if (dryRun || counts.error > 0) {
      return { dryRun: true, counts, rows: previewRows }
    }

    await this.prisma.$transaction(async (tx) => {
      for (const row of previewRows) {
        if (row.action !== "CREATE" || !row.classId || !row.courseId || !row.dayOfWeek) continue
        await tx.classSchedule.create({
          data: {
            classId: row.classId,
            courseId: row.courseId,
            teacherId: row.teacherId,
            dayOfWeek: row.dayOfWeek,
            startTime: row.startTime,
            endTime: row.endTime,
            room: row.room,
            subject: row.courseTitle,
            isActive: true,
            status: "ACTIVE",
          },
        })
      }
    })

    await this.audit.record({
      actorId: actor.actorId ?? null,
      actorEmail: actor.actorEmail ?? null,
      actorRole: actor.actorRole ?? null,
      campusId: actor.campusId ?? null,
      method: "POST",
      path: `/api/v1/academics/years/${academicYearId}/import-timetable`,
      action: "IMPORT_TIMETABLE_SHEET",
      entity: "ClassSchedule",
      entityId: academicYearId,
      ip: actor.ip ?? null,
      payloadJson: JSON.stringify({ filename, ...counts }),
    })

    return { dryRun: false, counts, rows: previewRows }
  }

  async importAcademicYears(dto: BulkImportInput, actor: BulkImportActor) {
    const filename = dto.filename || dto.fileName || "academic_years.csv"
    const contentBase64 = dto.contentBase64 || dto.fileBase64 || ""
    const tabs = await readWorkbookTabs(filename, contentBase64)
    const dryRun = dto.dryRun !== false

    const existing = await this.prisma.academicYear.findMany({ select: { id: true, label: true } })
    const byLabel = new Map(existing.map((y) => [normKey(y.label), y]))

    const previewRows: Array<{
      rowNumber: number
      action: "CREATE" | "SKIP_DUPLICATE" | "ERROR"
      label: string
      startDate: string
      endDate: string
      isCurrent: boolean
      isClosed: boolean
      errors: string[]
    }> = []

    for (const tab of tabs) {
      const hdr = findHeaderRow(tab.rows, ["label", "start"])
      if (!hdr) continue
      for (let r = hdr.idx + 1; r < tab.rows.length; r++) {
        const row = tab.rows[r]
        const label = pickCol(row, hdr.cols, ["label", "year", "name"])
        const startDate = pickCol(row, hdr.cols, ["start date", "start"])
        const endDate = pickCol(row, hdr.cols, ["end date", "end"])
        const isCurrent = pickCol(row, hdr.cols, ["is current", "current"]).toLowerCase() === "true"
        const isClosed = pickCol(row, hdr.cols, ["is closed", "closed"]).toLowerCase() === "true"
        if (!label && !startDate && !endDate) continue

        const errors: string[] = []
        if (!label) errors.push("Label is required.")
        if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) errors.push(`Invalid startDate "${startDate}" (YYYY-MM-DD).`)
        if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) errors.push(`Invalid endDate "${endDate}" (YYYY-MM-DD).`)

        const action = errors.length
          ? "ERROR"
          : byLabel.has(normKey(label))
            ? "SKIP_DUPLICATE"
            : "CREATE"

        previewRows.push({ rowNumber: r + 1, action, label, startDate, endDate, isCurrent, isClosed, errors })
      }
    }

    const counts = {
      total: previewRows.length,
      create: previewRows.filter((r) => r.action === "CREATE").length,
      skipDuplicate: previewRows.filter((r) => r.action === "SKIP_DUPLICATE").length,
      error: previewRows.filter((r) => r.action === "ERROR").length,
    }
    if (dryRun || counts.error > 0) return { dryRun: true, counts, rows: previewRows }

    await this.prisma.$transaction(async (tx) => {
      for (const row of previewRows) {
        if (row.action !== "CREATE") continue
        if (row.isCurrent) {
          await tx.academicYear.updateMany({ where: { isCurrent: true }, data: { isCurrent: false } })
        }
        await tx.academicYear.create({
          data: {
            label: row.label,
            startDate: row.startDate,
            endDate: row.endDate,
            isCurrent: row.isCurrent,
            isClosed: row.isClosed,
          },
        })
      }
    })

    await this.audit.record({
      actorId: actor.actorId ?? null,
      actorEmail: actor.actorEmail ?? null,
      actorRole: actor.actorRole ?? null,
      campusId: actor.campusId ?? null,
      method: "POST",
      path: "/api/v1/academics/import/years",
      action: "IMPORT_ACADEMIC_YEARS",
      entity: "AcademicYear",
      ip: actor.ip ?? null,
      payloadJson: JSON.stringify({ filename, ...counts }),
    })

    return { dryRun: false, counts, rows: previewRows }
  }

  async importClasses(dto: BulkImportInput, actor: BulkImportActor) {
    const filename = dto.filename || dto.fileName || "classes.csv"
    const contentBase64 = dto.contentBase64 || dto.fileBase64 || ""
    const tabs = await readWorkbookTabs(filename, contentBase64)
    const dryRun = dto.dryRun !== false

    const [existingClasses, levels, years] = await Promise.all([
      this.prisma.classGroup.findMany({ where: { deletedAt: null }, select: { id: true, classCode: true, title: true } }),
      this.prisma.academicLevel.findMany({ select: { id: true, levelCode: true, title: true } }),
      this.prisma.academicYear.findMany({ select: { id: true, label: true, isCurrent: true } }),
    ])

    const byCode = new Map(existingClasses.map((c) => [normKey(c.classCode), c]))
    const byTitle = new Map(existingClasses.map((c) => [normKey(c.title), c]))
    const levelMap = new Map<string, string>()
    for (const l of levels) {
      levelMap.set(normKey(l.title), l.id)
      levelMap.set(normKey(l.levelCode), l.id)
    }
    const yearMap = new Map(years.map((y) => [normKey(y.label), y.id]))
    const defaultYearId = years.find((y) => y.isCurrent)?.id ?? null

    const previewRows: Array<{
      rowNumber: number
      action: "CREATE" | "SKIP_DUPLICATE" | "ERROR"
      classCode: string
      title: string
      levelTitle: string
      yearLabel: string
      errors: string[]
    }> = []

    for (const tab of tabs) {
      const hdr = findHeaderRow(tab.rows, ["title", "class"])
      if (!hdr) continue
      for (let r = hdr.idx + 1; r < tab.rows.length; r++) {
        const row = tab.rows[r]
        const title = pickCol(row, hdr.cols, ["title", "class name", "class"])
        const classCode = pickCol(row, hdr.cols, ["class code", "code"]) || title.toUpperCase().replace(/\s+/g, "-")
        const levelTitle = pickCol(row, hdr.cols, ["level"])
        const yearLabel = pickCol(row, hdr.cols, ["academic year", "year"])
        if (!title && !classCode) continue

        const errors: string[] = []
        if (!title) errors.push("Class Title is required.")
        const action = errors.length
          ? "ERROR"
          : byCode.has(normKey(classCode)) || byTitle.has(normKey(title))
            ? "SKIP_DUPLICATE"
            : "CREATE"

        previewRows.push({ rowNumber: r + 1, action, classCode, title, levelTitle, yearLabel, errors })
      }
    }

    const counts = {
      total: previewRows.length,
      create: previewRows.filter((r) => r.action === "CREATE").length,
      skipDuplicate: previewRows.filter((r) => r.action === "SKIP_DUPLICATE").length,
      error: previewRows.filter((r) => r.action === "ERROR").length,
    }
    if (dryRun || counts.error > 0) return { dryRun: true, counts, rows: previewRows }

    await this.prisma.$transaction(async (tx) => {
      for (const row of previewRows) {
        if (row.action !== "CREATE") continue
        let levelId = row.levelTitle ? levelMap.get(normKey(row.levelTitle)) ?? null : null
        if (row.levelTitle && !levelId) {
          const code = row.levelTitle.toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 24)
          const createdLv = await tx.academicLevel.create({
            data: { levelCode: code, title: row.levelTitle },
          })
          levelId = createdLv.id
          levelMap.set(normKey(row.levelTitle), levelId)
        }
        const academicYearId = row.yearLabel ? yearMap.get(normKey(row.yearLabel)) ?? defaultYearId : defaultYearId
        await tx.classGroup.create({
          data: {
            classCode: row.classCode,
            title: row.title,
            levelId,
            academicYearId,
            campusId: actor.campusId ?? null,
          },
        })
      }
    })

    await this.audit.record({
      actorId: actor.actorId ?? null,
      actorEmail: actor.actorEmail ?? null,
      actorRole: actor.actorRole ?? null,
      campusId: actor.campusId ?? null,
      method: "POST",
      path: "/api/v1/academics/import/classes",
      action: "IMPORT_CLASSES",
      entity: "ClassGroup",
      ip: actor.ip ?? null,
      payloadJson: JSON.stringify({ filename, ...counts }),
    })

    return { dryRun: false, counts, rows: previewRows }
  }

  async importCourses(dto: BulkImportInput, actor: BulkImportActor) {
    const filename = dto.filename || dto.fileName || "courses.csv"
    const contentBase64 = dto.contentBase64 || dto.fileBase64 || ""
    const tabs = await readWorkbookTabs(filename, contentBase64)
    const dryRun = dto.dryRun !== false

    const [existingCourses, levels] = await Promise.all([
      this.prisma.course.findMany({ where: { deletedAt: null }, select: { id: true, courseCode: true, title: true } }),
      this.prisma.academicLevel.findMany({ select: { id: true, levelCode: true, title: true } }),
    ])

    const byCode = new Map(existingCourses.map((c) => [normKey(c.courseCode), c]))
    const byTitle = new Map(existingCourses.map((c) => [normKey(c.title), c]))
    const levelMap = new Map<string, string>()
    for (const l of levels) {
      levelMap.set(normKey(l.title), l.id)
      levelMap.set(normKey(l.levelCode), l.id)
    }

    const previewRows: Array<{
      rowNumber: number
      action: "CREATE" | "SKIP_DUPLICATE" | "ERROR"
      courseCode: string
      title: string
      levelTitle: string
      errors: string[]
    }> = []

    for (const tab of tabs) {
      const hdr = findHeaderRow(tab.rows, ["title", "course", "subject"])
      if (!hdr) continue
      for (let r = hdr.idx + 1; r < tab.rows.length; r++) {
        const row = tab.rows[r]
        const title = pickCol(row, hdr.cols, ["title", "course", "subject"])
        const courseCode = pickCol(row, hdr.cols, ["course code", "code"]) || title.toUpperCase().replace(/\s+/g, "-").slice(0, 24)
        const levelTitle = pickCol(row, hdr.cols, ["level"])
        if (!title && !courseCode) continue

        const errors: string[] = []
        if (!title) errors.push("Course Title is required.")
        const action = errors.length
          ? "ERROR"
          : byCode.has(normKey(courseCode)) || byTitle.has(normKey(title))
            ? "SKIP_DUPLICATE"
            : "CREATE"

        previewRows.push({ rowNumber: r + 1, action, courseCode, title, levelTitle, errors })
      }
    }

    const counts = {
      total: previewRows.length,
      create: previewRows.filter((r) => r.action === "CREATE").length,
      skipDuplicate: previewRows.filter((r) => r.action === "SKIP_DUPLICATE").length,
      error: previewRows.filter((r) => r.action === "ERROR").length,
    }
    if (dryRun || counts.error > 0) return { dryRun: true, counts, rows: previewRows }

    await this.prisma.$transaction(async (tx) => {
      for (const row of previewRows) {
        if (row.action !== "CREATE") continue
        let levelId = row.levelTitle ? levelMap.get(normKey(row.levelTitle)) ?? null : null
        if (row.levelTitle && !levelId) {
          const code = row.levelTitle.toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 24)
          const createdLv = await tx.academicLevel.create({
            data: { levelCode: code, title: row.levelTitle },
          })
          levelId = createdLv.id
          levelMap.set(normKey(row.levelTitle), levelId)
        }
        await tx.course.create({
          data: {
            courseCode: row.courseCode,
            title: row.title,
            levelId,
          },
        })
      }
    })

    await this.audit.record({
      actorId: actor.actorId ?? null,
      actorEmail: actor.actorEmail ?? null,
      actorRole: actor.actorRole ?? null,
      campusId: actor.campusId ?? null,
      method: "POST",
      path: "/api/v1/academics/import/courses",
      action: "IMPORT_COURSES",
      entity: "Course",
      ip: actor.ip ?? null,
      payloadJson: JSON.stringify({ filename, ...counts }),
    })

    return { dryRun: false, counts, rows: previewRows }
  }

  async importStudents(dto: BulkImportInput, actor: BulkImportActor) {
    const filename = dto.filename || dto.fileName || "students.csv"
    const contentBase64 = dto.contentBase64 || dto.fileBase64 || ""
    const tabs = await readWorkbookTabs(filename, contentBase64)
    const dryRun = dto.dryRun !== false

    const [existingStudents, classes, levels, years, courses] = await Promise.all([
      this.prisma.student.findMany({
        select: { id: true, uniqueCode: true, checkInToken: true },
      }),
      this.prisma.classGroup.findMany({
        where: { deletedAt: null },
        select: { id: true, classCode: true, title: true, levelId: true, academicYearId: true, academicYear: { select: { label: true } } },
      }),
      this.prisma.academicLevel.findMany({ select: { id: true, levelCode: true, title: true } }),
      this.prisma.academicYear.findMany({
        orderBy: { startDate: "desc" },
        select: { id: true, label: true, isCurrent: true, isClosed: true },
      }),
      this.prisma.course.findMany({ where: { deletedAt: null }, select: { id: true, courseCode: true, title: true } }),
    ])

    const byCode = new Map(existingStudents.map((s) => [normKey(s.uniqueCode), s]))
    const classMap = new Map<string, (typeof classes)[number]>()
    for (const c of classes) {
      classMap.set(normKey(c.title), c)
      classMap.set(normKey(c.classCode), c)
    }
    const levelMap = new Map<string, string>()
    for (const l of levels) {
      levelMap.set(normKey(l.title), l.id)
      levelMap.set(normKey(l.levelCode), l.id)
    }
    const yearMap = new Map(years.map((y) => [normKey(y.label), y]))
    const defaultOpenYear = years.find((y) => y.isCurrent && !y.isClosed) ?? years.find((y) => !y.isClosed) ?? null
    const courseMap = new Map<string, string>()
    for (const c of courses) {
      courseMap.set(normKey(c.title), c.id)
      courseMap.set(normKey(c.courseCode), c.id)
    }

    const previewRows: Array<{
      rowNumber: number
      action: "CREATE" | "UPDATE" | "ERROR"
      seatNo: number | null
      uniqueCode: string
      fullName: string
      className: string
      levelTitle: string
      academicYear: string
      phone: string
      email: string
      address: string
      guardian: string
      remark: string
      status: string
      subjectTitles: string[]
      errors: string[]
    }> = []

    const seenCodes = new Set<string>()

    for (const tab of tabs) {
      const hdr = findHeaderRow(tab.rows, ["name", "student"])
      if (!hdr) continue
      for (let r = hdr.idx + 1; r < tab.rows.length; r++) {
        const row = tab.rows[r]
        const seatRaw = pickCol(row, hdr.cols, ["seat no", "seat", "no"])
        const seatParsed = seatRaw ? Number.parseInt(seatRaw, 10) : NaN
        const seatNo = Number.isFinite(seatParsed) ? seatParsed : null
        const uniqueCode = pickCol(row, hdr.cols, ["student id", "student code", "unique code", "code"]).toUpperCase()
        const fullName = pickCol(row, hdr.cols, ["name", "full name", "student name"])
        const className = pickCol(row, hdr.cols, ["class", "class name", "batch"])
        const levelTitle = pickCol(row, hdr.cols, ["level", "education level"])
        const academicYear = pickCol(row, hdr.cols, ["academic year", "year"])
        const phone = pickCol(row, hdr.cols, ["phone", "mobile", "contact"])
        const email = pickCol(row, hdr.cols, ["email"])
        const address = pickCol(row, hdr.cols, ["address"])
        const guardian = pickCol(row, hdr.cols, ["guardian", "parent", "guardian contact"])
        const remark = pickCol(row, hdr.cols, ["remark", "notes"])
        const statusRaw = pickCol(row, hdr.cols, ["status", "account status"]).toUpperCase()
        const status = statusRaw === "INACTIVE" || statusRaw === "FROZEN" ? statusRaw : "ACTIVE"
        const subjectsRaw = pickCol(row, hdr.cols, ["subjects", "courses"])

        if (!uniqueCode && !fullName) continue

        const errors: string[] = []
        if (!uniqueCode) errors.push("Student ID is required.")
        if (!fullName) errors.push("Student Name is required.")
        if (uniqueCode && seenCodes.has(uniqueCode)) {
          errors.push(`Duplicate Student ID ${uniqueCode} in file.`)
        }
        if (uniqueCode) seenCodes.add(uniqueCode)

        const subjectTitles: string[] = []
        if (subjectsRaw) {
          for (const part of subjectsRaw.split(/[,;|]/)) {
            const clean = part.trim()
            if (clean && !subjectTitles.some((s) => normKey(s) === normKey(clean))) {
              subjectTitles.push(clean)
            }
          }
        }

        const action: "CREATE" | "UPDATE" | "ERROR" = errors.length
          ? "ERROR"
          : byCode.has(normKey(uniqueCode))
            ? "UPDATE"
            : "CREATE"

        previewRows.push({
          rowNumber: r + 1,
          action,
          seatNo,
          uniqueCode,
          fullName,
          className,
          levelTitle,
          academicYear,
          phone,
          email,
          address,
          guardian,
          remark,
          status,
          subjectTitles,
          errors,
        })
      }
    }

    const counts = {
      total: previewRows.length,
      create: previewRows.filter((r) => r.action === "CREATE").length,
      update: previewRows.filter((r) => r.action === "UPDATE").length,
      error: previewRows.filter((r) => r.action === "ERROR").length,
    }
    if (dryRun || counts.error > 0) return { dryRun: true, counts, rows: previewRows }

    const today = new Date()

    await this.prisma.$transaction(async (tx) => {
      for (const row of previewRows) {
        if (row.action === "ERROR") continue

        // 1. Resolve or create AcademicLevel (only if explicitly provided in CSV)
        let explicitLevelId: string | null = null
        if (row.levelTitle) {
          explicitLevelId = levelMap.get(normKey(row.levelTitle)) ?? null
          if (!explicitLevelId) {
            const lvCode = row.levelTitle.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "LEVEL"
            const createdLv = await tx.academicLevel.create({
              data: { levelCode: lvCode, title: row.levelTitle },
            })
            explicitLevelId = createdLv.id
            levelMap.set(normKey(row.levelTitle), explicitLevelId)
          }
        }

        // 2. Resolve AcademicYear (CSV column -> class year -> current open year)
        const matchedYear = row.academicYear ? yearMap.get(normKey(row.academicYear)) : undefined

        // 3. Resolve or auto-create ClassGroup so Classes & Year-Sheet stay in sync
        let matchedClass = row.className ? classMap.get(normKey(row.className)) : undefined
        if (row.className && !matchedClass) {
          const classCode = row.className.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "CLASS"
          const targetYearId = matchedYear?.id ?? defaultOpenYear?.id ?? null
          const createdClass = await tx.classGroup.create({
            data: {
              classCode,
              title: row.className,
              levelId: explicitLevelId,
              academicYearId: targetYearId,
              campusId: actor.campusId ?? null,
            },
            select: { id: true, classCode: true, title: true, levelId: true, academicYearId: true, academicYear: { select: { label: true } } },
          })
          matchedClass = createdClass
          classMap.set(normKey(createdClass.title), createdClass)
          classMap.set(normKey(createdClass.classCode), createdClass)
        }

        const levelId = explicitLevelId ?? matchedClass?.levelId ?? null
        const academicYearId = matchedYear?.id ?? matchedClass?.academicYearId ?? defaultOpenYear?.id ?? null
        const academicYearLabel =
          matchedYear?.label ??
          matchedClass?.academicYear?.label ??
          defaultOpenYear?.label ??
          (row.academicYear || null)

        // 4. Resolve or auto-create Courses from Subjects column
        const courseIds: string[] = []
        for (const subj of row.subjectTitles) {
          let cid = courseMap.get(normKey(subj))
          if (!cid) {
            const cCode = subj.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "SUBJ"
            const existingByCode = await tx.course.findUnique({ where: { courseCode: cCode }, select: { id: true } })
            if (existingByCode) {
              cid = existingByCode.id
            } else {
              const createdCourse = await tx.course.create({
                data: { courseCode: cCode, title: subj, levelId },
                select: { id: true },
              })
              cid = createdCourse.id
            }
            courseMap.set(normKey(subj), cid)
          }
          if (!courseIds.includes(cid)) courseIds.push(cid)
        }

        // 5. Upsert Student
        const existing = byCode.get(normKey(row.uniqueCode))
        let studentId: number
        if (existing) {
          const updated = await tx.student.update({
            where: { id: existing.id },
            data: {
              name: row.fullName,
              className: matchedClass?.title ?? (row.className || null),
              levelId,
              academicYearId,
              academicYear: academicYearLabel,
              phone: row.phone || null,
              email: row.email || null,
              address: row.address || null,
              guardianContact: row.guardian || null,
              remark: row.remark || null,
              accountStatus: row.status,
              isFrozen: row.status === "FROZEN",
              deletedAt: null,
              ...(courseIds.length > 0 ? { courses: { set: courseIds.map((id) => ({ id })) } } : {}),
            },
            select: { id: true },
          })
          studentId = updated.id
        } else {
          const checkInToken = `tok_${row.uniqueCode.toLowerCase()}_${crypto.randomBytes(12).toString("hex")}`
          const created = await tx.student.create({
            data: {
              uniqueCode: row.uniqueCode,
              name: row.fullName,
              className: matchedClass?.title ?? (row.className || null),
              levelId,
              academicYearId,
              academicYear: academicYearLabel,
              phone: row.phone || null,
              email: row.email || null,
              address: row.address || null,
              guardianContact: row.guardian || null,
              remark: row.remark || null,
              accountStatus: row.status,
              isFrozen: row.status === "FROZEN",
              campusId: actor.campusId ?? null,
              checkInToken,
              ...(courseIds.length > 0 ? { courses: { connect: courseIds.map((id) => ({ id })) } } : {}),
            },
            select: { id: true },
          })
          studentId = created.id
        }

        // 6. Sync ClassEnrollment
        if (matchedClass) {
          await tx.classEnrollment.upsert({
            where: { studentId_classId: { studentId, classId: matchedClass.id } },
            update: { status: "ENROLLED", deletedAt: null },
            create: { studentId, classId: matchedClass.id, status: "ENROLLED" },
          })
        }

        // 7. Sync StudentEnrollment + StudentSubjectEnrollment for Academic Calendar Sheet
        if (academicYearId) {
          const enrollment = await tx.studentEnrollment.upsert({
            where: { studentId_academicYearId: { studentId, academicYearId } },
            update: {
              campusId: actor.campusId ?? null,
              levelId,
              classId: matchedClass?.id ?? null,
              className: matchedClass?.title ?? (row.className || null),
              seatNo: row.seatNo,
              remark: row.remark || null,
              status: row.status,
              deletedAt: null,
            },
            create: {
              studentId,
              academicYearId,
              campusId: actor.campusId ?? null,
              levelId,
              classId: matchedClass?.id ?? null,
              className: matchedClass?.title ?? (row.className || null),
              seatNo: row.seatNo,
              remark: row.remark || null,
              status: row.status,
            },
            select: { id: true },
          })

          if (courseIds.length > 0) {
            const activeSubjs = await tx.studentSubjectEnrollment.findMany({
              where: { enrollmentId: enrollment.id, status: "ACTIVE", deletedAt: null },
              select: { courseId: true },
            })
            const activeSet = new Set(activeSubjs.map((s) => s.courseId))
            for (const cid of courseIds) {
              if (!activeSet.has(cid)) {
                await tx.studentSubjectEnrollment.create({
                  data: {
                    enrollmentId: enrollment.id,
                    studentId,
                    courseId: cid,
                    classId: matchedClass?.id ?? null,
                    academicYearId,
                    campusId: actor.campusId ?? null,
                    effectiveFrom: today,
                    status: "ACTIVE",
                    changedBy: actor.actorEmail ?? "import",
                  },
                })
              }
            }
          }
        }
      }
    }, { timeout: 60000 })

    await this.audit.record({
      actorId: actor.actorId ?? null,
      actorEmail: actor.actorEmail ?? null,
      actorRole: actor.actorRole ?? null,
      campusId: actor.campusId ?? null,
      method: "POST",
      path: "/api/v1/academics/import/students",
      action: "IMPORT_STUDENTS",
      entity: "Student",
      ip: actor.ip ?? null,
      payloadJson: JSON.stringify({ filename, ...counts }),
    })

    return { dryRun: false, counts, rows: previewRows }
  }
}
