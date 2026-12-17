import { Injectable } from "@nestjs/common"
import { resolveScopedCampusId, type RequestScope } from "../common/guards/scope.guard"
import { resolveMonthWindow } from "../common/utils/payroll-window.util"
import { PrismaService } from "../prisma/prisma.service"
import {
  calculateTeachingHours,
  type TeachingHoursFilters,
  type TeachingHoursRawRecord,
  type TeachingHoursResult,
} from "./teaching-hours.calculator"
import {
  buildTeachingHoursExcel,
  buildTeachingHoursPdf,
} from "./teaching-hours-export"
import {
  buildTeachingHoursReport,
  type TeachingHoursReport,
} from "./teaching-hours-report"

function isCountedAttendance(row: { status: string }): boolean {
  const status = (row.status || "").toUpperCase()
  return status === "PRESENT" || status === "LATE" || status === "SUBSTITUTED" || status === "SUBSTITUTE"
}

/**
 * Loads teaching sessions and passes them through the single hour calculator.
 * No screen or payroll code should re-implement the status/minute rules.
 */
@Injectable()
export class TeachingHoursService {
  constructor(private readonly prisma: PrismaService) {}

  async getTeachingHours(
    filters: TeachingHoursFilters = {},
    scope?: RequestScope,
  ): Promise<TeachingHoursResult> {
    const campusId = resolveScopedCampusId(scope, filters.campusId)
    const effectiveFilters: TeachingHoursFilters = {
      ...filters,
      ...(campusId ? { campusId } : {}),
    }
    const window = resolveMonthWindow(effectiveFilters)

    const sessions = await this.prisma.scheduleSession.findMany({
      where: {
        deletedAt: null,
        date: { gte: window.from, lte: window.to },
        ...(effectiveFilters.teacherId
          ? {
              OR: [
                { actualTeacherId: effectiveFilters.teacherId },
                { actualTeacherId: null, teacherId: effectiveFilters.teacherId },
              ],
            }
          : {}),
        ...(effectiveFilters.academicYearId || campusId
          ? {
              schedule: {
                classGroup: {
                  ...(effectiveFilters.academicYearId
                    ? { academicYearId: effectiveFilters.academicYearId }
                    : {}),
                  ...(campusId ? { campusId } : {}),
                },
              },
            }
          : {}),
      },
      include: {
        teacher: { select: { id: true, teacherCode: true, fullName: true } },
        actualTeacher: { select: { id: true, teacherCode: true, fullName: true } },
        teacherSessionAttendance: {
          include: {
            teacher: { select: { id: true, teacherCode: true, fullName: true } },
          },
        },
        schedule: {
          include: {
            classGroup: {
              include: {
                level: { select: { id: true, title: true } },
                academicYear: { select: { id: true, label: true } },
              },
            },
            course: { select: { id: true, courseCode: true, title: true } },
          },
        },
      },
      orderBy: [{ date: "asc" }, { startTime: "asc" }],
    })

    const courseIds = [
      ...new Set(
        sessions
          .map((session) => session.courseId)
          .filter((id): id is string => Boolean(id)),
      ),
    ]
    const courses = courseIds.length
      ? await this.prisma.course.findMany({
          where: { id: { in: courseIds } },
          select: { id: true, title: true },
        })
      : []
    const courseTitles = new Map(courses.map((course) => [course.id, course.title]))

    // Group every sibling session at the same teacher/date/time, not only the
    // row that carries attendance. This is what keeps combined classes
    // ("K1 + K2A + ...") visible and counted once.
    const slotGroups = new Map<string, typeof sessions>()
    for (const session of sessions) {
      const effectiveTeacherId =
        session.actualTeacherId ??
        session.teacherId ??
        session.teacherSessionAttendance?.teacherId ??
        "UNASSIGNED"
      const key = `${effectiveTeacherId}|${session.date}|${session.startTime}|${session.endTime}`
      const group = slotGroups.get(key)
      if (group) group.push(session)
      else slotGroups.set(key, [session])
    }

    const records: TeachingHoursRawRecord[] = []
    for (const group of slotGroups.values()) {
      const attendanceRows = group
        .map((session) => session.teacherSessionAttendance)
        .filter((row): row is NonNullable<typeof row> => Boolean(row) && !row!.deletedAt)
      const attendance =
        attendanceRows.find((row) => isCountedAttendance(row)) ?? attendanceRows[0]

      for (const session of group) {
        const classGroup = session.schedule.classGroup
        // A session with no attendance row is not taught yet: keep it in the
        // report as UNKNOWN so the summary can show it, but it adds 0 hours.
        const teacherId =
          session.actualTeacherId ??
          session.teacherId ??
          attendance?.teacherId ??
          "UNASSIGNED"
        const subjectId =
          session.courseId ??
          session.schedule.courseId ??
          session.schedule.course?.id ??
          null
        const subjectTitle =
          (session.courseId ? courseTitles.get(session.courseId) : null) ??
          session.schedule.course?.title ??
          session.subject ??
          "General"

        records.push({
          sessionId: session.id,
          sessionIds: [session.id],
          attendanceTeacherId: attendance?.teacherId ?? teacherId,
          attendanceTeacherCode: attendance?.teacher?.teacherCode ?? null,
          attendanceTeacherName: attendance?.teacher?.fullName ?? null,
          scheduledTeacherId: session.teacherId ?? null,
          scheduledTeacherName: session.teacher?.fullName ?? null,
          actualTeacherId: session.actualTeacherId ?? null,
          actualTeacherCode: session.actualTeacher?.teacherCode ?? null,
          actualTeacherName: session.actualTeacher?.fullName ?? null,
          date: session.date,
          startTime: session.startTime,
          endTime: session.endTime,
          status: attendance?.status ?? "UNKNOWN",
          minutesTaught: attendance?.minutesTaught ?? null,
          classId: session.schedule.classId,
          classCode: classGroup.classCode,
          classTitle: classGroup.title,
          levelId: classGroup.levelId ?? classGroup.level?.id ?? null,
          levelTitle: classGroup.level?.title ?? null,
          subjectId,
          subjectTitle,
          academicYearId: classGroup.academicYearId ?? classGroup.academicYear?.id ?? null,
          academicYearLabel: classGroup.academicYear?.label ?? null,
          campusId: classGroup.campusId ?? session.schedule.campusId ?? null,
        })
      }
    }

    return calculateTeachingHours(records, effectiveFilters)
  }

