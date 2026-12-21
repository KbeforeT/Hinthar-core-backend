import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common"
import { StaffRole } from "@prisma/client"
import { resolveScopedCampusId, type RequestScope } from "../common/guards/scope.guard"
import { getSchoolTimeParts, schoolDate } from "../common/utils/date.util"
import { PrismaService } from "../prisma/prisma.service"
import { buildCsvBuffer } from "./csv.util"
import { buildReportPdfBuffer, type PdfSection } from "./simple-pdf.util"

const FINANCE_ROLES: readonly StaffRole[] = [
  StaffRole.SUPER_ADMIN,
  StaffRole.ADMIN,
  StaffRole.FINANCE_ADMIN,
]

export function canViewFinanceInReports(role?: StaffRole | string | null): boolean {
  if (!role) return false
  return FINANCE_ROLES.includes(role as StaffRole)
}

export function canViewStaffAccountCounts(role?: StaffRole | string | null): boolean {
  return role === StaffRole.SUPER_ADMIN
}

function formatMmk(amount: number): string {
  return `${Math.round(amount).toLocaleString("en-US")} MMK`
}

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

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async getDashboardSummary(
    params: { academicYearId?: string; campusId?: string },
    actorRole: StaffRole,
    scope?: RequestScope,
  ) {
    const campusId = resolveScopedCampusId(scope, params.campusId)
    const years = await this.prisma.academicYear.findMany({
      orderBy: [{ isCurrent: "desc" }, { startDate: "desc" }],
      select: {
        id: true,
        label: true,
        startDate: true,
        endDate: true,
        isCurrent: true,
        isClosed: true,
      },
    })

    const selectedYear =
      (params.academicYearId ? years.find((y) => y.id === params.academicYearId) : undefined) ||
      years.find((y) => y.isCurrent) ||
      years[0] ||
      null

    const yearId = selectedYear?.id ?? null
    const campusFilter = campusId ? { campusId } : {}

    const [
      totalStudents,
      frozenStudents,
      enrollmentsCount,
      classesCount,
      coursesCount,
      teachersCount,
      examsCount,
      examMarksCount,
      attendanceGroups,
      recentEnrollments,
    ] = await Promise.all([
      this.prisma.student.count({ where: { deletedAt: null, ...campusFilter } }),
      yearId
        ? this.prisma.studentEnrollment.count({
            where: {
              deletedAt: null,
              academicYearId: yearId,
              status: "FROZEN",
              ...campusFilter,
            },
          })
        : this.prisma.student.count({ where: { deletedAt: null, isFrozen: true, ...campusFilter } }),
      yearId
        ? this.prisma.studentEnrollment.count({
            where: { deletedAt: null, academicYearId: yearId, ...campusFilter },
          })
        : Promise.resolve(0),
      yearId
        ? this.prisma.classGroup.count({
            where: { deletedAt: null, academicYearId: yearId, ...campusFilter },
          })
        : this.prisma.classGroup.count({ where: { deletedAt: null, ...campusFilter } }),
      this.prisma.course.count(),
      this.prisma.teacher.count({ where: { deletedAt: null, ...campusFilter } }),
      yearId
        ? this.prisma.exam.count({
            where: { deletedAt: null, academicYearId: yearId, ...campusFilter },
          })
        : Promise.resolve(0),
      yearId
        ? this.prisma.examMark.count({
            where: { exam: { deletedAt: null, academicYearId: yearId, ...campusFilter } },
          })
        : Promise.resolve(0),
      yearId
        ? this.prisma.studentSessionAttendance.groupBy({
            by: ["status"],
            where: {
              deletedAt: null,
              session: {
                schedule: {
                  classGroup: {
                    academicYearId: yearId,
                    ...(campusId ? { campusId } : {}),
                  },
                },
              },
            },
            _count: { _all: true },
          })
        : Promise.resolve([]),
      yearId
        ? this.prisma.studentEnrollment.findMany({
            where: { deletedAt: null, academicYearId: yearId, ...campusFilter },
            orderBy: { createdAt: "desc" },
            take: 8,
            select: {
              id: true,
              status: true,
              className: true,
              createdAt: true,
              student: { select: { id: true, uniqueCode: true, name: true } },
              classGroup: { select: { id: true, classCode: true, title: true } },
            },
          })
        : Promise.resolve([]),
    ])

    let totalAttendance = 0
    let presentAttendance = 0
    for (const row of attendanceGroups) {
      const count = row._count._all
      totalAttendance += count
      const status = (row.status || "").toUpperCase()
      if (status === "PRESENT" || status === "LATE") presentAttendance += count
    }
    const attendanceRatePct =
      totalAttendance > 0 ? Math.round((presentAttendance / totalAttendance) * 1000) / 10 : null

    const includeFinance = canViewFinanceInReports(actorRole)
    let finance: {
      invoiceCount: number
      totalInvoicedMmk: number
      totalCollectedMmk: number
      totalOutstandingMmk: number
    } | null = null

    if (includeFinance) {
      const invAgg = await this.prisma.studentInvoice.aggregate({
        where: {
          deletedAt: null,
          ...(yearId ? { academicYearId: yearId } : {}),
          ...campusFilter,
        },
        _count: { _all: true },
        _sum: { totalMmk: true, paidMmk: true },
      })
      const totalInvoicedMmk = invAgg._sum.totalMmk ?? 0
      const totalCollectedMmk = invAgg._sum.paidMmk ?? 0
      finance = {
        invoiceCount: invAgg._count._all,
        totalInvoicedMmk,
        totalCollectedMmk,
        totalOutstandingMmk: Math.max(0, totalInvoicedMmk - totalCollectedMmk),
      }
    }

    let staffAccounts: { totalActive: number; byRole: Record<string, number> } | null = null
    if (canViewStaffAccountCounts(actorRole)) {
      const staffGroups = await this.prisma.staffUser.groupBy({
        by: ["role"],
        where: { isActive: true, ...(campusId ? { OR: [{ campusId }, { role: StaffRole.SUPER_ADMIN }] } : {}) },
        _count: { _all: true },
      })
      const byRole: Record<string, number> = {}
      let totalActive = 0
      for (const g of staffGroups) {
        byRole[g.role] = g._count._all
        totalActive += g._count._all
      }
      staffAccounts = { totalActive, byRole }
    }

    return {
      generatedAt: schoolTimestamp(),
      role: actorRole,
      campusId: campusId ?? null,
      academicYears: years,
      selectedAcademicYear: selectedYear,
      kpis: {
        totalStudents,
        frozenStudents,
        enrollmentsInYear: enrollmentsCount,
        classesInYear: classesCount,
        coursesCount,
        teachersCount,
        examsInYear: examsCount,
        examMarksInYear: examMarksCount,
        attendanceRecordsInYear: totalAttendance,
        attendanceRatePct,
      },
      finance,
      staffAccounts,
      recentEnrollments: recentEnrollments.map((e) => ({
        id: e.id,
        studentId: e.student.id,
        studentCode: e.student.uniqueCode,
        studentName: e.student.name,
        isFrozen: (e.status || "").toUpperCase() === "FROZEN",
        classId: e.classGroup?.id ?? null,
        classLabel: e.classGroup ? `${e.classGroup.classCode} - ${e.classGroup.title}` : e.className || "-",
        status: e.status,
        enrolledAt: e.createdAt,
      })),
    }
  }

  async getStudentYearlyRecord(
    academicYearId: string,
    classId: string,
    studentId: number,
    actorRole: StaffRole,
    actorEmail: string | null,
    scope?: RequestScope,
  ) {
    const campusId = resolveScopedCampusId(scope)
    const [year, classGroup, student] = await Promise.all([
      this.prisma.academicYear.findUnique({ where: { id: academicYearId } }),
      this.prisma.classGroup.findUnique({
        where: { id: classId },
        include: { level: true, campus: true },
      }),
      this.prisma.student.findFirst({
        where: { id: studentId, deletedAt: null },
        include: {
          parent: true,
          level: true,
          major: true,
          campus: true,
          course: true,
          courses: { orderBy: { title: "asc" } },
        },
      }),
    ])

    if (!year) throw new NotFoundException("Academic year not found")
    if (!classGroup || classGroup.deletedAt) throw new NotFoundException("Class not found")
    if (!student) throw new NotFoundException("Student not found")

    if (campusId && student.campusId && student.campusId !== campusId) {
      throw new ForbiddenException("Student belongs to another campus")
    }

    const [enrollment, subjectEnrollments, attendanceRowsAll, checkInRows, examMarks] = await Promise.all([
      this.prisma.studentEnrollment.findUnique({
        where: { studentId_academicYearId: { studentId, academicYearId } },
      }),
      this.prisma.studentSubjectEnrollment.findMany({
        where: { studentId, academicYearId, deletedAt: null },
        include: { course: true },
        orderBy: { effectiveFrom: "asc" },
      }),
      this.prisma.studentSessionAttendance.findMany({
        where: {
          studentId,
          deletedAt: null,
          session: {
            schedule: {
              classId,
              classGroup: { academicYearId },
            },
          },
        },
        include: {
          session: {
            select: {
              date: true,
              startTime: true,
              endTime: true,
              schedule: { select: { course: { select: { title: true, courseCode: true } } } },
            },
          },
        },
        orderBy: [{ session: { date: "desc" } }, { session: { startTime: "desc" } }],
      }),
      this.prisma.checkIn.findMany({
        where: {
          studentId,
          deletedAt: null,
          date: { gte: year.startDate, lte: year.endDate },
        },
        orderBy: { date: "desc" },
        select: {
          id: true,
          date: true,
          checkInType: true,
          timestamp: true,
        },
      }),
      this.prisma.examMark.findMany({
        where: {
          studentId,
          exam: {
            deletedAt: null,
            academicYearId,
            OR: [{ classId }, { classId: null }],
          },
        },
        include: {
          exam: {
            include: { course: { select: { title: true, courseCode: true } } },
          },
        },
        orderBy: [{ exam: { examDate: "asc" } }],
      }),
    ])

    // A yearly record must belong to the class the student was actually enrolled in
    // for that academic year (docs/record-and-seal-design.md, Phase 0).
    if (enrollment?.classId && enrollment.classId !== classId) {
      throw new BadRequestException(
        "Student is enrolled in a different class for this academic year.",
      )
    }
    if (!enrollment) {
      const classEnrollment = await this.prisma.classEnrollment.findUnique({
        where: { studentId_classId: { studentId, classId } },
        select: { deletedAt: true },
      })
      const classBelongsToYear = classGroup.academicYearId === academicYearId
      if (!classBelongsToYear || !classEnrollment || classEnrollment.deletedAt) {
        throw new BadRequestException(
          "Student has no enrollment for this class in the selected academic year.",
        )
      }
    }

    // Attendance stops at the leave date; earlier rows stay and remain correctable.
    const leftAt = enrollment?.status?.toUpperCase() === "FROZEN" ? enrollment.leftAt : null
    const attendanceRows = leftAt
      ? attendanceRowsAll.filter((row) => row.session.date <= leftAt)
      : attendanceRowsAll

    let present = 0
    let late = 0
    let leave = 0
    let absent = 0
    for (const row of attendanceRows) {
      const s = (row.status || "").toUpperCase()
      if (s === "PRESENT") present++
      else if (s === "LATE") late++
      else if (s === "LEAVE" || s === "EXCUSED") leave++
      else absent++
    }
    const totalAtt = attendanceRows.length
    const attendanceRatePct =
      totalAtt > 0 ? Math.round(((present + late) / totalAtt) * 1000) / 10 : null

    const includeFinance = canViewFinanceInReports(actorRole)
    let financeSummary: {
      totalInvoicedMmk: number
      totalPaidMmk: number
      outstandingMmk: number
      invoices: {
        invoiceNo: string
        title: string
        totalMmk: number
        paidMmk: number
        status: string
        dueDate: string | null
      }[]
      payments: {
        invoiceNo: string
        amountMmk: number
        method: string
        reference: string | null
        note: string | null
        recordedBy: string | null
        paidAt: Date
      }[]
    } | null = null

    if (includeFinance) {
      const invoices = await this.prisma.studentInvoice.findMany({
        where: { studentId, academicYearId, deletedAt: null },
        orderBy: { createdAt: "desc" },
        select: {
          invoiceNo: true,
          title: true,
          totalMmk: true,
          paidMmk: true,
          status: true,
          dueDate: true,
          payments: {
            orderBy: { paidAt: "desc" },
            select: {
              amountMmk: true,
              method: true,
              reference: true,
              note: true,
              recordedBy: true,
              paidAt: true,
            },
          },
        },
      })
      const totalInvoicedMmk = invoices.reduce((sum, inv) => sum + inv.totalMmk, 0)
      const totalPaidMmk = invoices.reduce((sum, inv) => sum + inv.paidMmk, 0)
      const payments = invoices.flatMap((inv) =>
        inv.payments.map((p) => ({
          invoiceNo: inv.invoiceNo,
          amountMmk: p.amountMmk,
          method: p.method,
          reference: p.reference,
          note: p.note,
          recordedBy: p.recordedBy,
          paidAt: p.paidAt,
        })),
      )
      financeSummary = {
        totalInvoicedMmk,
        totalPaidMmk,
        outstandingMmk: Math.max(0, totalInvoicedMmk - totalPaidMmk),
        invoices: invoices.map(({ payments: _p, ...rest }) => rest),
        payments,
      }
    }

    return {
      snapshot: {
        generatedAt: schoolTimestamp(),
        generatedBy: actorEmail || actorRole,
        academicYearStatus: year.isClosed ? "CLOSED" : year.isCurrent ? "ACTIVE" : "OPEN",
      },
      academicYear: {
        id: year.id,
        label: year.label,
        startDate: year.startDate,
        endDate: year.endDate,
        isClosed: year.isClosed,
      },
      classGroup: {
        id: classGroup.id,
        classCode: classGroup.classCode,
        title: classGroup.title,
        levelTitle: classGroup.level?.title ?? null,
        campusName: classGroup.campus?.name ?? null,
      },
      student: {
        id: student.id,
        uniqueCode: student.uniqueCode,
        name: student.name,
        email: student.email,
        phone: student.phone,
        isFrozen: enrollment?.status?.toUpperCase() === "FROZEN",
        parentName: student.parent?.name ?? null,
        parentPhone: student.parent?.phone ?? null,
        enrollmentStatus: enrollment?.status ?? "UNRECORDED",
        leftAt: enrollment?.leftAt ?? null,
        leftReason: enrollment?.leftReason ?? null,
        leftDateEstimated: enrollment?.leftDateEstimated ?? false,
      },
      subjects:
        subjectEnrollments.length > 0
          ? subjectEnrollments.map((se) => ({
              courseId: se.courseId,
              courseCode: se.course.courseCode,
              title: se.course.title,
              status: se.status,
            }))
          : Array.from(
              new Map(
                [...(student.courses ?? []), ...(student.course ? [student.course] : [])].map(
                  (c) => [
                    c.id,
                    {
                      courseId: c.id,
                      courseCode: c.courseCode,
                      title: c.title,
                      status: "ACTIVE",
                    },
                  ],
                ),
              ).values(),
            ),
      attendance: {
        totalSessions: totalAtt,
        present,
        late,
        leave,
        absent,
        attendanceRatePct,
      },
      attendanceRows: attendanceRows.map((row) => ({
        id: row.id,
        sessionId: row.sessionId,
        date: row.session.date,
        startTime: row.session.startTime,
        endTime: row.session.endTime,
        courseCode: row.session.schedule.course?.courseCode ?? null,
        courseTitle: row.session.schedule.course?.title ?? null,
        status: row.status,
        note: row.note ?? "",
        markedBy: row.markedBy ?? "-",
        markedAt: row.markedAt,
      })),
      checkInRows: checkInRows.map((c) => ({
        id: c.id,
        date: c.date,
        checkInType: c.checkInType,
        timestamp: c.timestamp,
      })),
      examResults: examMarks.map((m) => ({
        examId: m.examId,
        examTitle: m.exam.title,
        examDate: m.exam.examDate,
        courseCode: m.exam.course?.courseCode ?? null,
        courseTitle: m.exam.course?.title ?? null,
        obtainedMarks: m.obtainedMarks,
        maxMarks: m.exam.maxMarks,
        gradeLabel: m.gradeLabel ?? "-",
        remark: m.remark ?? "",
        enteredBy: m.enteredBy ?? "-",
        updatedAt: m.updatedAt,
      })),
      finance: financeSummary,
    }
  }

  async buildStudentYearlyPdf(
    academicYearId: string,
    classId: string,
    studentId: number,
    actorRole: StaffRole,
    actorEmail: string | null,
    scope?: RequestScope,
  ): Promise<{ filename: string; buffer: Buffer }> {
    const record = await this.getStudentYearlyRecord(
      academicYearId,
      classId,
      studentId,
      actorRole,
      actorEmail,
      scope,
    )

    const sections: PdfSection[] = [
      {
        title: "1. Attendance Summary",
        headers: ["Total Sessions", "Present", "Late", "Leave", "Absent", "Rate"],
        rows: [
          [
            String(record.attendance.totalSessions),
            String(record.attendance.present),
            String(record.attendance.late),
            String(record.attendance.leave),
            String(record.attendance.absent),
            record.attendance.attendanceRatePct !== null
              ? `${record.attendance.attendanceRatePct}%`
              : "N/A",
          ],
        ],
      },
      {
        title: "2. Enrolled Subjects",
        headers: ["Subject Code", "Subject Title", "Status"],
        columnWidths: [1.2, 3.2, 1],
        rows: record.subjects.map((s) => [s.courseCode, s.title, s.status]),
        emptyMessage: "No subject enrollments recorded for this academic year.",
      },
      {
        title: "3. Exam Results & Grades",
        headers: ["Exam", "Subject", "Date", "Score", "Grade", "Remark"],
        columnWidths: [2, 1.8, 1.1, 1, 0.7, 1.4],
        rows: record.examResults.map((e) => [
          e.examTitle,
          e.courseTitle || e.courseCode || "-",
          e.examDate,
          `${e.obtainedMarks} / ${e.maxMarks}`,
          e.gradeLabel,
          e.remark || "-",
        ]),
        emptyMessage: "No exam marks recorded for this academic year and class.",
      },
    ]

    if (record.finance) {
      sections.push({
        title: `4. Finance Summary (Invoiced: ${formatMmk(record.finance.totalInvoicedMmk)} | Paid: ${formatMmk(record.finance.totalPaidMmk)} | Balance: ${formatMmk(record.finance.outstandingMmk)})`,
        headers: ["Invoice No", "Title", "Total", "Paid", "Status", "Due Date"],
        columnWidths: [1.6, 2.2, 1.2, 1.2, 0.9, 1],
        rows: record.finance.invoices.map((inv) => [
          inv.invoiceNo,
          inv.title,
          formatMmk(inv.totalMmk),
          formatMmk(inv.paidMmk),
          inv.status,
          inv.dueDate || "-",
        ]),
        emptyMessage: "No invoices recorded for this academic year.",
      })
      if (record.finance.payments.length > 0) {
        const chronologicalPayments = [...record.finance.payments].sort(
          (a, b) => new Date(a.paidAt).getTime() - new Date(b.paidAt).getTime(),
        )
        sections.push({
          title: "4b. Payment Ledger (Traceable Transactions)",
          headers: ["Invoice No", "Amount", "Method", "Reference", "Recorded By", "Paid At"],
          columnWidths: [1.5, 1.1, 0.9, 1.2, 1.3, 1.2],
          rows: chronologicalPayments.map((p) => [
            p.invoiceNo,
            formatMmk(p.amountMmk),
            p.method,
            p.reference || "-",
            p.recordedBy || "-",
            new Date(p.paidAt).toISOString().slice(0, 10),
          ]),
        })
      }
    }

    const chronologicalAttendance = [...record.attendanceRows].sort((a, b) =>
      `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`),
    )
    sections.push({
      title: `5. Detailed Session Attendance Log (${record.attendanceRows.length})`,
      headers: ["Date", "Time", "Subject", "Status", "Marked By", "Note"],
      columnWidths: [1.0, 1.0, 1.7, 0.85, 1.2, 1.4],
      rows: chronologicalAttendance.map((row) => [
        row.date,
        `${row.startTime}-${row.endTime}`,
        row.courseTitle || row.courseCode || "-",
        row.status,
        row.markedBy || "-",
        row.note || "-",
      ]),
      emptyMessage: "No session attendance rows recorded for this academic year and class.",
    })

    const buffer = buildReportPdfBuffer({
      title: "Hinthar Education - Student Yearly Record",
      subtitle: `${record.academicYear.label}  |  ${record.classGroup.classCode} - ${record.classGroup.title}`,
      badge: `YEAR ${record.snapshot.academicYearStatus}`,
      metaPairs: [
        { label: "Student Name", value: record.student.name },
        { label: "Student Code", value: record.student.uniqueCode },
        { label: "Class / Level", value: `${record.classGroup.classCode} (${record.classGroup.levelTitle || "-"})` },
        { label: "Campus", value: record.classGroup.campusName || "Shwe Padauk" },
        { label: "Enrollment", value: record.student.enrollmentStatus },
        { label: "Guardian", value: record.student.parentName || "-" },
        { label: "Academic Year", value: `${record.academicYear.label} (${record.academicYear.startDate} to ${record.academicYear.endDate})` },
        { label: "Generated", value: record.snapshot.generatedAt },
      ],
      sections,
      footerNote: `Snapshot generated by ${record.snapshot.generatedBy} on ${record.snapshot.generatedAt}. Official Hinthar record.`,
    })

    const filename = `student-record_${sanitizeFilenamePart(record.academicYear.label)}_${sanitizeFilenamePart(record.classGroup.classCode)}_${sanitizeFilenamePart(record.student.uniqueCode)}.pdf`
    return { filename, buffer }
  }

  async buildClassRosterPdf(
    academicYearId: string,
    classId: string,
    actorRole: StaffRole,
    actorEmail: string | null,
    scope?: RequestScope,
  ): Promise<{ filename: string; buffer: Buffer }> {
    const campusId = resolveScopedCampusId(scope)
    const [year, classGroup] = await Promise.all([
      this.prisma.academicYear.findUnique({ where: { id: academicYearId } }),
      this.prisma.classGroup.findUnique({
        where: { id: classId },
        include: { level: true, campus: true },
      }),
    ])
    if (!year) throw new NotFoundException("Academic year not found")
    if (!classGroup || classGroup.deletedAt) throw new NotFoundException("Class not found")
    if (campusId && classGroup.campusId && classGroup.campusId !== campusId) {
      throw new ForbiddenException("Class belongs to another campus")
    }

    const enrollments = await this.prisma.studentEnrollment.findMany({
      where: {
        academicYearId,
        classId,
        deletedAt: null,
        student: { deletedAt: null },
      },
      include: {
        student: {
          include: { parent: true },
        },
      },
      orderBy: [{ student: { uniqueCode: "asc" } }],
    })

    const activeCount = enrollments.filter((e) => (e.status || "").toUpperCase() !== "FROZEN").length
    const frozenCount = enrollments.length - activeCount

    const buffer = buildReportPdfBuffer({
      title: "Hinthar Education - Class Roster Report",
      subtitle: `${year.label}  |  ${classGroup.classCode} - ${classGroup.title}`,
      badge: year.isClosed ? "YEAR CLOSED" : "YEAR ACTIVE",
      metaPairs: [
        { label: "Class", value: `${classGroup.classCode} - ${classGroup.title}` },
        { label: "Level", value: classGroup.level?.title || "-" },
        { label: "Campus", value: classGroup.campus?.name || "Shwe Padauk" },
        { label: "Academic Year", value: `${year.label} (${year.startDate} to ${year.endDate})` },
        { label: "Total Students", value: `${enrollments.length} (${activeCount} active, ${frozenCount} frozen)` },
        { label: "Generated", value: schoolTimestamp() },
      ],
      sections: [
        {
          title: "Student Roster",
          headers: ["#", "Student Code", "Full Name", "Status", "Guardian", "Phone"],
          columnWidths: [0.45, 1.3, 2.3, 0.9, 1.8, 1.3],
          rows: enrollments.map((e, i) => [
            String(i + 1),
            e.student.uniqueCode,
            e.student.name,
            e.status || "ACTIVE",
            e.student.parent?.name || "-",
            e.student.phone || e.student.parent?.phone || "-",
          ]),
          emptyMessage: "No students enrolled in this class for the selected academic year.",
        },
      ],
      footerNote: `Snapshot generated by ${actorEmail || actorRole} on ${schoolTimestamp()}. Official Hinthar record.`,
    })

    const filename = `class-roster_${sanitizeFilenamePart(year.label)}_${sanitizeFilenamePart(classGroup.classCode)}.pdf`
    return { filename, buffer }
  }

  async getAcademicYearArchive(
    academicYearId: string,
    actorRole: StaffRole,
    actorEmail: string | null,
    scope?: RequestScope,
  ) {
    const campusId = resolveScopedCampusId(scope)
    const campusFilter = campusId ? { campusId } : {}

    const year = await this.prisma.academicYear.findUnique({
      where: { id: academicYearId },
      include: { terms: { where: { deletedAt: null }, orderBy: { startDate: "asc" } } },
    })
    if (!year) throw new NotFoundException("Academic year not found")

    const [classes, enrollments, teacherAttRows, studentAttGroups, exams] = await Promise.all([
      this.prisma.classGroup.findMany({
        where: { academicYearId, deletedAt: null, ...campusFilter },
        include: {
          level: true,
          _count: {
            select: {
              studentEnrollments: { where: { deletedAt: null } },
              schedules: true,
            },
          },
        },
        orderBy: [{ classCode: "asc" }],
      }),
      this.prisma.studentEnrollment.findMany({
        where: { academicYearId, deletedAt: null, ...campusFilter, student: { deletedAt: null } },
        include: {
          student: { select: { id: true, uniqueCode: true, name: true } },
          classGroup: { select: { id: true, classCode: true, title: true } },
        },
        orderBy: [{ classGroup: { classCode: "asc" } }, { student: { uniqueCode: "asc" } }],
      }),
      this.prisma.teacherSessionAttendance.findMany({
        where: {
          deletedAt: null,
          session: {
            deletedAt: null,
            schedule: {
              classGroup: { academicYearId, ...campusFilter },
            },
          },
        },
        include: {
          teacher: { select: { id: true, teacherCode: true, fullName: true } },
          session: { select: { date: true, startTime: true, endTime: true } },
        },
      }),
      this.prisma.studentSessionAttendance.groupBy({
        by: ["status"],
        where: {
          deletedAt: null,
          session: {
            schedule: {
              classGroup: { academicYearId, ...campusFilter },
            },
          },
        },
        _count: { _all: true },
      }),
      this.prisma.exam.findMany({
        where: { academicYearId, deletedAt: null, ...campusFilter },
        include: {
          course: { select: { courseCode: true, title: true } },
          classGroup: { select: { classCode: true, title: true } },
          _count: { select: { marks: true } },
        },
        orderBy: [{ examDate: "asc" }],
      }),
    ])

    // Combined-class deduplication: (teacherId, date, startTime, endTime) counts as 1 teaching session
    type TeacherAgg = {
      teacherId: string
      teacherCode: string
      fullName: string
      uniqueSessionKeys: Set<string>
      present: number
      leave: number
      absent: number
      minutesTaught: number
    }
    const teacherMap = new Map<string, TeacherAgg>()
    let teacherPresent = 0
    let teacherLeave = 0
    let teacherAbsent = 0

    for (const row of teacherAttRows) {
      const key = `${row.teacherId}|${row.session.date}|${row.session.startTime}|${row.session.endTime}`
      let agg = teacherMap.get(row.teacherId)
      if (!agg) {
        agg = {
          teacherId: row.teacherId,
          teacherCode: row.teacher.teacherCode,
          fullName: row.teacher.fullName,
          uniqueSessionKeys: new Set<string>(),
          present: 0,
          leave: 0,
          absent: 0,
          minutesTaught: 0,
        }
        teacherMap.set(row.teacherId, agg)
      }
      if (agg.uniqueSessionKeys.has(key)) continue
      agg.uniqueSessionKeys.add(key)

      const st = (row.status || "").toUpperCase()
      if (st === "ABSENT") {
        agg.absent++
        teacherAbsent++
      } else if (st === "LEAVE" || st === "EXCUSED") {
        agg.leave++
        teacherLeave++
      } else {
        agg.present++
        teacherPresent++
        agg.minutesTaught += row.minutesTaught ?? 0
      }
    }

    const teachers = Array.from(teacherMap.values())
      .map((t) => ({
        teacherId: t.teacherId,
        teacherCode: t.teacherCode,
        fullName: t.fullName,
        sessionsCount: t.uniqueSessionKeys.size,
        present: t.present,
        leave: t.leave,
        absent: t.absent,
        hoursTaught: Math.round((t.minutesTaught / 60) * 100) / 100,
      }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName))

    let studentTotalAtt = 0
    let studentPresentAtt = 0
    for (const g of studentAttGroups) {
      const c = g._count._all
      studentTotalAtt += c
      const st = (g.status || "").toUpperCase()
      if (st === "PRESENT" || st === "LATE") studentPresentAtt += c
    }

    const includeFinance = canViewFinanceInReports(actorRole)
    let finance: {
      invoiceCount: number
      totalInvoicedMmk: number
      totalCollectedMmk: number
      totalOutstandingMmk: number
    } | null = null
    if (includeFinance) {
      const agg = await this.prisma.studentInvoice.aggregate({
        where: { academicYearId, deletedAt: null, ...campusFilter },
        _count: { _all: true },
        _sum: { totalMmk: true, paidMmk: true },
      })
      const totalInvoicedMmk = agg._sum.totalMmk ?? 0
      const totalCollectedMmk = agg._sum.paidMmk ?? 0
      finance = {
        invoiceCount: agg._count._all,
        totalInvoicedMmk,
        totalCollectedMmk,
        totalOutstandingMmk: Math.max(0, totalInvoicedMmk - totalCollectedMmk),
      }
    }

    return {
      snapshot: {
        generatedAt: schoolTimestamp(),
        generatedBy: actorEmail || actorRole,
        academicYearStatus: year.isClosed ? "CLOSED" : year.isCurrent ? "ACTIVE" : "OPEN",
      },
      academicYear: {
        id: year.id,
        label: year.label,
        startDate: year.startDate,
        endDate: year.endDate,
        isCurrent: year.isCurrent,
        isClosed: year.isClosed,
        closedAt: year.closedAt,
        terms: year.terms.map((t) => ({ id: t.id, name: t.name, startDate: t.startDate, endDate: t.endDate })),
      },
      summary: {
        classCount: classes.length,
        studentCount: enrollments.length,
        activeStudentCount: enrollments.filter((e) => (e.status || "").toUpperCase() !== "FROZEN").length,
        frozenStudentCount: enrollments.filter((e) => (e.status || "").toUpperCase() === "FROZEN").length,
        teacherCount: teachers.length,
        examCount: exams.length,
        studentAttendanceRecords: studentTotalAtt,
        studentAttendanceRatePct:
          studentTotalAtt > 0 ? Math.round((studentPresentAtt / studentTotalAtt) * 1000) / 10 : null,
        teacherSessionsTotal: teacherPresent + teacherLeave + teacherAbsent,
        teacherPresent,
        teacherLeave,
        teacherAbsent,
      },
      classes: classes.map((c) => ({
        id: c.id,
        classCode: c.classCode,
        title: c.title,
        levelTitle: c.level?.title ?? null,
        enrolledCount: c._count.studentEnrollments,
        scheduleCount: c._count.schedules,
      })),
      students: enrollments.map((e) => ({
        studentId: e.student.id,
        uniqueCode: e.student.uniqueCode,
        name: e.student.name,
        classLabel: e.classGroup ? `${e.classGroup.classCode} - ${e.classGroup.title}` : e.className || "-",
        status: e.status || "ACTIVE",
        leftAt: e.leftAt ?? null,
        leftReason: e.leftReason ?? null,
      })),
      teachers,
      exams: exams.map((ex) => ({
        id: ex.id,
        title: ex.title,
        examDate: ex.examDate,
        courseLabel: ex.course ? `${ex.course.courseCode} - ${ex.course.title}` : "-",
        classLabel: ex.classGroup ? `${ex.classGroup.classCode}` : "All",
        marksCount: ex._count.marks,
        isLocked: ex.isLocked,
      })),
      finance,
    }
  }

  async buildAcademicYearArchivePdf(
    academicYearId: string,
    actorRole: StaffRole,
    actorEmail: string | null,
    scope?: RequestScope,
  ): Promise<{ filename: string; buffer: Buffer }> {
    const archive = await this.getAcademicYearArchive(academicYearId, actorRole, actorEmail, scope)

    const sections: PdfSection[] = [
      {
        title: "1. Classes in Academic Year",
        headers: ["Code", "Class Title", "Level", "Enrolled", "Slots"],
        columnWidths: [1, 2.3, 1.5, 0.8, 0.8],
        rows: archive.classes.map((c) => [
          c.classCode,
          c.title,
          c.levelTitle || "-",
          String(c.enrolledCount),
          String(c.scheduleCount),
        ]),
        emptyMessage: "No classes linked to this academic year.",
      },
      {
        title: "2. Teachers & Deduplicated Attendance / Hours",
        headers: ["Code", "Teacher", "Sessions", "Present", "Leave", "Absent", "Hours"],
        columnWidths: [1, 2.2, 0.8, 0.8, 0.7, 0.7, 0.8],
        rows: archive.teachers.map((t) => [
          t.teacherCode,
          t.fullName,
          String(t.sessionsCount),
          String(t.present),
          String(t.leave),
          String(t.absent),
          String(t.hoursTaught),
        ]),
        emptyMessage: "No teacher session attendance recorded for this academic year.",
      },
      {
        title: "3. Exams & Marks Count",
        headers: ["Exam", "Subject", "Class", "Date", "Marks", "Lock"],
        columnWidths: [2, 1.8, 0.8, 1.1, 0.7, 0.8],
        rows: archive.exams.map((ex) => [
          ex.title,
          ex.courseLabel,
          ex.classLabel,
          ex.examDate,
          String(ex.marksCount),
          ex.isLocked ? "LOCKED" : "OPEN",
        ]),
        emptyMessage: "No exams recorded for this academic year.",
      },
      {
        title: `4. Enrolled Students (${archive.students.length})`,
        headers: ["#", "Code", "Student Name", "Class", "Status"],
        columnWidths: [0.5, 1.2, 2.4, 1.8, 0.9],
        rows: archive.students.map((s, i) => [
          String(i + 1),
          s.uniqueCode,
          s.name,
          s.classLabel,
          s.status,
        ]),
        emptyMessage: "No student enrollments recorded for this academic year.",
      },
    ]

    if (archive.finance) {
      sections.push({
        title: "5. Finance Summary (Academic Year)",
        headers: ["Invoices", "Total Invoiced", "Total Collected", "Outstanding"],
        rows: [
          [
            String(archive.finance.invoiceCount),
            formatMmk(archive.finance.totalInvoicedMmk),
            formatMmk(archive.finance.totalCollectedMmk),
            formatMmk(archive.finance.totalOutstandingMmk),
          ],
        ],
      })
    }

    const buffer = buildReportPdfBuffer({
      title: "Hinthar Education - Academic Year Archive",
      subtitle: `${archive.academicYear.label}  |  ${archive.academicYear.startDate} to ${archive.academicYear.endDate}`,
      badge: `YEAR ${archive.snapshot.academicYearStatus}`,
      metaPairs: [
        { label: "Academic Year", value: archive.academicYear.label },
        { label: "Status", value: archive.snapshot.academicYearStatus },
        { label: "Classes / Students", value: `${archive.summary.classCount} classes / ${archive.summary.studentCount} students` },
        { label: "Teachers", value: `${archive.summary.teacherCount} teachers (${archive.summary.teacherSessionsTotal} sessions)` },
        { label: "Student Attendance", value: archive.summary.studentAttendanceRatePct !== null ? `${archive.summary.studentAttendanceRatePct}% (${archive.summary.studentAttendanceRecords} recs)` : "N/A" },
        { label: "Generated", value: archive.snapshot.generatedAt },
      ],
      sections,
      footerNote: `Full-year archive snapshot by ${archive.snapshot.generatedBy} on ${archive.snapshot.generatedAt}. Combined classes deduplicated.`,
    })

    const filename = `academic-year-archive_${sanitizeFilenamePart(archive.academicYear.label)}.pdf`
    return { filename, buffer }
  }

  async buildStudentAttendanceCsv(
    academicYearId: string,
    classId: string,
    studentId: number,
    actorRole: StaffRole,
    actorEmail: string | null,
    scope?: RequestScope,
  ): Promise<{ filename: string; buffer: Buffer }> {
    const record = await this.getStudentYearlyRecord(
      academicYearId,
      classId,
      studentId,
      actorRole,
      actorEmail,
      scope,
    )
    const buffer = buildCsvBuffer(
      ["Date", "Start", "End", "Subject Code", "Subject", "Status", "Marked By", "Marked At", "Note"],
      record.attendanceRows.map((r) => [
        r.date,
        r.startTime,
        r.endTime,
        r.courseCode || "",
        r.courseTitle || "",
        r.status,
        r.markedBy,
        new Date(r.markedAt).toISOString(),
        r.note,
      ]),
    )
    const filename = `student-attendance_${sanitizeFilenamePart(record.academicYear.label)}_${sanitizeFilenamePart(record.student.uniqueCode)}.csv`
    return { filename, buffer }
  }

  async buildAcademicYearArchiveCsv(
    academicYearId: string,
    actorRole: StaffRole,
    actorEmail: string | null,
    scope?: RequestScope,
  ): Promise<{ filename: string; buffer: Buffer }> {
    const archive = await this.getAcademicYearArchive(academicYearId, actorRole, actorEmail, scope)
    const rows: unknown[][] = []
    for (const s of archive.students) {
      rows.push(["STUDENT", s.uniqueCode, s.name, s.classLabel, s.status, "", ""])
    }
    for (const t of archive.teachers) {
      rows.push([
        "TEACHER",
        t.teacherCode,
        t.fullName,
        `Sessions: ${t.sessionsCount}`,
        `P:${t.present} L:${t.leave} A:${t.absent}`,
        `${t.hoursTaught}h`,
        "",
      ])
    }
    for (const ex of archive.exams) {
      rows.push(["EXAM", ex.examDate, ex.title, ex.courseLabel, ex.classLabel, `Marks: ${ex.marksCount}`, ex.isLocked ? "LOCKED" : "OPEN"])
    }
    const buffer = buildCsvBuffer(
      ["Section", "Code/Date", "Name/Title", "Class/Subject", "Status/Info", "Metric", "Lock"],
      rows,
    )
    const filename = `academic-year-archive_${sanitizeFilenamePart(archive.academicYear.label)}.csv`
    return { filename, buffer }
  }
}
