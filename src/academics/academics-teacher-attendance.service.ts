import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common"
import { assertSessionAcademicYearOpen } from "../common/utils/academic-year-lock.util"
import { schoolDate } from "../common/utils/date.util"
import { PrismaService } from "../prisma/prisma.service"
import { MarkTeacherAttendanceDto } from "./dto/academics.dto"
import {
  eachDateBetween,
  enumerateMonths,
  formatExactDuration,
  formatMonthLabel,
  isScheduleEffectiveOnDate,
  lastDayOfMonth,
  normalizeCampus,
  toMinutes,
} from "./academics-shared"

@Injectable()
export class AcademicsTeacherAttendanceService {
  constructor(private readonly prisma: PrismaService) {}

  // ---- Teacher schedule, cohort-teacher drilldown, sessions & editing ----
  async getTeachersOverview() {
    const teachers = await this.prisma.teacher.findMany({
      include: {
        schedules: {
          where: { dayOfWeek: { gte: 1, lte: 7 } },
          include: { classGroup: true, course: true },
        },
      },
      orderBy: { fullName: "asc" },
    })

    return {
      teachers: teachers.map((t) => {
        const cohorts = [...new Set(t.schedules.map((s) => s.classGroup.title))].sort()
        const subjects = [
          ...new Set(
            t.schedules
              .map((s) => s.course?.title ?? s.subject?.trim())
              .filter((v): v is string => Boolean(v)),
          ),
        ].sort()
        const slotGroups = new Map<string, number>()
        for (const s of t.schedules) {
          const key = `${s.dayOfWeek}|${s.startTime}|${s.endTime}`
          if (!slotGroups.has(key)) {
            slotGroups.set(key, Math.max(0, toMinutes(s.endTime) - toMinutes(s.startTime)))
          }
        }
        const weeklyMinutes = [...slotGroups.values()].reduce((acc, m) => acc + m, 0)
        return {
          id: t.id,
          teacherCode: t.teacherCode,
          fullName: t.fullName,
          specialty: t.specialty,
          hourlyRate: t.hourlyRate,
          cohorts,
          subjects,
          weeklySlotCount: slotGroups.size,
          weeklyMinutes,
          weeklyHoursLabel: formatExactDuration(weeklyMinutes),
        }
      }),
    }
  }

