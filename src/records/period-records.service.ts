import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common"
import { StaffRole, type Prisma } from "@prisma/client"
import { resolveScopedCampusId, type RequestScope } from "../common/guards/scope.guard"
import { getSchoolTimeParts, schoolDate } from "../common/utils/date.util"
import { yangonMonthUtcRange } from "../finance/finance.service"
import { PrismaService } from "../prisma/prisma.service"
import { computeSnapshotHash } from "../reports/reports-snapshot.service"

const FINANCE_ROLES: readonly StaffRole[] = [
  StaffRole.SUPER_ADMIN,
  StaffRole.ADMIN,
  StaffRole.FINANCE_ADMIN,
]

export function canSeeFinancialFields(role?: StaffRole | string | null): boolean {
  if (!role) return false
  return FINANCE_ROLES.includes(role as StaffRole)
}

export function previousMonthKey(currentMonth: string): string {
  const [yStr, mStr] = currentMonth.split("-")
  const y = Number(yStr)
  const m = Number(mStr)
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) {
    throw new BadRequestException("month must be YYYY-MM")
  }
  const py = m === 1 ? y - 1 : y
  const pm = m === 1 ? 12 : m - 1
  return `${py}-${String(pm).padStart(2, "0")}`
}

export function monthDateBounds(periodKey: string): { from: string; to: string } {
  if (!/^\d{4}-\d{2}$/.test(periodKey)) {
    throw new BadRequestException("month must be YYYY-MM")
  }
  const [yStr, mStr] = periodKey.split("-")
  const y = Number(yStr)
  const m = Number(mStr)
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return {
    from: `${periodKey}-01`,
    to: `${periodKey}-${String(lastDay).padStart(2, "0")}`,
  }
}

export function stripRestrictedFields(
  subjectType: string,
  payload: Record<string, unknown>,
  role?: StaffRole | string | null,
): Record<string, unknown> {
  if (canSeeFinancialFields(role)) return payload
  const copy = { ...payload }
  if (subjectType === "SCHOOL" || subjectType === "STUDENT") {
    delete copy.finance
  }
  if (subjectType === "TEACHER" || subjectType === "SCHOOL") {
    delete copy.payroll
  }
  return copy
}

@Injectable()
export class PeriodRecordsService {
  constructor(private readonly prisma: PrismaService) {}

