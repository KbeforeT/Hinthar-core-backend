import { randomUUID } from "node:crypto"
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common"
import ExcelJS from "exceljs"
import * as QRCode from "qrcode"
import { AuditService } from "../audit/audit.service"
import { assertAcademicYearOpen } from "../common/utils/academic-year-lock.util"
import { schoolDate } from "../common/utils/date.util"
import { PrismaService } from "../prisma/prisma.service"

export interface RawImportRow {
  sourceTab: string
  rowNumber: number
  seatNo: number | null
  studentCode: string
  studentName: string
  className: string
  subjectsRaw: string
  address: string
  guardian: string
  remark: string
  statusRaw: string
}

export interface ImportPreviewRow {
  sourceTab: string
  rowNumber: number
  seatNo: number | null
  action: "CREATE_STUDENT" | "MATCHED_BY_CODE" | "MATCHED_BY_NAME" | "ERROR"
  matchedStudentId: number | null
  studentCode: string
  studentName: string
  classId: string | null
  className: string
  matchedSubjects: Array<{ courseId: string; courseCode: string; title: string }>
  unknownSubjects: string[]
  address: string
  guardian: string
  remark: string
  status: "ACTIVE" | "INACTIVE"
  errors: string[]
  warnings: string[]
}

const SKIP_TAB_NAMES = new Set(["subjects", "subject", "class", "classes", "dashboard", "summary", "lookup"])

const SUBJECT_ALIASES: Record<string, string> = {
  "math b": "maths b",
  "mathematics b": "maths b",
  "fp math": "fp maths",
  "further pure maths": "fp maths",
  "further pure math": "fp maths",
  "further pure mathematics": "fp maths",
  "comp sci": "computer science",
  "cs": "computer science",
  "english as a first language": "efl",
  "english as a second language": "esl",
  "human bio": "human biology",
}

function normalizeWhitespace(val: string): string {
  return val.replace(/\s+/g, " ").trim()
}

function normalizeNameKey(val: string): string {
  return normalizeWhitespace(val).toLowerCase()
}

function cellToString(val: ExcelJS.CellValue): string {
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
    if ("text" in val && typeof val.text === "string") {
      return val.text.trim()
    }
  }
  return ""
}

export function parseCsvRows(csvText: string): string[][] {
  const clean = csvText.replace(/^\uFEFF/, "")
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let inQuotes = false

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ",") {
      row.push(field.trim())
      field = ""
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++
      row.push(field.trim())
      if (row.some((c) => c !== "")) rows.push(row)
      row = []
      field = ""
    } else {
      field += ch
    }
  }
  row.push(field.trim())
  if (row.some((c) => c !== "")) rows.push(row)
  return rows
}