  async getTeacherSessions(
    teacherId: string,
    opts: { mode?: string; month?: string; until?: string; classId?: string },
  ) {
    const teacher = await this.prisma.teacher.findUnique({ where: { id: teacherId } })
    if (!teacher) throw new NotFoundException("Teacher not found")

    const today =
      opts.until && /^\d{4}-\d{2}-\d{2}$/.test(opts.until)
        ? opts.until
        : schoolDate()
    const mode = opts.mode === "all" ? "all" : "month"
    const month =
      opts.month && /^\d{4}-\d{2}$/.test(opts.month) ? opts.month : today.slice(0, 7)

    const weeklySlots = await this.prisma.classSchedule.findMany({
      where: {
        teacherId,
        dayOfWeek: { gte: 1, lte: 7 },
        ...(opts.classId ? { classId: opts.classId } : {}),
      },
      include: {
        course: true,
        classGroup: { include: { academicYear: true } },
      },
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    })

    const yearStarts = weeklySlots
      .map((s) => s.classGroup.academicYear?.startDate)
      .filter((d): d is string => Boolean(d))
      .sort()
    const yearEnds = weeklySlots
      .map((s) => s.classGroup.academicYear?.endDate)
      .filter((d): d is string => Boolean(d))
      .sort()

    const yearStart = yearStarts[0] ?? `${today.slice(0, 4)}-01-01`
    const yearEnd = yearEnds[yearEnds.length - 1] ?? `${today.slice(0, 4)}-12-31`

    let rangeStart: string
    let rangeEnd: string
    if (mode === "all") {
      rangeStart = yearStart
      rangeEnd = today < yearEnd ? today : yearEnd
      if (rangeEnd < rangeStart) rangeEnd = rangeStart
    } else {
      const mStart = `${month}-01`
      const mEnd = lastDayOfMonth(month)
      rangeStart = mStart
      rangeEnd = mEnd
    }

    if (weeklySlots.length > 0 && rangeStart <= rangeEnd) {
      const slotsByDay = new Map<number, typeof weeklySlots>()
      for (const s of weeklySlots) {
        const list = slotsByDay.get(s.dayOfWeek)
        if (list) list.push(s)
        else slotsByDay.set(s.dayOfWeek, [s])
      }
      const toCreate: Array<{
        scheduleId: string
        date: string
        startTime: string
        endTime: string
        teacherId: string | null
        subject: string | null
        courseId: string | null
        room: string | null
      }> = []
      for (const { date, isoDay } of eachDateBetween(rangeStart, rangeEnd)) {
        const daySlots = slotsByDay.get(isoDay)
        if (!daySlots) continue
        for (const s of daySlots) {
          if (!isScheduleEffectiveOnDate(s, date)) continue
          // Only materialize within that cohort's academic year if defined
          const cyStart = s.classGroup.academicYear?.startDate
          const cyEnd = s.classGroup.academicYear?.endDate
          if (cyStart && date < cyStart) continue
          if (cyEnd && date > cyEnd) continue
          toCreate.push({
            scheduleId: s.id,
            date,
            startTime: s.startTime,
            endTime: s.endTime,
            teacherId: s.teacherId,
            subject: s.subject ?? null,
            courseId: s.courseId ?? null,
            room: s.room ?? null,
          })
        }
      }
      for (let i = 0; i < toCreate.length; i += 500) {
        await this.prisma.scheduleSession.createMany({
          data: toCreate.slice(i, i + 500),
          skipDuplicates: true,
        })
      }
    }

    const [rawSessions, allSessionDates] = await Promise.all([
      this.prisma.scheduleSession.findMany({
        where: {
          ...(opts.classId ? { schedule: { classId: opts.classId } } : {}),
          date: { gte: rangeStart, lte: rangeEnd },
          OR: [{ teacherId }, { actualTeacherId: teacherId }],
        },
        include: {
          teacher: true,
          actualTeacher: true,
          teacherSessionAttendance: true,
          schedule: { include: { course: true, classGroup: true } },
          _count: { select: { studentSessionAttendances: true } },
        },
        orderBy: [{ date: "asc" }, { startTime: "asc" }],
      }),
      this.prisma.scheduleSession.findMany({
        where: {
          ...(opts.classId ? { schedule: { classId: opts.classId } } : {}),
          OR: [{ teacherId }, { actualTeacherId: teacherId }],
        },
        select: { date: true },
      }),
    ])

    // Deduplicate combined-cohort sessions at same (date, startTime, endTime, effectiveTeacher, subject)
    const grouped = new Map<string, typeof rawSessions>()
    for (const s of rawSessions) {
      const eff = s.actualTeacherId ?? s.teacherId ?? "UNASSIGNED"
      const subj = s.schedule.course?.title ?? s.schedule.subject ?? "General"
      const key = `${s.date}|${s.startTime}|${s.endTime}|${eff}|${subj}`
      const list = grouped.get(key)
      if (list) list.push(s)
      else grouped.set(key, [s])
    }

    let totalSessionCount = 0
    let presentCount = 0
    let leaveCount = 0
    let absentCount = 0
    let unmarkedCount = 0
    let taughtMinutes = 0
    let scheduledMinutes = 0

    const enrichedSessions = [...grouped.values()].map((group) => {
      const sorted = [...group].sort((a, b) =>
        a.schedule.classGroup.title.localeCompare(b.schedule.classGroup.title),
      )
      const s = sorted.find((g) => Boolean(g.teacherSessionAttendance)) ?? sorted[0]
      const cohortTitles = [...new Set(sorted.map((g) => g.schedule.classGroup.title))].sort()
      const durationMinutes = Math.max(0, toMinutes(s.endTime) - toMinutes(s.startTime))
      const role =
        s.actualTeacherId === teacherId && s.teacherId !== teacherId
          ? ("COVER" as const)
          : s.actualTeacherId && s.actualTeacherId !== teacherId
            ? ("SUBSTITUTED_OUT" as const)
            : ("REGULAR" as const)
      const isCancelled = s.status === "CANCELLED"
      const att =
        role !== "SUBSTITUTED_OUT" && s.teacherSessionAttendance
          ? s.teacherSessionAttendance
          : null

      if (!isCancelled && role !== "SUBSTITUTED_OUT") {
        totalSessionCount += 1
        scheduledMinutes += durationMinutes
        if (att?.status === "PRESENT" || att?.status === "SUBSTITUTED") {
          presentCount += 1
          taughtMinutes += att.minutesTaught ?? durationMinutes
        } else if (att?.status === "LEAVE" || att?.status === "LATE" || att?.status === "EXCUSED") {
          leaveCount += 1
        } else if (att?.status === "ABSENT") {
          absentCount += 1
        } else {
          unmarkedCount += 1
        }
      }

      return {
        id: s.id,
        combinedSessionIds: sorted.map((g) => g.id),
        scheduleId: s.scheduleId,
        classId: s.schedule.classId,
        cohortTitles,
        cohortLabel: cohortTitles.join(" + "),
        date: s.date,
        startTime: s.startTime,
        endTime: s.endTime,
        durationMinutes,
        durationLabel: formatExactDuration(durationMinutes),
        status: s.status,
        subjectTitle: s.subject ?? s.schedule.course?.title ?? s.schedule.subject ?? "General",
        courseId: s.schedule.courseId,
        room: s.schedule.room,
        campus: normalizeCampus(s.schedule.room),
        role,
        teacher: s.teacher,
        actualTeacher: s.actualTeacher,
        coveringForTeacher: role === "COVER" ? s.teacher : null,
        coveredByTeacher: role === "SUBSTITUTED_OUT" ? s.actualTeacher : null,
        attendanceStatus:
          att?.status === "ABSENT"
            ? "ABSENT"
            : att?.status === "LEAVE" || att?.status === "LATE" || att?.status === "EXCUSED"
              ? "LEAVE"
              : att?.status === "PRESENT" || att?.status === "SUBSTITUTED"
                ? "PRESENT"
                : null,
        teacherSessionAttendance: att,
        studentAttendanceCount: sorted.reduce((acc, g) => acc + g._count.studentSessionAttendances, 0),
        isExtraSession: s.schedule.dayOfWeek === 0,
      }
    })

    const assignedSubjects = [
      ...new Set(
        [
          ...weeklySlots.map((s) => s.course?.title ?? s.subject),
          ...enrichedSessions.map((s) => s.subjectTitle),
        ].filter((v): v is string => Boolean(v)),
      ),
    ].sort()

    const assignedCohorts = [
      ...new Map(
        weeklySlots.map((s) => [s.classGroup.id, { id: s.classGroup.id, title: s.classGroup.title }]),
      ).values(),
    ].sort((a, b) => a.title.localeCompare(b.title))

    const exactHours = Math.round((taughtMinutes / 60) * 100) / 100
    const attendancePercentage =
      totalSessionCount > 0 ? Math.round((presentCount / totalSessionCount) * 1000) / 10 : null
    const totalPay =
      teacher.hourlyRate !== null && teacher.hourlyRate !== undefined
        ? Math.round((taughtMinutes / 60) * teacher.hourlyRate * 100) / 100
        : null

    return {
      teacher,
      assignedSubjects,
      assignedCohorts,
      mode,
      month,
      rangeStart,
      rangeEnd,
      availableMonths: enumerateMonths(
        yearStart,
        yearEnd,
        allSessionDates.map((d) => d.date),
      ),
      sessions: enrichedSessions,
      summary: {
        totalSessionCount,
        presentCount,
        leaveCount,
        absentCount,
        unmarkedCount,
        attendancePercentage,
        taughtMinutes,
        exactHours,
        exactHoursLabel: formatExactDuration(taughtMinutes),
        scheduledMinutes,
        scheduledHoursLabel: formatExactDuration(scheduledMinutes),
        totalPay,
      },
    }
  }