  async generateMonthRecords(
    month: string,
    opts?: { academicYearId?: string; campusId?: string },
  ) {
    const { from, to } = monthDateBounds(month)
    const { start, end } = yangonMonthUtcRange(month)
    const campusId = opts?.campusId ?? null
    const campusFilter = campusId ? { campusId } : {}
    const generatedAt = `${schoolDate()} ${String(getSchoolTimeParts().hour).padStart(2, "0")}:${String(getSchoolTimeParts().minute).padStart(2, "0")} (Asia/Yangon)`

    const [enrollments, studentAttRows, checkInRows, teacherAttRows, examMarks, notices, invoices, payments] =
      await Promise.all([
        this.prisma.studentEnrollment.findMany({
          where: {
            deletedAt: null,
            ...campusFilter,
            ...(opts?.academicYearId ? { academicYearId: opts.academicYearId } : {}),
            student: { deletedAt: null },
          },
          include: {
            student: { select: { id: true, uniqueCode: true, name: true } },
            classGroup: { select: { id: true, classCode: true, title: true } },
            academicYear: { select: { id: true, label: true } },
          },
          orderBy: [{ classGroup: { classCode: "asc" } }, { student: { uniqueCode: "asc" } }],
        }),
        this.prisma.studentSessionAttendance.findMany({
          where: {
            deletedAt: null,
            session: {
              deletedAt: null,
              date: { gte: from, lte: to },
              ...(campusId ? { schedule: { classGroup: { campusId } } } : {}),
            },
          },
          include: {
            session: {
              select: {
                date: true,
                startTime: true,
                endTime: true,
                schedule: {
                  select: {
                    classGroup: { select: { classCode: true, title: true } },
                    course: { select: { courseCode: true, title: true } },
                  },
                },
              },
            },
          },
          orderBy: [{ session: { date: "asc" } }, { session: { startTime: "asc" } }],
        }),
        this.prisma.checkIn.findMany({
          where: {
            deletedAt: null,
            date: { gte: from, lte: to },
            ...campusFilter,
          },
          orderBy: { date: "asc" },
        }),
        this.prisma.teacherSessionAttendance.findMany({
          where: {
            deletedAt: null,
            session: {
              deletedAt: null,
              date: { gte: from, lte: to },
              ...(campusId ? { schedule: { classGroup: { campusId } } } : {}),
            },
          },
          include: {
            teacher: { select: { id: true, teacherCode: true, fullName: true, hourlyRate: true } },
            session: {
              select: {
                date: true,
                startTime: true,
                endTime: true,
                subject: true,
                schedule: {
                  select: {
                    classGroup: { select: { classCode: true, title: true } },
                    course: { select: { title: true } },
                  },
                },
              },
            },
          },
          orderBy: [{ session: { date: "asc" } }, { session: { startTime: "asc" } }],
        }),
        this.prisma.examMark.findMany({
          where: {
            exam: {
              deletedAt: null,
              examDate: { gte: from, lte: to },
              ...campusFilter,
            },
          },
          include: {
            exam: { select: { title: true, examDate: true, maxMarks: true, course: { select: { title: true } } } },
          },
        }),
        this.prisma.studentNotice.findMany({
          where: {
            deletedAt: null,
            createdAt: { gte: start, lt: end },
            ...campusFilter,
          },
          select: { id: true, studentId: true, category: true, severity: true, title: true, createdAt: true },
        }),
        this.prisma.studentInvoice.findMany({
          where: {
            deletedAt: null,
            createdAt: { gte: start, lt: end },
            ...campusFilter,
          },
          select: { studentId: true, invoiceNo: true, totalMmk: true, paidMmk: true, status: true },
        }),
        this.prisma.invoicePayment.findMany({
          where: {
            paidAt: { gte: start, lt: end },
            invoice: campusId ? { campusId, deletedAt: null } : { deletedAt: null },
          },
          select: { amountMmk: true, method: true, reference: true, paidAt: true, invoice: { select: { invoiceNo: true, studentId: true } } },
        }),
      ])

    const upsertRecord = async (
      subjectType: "SCHOOL" | "STUDENT" | "TEACHER",
      subjectId: string,
      payload: Record<string, unknown>,
      rowCount: number,
    ) => {
      const hash = computeSnapshotHash(payload)
      const existing = await this.prisma.periodRecord.findUnique({
        where: {
          subjectType_subjectId_periodType_periodKey: {
            subjectType,
            subjectId,
            periodType: "MONTH",
            periodKey: month,
          },
        },
        select: { id: true, sealedAt: true },
      })
      // Never overwrite an already-sealed record
      if (existing?.sealedAt) return { skippedSealed: true, id: existing.id }

      const saved = await this.prisma.periodRecord.upsert({
        where: {
          subjectType_subjectId_periodType_periodKey: {
            subjectType,
            subjectId,
            periodType: "MONTH",
            periodKey: month,
          },
        },
        update: {
          academicYearId: opts?.academicYearId ?? null,
          campusId,
          payloadJson: payload as Prisma.InputJsonValue,
          rowCount,
          hash,
          generatedAt: new Date(),
        },
        create: {
          subjectType,
          subjectId,
          periodType: "MONTH",
          periodKey: month,
          academicYearId: opts?.academicYearId ?? null,
          campusId,
          payloadJson: payload as Prisma.InputJsonValue,
          rowCount,
          hash,
        },
        select: { id: true },
      })
      return { skippedSealed: false, id: saved.id }
    }

    // Group student data
    const studentAttMap = new Map<number, typeof studentAttRows>()
    for (const r of studentAttRows) {
      const arr = studentAttMap.get(r.studentId) ?? []
      arr.push(r)
      studentAttMap.set(r.studentId, arr)
    }
    const checkInMap = new Map<number, typeof checkInRows>()
    for (const c of checkInRows) {
      const arr = checkInMap.get(c.studentId) ?? []
      arr.push(c)
      checkInMap.set(c.studentId, arr)
    }
    const marksMap = new Map<number, typeof examMarks>()
    for (const m of examMarks) {
      const arr = marksMap.get(m.studentId) ?? []
      arr.push(m)
      marksMap.set(m.studentId, arr)
    }
    const noticeMap = new Map<number, typeof notices>()
    for (const n of notices) {
      const arr = noticeMap.get(n.studentId) ?? []
      arr.push(n)
      noticeMap.set(n.studentId, arr)
    }

    let createdOrUpdated = 0
    let skippedSealed = 0
    let leftInMonth = 0
    let activeCount = 0

    for (const enr of enrollments) {
      const isFrozen = (enr.status || "").toUpperCase() === "FROZEN"
      if (isFrozen) leftInMonth++
      else activeCount++

      const sAtt = (studentAttMap.get(enr.studentId) ?? []).filter(
        (r) => !enr.leftAt || r.session.date <= enr.leftAt,
      )
      const sChecks = (checkInMap.get(enr.studentId) ?? []).filter(
        (c) => !enr.leftAt || c.date <= enr.leftAt,
      )
      const sMarks = marksMap.get(enr.studentId) ?? []
      const sNotices = noticeMap.get(enr.studentId) ?? []
      const sInvoices = invoices.filter((i) => i.studentId === enr.studentId)
      const sPayments = payments.filter((p) => p.invoice.studentId === enr.studentId)

      const payload: Record<string, unknown> = {
        periodKey: month,
        window: { from, to },
        generatedAt,
        student: {
          id: enr.student.id,
          uniqueCode: enr.student.uniqueCode,
          name: enr.student.name,
          classLabel: enr.classGroup ? `${enr.classGroup.classCode} - ${enr.classGroup.title}` : enr.className || "-",
          academicYear: enr.academicYear?.label ?? null,
          status: enr.status,
          leftAt: enr.leftAt ?? null,
          leftReason: enr.leftReason ?? null,
        },
        attendance: sAtt.map((r) => ({
          date: r.session.date,
          time: `${r.session.startTime}-${r.session.endTime}`,
          course: r.session.schedule.course?.title ?? "-",
          status: r.status,
          note: r.note ?? "",
          markedBy: r.markedBy ?? "-",
        })),
        checkIns: sChecks.map((c) => ({ date: c.date, type: c.checkInType })),
        marks: sMarks.map((m) => ({
          exam: m.exam.title,
          date: m.exam.examDate,
          course: m.exam.course?.title ?? "-",
          obtained: m.obtainedMarks,
          max: m.exam.maxMarks,
          grade: m.gradeLabel ?? "-",
        })),
        notices: sNotices.map((n) => ({ title: n.title, category: n.category, severity: n.severity })),
        finance: {
          invoices: sInvoices,
          payments: sPayments.map((p) => ({
            invoiceNo: p.invoice.invoiceNo,
            amountMmk: p.amountMmk,
            method: p.method,
            reference: p.reference,
            paidAt: p.paidAt.toISOString(),
          })),
        },
      }
      const rowCount = sAtt.length + sChecks.length + sMarks.length + sNotices.length
      const res = await upsertRecord("STUDENT", String(enr.studentId), payload, rowCount)
      if (res.skippedSealed) skippedSealed++
      else createdOrUpdated++
    }

    // Group teacher data (with combined-class deduplication)
    const teacherMap = new Map<string, typeof teacherAttRows>()
    for (const r of teacherAttRows) {
      const arr = teacherMap.get(r.teacherId) ?? []
      arr.push(r)
      teacherMap.set(r.teacherId, arr)
    }

    let schoolDedupedMinutes = 0
    let schoolDedupedSessions = 0
    let schoolTotalPayMmk = 0

    for (const [teacherId, tRows] of teacherMap.entries()) {
      const seen = new Set<string>()
      let dedupedSessions = 0
      let minutesTaught = 0
      const teacher = tRows[0].teacher

      const sessionsPayload = tRows.map((r) => {
        const key = `${r.teacherId}|${r.session.date}|${r.session.startTime}|${r.session.endTime}`
        const isDuplicate = seen.has(key)
        seen.add(key)
        const st = (r.status || "").toUpperCase()
        const countedMin = !isDuplicate && st !== "ABSENT" && st !== "LEAVE" && st !== "EXCUSED" ? (r.minutesTaught ?? 0) : 0
        if (!isDuplicate) {
          dedupedSessions++
          minutesTaught += countedMin
        }
        return {
          date: r.session.date,
          time: `${r.session.startTime}-${r.session.endTime}`,
          classLabel: `${r.session.schedule.classGroup.classCode} - ${r.session.schedule.classGroup.title}`,
          subject: r.session.schedule.course?.title ?? r.session.subject ?? "-",
          status: r.status,
          countedMinutes: countedMin,
          isCombinedDuplicate: isDuplicate,
        }
      })

      const hoursTaught = Math.round((minutesTaught / 60) * 100) / 100
      const estPayMmk = Math.round((minutesTaught / 60) * (teacher.hourlyRate ?? 0))
      schoolDedupedSessions += dedupedSessions
      schoolDedupedMinutes += minutesTaught
      schoolTotalPayMmk += estPayMmk

      const tPayload: Record<string, unknown> = {
        periodKey: month,
        window: { from, to },
        generatedAt,
        teacher: {
          id: teacher.id,
          teacherCode: teacher.teacherCode,
          fullName: teacher.fullName,
        },
        dedupedSessions,
        hoursTaught,
        sessions: sessionsPayload,
        payroll: {
          hourlyRateMmk: teacher.hourlyRate ?? 0,
          estPayMmk,
        },
      }
      const res = await upsertRecord("TEACHER", teacherId, tPayload, sessionsPayload.length)
      if (res.skippedSealed) skippedSealed++
      else createdOrUpdated++
    }

    // SCHOOL record (always created even if month is empty — zero-seal proof)
    const presentAtt = studentAttRows.filter((r) => {
      const s = (r.status || "").toUpperCase()
      return s === "PRESENT" || s === "LATE"
    }).length
    const schoolPayload: Record<string, unknown> = {
      periodKey: month,
      window: { from, to },
      generatedAt,
      students: {
        total: enrollments.length,
        active: activeCount,
        leftFrozen: leftInMonth,
      },
      attendance: {
        totalRecords: studentAttRows.length,
        presentOrLate: presentAtt,
        ratePct:
          studentAttRows.length > 0 ? Math.round((presentAtt / studentAttRows.length) * 1000) / 10 : null,
      },
      teachers: {
        count: teacherMap.size,
        dedupedSessions: schoolDedupedSessions,
        hoursTaught: Math.round((schoolDedupedMinutes / 60) * 100) / 100,
      },
      exams: { markRows: examMarks.length },
      finance: {
        invoiceCount: invoices.length,
        invoicedMmk: invoices.reduce((s, i) => s + i.totalMmk, 0),
        collectedMmk: payments.reduce((s, p) => s + p.amountMmk, 0),
      },
      payroll: {
        totalEstPayMmk: schoolTotalPayMmk,
      },
    }
    const schoolRowCount = studentAttRows.length + teacherAttRows.length + examMarks.length + payments.length
    const schoolRes = await upsertRecord("SCHOOL", campusId || "ALL", schoolPayload, schoolRowCount)
    if (schoolRes.skippedSealed) skippedSealed++
    else createdOrUpdated++

    return {
      periodKey: month,
      window: { from, to },
      createdOrUpdated,
      skippedSealed,
      schoolRecordId: schoolRes.id,
      schoolRowCount,
    }
  }

