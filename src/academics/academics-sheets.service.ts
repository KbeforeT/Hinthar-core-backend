import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common"
import type { Prisma } from "@prisma/client"
import { AuditService } from "../audit/audit.service"
import { assertAcademicYearOpen } from "../common/utils/academic-year-lock.util"
import { schoolDate } from "../common/utils/date.util"
import { PrismaService } from "../prisma/prisma.service"
import { computeSnapshotHash } from "../reports/reports-snapshot.service"

export interface SubjectChipItem {
  courseId: string
  courseCode: string
  title: string
}

export interface SubjectHistoryItem {
  id: string
  courseId: string
  courseCode: string
  title: string
  startDate: string
  endDate: string | null
  status: string
  changedBy: string | null
  reason: string | null
}

export interface YearSheetRow {
  no: number
  classNo: number
  enrollmentId: string
  studentId: number
  studentCode: string
  studentName: string
  classId: string | null
  classCode: string
  classTitle: string
  classSortOrder: number
  seatNo: number | null
  subjects: SubjectChipItem[]
  subjectHistory: SubjectHistoryItem[]
  address: string
  remark: string
  guardianName: string
  guardianPhone: string
  status: "ACTIVE" | "FROZEN" | "INACTIVE"
  statusChangedAt: string | null
  statusReason: string | null
  statusChangedBy: string | null
  inactiveAt: string | null
  leftAt: string | null
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function formatDateOnly(val?: Date | string | null): string | null {
  if (!val) return null
  if (typeof val === "string") return val.slice(0, 10)
  return val.toISOString().slice(0, 10)
}

export function computeNaturalClassSortOrder(title?: string | null, explicitSortOrder?: number | null): number {
  if (typeof explicitSortOrder === "number" && explicitSortOrder > 0 && explicitSortOrder < 100) {
    return explicitSortOrder
  }
  const upper = (title || "").trim().toUpperCase()
  const known: Record<string, number> = {
    L1: 10,
    L2A: 20,
    L2B: 30,
    L3: 40,
    L4: 50,
    "L ONLINE": 60,
    "L-ONLINE": 60,
    K1: 10,
    K2A: 20,
    K2B: 30,
    K3: 40,
    K4: 50,
    "O LEVEL J BATCH": 60,
  }
  return known[upper] ?? explicitSortOrder ?? 100
}

export function normalizeSheetEnrollmentStatus(
  enrollmentStatus?: string | null,
  studentIsFrozen?: boolean | null,
  studentAccountStatus?: string | null,
): "ACTIVE" | "FROZEN" | "INACTIVE" {
  const es = (enrollmentStatus || "").trim().toUpperCase()
  if (es === "INACTIVE") return "INACTIVE"
  if (es === "FROZEN") return "FROZEN"
  if (es === "ACTIVE" || es === "PROMOTED") {
    if (studentIsFrozen) return "FROZEN"
    if ((studentAccountStatus || "").trim().toUpperCase() === "INACTIVE") return "INACTIVE"
    return "ACTIVE"
  }
  if (studentIsFrozen) return "FROZEN"
  if ((studentAccountStatus || "").trim().toUpperCase() === "INACTIVE") return "INACTIVE"
  return "ACTIVE"
}

export function inspectAcademicYearDateWarnings(
  label: string,
  startDate: string,
  endDate: string,
): string[] {
  const warnings: string[] = []
  const startYear = Number(startDate.slice(0, 4))
  const endYear = Number(endDate.slice(0, 4))
  const yearRangeMatch = label.match(/\b(20\d{2})\s*[-–/]\s*(20\d{2})\b/)
  if (yearRangeMatch) {
    const labelStart = Number(yearRangeMatch[1])
    const labelEnd = Number(yearRangeMatch[2])
    if (startYear !== labelStart) {
      warnings.push(
        `Start date year (${startYear}) does not match batch label start year (${labelStart}).`,
      )
    }
    if (endYear !== labelEnd) {
      warnings.push(
        `End date year (${endYear}) does not match batch label end year (${labelEnd}).`,
      )
    }
  }
  const startMs = Date.parse(`${startDate}T00:00:00Z`)
  const endMs = Date.parse(`${endDate}T00:00:00Z`)
  if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
    const diffDays = Math.round((endMs - startMs) / 86_400_000)
    if (diffDays > 950) {
      warnings.push(
        `Academic year spans ${diffDays} days (~${(diffDays / 365).toFixed(1)} years), which is unusually long.`,
      )
    }
  }
  return warnings
}

@Injectable()
export class AcademicsSheetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async getYearClosePreview(academicYearId: string) {
    const year = await this.prisma.academicYear.findUnique({
      where: { id: academicYearId },
      include: {
        classes: {
          where: { deletedAt: null },
          orderBy: [{ sortOrder: "asc" }, { title: "asc" }],
          select: { id: true, classCode: true, title: true, sortOrder: true },
        },
        _count: {
          select: {
            terms: true,
            exams: true,
          },
        },
      },
    })
    if (!year) throw new NotFoundException("Academic year not found.")