  /**
   * Report shape: teacher -> one small table per class (level in the title)
   * plus a flat session appendix. Uses the same calculation as everything else.
   */
  async getTeachingHoursReport(
    filters: TeachingHoursFilters = {},
    scope?: RequestScope,
  ): Promise<TeachingHoursReport> {
    const result = await this.getTeachingHours(filters, scope)
    return buildTeachingHoursReport(result)
  }

  /** PDF hand-out with the same class tables and appendix as the screen. */
  async buildTeachingHoursReportPdf(
    filters: TeachingHoursFilters = {},
    actorLabel: string,
    scope?: RequestScope,
  ) {
    const report = await this.getTeachingHoursReport(filters, scope)
    return buildTeachingHoursPdf(report, actorLabel)
  }

  /** Excel workbook with the class tables on Summary and the flat list on Appendix. */
  async buildTeachingHoursReportExcel(
    filters: TeachingHoursFilters = {},
    scope?: RequestScope,
  ) {
    const report = await this.getTeachingHoursReport(filters, scope)
    return buildTeachingHoursExcel(report)
  }

  /** Dropdown data for the report screen, available to finance roles too. */
  async getMeta(scope?: RequestScope) {
    const campusId = resolveScopedCampusId(scope)
    const [teachers, academicYears, levels, classes] = await Promise.all([
      this.prisma.teacher.findMany({
        where: {
          deletedAt: null,
          ...(campusId ? { OR: [{ campusId }, { campusId: null }] } : {}),
        },
        select: { id: true, teacherCode: true, fullName: true, status: true },
        orderBy: { fullName: "asc" },
      }),
      this.prisma.academicYear.findMany({
        select: { id: true, label: true, isCurrent: true, isClosed: true },
        orderBy: { startDate: "desc" },
      }),
      this.prisma.academicLevel.findMany({
        select: { id: true, title: true, levelCode: true },
        orderBy: { sortOrder: "asc" },
      }),
      this.prisma.classGroup.findMany({
        where: { deletedAt: null, ...(campusId ? { campusId } : {}) },
        select: {
          id: true,
          title: true,
          classCode: true,
          levelId: true,
          academicYearId: true,
          level: { select: { title: true } },
        },
        orderBy: { title: "asc" },
      }),
    ])

    return {
      teachers,
      academicYears,
      levels,
      classes: classes.map((clazz) => ({
        id: clazz.id,
        title: clazz.title,
        classCode: clazz.classCode,
        levelId: clazz.levelId,
        levelTitle: clazz.level?.title ?? null,
        academicYearId: clazz.academicYearId,
      })),
    }
  }
}