  async listPeriodRecords(params: {
    periodType?: string
    periodKey?: string
    subjectType?: string
    subjectId?: string
    academicYearId?: string
    scope?: RequestScope
  }) {
    const campusId = resolveScopedCampusId(params.scope)
    const rows = await this.prisma.periodRecord.findMany({
      where: {
        ...(params.periodType ? { periodType: params.periodType } : {}),
        ...(params.periodKey ? { periodKey: params.periodKey } : {}),
        ...(params.subjectType ? { subjectType: params.subjectType } : {}),
        ...(params.subjectId ? { subjectId: params.subjectId } : {}),
        ...(params.academicYearId ? { academicYearId: params.academicYearId } : {}),
        ...(campusId ? { OR: [{ campusId }, { campusId: null }] } : {}),
      },
      orderBy: [{ periodKey: "desc" }, { subjectType: "asc" }, { subjectId: "asc" }],
      take: 250,
      select: {
        id: true,
        subjectType: true,
        subjectId: true,
        periodType: true,
        periodKey: true,
        academicYearId: true,
        campusId: true,
        rowCount: true,
        hash: true,
        generatedAt: true,
        sealedAt: true,
        sealVersion: true,
        docNo: true,
      },
    })
    return { count: rows.length, records: rows }
  }

  async getPeriodRecordById(id: string, role?: StaffRole | string | null) {
    const rec = await this.prisma.periodRecord.findUnique({ where: { id } })
    if (!rec) throw new NotFoundException("Period record not found")

    const expectedHash = computeSnapshotHash(rec.payloadJson)
    const integrity = expectedHash === rec.hash ? "OK" : "TAMPERED"
    const payloadObj =
      rec.payloadJson && typeof rec.payloadJson === "object"
        ? (rec.payloadJson as Record<string, unknown>)
        : {}

    return {
      ...rec,
      integrity,
      payloadJson: stripRestrictedFields(rec.subjectType, payloadObj, role),
    }
  }
}