    const [enrollments, subjectRowCount, sessionCount] = await Promise.all([
      this.prisma.studentEnrollment.findMany({
        where: { academicYearId, deletedAt: null, student: { deletedAt: null } },
        select: {
          status: true,
          student: { select: { isFrozen: true, accountStatus: true } },
        },
      }),
      this.prisma.studentSubjectEnrollment.count({
        where: { academicYearId, deletedAt: null },
      }),
      this.prisma.scheduleSession.count({
        where: { deletedAt: null, schedule: { classGroup: { academicYearId } } },
      }),
    ])

    let activeStudents = 0
    let frozenStudents = 0
    let inactiveStudents = 0
    for (const enr of enrollments) {
      const st = normalizeSheetEnrollmentStatus(
        enr.status,
        enr.student.isFrozen,
        enr.student.accountStatus,
      )
      if (st === "INACTIVE") inactiveStudents++
      else if (st === "FROZEN") frozenStudents++
      else activeStudents++
    }

    const today = schoolDate()
    const cannotCloseBeforeStart = today < year.startDate
    const isEarlyClose = !cannotCloseBeforeStart && today < year.endDate
    const todayMs = Date.parse(`${today}T00:00:00Z`)
    const endMs = Date.parse(`${year.endDate}T00:00:00Z`)
    const daysBeforeEnd =
      isEarlyClose && Number.isFinite(todayMs) && Number.isFinite(endMs)
        ? Math.max(1, Math.round((endMs - todayMs) / 86_400_000))
        : 0

    const dateWarnings = inspectAcademicYearDateWarnings(year.label, year.startDate, year.endDate)