  async teacherSchedule(teacherId: string) {
    const teacher = await this.prisma.teacher.findUnique({ where: { id: teacherId } })
    if (!teacher) throw new NotFoundException("Teacher not found")
    const rawSchedules = await this.prisma.classSchedule.findMany({
      where: { teacherId, isActive: true, dayOfWeek: { gte: 1, lte: 7 } },
      include: {
        classGroup: { include: { level: true, academicYear: true } },
        course: true,
      },
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    })

    const groups = new Map<string, typeof rawSchedules>()
    for (const sc of rawSchedules) {
      const key = `${sc.dayOfWeek}|${sc.startTime}|${sc.endTime}`
      const list = groups.get(key)
      if (list) list.push(sc)
      else groups.set(key, [sc])
    }

    const schedules = [...groups.values()].map((group) => {
      const sorted = [...group].sort((a, b) => a.classGroup.title.localeCompare(b.classGroup.title))
      const primary = sorted[0]
      const cohortTitles = [...new Set(sorted.map((s) => s.classGroup.title))].sort()
      const durationMinutes = Math.max(0, toMinutes(primary.endTime) - toMinutes(primary.startTime))
      return {
        ...primary,
        cohortTitles,
        classGroup: {
          ...primary.classGroup,
          title: cohortTitles.join(" + "),
        },
        durationMinutes,
        durationLabel: formatExactDuration(durationMinutes),
      }
    })
    return { teacher, schedules }
  }