function detectHeaderIndexes(headers: string[]) {
  const findCol = (matchers: RegExp[]) => {
    for (let i = 0; i < headers.length; i++) {
      const h = normalizeWhitespace(headers[i]).toLowerCase()
      if (matchers.some((re) => re.test(h))) return i
    }
    return -1
  }

  return {
    noIdx: findCol([/^no\.?$/, /^#$/, /^row$/]),
    codeIdx: findCol([/^code$/, /^student\s*code$/, /^student\s*id$/, /^unique\s*code$/, /^id$/]),
    classIdx: findCol([/^class$/, /^class\s*name$/, /^cohort$/, /^batch$/]),
    nameIdx: findCol([/^student\s*name$/, /^full\s*name$/, /^name$/, /^student$/]),
    subjectsIdx: findCol([/^subjects?$/, /^courses?$/, /^taken\s*subjects?$/]),
    addressIdx: findCol([/^address$/, /^home\s*address$/, /^location$/]),
    guardianIdx: findCol([/^guardian$/, /^parent$/, /^guardian\s*contact$/, /^phone$/]),
    remarkIdx: findCol([/^remarks?$/, /^notes?$/, /^comment$/]),
    statusIdx: findCol([/^status$/, /^account\s*status$/]),
  }
}

export function splitSubjectsCell(raw: string): string[] {
  if (!raw) return []
  return Array.from(
    new Set(
      raw
        .split(/[,;\n]+/)
        .map((part) => normalizeWhitespace(part))
        .filter(Boolean),
    ),
  )
}

@Injectable()
export class AcademicsSheetImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async importYearSheet(
    academicYearId: string,
    dto: {
      fileName?: string
      fileBase64?: string
      csvText?: string
      defaultClassName?: string
      codePrefix?: string
      dryRun?: boolean
    },
    actor: {
      actorId?: number | null
      actorEmail?: string | null
      actorRole?: string | null
      campusId?: string | null
      ip?: string | null
    },
  ) {
    await assertAcademicYearOpen(this.prisma, academicYearId)

    const year = await this.prisma.academicYear.findUnique({
      where: { id: academicYearId },
      include: {
        classes: { where: { deletedAt: null } },
      },
    })
    if (!year) throw new NotFoundException("Academic year not found.")
    if (year.isClosed) {
      throw new BadRequestException(`Academic year "${year.label}" is closed and strictly read-only.`)
    }

    const dryRun = dto.dryRun !== false
    const rawRows = await this.extractRawRows(dto)
    if (rawRows.length === 0) {
      throw new BadRequestException(
        "No student rows found in the uploaded sheet. Ensure the sheet has a header row with 'Student Name' (and 'Class', 'Subjects', 'Address', 'Remark').",
      )
    }

    const [existingStudents, courses, allClasses, defaultCampus] = await Promise.all([
      this.prisma.student.findMany({
        where: { deletedAt: null },
        select: { id: true, uniqueCode: true, name: true, isFrozen: true, accountStatus: true },
      }),
      this.prisma.course.findMany({
        where: { deletedAt: null },
        select: { id: true, courseCode: true, title: true },
      }),
      this.prisma.classGroup.findMany({
        where: { deletedAt: null },
        select: { id: true, classCode: true, title: true, academicYearId: true, levelId: true, campusId: true },
      }),
      this.prisma.campus.findFirst({
        where: { deletedAt: null, OR: [{ campusCode: "CMP-SP" }, { name: { contains: "Shwe Padauk" } }] },
        select: { id: true },
      }),
    ])

    // Index existing students by code and by normalized name
    const studentByCode = new Map<string, (typeof existingStudents)[number]>()
    const studentsByName = new Map<string, Array<(typeof existingStudents)[number]>>()
    let maxPrefixNum = 0
    const prefix = (dto.codePrefix || (year.label.includes("L") ? "HTL" : "HTS")).trim().toUpperCase()
    const prefixRegex = new RegExp(`^${prefix}-(\\d+)$`, "i")

    for (const st of existingStudents) {
      studentByCode.set(st.uniqueCode.trim().toUpperCase(), st)
      const nk = normalizeNameKey(st.name)
      const list = studentsByName.get(nk) ?? []
      list.push(st)
      studentsByName.set(nk, list)

      const m = st.uniqueCode.match(prefixRegex)
      if (m) {
        const num = Number(m[1])
        if (num > maxPrefixNum) maxPrefixNum = num
      }
    }

    // Index courses by title & courseCode
    const courseLookup = new Map<string, { courseId: string; courseCode: string; title: string }>()
    for (const c of courses) {
      const item = { courseId: c.id, courseCode: c.courseCode, title: c.title }
      courseLookup.set(normalizeNameKey(c.title), item)
      courseLookup.set(normalizeNameKey(c.courseCode), item)
      courseLookup.set(normalizeNameKey(c.courseCode.replace(/-/g, " ")), item)
    }

    // Index classes (preferring classes assigned to this academicYearId)
    const classLookup = new Map<string, (typeof allClasses)[number]>()
    for (const cls of allClasses) {
      const tKey = normalizeNameKey(cls.title)
      const cKey = normalizeNameKey(cls.classCode)
      if (!classLookup.has(tKey) || cls.academicYearId === academicYearId) {
        classLookup.set(tKey, cls)
      }
      if (!classLookup.has(cKey) || cls.academicYearId === academicYearId) {
        classLookup.set(cKey, cls)
      }
    }

    const seenInFileCodes = new Map<string, number>()
    const seenInFileStudentIds = new Map<number, number>()
    const seenInFileNewNames = new Map<string, number>()
    const duplicates: Array<{ rowNumber: number; studentCode: string; studentName: string; message: string }> = []
    const globalErrors: Array<{ rowNumber: number; message: string }> = []
    const previewRows: ImportPreviewRow[] = []

    let nextGeneratedNum = maxPrefixNum + 1

    for (const raw of rawRows) {
      const rowErrors: string[] = []
      const rowWarnings: string[] = []

      const cleanName = normalizeWhitespace(raw.studentName)
      if (!cleanName) {
        rowErrors.push("Student Name is required.")
      }

      const rawCode = normalizeWhitespace(raw.studentCode).toUpperCase()
      let matchedStudent: (typeof existingStudents)[number] | null = null
      let action: ImportPreviewRow["action"] = "CREATE_STUDENT"
      let resolvedCode = rawCode

      if (rawCode) {
        const byCode = studentByCode.get(rawCode)
        if (byCode) {
          matchedStudent = byCode
          action = "MATCHED_BY_CODE"
          if (cleanName && normalizeNameKey(byCode.name) !== normalizeNameKey(cleanName)) {
            rowWarnings.push(
              `Code ${rawCode} matches existing student "${byCode.name}" (sheet says "${cleanName}"; name will stay "${byCode.name}" unless edited).`,
            )
          }
        } else if (cleanName) {
          const byName = studentsByName.get(normalizeNameKey(cleanName)) || []
          if (byName.length === 1) {
            rowWarnings.push(
              `Code ${rawCode} not found, but name matches existing student ${byName[0].uniqueCode} (${byName[0].name}). Matched to ${byName[0].uniqueCode}.`,
            )
            matchedStudent = byName[0]
            resolvedCode = byName[0].uniqueCode
            action = "MATCHED_BY_NAME"
          }
        }
      } else if (cleanName) {
        const byName = studentsByName.get(normalizeNameKey(cleanName)) || []
        if (byName.length === 1) {
          matchedStudent = byName[0]
          resolvedCode = byName[0].uniqueCode
          action = "MATCHED_BY_NAME"
        } else if (byName.length > 1) {
          rowErrors.push(
            `Ambiguous student name "${cleanName}" matches ${byName.length} existing records (${byName.map((s) => s.uniqueCode).join(", ")}). Add a Code column to disambiguate.`,
          )
        } else {
          resolvedCode = `${prefix}-${String(nextGeneratedNum).padStart(3, "0")}`
          nextGeneratedNum++
          action = "CREATE_STUDENT"
        }
      }

      // Duplicate checks within the uploaded file
      if (resolvedCode) {
        const firstRow = seenInFileCodes.get(resolvedCode)
        if (firstRow !== undefined) {
          const msg = `Duplicate student code "${resolvedCode}" in file (already on row ${firstRow}).`
          rowErrors.push(msg)
          duplicates.push({ rowNumber: raw.rowNumber, studentCode: resolvedCode, studentName: cleanName, message: msg })
        } else {
          seenInFileCodes.set(resolvedCode, raw.rowNumber)
        }
      }

      if (matchedStudent) {
        const firstRow = seenInFileStudentIds.get(matchedStudent.id)
        if (firstRow !== undefined && !seenInFileCodes.has(resolvedCode)) {
          const msg = `Duplicate student "${cleanName}" (${matchedStudent.uniqueCode}) already appears on row ${firstRow}.`
          rowErrors.push(msg)
          duplicates.push({ rowNumber: raw.rowNumber, studentCode: matchedStudent.uniqueCode, studentName: cleanName, message: msg })
        } else {
          seenInFileStudentIds.set(matchedStudent.id, raw.rowNumber)
        }
      } else if (cleanName) {
        const nk = normalizeNameKey(cleanName)
        const firstRow = seenInFileNewNames.get(nk)
        if (firstRow !== undefined) {
          const msg = `Duplicate new student name "${cleanName}" appears on both row ${firstRow} and row ${raw.rowNumber}.`
          rowErrors.push(msg)
          duplicates.push({ rowNumber: raw.rowNumber, studentCode: resolvedCode, studentName: cleanName, message: msg })
        } else {
          seenInFileNewNames.set(nk, raw.rowNumber)
        }
      }

      // Match class
      const rawClassName = normalizeWhitespace(raw.className || dto.defaultClassName || "")
      const matchedClass = rawClassName ? classLookup.get(normalizeNameKey(rawClassName)) ?? null : null
      if (!rawClassName) {
        rowErrors.push("Class is required (e.g. L1, L2A, L2B, L3, L4, L Online).")
      } else if (!matchedClass) {
        rowErrors.push(`Class "${rawClassName}" does not exist in the system.`)
      }

      // Split "Subjects" cell by comma into Subject rows
      const tokens = splitSubjectsCell(raw.subjectsRaw)
      const matchedSubjectsMap = new Map<string, { courseId: string; courseCode: string; title: string }>()
      const unknownSubjects: string[] = []
      for (const token of tokens) {
        const norm = normalizeNameKey(token)
        const aliased = SUBJECT_ALIASES[norm] || norm
        const course = courseLookup.get(aliased) || courseLookup.get(norm)
        if (course) {
          matchedSubjectsMap.set(course.courseId, course)
        } else {
          unknownSubjects.push(token)
        }
      }
      if (unknownSubjects.length > 0) {
        rowErrors.push(`Unknown subject(s): ${unknownSubjects.join(", ")}`)
      }

      const normStatusRaw = raw.statusRaw.trim().toUpperCase()
      const status: "ACTIVE" | "INACTIVE" =
        normStatusRaw === "INACTIVE" || normStatusRaw === "LEFT" ? "INACTIVE" : "ACTIVE"

      if (rowErrors.length > 0) {
        action = "ERROR"
        for (const errMsg of rowErrors) {
          globalErrors.push({ rowNumber: raw.rowNumber, message: errMsg })
        }
      }

      previewRows.push({
        sourceTab: raw.sourceTab,
        rowNumber: raw.rowNumber,
        seatNo: raw.seatNo,
        action,
        matchedStudentId: matchedStudent?.id ?? null,
        studentCode: resolvedCode || "-",
        studentName: cleanName || "(missing)",
        classId: matchedClass?.id ?? null,
        className: matchedClass?.title ?? (rawClassName || "-"),
        matchedSubjects: Array.from(matchedSubjectsMap.values()),
        unknownSubjects,
        address: raw.address,
        guardian: raw.guardian,
        remark: raw.remark,
        status,
        errors: rowErrors,
        warnings: rowWarnings,
      })
    }

    const summary = {
      academicYearId: year.id,
      academicYearLabel: year.label,
      dryRun,
      totalRows: previewRows.length,
      validRows: previewRows.filter((r) => r.errors.length === 0).length,
      newStudents: previewRows.filter((r) => r.action === "CREATE_STUDENT").length,
      matchedByCode: previewRows.filter((r) => r.action === "MATCHED_BY_CODE").length,
      matchedByName: previewRows.filter((r) => r.action === "MATCHED_BY_NAME").length,
      duplicateCount: duplicates.length,
      errorCount: globalErrors.length,
      warningCount: previewRows.reduce((acc, r) => acc + r.warnings.length, 0),
    }

    if (dryRun) {
      return {
        committed: false,
        summary,
        duplicates,
        errors: globalErrors,
        rows: previewRows,
      }
    }

    if (globalErrors.length > 0) {
      throw new BadRequestException({
        message: `Import aborted: fix ${globalErrors.length} error(s) shown in preview before saving.`,
        summary,
        duplicates,
        errors: globalErrors,
      })
    }

    const actorEmail = actor.actorEmail || "admin"
    const effectiveStartDate = new Date(`${year.startDate}T00:00:00Z`)
    const todayStr = schoolDate()
    const campusId = actor.campusId ?? defaultCampus?.id ?? null

    // Pre-generate QR codes for brand-new students outside DB transaction to keep lock duration short
    const qrByCode = new Map<string, { token: string; qrData: string }>()
    for (const row of previewRows) {
      if (!row.matchedStudentId) {
        const token = `tok_${row.studentCode.toLowerCase()}_${randomUUID().replace(/-/g, "").slice(0, 16)}`
        const qrData = await QRCode.toDataURL(token, { width: 320, margin: 2 })
        qrByCode.set(row.studentCode, { token, qrData })
      }
    }

    const commitStats = await this.prisma.$transaction(async (tx) => {
      let createdStudents = 0
      let updatedStudents = 0
      let upsertedEnrollments = 0
      let subjectRowsCreated = 0

      // Ensure imported classes are linked to this academic year if unassigned
      const touchedClassIds = Array.from(
        new Set(previewRows.map((r) => r.classId).filter((id): id is string => Boolean(id))),
      )
      if (touchedClassIds.length > 0) {
        await tx.classGroup.updateMany({
          where: { id: { in: touchedClassIds }, academicYearId: null },
          data: { academicYearId: year.id },
        })
      }

      for (const row of previewRows) {
        const targetClass = allClasses.find((c) => c.id === row.classId) ?? null
        const desiredCourseIds = row.matchedSubjects.map((s) => s.courseId)

        let studentId = row.matchedStudentId
        if (!studentId) {
          const qr = qrByCode.get(row.studentCode)!
          const created = await tx.student.create({
            data: {
              uniqueCode: row.studentCode,
              name: row.studentName,
              address: row.address || null,
              remark: row.remark || null,
              guardianContact: row.guardian || null,
              academicYear: year.label,
              academicYearId: year.id,
              levelId: targetClass?.levelId ?? null,
              campusId: targetClass?.campusId ?? campusId,
              className: targetClass?.title ?? row.className,
              checkInToken: qr.token,
              qrCodeData: qr.qrData,
              isTokenActive: row.status !== "INACTIVE",
              isFrozen: false,
              accountStatus: row.status,
              ...(row.status === "INACTIVE"
                ? {
                    statusChangedAt: new Date(),
                    statusReason: row.remark || "Imported as Inactive",
                    statusChangedBy: actorEmail,
                  }
                : {}),
              courseId: desiredCourseIds[0] || null,
              courses:
                desiredCourseIds.length > 0
                  ? { connect: desiredCourseIds.map((id) => ({ id })) }
                  : undefined,
            },
          })
          studentId = created.id
          createdStudents++
        } else {
          // Permanent Student record: never duplicate! Update address/remark/courses cleanly without breaking Frozen
          const existingSt = existingStudents.find((s) => s.id === studentId)
          const preserveFrozen = Boolean(existingSt?.isFrozen)
          await tx.student.update({
            where: { id: studentId },
            data: {
              ...(row.address ? { address: row.address } : {}),
              ...(row.remark ? { remark: row.remark } : {}),
              ...(row.guardian ? { guardianContact: row.guardian } : {}),
              ...(year.isCurrent
                ? {
                    academicYear: year.label,
                    academicYearId: year.id,
                    className: targetClass?.title ?? row.className,
                    courseId: desiredCourseIds[0] || null,
                    courses: { set: desiredCourseIds.map((id) => ({ id })) },
                  }
                : {}),
              ...(!preserveFrozen && row.status === "INACTIVE"
                ? {
                    accountStatus: "INACTIVE",
                    isTokenActive: false,
                    statusChangedAt: new Date(),
                    statusReason: row.remark || "Imported as Inactive",
                    statusChangedBy: actorEmail,
                  }
                : {}),
            },
          })
          updatedStudents++
        }

        const existingSt = existingStudents.find((s) => s.id === studentId)
        const enrollmentStatus = existingSt?.isFrozen ? "FROZEN" : row.status

        const enrollment = await tx.studentEnrollment.upsert({
          where: {
            studentId_academicYearId: {
              studentId,
              academicYearId: year.id,
            },
          },
          update: {
            campusId: targetClass?.campusId ?? campusId,
            levelId: targetClass?.levelId ?? null,
            classId: targetClass?.id ?? null,
            className: targetClass?.title ?? row.className,
            seatNo: row.seatNo,
            ...(row.remark ? { remark: row.remark } : {}),
            status: enrollmentStatus,
            ...(enrollmentStatus === "INACTIVE"
              ? {
                  inactiveAt: todayStr,
                  inactiveReason: row.remark || "Imported as Inactive",
                  statusChangedAt: new Date(),
                  statusChangedBy: actorEmail,
                }
              : {}),
            deletedAt: null,
          },
          create: {
            studentId,
            academicYearId: year.id,
            campusId: targetClass?.campusId ?? campusId,
            levelId: targetClass?.levelId ?? null,
            classId: targetClass?.id ?? null,
            className: targetClass?.title ?? row.className,
            seatNo: row.seatNo,
            remark: row.remark || null,
            status: enrollmentStatus,
            ...(enrollmentStatus === "INACTIVE"
              ? {
                  inactiveAt: todayStr,
                  inactiveReason: row.remark || "Imported as Inactive",
                  statusChangedAt: new Date(),
                  statusChangedBy: actorEmail,
                }
              : {}),
          },
        })
        upsertedEnrollments++

        if (targetClass && year.isCurrent) {
          await tx.classEnrollment.upsert({
            where: { studentId_classId: { studentId, classId: targetClass.id } },
            update: { status: "ENROLLED", deletedAt: null },
            create: { studentId, classId: targetClass.id, status: "ENROLLED" },
          })
        }

        // Sync StudentSubjectEnrollment history
        const activeSubjects = await tx.studentSubjectEnrollment.findMany({
          where: { enrollmentId: enrollment.id, effectiveTo: null, deletedAt: null },
        })
        const activeSet = new Set(activeSubjects.map((s) => s.courseId))
        const desiredSet = new Set(desiredCourseIds)

        for (const activeRow of activeSubjects) {
          if (!desiredSet.has(activeRow.courseId)) {
            await tx.studentSubjectEnrollment.update({
              where: { id: activeRow.id },
              data: {
                effectiveTo: new Date(`${todayStr}T00:00:00Z`),
                status: "DROPPED",
                changedBy: actorEmail,
                reason: "Updated via Google Sheet import",
              },
            })
          }
        }

        for (const courseId of desiredCourseIds) {
          if (!activeSet.has(courseId)) {
            await tx.studentSubjectEnrollment.create({
              data: {
                enrollmentId: enrollment.id,
                studentId,
                courseId,
                classId: targetClass?.id ?? null,
                academicYearId: year.id,
                campusId: targetClass?.campusId ?? campusId,
                effectiveFrom: effectiveStartDate,
                effectiveTo: enrollmentStatus === "INACTIVE" ? new Date(`${todayStr}T00:00:00Z`) : null,
                status: enrollmentStatus === "INACTIVE" ? "ENDED_INACTIVE" : "ACTIVE",
                changedBy: actorEmail,
                reason: "Google Sheet migration import",
              },
            })
            subjectRowsCreated++
          }
        }
      }

      const importBatch = await tx.importBatch.create({
        data: {
          type: "STUDENT_DATABASE_SHEET",
          fileName: dto.fileName || "student-sheet-import",
          importedBy: actorEmail,
          rowCount: previewRows.length,
          errorCount: 0,
        },
      })

      return {
        importBatchId: importBatch.id,
        createdStudents,
        updatedStudents,
        upsertedEnrollments,
        subjectRowsCreated,
      }
    })

    await this.auditService.record({
      actorId: actor.actorId ?? null,
      actorEmail,
      actorRole: actor.actorRole ?? null,
      campusId,
      method: "POST",
      path: `/api/v1/academics/years/${academicYearId}/import`,
      entity: "student_sheet_imports",
      entityId: commitStats.importBatchId,
      action: "IMPORT_STUDENT_SHEET",
      payloadJson: JSON.stringify({
        academicYear: year.label,
        fileName: dto.fileName || null,
        ...commitStats,
      }),
      ip: actor.ip ?? null,
    })

    return {
      committed: true,
      summary: {
        ...summary,
        ...commitStats,
      },
      duplicates: [],
      errors: [],
      rows: previewRows,
    }
  }

  private async extractRawRows(dto: {
    fileName?: string
    fileBase64?: string
    csvText?: string
    defaultClassName?: string
  }): Promise<RawImportRow[]> {
    const isCsv =
      Boolean(dto.csvText) ||
      (dto.fileName && dto.fileName.toLowerCase().endsWith(".csv") && Boolean(dto.fileBase64))

    if (isCsv) {
      const text =
        dto.csvText ??
        Buffer.from(dto.fileBase64 || "", "base64").toString("utf8")
      const matrix = parseCsvRows(text)
      if (matrix.length < 2) return []
      return this.parseTableMatrix(matrix, "CSV", dto.defaultClassName)
    }

    if (!dto.fileBase64) {
      throw new BadRequestException("Provide either an .xlsx file (fileBase64) or CSV content (csvText).")
    }

    const buffer = Buffer.from(dto.fileBase64, "base64")
    const workbook = new ExcelJS.Workbook()
    try {
      await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer)
    } catch {
      throw new BadRequestException("Could not parse .xlsx workbook. Ensure the file is a valid Excel (.xlsx) or CSV file.")
    }

    // Prefer "Students" master tab if present; otherwise collect from class tabs
    const masterSheet = workbook.worksheets.find(
      (ws) => normalizeNameKey(ws.name) === "students" || normalizeNameKey(ws.name) === "master",
    )

    if (masterSheet) {
      const matrix = this.worksheetToMatrix(masterSheet)
      return this.parseTableMatrix(matrix, masterSheet.name, dto.defaultClassName)
    }

    const collected: RawImportRow[] = []
    for (const ws of workbook.worksheets) {
      const lower = normalizeNameKey(ws.name)
      if (SKIP_TAB_NAMES.has(lower)) continue
      const matrix = this.worksheetToMatrix(ws)
      if (matrix.length < 2) continue
      const tabRows = this.parseTableMatrix(matrix, ws.name, ws.name)
      collected.push(...tabRows)
    }
    return collected
  }

  private worksheetToMatrix(ws: ExcelJS.Worksheet): string[][] {
    const matrix: string[][] = []
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = []
      const maxCol = Math.max(row.cellCount, 12)
      for (let c = 1; c <= maxCol; c++) {
        cells.push(cellToString(row.getCell(c).value))
      }
      if (cells.some((v) => v !== "")) {
        matrix.push(cells)
      }
    })
    return matrix
  }

  private parseTableMatrix(
    matrix: string[][],
    sourceTab: string,
    fallbackClassName?: string,
  ): RawImportRow[] {
    // Find header row within first 5 rows
    let headerRowIdx = 0
    let idxMap = detectHeaderIndexes(matrix[0] || [])
    for (let r = 0; r < Math.min(5, matrix.length); r++) {
      const candidate = detectHeaderIndexes(matrix[r])
      if (candidate.nameIdx >= 0) {
        headerRowIdx = r
        idxMap = candidate
        break
      }
    }

    if (idxMap.nameIdx < 0) {
      return []
    }

    const out: RawImportRow[] = []
    for (let r = headerRowIdx + 1; r < matrix.length; r++) {
      const line = matrix[r]
      const get = (i: number) => (i >= 0 && i < line.length ? line[i].trim() : "")
      const studentName = get(idxMap.nameIdx)
      const studentCode = get(idxMap.codeIdx)
      const className = get(idxMap.classIdx) || fallbackClassName || ""
      const subjectsRaw = get(idxMap.subjectsIdx)
      const address = get(idxMap.addressIdx)
      const guardian = get(idxMap.guardianIdx)
      const remark = get(idxMap.remarkIdx)
      const statusRaw = get(idxMap.statusIdx)
      const noStr = get(idxMap.noIdx)

      if (!studentName && !studentCode) continue
      const parsedSeat = noStr && /^\d+$/.test(noStr) ? Number(noStr) : null

      out.push({
        sourceTab,
        rowNumber: r + 1,
        seatNo: parsedSeat,
        studentCode,
        studentName,
        className,
        subjectsRaw,
        address,
        guardian,
        remark,
        statusRaw,
      })
    }
    return out
  }
}