    return {
      academicYear: {
        id: year.id,
        label: year.label,
        batchSeries: year.batchSeries,
        startDate: year.startDate,
        endDate: year.endDate,
        isClosed: year.isClosed,
      },
      today,
      cannotCloseBeforeStart,
      isEarlyClose,
      daysBeforeEnd,
      dateWarnings,
      willLock: {
        classes: year.classes.map((c) => c.title),
        classCount: year.classes.length,
        totalEnrollments: enrollments.length,
        activeStudents,
        frozenStudents,
        inactiveStudents,
        subjectEnrollmentRows: subjectRowCount,
        termCount: year._count.terms,
        sessionCount,
        examCount: year._count.exams,
        readOnlyItems: [
          `${enrollments.length} student enrollment record(s) across ${year.classes.length} class tab(s)`,
          `Final subjects & ${subjectRowCount} subject change history record(s)`,
          "Per-year student status (Active / Frozen / Inactive), address, and remarks",
          `${year._count.terms} term(s), ${sessionCount} class session(s) & attendance records, and ${year._count.exams} exam(s)`,
        ],
      },
    }
  }

  async closeAcademicYear(
    academicYearId: string,
    opts: {
      confirmEarlyClose?: boolean
      closeReason?: string
      actorId?: number | null
      actorEmail?: string | null
      actorRole?: string | null
      ip?: string | null
    },
  ) {
    if (opts.actorRole && opts.actorRole !== "ACADEMIC_ADMIN") {
      throw new ForbiddenException("Only users with the ACADEMIC_ADMIN role can close an academic year.")
    }

    const year = await this.prisma.academicYear.findUnique({
      where: { id: academicYearId },
      include: {
        terms: { orderBy: { startDate: "asc" } },
        classes: { include: { level: true }, orderBy: [{ sortOrder: "asc" }, { title: "asc" }] },
      },
    })
    if (!year) throw new NotFoundException("Academic year not found.")
    if (year.isClosed) {
      throw new BadRequestException(`Academic year "${year.label}" is already closed and permanently read-only.`)
    }

    const today = schoolDate()
    if (today < year.startDate) {
      throw new BadRequestException(
        `Cannot close academic year "${year.label}" before its start date (${year.startDate}). Today is ${today}.`,
      )
    }

    const isEarlyClose = today < year.endDate
    const cleanReason = (opts.closeReason || "").trim().slice(0, 500) || null
    if (isEarlyClose) {
      if (!opts.confirmEarlyClose) {
        throw new BadRequestException(
          `Today (${today}) is before the academic year end date (${year.endDate}). Confirm early closing explicitly (confirmEarlyClose=true) and provide a reason.`,
        )
      }
      if (!cleanReason) {
        throw new BadRequestException(
          `A closeReason is required when closing an academic year before its end date (${year.endDate}).`,
        )
      }
    }

    const actorEmail = opts.actorEmail || "academic@hinthar.edu.mm"
    const now = new Date()

    const enrollments = await this.prisma.studentEnrollment.findMany({
      where: { academicYearId, deletedAt: null, student: { deletedAt: null } },
      include: {
        student: {
          include: {
            parent: true,
            courses: { orderBy: { title: "asc" } },
            course: true,
          },
        },
        classGroup: true,
        subjectEnrollments: {
          where: { deletedAt: null },
          include: { course: true },
          orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
        },
      },
      orderBy: [{ student: { uniqueCode: "asc" } }],
    })

    const result = await this.prisma.$transaction(async (tx) => {
      let snapshotCount = 0

      for (const enr of enrollments) {
        const normalizedStatus = normalizeSheetEnrollmentStatus(
          enr.status,
          enr.student.isFrozen,
          enr.student.accountStatus,
        )

        const historyItems: SubjectHistoryItem[] =
          enr.subjectEnrollments.length > 0
            ? enr.subjectEnrollments.map((se) => ({
                id: se.id,
                courseId: se.courseId,
                courseCode: se.course.courseCode,
                title: se.course.title,
                startDate: formatDateOnly(se.effectiveFrom) || year.startDate,
                endDate: formatDateOnly(se.effectiveTo),
                status: se.status,
                changedBy: se.changedBy ?? null,
                reason: se.reason ?? null,
              }))
            : this.fallbackCoursesFromStudent(enr.student).map((c) => ({
                id: `fallback_${enr.id}_${c.courseId}`,
                courseId: c.courseId,
                courseCode: c.courseCode,
                title: c.title,
                startDate: year.startDate,
                endDate: null,
                status: "ACTIVE",
                changedBy: "system",
                reason: "Legacy student courses",
              }))

        const finalSubjects = this.resolveDisplaySubjects(
          enr.subjectEnrollments,
          enr.student,
          normalizedStatus,
        )

        const classTitle = enr.classGroup?.title ?? enr.className ?? null
        const classCode = enr.classGroup?.classCode ?? enr.className ?? null
        const classSortOrder = computeNaturalClassSortOrder(
          classTitle,
          enr.classGroup?.sortOrder,
        )
        const address = enr.student.address ?? null
        const remark = enr.remark ?? enr.notes ?? enr.student.remark ?? null
        const guardianName = enr.student.parent?.name ?? enr.student.guardianContact ?? null
        const guardianPhone = enr.student.parent?.phone ?? enr.student.phone ?? null

        const statusChangedAt =
          enr.statusChangedAt ?? enr.student.statusChangedAt ?? null
        const statusReason =
          normalizedStatus === "INACTIVE"
            ? enr.inactiveReason ?? enr.student.statusReason ?? null
            : normalizedStatus === "FROZEN"
              ? enr.leftReason ?? null
              : null
        const statusChangedBy =
          normalizedStatus === "INACTIVE"
            ? enr.statusChangedBy ?? enr.student.statusChangedBy ?? null
            : normalizedStatus === "FROZEN"
              ? enr.leftRecordedBy ?? null
              : null

        const hashPayload = {
          academicYearId,
          enrollmentId: enr.id,
          studentId: enr.studentId,
          studentCode: enr.student.uniqueCode,
          studentName: enr.student.name,
          classId: enr.classId,
          classCode,
          classTitle,
          seatNo: enr.seatNo ?? null,
          finalSubjects,
          subjectHistory: historyItems,
          status: normalizedStatus,
          address,
          remark,
          guardianName,
          guardianPhone,
        }

        await tx.enrollmentSnapshot.create({
          data: {
            academicYearId,
            enrollmentId: enr.id,
            studentId: enr.studentId,
            studentCode: enr.student.uniqueCode,
            studentName: enr.student.name,
            classId: enr.classId,
            classCode,
            classTitle,
            classSortOrder,
            seatNo: enr.seatNo ?? null,
            finalSubjectsJson: finalSubjects as unknown as Prisma.InputJsonValue,
            subjectHistoryJson: historyItems as unknown as Prisma.InputJsonValue,
            status: normalizedStatus,
            statusChangedAt,
            statusReason,
            statusChangedBy,
            address,
            remark,
            guardianName,
            guardianPhone,
            sha256Hash: computeSnapshotHash(hashPayload),
            snapshottedAt: now,
            snapshottedBy: actorEmail,
          },
        })
        snapshotCount++
      }

      const closedYear = await tx.academicYear.update({
        where: { id: academicYearId },
        data: {
          isClosed: true,
          isCurrent: false,
          closedAt: now,
          closedBy: actorEmail,
          closeReason: cleanReason,
        },
        include: {
          terms: { orderBy: { startDate: "asc" } },
          classes: { include: { level: true }, orderBy: [{ sortOrder: "asc" }, { title: "asc" }] },
        },
      })

      return { closedYear, snapshotCount }
    })

    await this.auditService.record({
      actorId: opts.actorId ?? null,
      actorEmail,
      actorRole: opts.actorRole ?? "ACADEMIC_ADMIN",
      method: "POST",
      path: `/api/v1/academics/years/${academicYearId}/close`,
      entity: "academic_years",
      entityId: academicYearId,
      action: "CLOSE_ACADEMIC_YEAR",
      payloadJson: JSON.stringify({
        label: year.label,
        snapshotCount: result.snapshotCount,
        isEarlyClose,
        closeReason: cleanReason,
        closedAt: now.toISOString(),
      }),
      ip: opts.ip ?? null,
    })

    return {
      ...result.closedYear,
      snapshotCount: result.snapshotCount,
      isEarlyClose,
    }
  }

  reopenAcademicYear(): never {
    throw new ForbiddenException(
      "Closed academic years are permanently read-only and cannot be reopened by anyone.",
    )
  }

  async getYearSheet(
    academicYearId: string,
    query?: { q?: string; classId?: string; status?: string },
  ) {
    const year = await this.prisma.academicYear.findUnique({
      where: { id: academicYearId },
      include: {
        classes: {
          where: { deletedAt: null },
          include: { level: true },
          orderBy: [{ sortOrder: "asc" }, { title: "asc" }],
        },
      },
    })
    if (!year) throw new NotFoundException("Academic year not found.")

    const courses = await this.prisma.course.findMany({
      where: { deletedAt: null },
      include: { level: true },
      orderBy: [{ title: "asc" }],
    })

    let allRows: Omit<YearSheetRow, "no" | "classNo">[] = []

    if (year.isClosed) {
      // Strictly read ONLY from immutable EnrollmentSnapshot — live Student edits NEVER leak here!
      const snapshots = await this.prisma.enrollmentSnapshot.findMany({
        where: { academicYearId },
        orderBy: [{ classSortOrder: "asc" }, { seatNo: "asc" }, { studentCode: "asc" }],
      })

      allRows = snapshots.map((snap) => ({
        enrollmentId: snap.enrollmentId,
        studentId: snap.studentId,
        studentCode: snap.studentCode,
        studentName: snap.studentName,
        classId: snap.classId,
        classCode: snap.classCode || "-",
        classTitle: snap.classTitle || "Unassigned",
        classSortOrder: snap.classSortOrder,
        seatNo: snap.seatNo ?? null,
        subjects: Array.isArray(snap.finalSubjectsJson)
          ? (snap.finalSubjectsJson as unknown as SubjectChipItem[])
          : [],
        subjectHistory: Array.isArray(snap.subjectHistoryJson)
          ? (snap.subjectHistoryJson as unknown as SubjectHistoryItem[])
          : [],
        address: snap.address || "",
        remark: snap.remark || "",
        guardianName: snap.guardianName || "",
        guardianPhone: snap.guardianPhone || "",
        status: (["ACTIVE", "FROZEN", "INACTIVE"].includes(snap.status)
          ? snap.status
          : "ACTIVE") as "ACTIVE" | "FROZEN" | "INACTIVE",
        statusChangedAt: snap.statusChangedAt ? snap.statusChangedAt.toISOString() : null,
        statusReason: snap.statusReason ?? null,
        statusChangedBy: snap.statusChangedBy ?? null,
        inactiveAt: snap.status === "INACTIVE" ? formatDateOnly(snap.statusChangedAt) : null,
        leftAt: snap.status === "FROZEN" ? formatDateOnly(snap.statusChangedAt) : null,
      }))
    } else {
      const enrollments = await this.prisma.studentEnrollment.findMany({
        where: { academicYearId, deletedAt: null, student: { deletedAt: null } },
        include: {
          student: {
            include: {
              parent: true,
              courses: { orderBy: { title: "asc" } },
              course: true,
            },
          },
          classGroup: true,
          subjectEnrollments: {
            where: { deletedAt: null },
            include: { course: true },
            orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
          },
        },
      })

      allRows = enrollments.map((enr) => {
        const status = normalizeSheetEnrollmentStatus(
          enr.status,
          enr.student.isFrozen,
          enr.student.accountStatus,
        )
        const classTitle = enr.classGroup?.title || enr.className || "Unassigned"
        const classCode = enr.classGroup?.classCode || enr.className || "-"
        const classSortOrder = computeNaturalClassSortOrder(
          classTitle,
          enr.classGroup?.sortOrder,
        )
        const subjects = this.resolveDisplaySubjects(
          enr.subjectEnrollments,
          enr.student,
          status,
        )
        const subjectHistory: SubjectHistoryItem[] =
          enr.subjectEnrollments.length > 0
            ? enr.subjectEnrollments.map((se) => ({
                id: se.id,
                courseId: se.courseId,
                courseCode: se.course.courseCode,
                title: se.course.title,
                startDate: formatDateOnly(se.effectiveFrom) || year.startDate,
                endDate: formatDateOnly(se.effectiveTo),
                status: se.status,
                changedBy: se.changedBy ?? null,
                reason: se.reason ?? null,
              }))
            : subjects.map((c) => ({
                id: `fallback_${enr.id}_${c.courseId}`,
                courseId: c.courseId,
                courseCode: c.courseCode,
                title: c.title,
                startDate: year.startDate,
                endDate: null,
                status: "ACTIVE",
                changedBy: "system",
                reason: null,
              }))

        return {
          enrollmentId: enr.id,
          studentId: enr.studentId,
          studentCode: enr.student.uniqueCode,
          studentName: enr.student.name,
          classId: enr.classId,
          classCode,
          classTitle,
          classSortOrder,
          seatNo: enr.seatNo ?? null,
          subjects,
          subjectHistory,
          address: enr.student.address || "",
          remark: enr.remark ?? enr.notes ?? enr.student.remark ?? "",
          guardianName: enr.student.parent?.name ?? enr.student.guardianContact ?? "",
          guardianPhone: enr.student.parent?.phone ?? enr.student.phone ?? "",
          status,
          statusChangedAt: (enr.statusChangedAt ?? enr.student.statusChangedAt)?.toISOString() ?? null,
          statusReason:
            status === "INACTIVE"
              ? enr.inactiveReason ?? enr.student.statusReason ?? null
              : status === "FROZEN"
                ? enr.leftReason ?? null
                : null,
          statusChangedBy:
            status === "INACTIVE"
              ? enr.statusChangedBy ?? enr.student.statusChangedBy ?? null
              : status === "FROZEN"
                ? enr.leftRecordedBy ?? null
                : null,
          inactiveAt: enr.inactiveAt ?? null,
          leftAt: enr.leftAt ?? null,
        }
      })
    }

    // Sort in natural class tab order -> seatNo -> studentCode
    allRows.sort((a, b) => {
      if (a.classSortOrder !== b.classSortOrder) return a.classSortOrder - b.classSortOrder
      const titleCmp = a.classTitle.localeCompare(b.classTitle, undefined, { numeric: true })
      if (titleCmp !== 0) return titleCmp
      if (a.seatNo !== null && b.seatNo !== null && a.seatNo !== b.seatNo) {
        return a.seatNo - b.seatNo
      }
      if (a.seatNo !== null && b.seatNo === null) return -1
      if (a.seatNo === null && b.seatNo !== null) return 1
      return a.studentCode.localeCompare(b.studentCode, undefined, { numeric: true, sensitivity: "base" })
    })

    // Assign master No and per-class No
    const perClassSeq = new Map<string, number>()
    const numberedRows: YearSheetRow[] = allRows.map((row, idx) => {
      const cKey = row.classId || row.classTitle
      const nextClassNo = (perClassSeq.get(cKey) || 0) + 1
      perClassSeq.set(cKey, nextClassNo)
      return {
        ...row,
        no: idx + 1,
        classNo: row.seatNo ?? nextClassNo,
      }
    })

    // Build class tabs summary (including any snapshotted class even if later modified)
    const classMap = new Map<
      string,
      {
        id: string
        classCode: string
        title: string
        deliveryMode: string
        sortOrder: number
        total: number
        active: number
        frozen: number
        inactive: number
      }
    >()

    for (const c of year.classes) {
      classMap.set(c.id, {
        id: c.id,
        classCode: c.classCode,
        title: c.title,
        deliveryMode: c.deliveryMode,
        sortOrder: computeNaturalClassSortOrder(c.title, c.sortOrder),
        total: 0,
        active: 0,
        frozen: 0,
        inactive: 0,
      })
    }

    const subjectCountMap = new Map<string, { courseId: string; courseCode: string; title: string; activeCount: number; totalCount: number }>()
    for (const c of courses) {
      subjectCountMap.set(c.id, {
        courseId: c.id,
        courseCode: c.courseCode,
        title: c.title,
        activeCount: 0,
        totalCount: 0,
      })
    }

    let totalActive = 0
    let totalFrozen = 0
    let totalInactive = 0

    for (const row of numberedRows) {
      if (row.status === "ACTIVE") totalActive++
      else if (row.status === "FROZEN") totalFrozen++
      else totalInactive++

      const key = row.classId || `unassigned:${row.classTitle}`
      if (!classMap.has(key)) {
        classMap.set(key, {
          id: key,
          classCode: row.classCode,
          title: row.classTitle,
          deliveryMode: row.classTitle.toLowerCase().includes("online") ? "ONLINE" : "IN_PERSON",
          sortOrder: row.classSortOrder,
          total: 0,
          active: 0,
          frozen: 0,
          inactive: 0,
        })
      }
      const cls = classMap.get(key)!
      cls.total++
      if (row.status === "ACTIVE") cls.active++
      else if (row.status === "FROZEN") cls.frozen++
      else cls.inactive++

      for (const subj of row.subjects) {
        if (!subjectCountMap.has(subj.courseId)) {
          subjectCountMap.set(subj.courseId, {
            courseId: subj.courseId,
            courseCode: subj.courseCode,
            title: subj.title,
            activeCount: 0,
            totalCount: 0,
          })
        }
        const entry = subjectCountMap.get(subj.courseId)!
        entry.totalCount++
        if (row.status === "ACTIVE") entry.activeCount++
      }
    }

    const classesList = Array.from(classMap.values()).sort((a, b) => {
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
      return a.title.localeCompare(b.title, undefined, { numeric: true })
    })

    // Apply optional filters
    const q = (query?.q || "").trim().toLowerCase()
    const filterClassId = (query?.classId || "").trim()
    const filterStatus = (query?.status || "").trim().toUpperCase()

    const filteredRows = numberedRows.filter((row) => {
      if (filterClassId && filterClassId !== "ALL") {
        const rowClassKey = row.classId || `unassigned:${row.classTitle}`
        if (rowClassKey !== filterClassId && row.classTitle !== filterClassId) return false
      }
      if (filterStatus && filterStatus !== "ALL" && row.status !== filterStatus) {
        return false
      }
      if (!q) return true
      const haystack = [
        row.studentCode,
        row.studentName,
        row.classTitle,
        row.address,
        row.remark,
        row.guardianName,
        row.status,
        ...row.subjects.map((s) => `${s.courseCode} ${s.title}`),
      ]
        .join(" ")
        .toLowerCase()
      return haystack.includes(q)
    })

    return {
      academicYear: {
        id: year.id,
        label: year.label,
        batchSeries: year.batchSeries,
        startDate: year.startDate,
        endDate: year.endDate,
        isCurrent: year.isCurrent,
        isClosed: year.isClosed,
        closedAt: year.closedAt ? year.closedAt.toISOString() : null,
        closedBy: year.closedBy ?? null,
        closeReason: year.closeReason ?? null,
        dateWarnings: inspectAcademicYearDateWarnings(year.label, year.startDate, year.endDate),
      },
      classes: classesList,
      subjectsCatalog: courses.map((c) => ({
        id: c.id,
        courseCode: c.courseCode,
        title: c.title,
        levelTitle: c.level?.title ?? null,
      })),
      dashboard: {
        totalStudents: numberedRows.length,
        activeStudents: totalActive,
        frozenStudents: totalFrozen,
        inactiveStudents: totalInactive,
        byClass: classesList,
        bySubject: Array.from(subjectCountMap.values())
          .filter((s) => s.totalCount > 0)
          .sort((a, b) => b.activeCount - a.activeCount || a.title.localeCompare(b.title)),
      },
      rows: filteredRows,
    }
  }

  async updateEnrollmentSheetRow(
    academicYearId: string,
    enrollmentId: string,
    dto: {
      classId?: string | null
      address?: string | null
      remark?: string | null
      seatNo?: number | null
    },
    actor: {
      actorId?: number | null
      actorEmail?: string | null
      actorRole?: string | null
      ip?: string | null
    },
  ) {
    await assertAcademicYearOpen(this.prisma, academicYearId)

    const enrollment = await this.prisma.studentEnrollment.findFirst({
      where: { id: enrollmentId, academicYearId, deletedAt: null },
      include: { student: true, academicYear: true },
    })
    if (!enrollment) {
      throw new NotFoundException("Enrollment not found in this academic year.")
    }
    if (enrollment.academicYear.isClosed) {
      throw new BadRequestException(
        `Academic year "${enrollment.academicYear.label}" is closed and strictly read-only.`,
      )
    }

    let nextClassGroup: { id: string; title: string } | null = null
    if (dto.classId !== undefined && dto.classId !== null && dto.classId.trim() !== "") {
      nextClassGroup = await this.prisma.classGroup.findFirst({
        where: { id: dto.classId.trim(), deletedAt: null },
        select: { id: true, title: true },
      })
      if (!nextClassGroup) throw new NotFoundException("Target class not found.")
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.studentEnrollment.update({
        where: { id: enrollment.id },
        data: {
          ...(dto.remark !== undefined ? { remark: dto.remark?.trim() || null } : {}),
          ...(dto.seatNo !== undefined ? { seatNo: dto.seatNo } : {}),
          ...(dto.classId !== undefined
            ? {
                classId: nextClassGroup?.id ?? null,
                className: nextClassGroup?.title ?? null,
              }
            : {}),
        },
      })

      if (dto.address !== undefined || (dto.classId !== undefined && enrollment.student.academicYearId === academicYearId)) {
        await tx.student.update({
          where: { id: enrollment.studentId },
          data: {
            ...(dto.address !== undefined ? { address: dto.address?.trim() || null } : {}),
            ...(dto.remark !== undefined && enrollment.student.academicYearId === academicYearId
              ? { remark: dto.remark?.trim() || null }
              : {}),
            ...(dto.classId !== undefined && enrollment.student.academicYearId === academicYearId
              ? { className: nextClassGroup?.title ?? null }
              : {}),
          },
        })
      }

      if (dto.classId !== undefined && nextClassGroup && enrollment.student.academicYearId === academicYearId) {
        await tx.classEnrollment.deleteMany({
          where: {
            studentId: enrollment.studentId,
            classId: { not: nextClassGroup.id },
          },
        })
        await tx.classEnrollment.upsert({
          where: {
            studentId_classId: {
              studentId: enrollment.studentId,
              classId: nextClassGroup.id,
            },
          },
          update: { status: "ENROLLED", deletedAt: null },
          create: {
            studentId: enrollment.studentId,
            classId: nextClassGroup.id,
            status: "ENROLLED",
          },
        })
      }
    })

    await this.auditService.record({
      actorId: actor.actorId ?? null,
      actorEmail: actor.actorEmail ?? null,
      actorRole: actor.actorRole ?? null,
      method: "PATCH",
      path: `/api/v1/academics/years/${academicYearId}/enrollments/${enrollmentId}`,
      entity: "student_enrollments",
      entityId: enrollmentId,
      action: "UPDATE_ENROLLMENT_SHEET_ROW",
      payloadJson: JSON.stringify({
        studentCode: enrollment.student.uniqueCode,
        ...dto,
      }),
      ip: actor.ip ?? null,
    })

    return { ok: true, enrollmentId }
  }

  async updateEnrollmentSubjects(
    academicYearId: string,
    enrollmentId: string,
    dto: {
      courseIds: string[]
      effectiveDate?: string
      reason?: string
    },
    actor: {
      actorId?: number | null
      actorEmail?: string | null
      actorRole?: string | null
      ip?: string | null
    },
  ) {
    await assertAcademicYearOpen(this.prisma, academicYearId)

    const enrollment = await this.prisma.studentEnrollment.findFirst({
      where: { id: enrollmentId, academicYearId, deletedAt: null },
      include: {
        student: { select: { id: true, uniqueCode: true, academicYearId: true, campusId: true } },
        academicYear: { select: { id: true, label: true, isClosed: true, startDate: true } },
      },
    })
    if (!enrollment) {
      throw new NotFoundException("Enrollment not found in this academic year.")
    }
    if (enrollment.academicYear.isClosed) {
      throw new BadRequestException(
        `Academic year "${enrollment.academicYear.label}" is closed and strictly read-only.`,
      )
    }

    const effectiveDateStr = (dto.effectiveDate || schoolDate()).trim()
    if (!DATE_RE.test(effectiveDateStr)) {
      throw new BadRequestException("effectiveDate must be YYYY-MM-DD.")
    }
    const effectiveDate = new Date(`${effectiveDateStr}T00:00:00Z`)

    const desiredIds = Array.from(
      new Set((dto.courseIds || []).map((id) => id.trim()).filter(Boolean)),
    )

    if (desiredIds.length > 0) {
      const validCourses = await this.prisma.course.findMany({
        where: { id: { in: desiredIds }, deletedAt: null },
        select: { id: true },
      })
      if (validCourses.length !== desiredIds.length) {
        const foundSet = new Set(validCourses.map((c) => c.id))
        const missing = desiredIds.filter((id) => !foundSet.has(id))
        throw new BadRequestException(`Unknown subject ID(s): ${missing.join(", ")}`)
      }
    }

    const actorEmail = actor.actorEmail || "academic@hinthar.edu.mm"
    const cleanReason = (dto.reason || "").trim().slice(0, 500) || null

    const changes = await this.prisma.$transaction(async (tx) => {
      const currentActive = await tx.studentSubjectEnrollment.findMany({
        where: {
          enrollmentId: enrollment.id,
          effectiveTo: null,
          deletedAt: null,
        },
        include: { course: { select: { id: true, courseCode: true, title: true } } },
      })

      const currentByCourseId = new Map(currentActive.map((r) => [r.courseId, r]))
      const desiredSet = new Set(desiredIds)

      const dropped: string[] = []
      const added: string[] = []

      // 1. Close dropped subject rows (keep full history — never delete!)
      for (const activeRow of currentActive) {
        if (!desiredSet.has(activeRow.courseId)) {
          await tx.studentSubjectEnrollment.update({
            where: { id: activeRow.id },
            data: {
              effectiveTo: effectiveDate,
              status: "DROPPED",
              changedBy: actorEmail,
              reason: cleanReason || "Dropped subject",
            },
          })
          dropped.push(activeRow.course.title)
        }
      }

      // 2. Open new rows for newly added subjects (effectiveTo = NULL)
      for (const courseId of desiredIds) {
        if (!currentByCourseId.has(courseId)) {
          const created = await tx.studentSubjectEnrollment.create({
            data: {
              enrollmentId: enrollment.id,
              studentId: enrollment.studentId,
              courseId,
              classId: enrollment.classId,
              academicYearId: enrollment.academicYearId,
              campusId: enrollment.campusId ?? enrollment.student.campusId ?? null,
              effectiveFrom: effectiveDate,
              effectiveTo: null,
              status: "ACTIVE",
              changedBy: actorEmail,
              reason: cleanReason || "Added subject",
            },
            include: { course: { select: { title: true } } },
          })
          added.push(created.course.title)
        }
      }

      // 3. Sync Student.courses for current open year so existing attendance/timetables stay aligned
      if (enrollment.student.academicYearId === academicYearId) {
        await tx.student.update({
          where: { id: enrollment.studentId },
          data: {
            courseId: desiredIds[0] || null,
            courses: { set: desiredIds.map((id) => ({ id })) },
          },
        })
      }

      const history = await tx.studentSubjectEnrollment.findMany({
        where: { enrollmentId: enrollment.id, deletedAt: null },
        include: { course: { select: { id: true, courseCode: true, title: true } } },
        orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
      })

      return { added, dropped, history }
    })

    await this.auditService.record({
      actorId: actor.actorId ?? null,
      actorEmail,
      actorRole: actor.actorRole ?? null,
      method: "PUT",
      path: `/api/v1/academics/years/${academicYearId}/enrollments/${enrollmentId}/subjects`,
      entity: "enrollment_subjects",
      entityId: enrollmentId,
      action: "UPDATE_ENROLLMENT_SUBJECTS",
      payloadJson: JSON.stringify({
        studentCode: enrollment.student.uniqueCode,
        effectiveDate: effectiveDateStr,
        added: changes.added,
        dropped: changes.dropped,
        reason: cleanReason,
      }),
      ip: actor.ip ?? null,
    })

    return {
      enrollmentId: enrollment.id,
      effectiveDate: effectiveDateStr,
      added: changes.added,
      dropped: changes.dropped,
      currentSubjects: changes.history
        .filter((h) => h.effectiveTo === null)
        .map((h) => ({
          courseId: h.courseId,
          courseCode: h.course.courseCode,
          title: h.course.title,
        })),
      subjectHistory: changes.history.map((h) => ({
        id: h.id,
        courseId: h.courseId,
        courseCode: h.course.courseCode,
        title: h.course.title,
        startDate: formatDateOnly(h.effectiveFrom) || effectiveDateStr,
        endDate: formatDateOnly(h.effectiveTo),
        status: h.status,
        changedBy: h.changedBy ?? null,
        reason: h.reason ?? null,
      })),
    }
  }

  async getEnrollmentSubjectHistory(academicYearId: string, enrollmentId: string) {
    const year = await this.prisma.academicYear.findUnique({
      where: { id: academicYearId },
      select: { id: true, label: true, isClosed: true, startDate: true },
    })
    if (!year) throw new NotFoundException("Academic year not found.")

    if (year.isClosed) {
      const snap = await this.prisma.enrollmentSnapshot.findUnique({
        where: { enrollmentId },
      })
      if (!snap || snap.academicYearId !== academicYearId) {
        throw new NotFoundException("Archived enrollment snapshot not found.")
      }
      return {
        enrollmentId,
        isClosed: true,
        currentSubjects: Array.isArray(snap.finalSubjectsJson)
          ? (snap.finalSubjectsJson as unknown as SubjectChipItem[])
          : [],
        subjectHistory: Array.isArray(snap.subjectHistoryJson)
          ? (snap.subjectHistoryJson as unknown as SubjectHistoryItem[])
          : [],
      }
    }

    const rows = await this.prisma.studentSubjectEnrollment.findMany({
      where: { enrollmentId, academicYearId, deletedAt: null },
      include: { course: { select: { id: true, courseCode: true, title: true } } },
      orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
    })

    return {
      enrollmentId,
      isClosed: false,
      currentSubjects: rows
        .filter((r) => r.effectiveTo === null)
        .map((r) => ({
          courseId: r.courseId,
          courseCode: r.course.courseCode,
          title: r.course.title,
        })),
      subjectHistory: rows.map((r) => ({
        id: r.id,
        courseId: r.courseId,
        courseCode: r.course.courseCode,
        title: r.course.title,
        startDate: formatDateOnly(r.effectiveFrom) || year.startDate,
        endDate: formatDateOnly(r.effectiveTo),
        status: r.status,
        changedBy: r.changedBy ?? null,
        reason: r.reason ?? null,
      })),
    }
  }

  private fallbackCoursesFromStudent(student: {
    courses?: Array<{ id: string; courseCode: string; title: string }>
    course?: { id: string; courseCode: string; title: string } | null
  }): SubjectChipItem[] {
    const map = new Map<string, SubjectChipItem>()
    for (const c of student.courses || []) {
      map.set(c.id, { courseId: c.id, courseCode: c.courseCode, title: c.title })
    }
    if (student.course && !map.has(student.course.id)) {
      map.set(student.course.id, {
        courseId: student.course.id,
        courseCode: student.course.courseCode,
        title: student.course.title,
      })
    }
    return Array.from(map.values()).sort((a, b) => a.title.localeCompare(b.title))
  }

  private resolveDisplaySubjects(
    subjectEnrollments: Array<{
      courseId: string
      effectiveTo: Date | null
      status: string
      course: { id: string; courseCode: string; title: string }
    }>,
    student: {
      courses?: Array<{ id: string; courseCode: string; title: string }>
      course?: { id: string; courseCode: string; title: string } | null
    },
    normalizedStatus: "ACTIVE" | "FROZEN" | "INACTIVE",
  ): SubjectChipItem[] {
    if (subjectEnrollments.length === 0) {
      return this.fallbackCoursesFromStudent(student)
    }

    const active = subjectEnrollments.filter((se) => se.effectiveTo === null)
    if (active.length > 0) {
      return active
        .map((se) => ({
          courseId: se.courseId,
          courseCode: se.course.courseCode,
          title: se.course.title,
        }))
        .sort((a, b) => a.title.localeCompare(b.title))
    }

    // For INACTIVE (left school) students whose active subjects were closed on their leave date,
    // show their last active subjects as chips on their greyed-out row (approved in Step 1 Q3).
    if (normalizedStatus === "INACTIVE") {
      const endedOnInactive = subjectEnrollments.filter(
        (se) => se.status === "ENDED_INACTIVE" && se.effectiveTo !== null,
      )
      const pool = endedOnInactive.length > 0 ? endedOnInactive : subjectEnrollments
      const maxEnd = Math.max(
        ...pool.map((se) => (se.effectiveTo ? se.effectiveTo.getTime() : 0)),
      )
      const latest = pool.filter(
        (se) => (se.effectiveTo ? se.effectiveTo.getTime() : 0) === maxEnd,
      )
      const dedup = new Map<string, SubjectChipItem>()
      for (const se of latest) {
        dedup.set(se.courseId, {
          courseId: se.courseId,
          courseCode: se.course.courseCode,
          title: se.course.title,
        })
      }
      return Array.from(dedup.values()).sort((a, b) => a.title.localeCompare(b.title))
    }

    return []
  }
}