  async teacherSessionsForDate(date: string, teacherId?: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException("date must be YYYY-MM-DD")
    const jsDay = new Date(`${date}T00:00:00Z`).getUTCDay()
    const isoDay = jsDay === 0 ? 7 : jsDay
    const slots = (
      await this.prisma.classSchedule.findMany({
        where: {
          dayOfWeek: isoDay,
          ...(teacherId ? { teacherId } : {}),
        },
      })
    ).filter((s) => isScheduleEffectiveOnDate(s, date))
    if (slots.length) {
      await this.prisma.scheduleSession.createMany({
        data: slots.map((s) => ({
          scheduleId: s.id,
          date,
          startTime: s.startTime,
          endTime: s.endTime,
          teacherId: s.teacherId,
          subject: s.subject ?? null,
          courseId: s.courseId ?? null,
          room: s.room ?? null,
        })),
        skipDuplicates: true,
      })
    }
    const sessions = await this.prisma.scheduleSession.findMany({
      where: {
        date,
        ...(teacherId ? { OR: [{ teacherId }, { actualTeacherId: teacherId }] } : {}),
      },
      include: {
        teacher: true,
        actualTeacher: true,
        teacherSessionAttendance: true,
        schedule: {
          include: {
            classGroup: true,
            course: true,
          },
        },
      },
      orderBy: { startTime: "asc" },
    })

    const groups = new Map<string, typeof sessions>()
    for (const s of sessions) {
      const effectiveTeacherId = s.actualTeacherId ?? s.teacherId ?? "UNASSIGNED"
      const key = `${effectiveTeacherId}|${s.startTime}|${s.endTime}`
      const list = groups.get(key)
      if (list) list.push(s)
      else groups.set(key, [s])
    }

    return [...groups.values()].map((group) => {
      const sorted = [...group].sort((a, b) =>
        a.schedule.classGroup.title.localeCompare(b.schedule.classGroup.title),
      )
      const rep = sorted.find((g) => Boolean(g.teacherSessionAttendance)) ?? sorted[0]
      const cohortTitles = [...new Set(sorted.map((g) => g.schedule.classGroup.title))].sort()
      const durationMinutes = Math.max(0, toMinutes(rep.endTime) - toMinutes(rep.startTime))
      return {
        ...rep,
        cohortTitles,
        combinedSessionIds: sorted.map((g) => g.id),
        schedule: {
          ...rep.schedule,
          classGroup: {
            ...rep.schedule.classGroup,
            title: cohortTitles.join(" + "),
          },
        },
        durationMinutes,
        durationLabel: formatExactDuration(durationMinutes),
      }
    })
  }

  async updateTeacherHourlyRate(teacherId: string, hourlyRate: number | null) {
    const teacher = await this.prisma.teacher.findUnique({ where: { id: teacherId } })
    if (!teacher) throw new NotFoundException("Teacher not found")
    return this.prisma.teacher.update({
      where: { id: teacherId },
      data: { hourlyRate: hourlyRate ?? null },
    })
  }

  async markTeacher(dto: MarkTeacherAttendanceDto) {
    const session = await this.prisma.scheduleSession.findUnique({ where: { id: dto.sessionId } })
    if (!session) throw new NotFoundException("Session not found")
    await assertSessionAcademicYearOpen(this.prisma, dto.sessionId)
    const teacherId = dto.teacherId ?? session.actualTeacherId ?? session.teacherId
    if (!teacherId) throw new BadRequestException("No teacher assigned to this session; pass teacherId.")

    const scheduledMinutes = Math.max(0, toMinutes(session.endTime) - toMinutes(session.startTime))
    let minutesTaught = 0
    if (dto.status === "ABSENT") {
      minutesTaught = 0
    } else if (dto.arrivedAt && dto.leftAt) {
      minutesTaught = Math.max(0, toMinutes(dto.leftAt) - toMinutes(dto.arrivedAt))
    } else if (dto.status === "LEAVE") {
      minutesTaught = 0
    } else {
      minutesTaught = scheduledMinutes
    }

    const data = {
      teacherId,
      status: dto.status,
      arrivedAt: dto.arrivedAt ?? null,
      leftAt: dto.leftAt ?? null,
      minutesTaught,
      note: dto.note ?? null,
      source: dto.source ?? "MANUAL",
    }
    return this.prisma.teacherSessionAttendance.upsert({
      where: { sessionId: dto.sessionId },
      update: { ...data, markedAt: new Date() },
      create: { sessionId: dto.sessionId, ...data },
    })
  }

  async markTeachersBatch(records: MarkTeacherAttendanceDto[]) {
    if (!Array.isArray(records) || records.length === 0) {
      return { savedCount: 0, skippedMissingIds: [] as string[] }
    }
    let savedCount = 0
    const skippedMissingIds: string[] = []
    for (const rec of records) {
      try {
        await this.markTeacher(rec)
        savedCount += 1
      } catch (err) {
        if (err instanceof NotFoundException) {
          skippedMissingIds.push(rec.sessionId)
          continue
        }
        throw err
      }
    }
    return { savedCount, skippedMissingIds }
  }
}
