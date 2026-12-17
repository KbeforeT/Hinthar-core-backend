import { Injectable, NotFoundException } from "@nestjs/common"
import { resolveScopedCampusId, type RequestScope } from "../common/guards/scope.guard"
import { getSchoolTimeParts, schoolDate } from "../common/utils/date.util"
import { computePayrollCutoffWindow } from "../common/utils/payroll-window.util"
import { PrismaService } from "../prisma/prisma.service"
import { TeachingHoursService } from "../teaching-hours/teaching-hours.service"
import { buildCsvBuffer } from "./csv.util"
import { buildReportPdfBuffer } from "./simple-pdf.util"

function schoolTimestamp(): string {
  const date = schoolDate()
  const parts = getSchoolTimeParts()
  const hh = String(parts.hour).padStart(2, "0")
  const mm = String(parts.minute).padStart(2, "0")
  return `${date} ${hh}:${mm} (Asia/Yangon)`
}

function sanitizeFilenamePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48) || "report"
}

export { computePayrollCutoffWindow } from "../common/utils/payroll-window.util"

function shiftDateString(dateStr: string, deltaDays: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + deltaDays)
  return d.toISOString().slice(0, 10)
}

@Injectable()
export class ReportsDetailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly teachingHours: TeachingHoursService,
  ) {}

  async getTeacherYearDetail(
    academicYearId: string,
    teacherId: string,
    scope?: RequestScope,
  ) {
    const campusId = resolveScopedCampusId(scope)
    const [year, teacher] = await Promise.all([
      this.prisma.academicYear.findUnique({ where: { id: academicYearId } }),
      this.prisma.teacher.findFirst({ where: { id: teacherId, deletedAt: null } }),
    ])
    if (!year) throw new NotFoundException("Academic year not found")
    if (!teacher) throw new NotFoundException("Teacher not found")

    const rows = await this.prisma.teacherSessionAttendance.findMany({
      where: {
        teacherId,
        deletedAt: null,
        session: {
          deletedAt: null,
          schedule: {
            classGroup: {
              academicYearId,
              ...(campusId ? { campusId } : {}),
            },
          },
        },
      },
      include: {
        session: {
          include: {
            schedule: {
              include: {
                classGroup: { select: { classCode: true, title: true } },
                course: { select: { courseCode: true, title: true } },
              },
            },
          },
        },
      },
      orderBy: [{ session: { date: "asc" } }, { session: { startTime: "asc" } }],
    })

    const keyCounts = new Map<string, number>()
    for (const r of rows) {
      const k = `${r.teacherId}|${r.session.date}|${r.session.startTime}|${r.session.endTime}`
      keyCounts.set(k, (keyCounts.get(k) ?? 0) + 1)
    }

    const seenKeys = new Set<string>()
    let countedSessions = 0
    let countedMinutes = 0
    let present = 0
    let leave = 0
    let absent = 0

    const detailRows = rows.map((r) => {
      const key = `${r.teacherId}|${r.session.date}|${r.session.startTime}|${r.session.endTime}`
      const isCombinedDuplicate = seenKeys.has(key)
      const isCombinedSession = (keyCounts.get(key) ?? 0) > 1
      if (!isCombinedDuplicate) {
        seenKeys.add(key)
        countedSessions++
        const st = (r.status || "").toUpperCase()
        if (st === "ABSENT") absent++
        else if (st === "LEAVE" || st === "EXCUSED") leave++
        else {
          present++
          countedMinutes += r.minutesTaught ?? 0
        }
      }
      return {
        sessionId: r.sessionId,
        date: r.session.date,
        startTime: r.session.startTime,
        endTime: r.session.endTime,
        classLabel: `${r.session.schedule.classGroup.classCode} - ${r.session.schedule.classGroup.title}`,
        courseLabel: r.session.schedule.course?.title || r.session.subject || "-",
        status: r.status,
        arrivedAt: r.arrivedAt ?? "-",
        leftAt: r.leftAt ?? "-",
        minutesTaught: r.minutesTaught ?? 0,
        note: r.note ?? "",
        isCombinedSession,
        isCombinedDuplicate,
      }
    })

    return {
      generatedAt: schoolTimestamp(),
      academicYear: {
        id: year.id,
        label: year.label,
        isClosed: year.isClosed,
      },
      teacher: {
        id: teacher.id,
        teacherCode: teacher.teacherCode,
        fullName: teacher.fullName,
      },
      summary: {
        rawRows: detailRows.length,
        dedupedSessions: countedSessions,
        present,
        leave,
        absent,
        hoursTaught: Math.round((countedMinutes / 60) * 100) / 100,
      },
      rows: detailRows,
    }
  }

  async buildTeacherYearDetailPdf(
    academicYearId: string,
    teacherId: string,
    actorLabel: string,
    scope?: RequestScope,
  ): Promise<{ filename: string; buffer: Buffer }> {
    const detail = await this.getTeacherYearDetail(academicYearId, teacherId, scope)
    const buffer = buildReportPdfBuffer({
      title: "Hinthar Education - Teacher Yearly Detail",
      subtitle: `${detail.academicYear.label}  |  ${detail.teacher.fullName} (${detail.teacher.teacherCode})`,
      badge: detail.academicYear.isClosed ? "YEAR CLOSED" : "YEAR ACTIVE",
      metaPairs: [
        { label: "Teacher", value: `${detail.teacher.fullName} (${detail.teacher.teacherCode})` },
        { label: "Academic Year", value: detail.academicYear.label },
        { label: "Deduped Sessions", value: `${detail.summary.dedupedSessions} (${detail.summary.rawRows} raw rows)` },
        { label: "Hours Taught", value: `${detail.summary.hoursTaught} hours` },
        { label: "Present/Leave/Abs", value: `${detail.summary.present} / ${detail.summary.leave} / ${detail.summary.absent}` },
        { label: "Generated", value: detail.generatedAt },
      ],
      sections: [
        {
          title: "Session-by-Session Teaching Log",
          headers: ["Date", "Time", "Class", "Subject", "Status", "Min", "Combined"],
          columnWidths: [1.1, 1.1, 1.3, 1.8, 0.85, 0.6, 0.9],
          rows: detail.rows.map((r) => [
            r.date,
            `${r.startTime}-${r.endTime}`,
            r.classLabel,
            r.courseLabel,
            r.status,
            String(r.minutesTaught),
            r.isCombinedDuplicate ? "DUP(0x)" : r.isCombinedSession ? "COMB(1x)" : "-",
          ]),
          emptyMessage: "No teacher attendance sessions recorded for this year.",
        },
      ],
      footerNote: `Traceable teacher log by ${actorLabel} on ${detail.generatedAt}. Combined classes deduplicated.`,
    })
    const filename = `teacher-detail_${sanitizeFilenamePart(detail.academicYear.label)}_${sanitizeFilenamePart(detail.teacher.teacherCode)}.pdf`
    return { filename, buffer }
  }

  async getPayrollCutoffReport(month?: string, scope?: RequestScope) {
    const window = computePayrollCutoffWindow(month)
    const campusId = resolveScopedCampusId(scope)

    // The cutoff reuses the same calculator as the Teaching Hours report, so a
    // combined class is counted once and only taught statuses get minutes.
    const result = await this.teachingHours.getTeachingHours({
      from: window.from,
      to: window.to,
      ...(campusId ? { campusId } : {}),
    })
    const markedRows = result.rows.filter((row) => row.status !== "UNKNOWN")
    const sessionIds = [...new Set(markedRows.flatMap((row) => row.sessionIds))]
    const teacherIds = [...new Set(markedRows.map((row) => row.teacherId))]

    const [attendanceRows, teachers] = await Promise.all([
      this.prisma.teacherSessionAttendance.findMany({
        where: { deletedAt: null, sessionId: { in: sessionIds } },
        select: {
          sessionId: true,
          arrivedAt: true,
          leftAt: true,
          minutesTaught: true,
          note: true,
        },
      }),
      this.prisma.teacher.findMany({
        where: { id: { in: teacherIds } },
        select: { id: true, teacherCode: true, fullName: true, hourlyRate: true },
      }),
    ])
    const attendanceBySession = new Map(attendanceRows.map((row) => [row.sessionId, row]))
    const teacherById = new Map(teachers.map((teacher) => [teacher.id, teacher]))

    const detailRows = markedRows.map((row) => {
      const attendance = row.sessionIds
        .map((id) => attendanceBySession.get(id))
        .find((value) => value !== undefined)
      const teacher = teacherById.get(row.teacherId)
      const hourlyRate = teacher?.hourlyRate ?? 0
      const countedMinutes = row.minutes

      return {
        sessionId: row.sessionId,
        date: row.date,
        timeRange: `${row.startTime}-${row.endTime}`,
        teacherId: row.teacherId,
        teacherCode: row.teacherCode ?? teacher?.teacherCode ?? "-",
        teacherName: teacher?.fullName ?? row.teacherName,
        classLabel: row.classLabel,
        subject: row.subjectTitle,
        status: row.status,
        arrivedAt: attendance?.arrivedAt ?? "-",
        leftAt: attendance?.leftAt ?? "-",
        minutesTaught: attendance?.minutesTaught ?? 0,
        countedMinutes,
        hourlyRate,
        estPayMmk: Math.round((countedMinutes / 60) * hourlyRate),
        // Rows are already deduped by the calculator, so no duplicate remains.
        isCombinedDuplicate: false,
        note: attendance?.note ?? "",
      }
    })

    const totalCountedMinutes = detailRows.reduce((s, r) => s + r.countedMinutes, 0)
    const totalPayMmk = detailRows.reduce((s, r) => s + r.estPayMmk, 0)

    return {
      generatedAt: schoolTimestamp(),
      cutoff: window,
      summary: {
        rawSessionRows: attendanceRows.length,
        dedupedSessions: detailRows.length,
        totalHours: Math.round((totalCountedMinutes / 60) * 100) / 100,
        totalEstPayMmk: totalPayMmk,
      },
      rows: detailRows,
    }
  }

  async buildPayrollCutoffPdf(month: string | undefined, actorLabel: string, scope?: RequestScope) {
    const report = await this.getPayrollCutoffReport(month, scope)
    const buffer = buildReportPdfBuffer({
      title: "Hinthar Education - 25th Payroll Cutoff",
      subtitle: `Month: ${report.cutoff.month}  |  Window: ${report.cutoff.from} to ${report.cutoff.to}`,
      badge: "PAYROLL CUTOFF",
      metaPairs: [
        { label: "Payroll Month", value: report.cutoff.month },
        { label: "Cutoff Window", value: `${report.cutoff.from} to ${report.cutoff.to}` },
        { label: "Deduped Sessions", value: `${report.summary.dedupedSessions} (${report.summary.rawSessionRows} rows)` },
        { label: "Total Hours", value: `${report.summary.totalHours} hours` },
        { label: "Total Est. Pay", value: `${report.summary.totalEstPayMmk.toLocaleString("en-US")} MMK` },
        { label: "Generated", value: report.generatedAt },
      ],
      sections: [
        {
          title: "Session-by-Session Handover Sheet (Combined Classes Deduplicated)",
          headers: ["Date", "Time", "Teacher", "Class", "Status", "Min", "Pay (MMK)"],
          columnWidths: [1.0, 1.0, 1.8, 1.1, 0.8, 0.6, 1.1],
          rows: report.rows.map((r) => [
            r.date,
            r.timeRange,
            `${r.teacherName} (${r.teacherCode})`,
            r.classLabel,
            r.isCombinedDuplicate ? `${r.status} [DUP]` : r.status,
            String(r.countedMinutes),
            r.estPayMmk.toLocaleString("en-US"),
          ]),
          emptyMessage: "No teacher attendance records inside this cutoff window.",
        },
      ],
      footerNote: `Payroll cutoff handover prepared by ${actorLabel} on ${report.generatedAt}.`,
    })
    return { filename: `payroll-cutoff_${report.cutoff.month}.pdf`, buffer }
  }

  async buildPayrollCutoffCsv(month: string | undefined, scope?: RequestScope) {
    const report = await this.getPayrollCutoffReport(month, scope)
    const buffer = buildCsvBuffer(
      [
        "Date",
        "Time",
        "Teacher Code",
        "Teacher Name",
        "Class",
        "Subject",
        "Status",
        "Arrived",
        "Left",
        "Raw Minutes",
        "Counted Minutes",
        "Combined Duplicate",
        "Hourly Rate (MMK)",
        "Est Pay (MMK)",
        "Note",
      ],
      report.rows.map((r) => [
        r.date,
        r.timeRange,
        r.teacherCode,
        r.teacherName,
        r.classLabel,
        r.subject,
        r.status,
        r.arrivedAt,
        r.leftAt,
        r.minutesTaught,
        r.countedMinutes,
        r.isCombinedDuplicate ? "YES" : "NO",
        r.hourlyRate,
        r.estPayMmk,
        r.note,
      ]),
    )
    return { filename: `payroll-cutoff_${report.cutoff.month}.csv`, buffer }
  }

  /**
   * Shwe Padauk Student Service rule:
   * Flag students with >= minAbsentDays (default 3) unexcused ABSENT days in the last N days (default 7).
   */
  async getWeeklyAbsenceAlert(days = 7, minAbsentDays = 3, scope?: RequestScope) {
    const safeDays = Math.min(Math.max(Number(days) || 7, 1), 30)
    const safeMin = Math.min(Math.max(Number(minAbsentDays) || 3, 1), 14)
    const to = schoolDate()
    const from = shiftDateString(to, -(safeDays - 1))
    const campusId = resolveScopedCampusId(scope)

    const absentRows = await this.prisma.studentSessionAttendance.findMany({
      where: {
        deletedAt: null,
        status: { equals: "ABSENT", mode: "insensitive" },
        session: {
          deletedAt: null,
          date: { gte: from, lte: to },
        },
        student: {
          deletedAt: null,
          ...(campusId ? { campusId } : {}),
        },
      },
      include: {
        student: {
          include: {
            parent: { select: { name: true, phone: true } },
          },
        },
        session: {
          select: {
            date: true,
            schedule: { select: { classGroup: { select: { classCode: true, title: true } } } },
          },
        },
      },
      orderBy: [{ session: { date: "desc" } }],
    })

    const byStudent = new Map<
      number,
      {
        studentId: number
        uniqueCode: string
        name: string
        classLabel: string
        parentName: string | null
        parentPhone: string | null
        absentDates: Set<string>
        absentSessionCount: number
      }
    >()

    for (const row of absentRows) {
      let agg = byStudent.get(row.studentId)
      if (!agg) {
        const cls = row.session.schedule.classGroup
        agg = {
          studentId: row.studentId,
          uniqueCode: row.student.uniqueCode,
          name: row.student.name,
          classLabel: cls ? `${cls.classCode} - ${cls.title}` : row.student.className || "-",
          parentName: row.student.parent?.name ?? null,
          parentPhone: row.student.parent?.phone ?? row.student.guardianContact ?? null,
          absentDates: new Set<string>(),
          absentSessionCount: 0,
        }
        byStudent.set(row.studentId, agg)
      }
      agg.absentDates.add(row.session.date)
      agg.absentSessionCount++
    }

    const alerts = Array.from(byStudent.values())
      .filter((a) => a.absentDates.size >= safeMin)
      .map((a) => ({
        studentId: a.studentId,
        uniqueCode: a.uniqueCode,
        name: a.name,
        classLabel: a.classLabel,
        parentName: a.parentName,
        parentPhone: a.parentPhone,
        absentDayCount: a.absentDates.size,
        absentSessionCount: a.absentSessionCount,
        absentDates: Array.from(a.absentDates).sort(),
      }))
      .sort((a, b) => b.absentDayCount - a.absentDayCount)

    return {
      generatedAt: schoolTimestamp(),
      window: { from, to, days: safeDays, minAbsentDays: safeMin },
      count: alerts.length,
      alerts,
    }
  }
}
