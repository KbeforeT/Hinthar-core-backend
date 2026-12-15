import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common"
import { StaffRole } from "@prisma/client"
import { resolveScopedCampusId, type RequestScope } from "../common/guards/scope.guard"
import { getSchoolTimeParts, schoolDate } from "../common/utils/date.util"
import { PrismaService } from "../prisma/prisma.service"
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
      this.prisma.student.count({ where: { deletedAt: null, isFrozen: true, ...campusFilter } }),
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
              student: { select: { id: true, uniqueCode: true, name: true, isFrozen: true } },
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
        isFrozen: e.student.isFrozen,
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
        include: { parent: true, level: true, major: true, campus: true },
      }),
    ])

    if (!year) throw new NotFoundException("Academic year not found")
    if (!classGroup || classGroup.deletedAt) throw new NotFoundException("Class not found")
    if (!student) throw new NotFoundException("Student not found")

    if (campusId && student.campusId && student.campusId !== campusId) {
      throw new ForbiddenException("Student belongs to another campus")
    }

    const [enrollment, subjectEnrollments, attendanceRows, examMarks] = await Promise.all([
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
        orderBy: { markedAt: "desc" },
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
        },
      })
      const totalInvoicedMmk = invoices.reduce((sum, inv) => sum + inv.totalMmk, 0)
      const totalPaidMmk = invoices.reduce((sum, inv) => sum + inv.paidMmk, 0)
      financeSummary = {
        totalInvoicedMmk,
        totalPaidMmk,
        outstandingMmk: Math.max(0, totalInvoicedMmk - totalPaidMmk),
        invoices,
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
        isFrozen: student.isFrozen,
        parentName: student.parent?.name ?? null,
        parentPhone: student.parent?.phone ?? null,
        enrollmentStatus: enrollment?.status ?? "UNRECORDED",
      },
      subjects: subjectEnrollments.map((se) => ({
        courseId: se.courseId,
        courseCode: se.course.courseCode,
        title: se.course.title,
        status: se.status,
      })),
      attendance: {
        totalSessions: totalAtt,
        present,
        late,
        leave,
        absent,
        attendanceRatePct,
      },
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
    }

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

    const activeCount = enrollments.filter((e) => !e.student.isFrozen).length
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
            e.student.isFrozen ? "FROZEN" : e.status,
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
}
