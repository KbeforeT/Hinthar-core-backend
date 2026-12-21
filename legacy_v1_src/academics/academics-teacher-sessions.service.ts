import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common"
import {
  assertClassAcademicYearOpen,
  assertSessionAcademicYearOpen,
} from "../common/utils/academic-year-lock.util"
import { schoolDate } from "../common/utils/date.util"
import { PrismaService } from "../prisma/prisma.service"
import { CreateTeacherCoverSessionDto, UpdateSessionDto } from "./dto/academics.dto"
import { AcademicsCohortsService } from "./academics-cohorts.service"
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
export class AcademicsTeacherSessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cohorts: AcademicsCohortsService,
  ) {}

  async getCohortTeachers(classId: string) {
    const cohort = await this.prisma.classGroup.findUnique({
      where: { id: classId },
      include: { level: true, academicYear: true },
    })
    if (!cohort) throw new NotFoundException("Cohort not found")

    const [weeklySchedules, coverSessions] = await Promise.all([
      this.prisma.classSchedule.findMany({
        where: { classId, dayOfWeek: { gte: 1, lte: 7 }, teacherId: { not: null } },
        include: { teacher: true, course: true },
        orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
      }),
      this.prisma.scheduleSession.findMany({
        where: { schedule: { classId }, actualTeacherId: { not: null } },
        include: { actualTeacher: true, schedule: { include: { course: true } } },
      }),
    ])

    type Agg = {
      teacherId: string
      teacherCode: string
      fullName: string
      specialty: string | null
      hourlyRate: number | null
      subjects: Set<string>
      weeklySlotCount: number
      weeklyMinutes: number
      hasWeekly: boolean
    }

    const byTeacher = new Map<string, Agg>()
    for (const sc of weeklySchedules) {
      if (!sc.teacher) continue
      const existing = byTeacher.get(sc.teacher.id) ?? {
        teacherId: sc.teacher.id,
        teacherCode: sc.teacher.teacherCode,
        fullName: sc.teacher.fullName,
        specialty: sc.teacher.specialty ?? null,
        hourlyRate: sc.teacher.hourlyRate ?? null,
        subjects: new Set<string>(),
        weeklySlotCount: 0,
        weeklyMinutes: 0,
        hasWeekly: true,
      }
      const subj = sc.course?.title ?? sc.subject?.trim()
      if (subj) existing.subjects.add(subj)
      existing.weeklySlotCount += 1
      existing.weeklyMinutes += Math.max(0, toMinutes(sc.endTime) - toMinutes(sc.startTime))
      byTeacher.set(sc.teacher.id, existing)
    }

    for (const sess of coverSessions) {
      if (!sess.actualTeacher) continue
      const existing = byTeacher.get(sess.actualTeacher.id) ?? {
        teacherId: sess.actualTeacher.id,
        teacherCode: sess.actualTeacher.teacherCode,
        fullName: sess.actualTeacher.fullName,
        specialty: sess.actualTeacher.specialty ?? null,
        hourlyRate: sess.actualTeacher.hourlyRate ?? null,
        subjects: new Set<string>(),
        weeklySlotCount: 0,
        weeklyMinutes: 0,
        hasWeekly: false,
      }
      const subj = sess.schedule.course?.title ?? sess.schedule.subject?.trim()
      if (subj) existing.subjects.add(subj)
      byTeacher.set(sess.actualTeacher.id, existing)
    }

    const teachers = [...byTeacher.values()]
      .map((t) => ({
        teacherId: t.teacherId,
        teacherCode: t.teacherCode,
        fullName: t.fullName,
        specialty: t.specialty,
        hourlyRate: t.hourlyRate,
        assignedSubjects: [...t.subjects].sort(),
        weeklySlotCount: t.weeklySlotCount,
        weeklyMinutes: t.weeklyMinutes,
        weeklyHoursLabel: formatExactDuration(t.weeklyMinutes),
        isSubstituteOnly: !t.hasWeekly,
      }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName))

    return { cohort, teachers }
  }

  async getCohortTeacherSessions(
    classId: string,
    teacherId: string,
    opts: { mode?: string; month?: string; until?: string },
  ) {
    const [cohort, teacher] = await Promise.all([
      this.prisma.classGroup.findUnique({
        where: { id: classId },
        include: { level: true, academicYear: true },
      }),
      this.prisma.teacher.findUnique({ where: { id: teacherId } }),
    ])
    if (!cohort) throw new NotFoundException("Cohort not found")
    if (!teacher) throw new NotFoundException("Teacher not found")

    const today =
      opts.until && /^\d{4}-\d{2}-\d{2}$/.test(opts.until)
        ? opts.until
        : schoolDate()
    const mode = opts.mode === "all" ? "all" : "month"
    const month =
      opts.month && /^\d{4}-\d{2}$/.test(opts.month) ? opts.month : today.slice(0, 7)

    const yearStart = cohort.academicYear?.startDate ?? `${today.slice(0, 4)}-01-01`
    const yearEnd = cohort.academicYear?.endDate ?? `${today.slice(0, 4)}-12-31`

    let rangeStart: string
    let rangeEnd: string
    if (mode === "all") {
      rangeStart = yearStart
      rangeEnd = today < yearEnd ? today : yearEnd
      if (rangeEnd < rangeStart) rangeEnd = rangeStart
    } else {
      const mStart = `${month}-01`
      const mEnd = lastDayOfMonth(month)
      const overlapsYear = mEnd >= yearStart && mStart <= yearEnd
      rangeStart = overlapsYear && mStart < yearStart ? yearStart : mStart
      rangeEnd = overlapsYear && mEnd > yearEnd ? yearEnd : mEnd
    }

    const weeklySlots = await this.prisma.classSchedule.findMany({
      where: { classId, teacherId, dayOfWeek: { gte: 1, lte: 7 } },
      include: { course: true },
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    })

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

    const [sessions, allSessionDates] = await Promise.all([
      this.prisma.scheduleSession.findMany({
        where: {
          schedule: { classId },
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
          schedule: { classId },
          OR: [{ teacherId }, { actualTeacherId: teacherId }],
        },
        select: { date: true },
      }),
    ])

    let totalSessionCount = 0
    let presentCount = 0
    let leaveCount = 0
    let absentCount = 0
    let unmarkedCount = 0
    let taughtMinutes = 0
    let scheduledMinutes = 0

    const enrichedSessions = sessions.map((s) => {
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
        scheduleId: s.scheduleId,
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
        studentAttendanceCount: s._count.studentSessionAttendances,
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

    const exactHours = Math.round((taughtMinutes / 60) * 100) / 100
    const attendancePercentage =
      totalSessionCount > 0 ? Math.round((presentCount / totalSessionCount) * 1000) / 10 : null
    const totalPay =
      teacher.hourlyRate !== null && teacher.hourlyRate !== undefined
        ? Math.round((taughtMinutes / 60) * teacher.hourlyRate * 100) / 100
        : null

    return {
      cohort,
      teacher,
      assignedSubjects,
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

  async getCohortSessionsByDate(classId: string, date: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException("date must be YYYY-MM-DD")
    const cohort = await this.prisma.classGroup.findUnique({ where: { id: classId } })
    if (!cohort) throw new NotFoundException("Cohort not found")

    const jsDay = new Date(`${date}T00:00:00Z`).getUTCDay()
    const isoDay = jsDay === 0 ? 7 : jsDay
    const slots = (
      await this.prisma.classSchedule.findMany({
        where: { classId, dayOfWeek: isoDay },
      })
    ).filter((s) => isScheduleEffectiveOnDate(s, date))
    if (slots.length > 0) {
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
      where: { schedule: { classId }, date, status: { not: "CANCELLED" } },
      include: {
        teacher: true,
        actualTeacher: true,
        teacherSessionAttendance: true,
        schedule: { include: { course: true, classGroup: true } },
      },
      orderBy: [{ startTime: "asc" }],
    })

    return sessions.map((s) => {
      const durationMinutes = Math.max(0, toMinutes(s.endTime) - toMinutes(s.startTime))
      return {
        ...s,
        subjectTitle: s.subject ?? s.schedule.course?.title ?? s.schedule.subject ?? "General",
        durationMinutes,
        durationLabel: formatExactDuration(durationMinutes),
      }
    })
  }

  async createTeacherCoverSession(
    classId: string,
    teacherId: string,
    dto: CreateTeacherCoverSessionDto,
  ) {
    if (dto.startTime >= dto.endTime) {
      throw new BadRequestException("End time must be after start time.")
    }
    await assertClassAcademicYearOpen(this.prisma, classId)
    const [cohort, teacher] = await Promise.all([
      this.prisma.classGroup.findUnique({ where: { id: classId } }),
      this.prisma.teacher.findUnique({ where: { id: teacherId } }),
    ])
    if (!cohort) throw new NotFoundException("Cohort not found")
    if (!teacher) throw new NotFoundException("Teacher not found")

    const course = await this.cohorts.resolveScheduleCourse({
      courseId: dto.courseId,
      subject: dto.subject,
    })
    const subjectTitle = course?.title ?? dto.subject?.trim() ?? "Cover / Extra Class"
    const scheduledTeacherId = dto.coveringForTeacherId?.trim() || teacherId

    // Reuse an existing dayOfWeek:0 container schedule only if not already booked on dto.date
    const existingContainers = await this.prisma.classSchedule.findMany({
      where: {
        classId,
        dayOfWeek: 0,
        startTime: dto.startTime,
        endTime: dto.endTime,
        courseId: course?.id ?? null,
        teacherId: scheduledTeacherId,
      },
      include: {
        sessions: { where: { date: dto.date }, select: { id: true } },
      },
    })

    let schedule = existingContainers.find((c) => c.sessions.length === 0)
    if (!schedule) {
      const created = await this.prisma.classSchedule.create({
        data: {
          classId,
          courseId: course?.id ?? null,
          subject: subjectTitle,
          teacherId: scheduledTeacherId,
          dayOfWeek: 0,
          startTime: dto.startTime,
          endTime: dto.endTime,
          room: dto.room?.trim() || cohort.room || "Shwe Padauk Campus",
        },
        include: {
          sessions: { where: { date: dto.date }, select: { id: true } },
        },
      })
      schedule = created
    }

    return this.prisma.scheduleSession.create({
      data: {
        scheduleId: schedule.id,
        date: dto.date,
        startTime: dto.startTime,
        endTime: dto.endTime,
        teacherId: scheduledTeacherId,
        actualTeacherId: scheduledTeacherId !== teacherId ? teacherId : null,
        status: "SCHEDULED",
      },
      include: {
        teacher: true,
        actualTeacher: true,
        teacherSessionAttendance: true,
        schedule: { include: { course: true, classGroup: true } },
      },
    })
  }

  async updateSession(sessionId: string, dto: UpdateSessionDto) {
    const existing = await this.prisma.scheduleSession.findUnique({
      where: { id: sessionId },
      include: { teacherSessionAttendance: true },
    })
    if (!existing) throw new NotFoundException("Session not found")
    await assertSessionAcademicYearOpen(this.prisma, sessionId)

    const nextDate = dto.date ?? existing.date
    const nextStart = dto.startTime ?? existing.startTime
    const nextEnd = dto.endTime ?? existing.endTime
    if (nextStart >= nextEnd) {
      throw new BadRequestException("End time must be after start time.")
    }

    if (nextDate !== existing.date) {
      const collision = await this.prisma.scheduleSession.findUnique({
        where: { scheduleId_date: { scheduleId: existing.scheduleId, date: nextDate } },
      })
      if (collision && collision.id !== sessionId) {
        throw new BadRequestException(`Another session for this slot already exists on ${nextDate}.`)
      }
    }

    let nextActualTeacherId = existing.actualTeacherId
    if (dto.actualTeacherId !== undefined) {
      const trimmed = dto.actualTeacherId ? dto.actualTeacherId.trim() : ""
      if (!trimmed || trimmed === existing.teacherId) {
        nextActualTeacherId = null
      } else {
        const sub = await this.prisma.teacher.findUnique({ where: { id: trimmed } })
        if (!sub) throw new NotFoundException("Substitute teacher not found")
        nextActualTeacherId = trimmed
      }
    }

    const oldEffective = existing.actualTeacherId ?? existing.teacherId
    const nextEffective = nextActualTeacherId ?? existing.teacherId

    if (existing.teacherSessionAttendance && oldEffective !== nextEffective) {
      await this.prisma.teacherSessionAttendance.delete({
        where: { sessionId },
      })
    } else if (
      existing.teacherSessionAttendance &&
      (nextStart !== existing.startTime || nextEnd !== existing.endTime) &&
      !existing.teacherSessionAttendance.arrivedAt &&
      !existing.teacherSessionAttendance.leftAt &&
      existing.teacherSessionAttendance.status === "PRESENT"
    ) {
      await this.prisma.teacherSessionAttendance.update({
        where: { sessionId },
        data: { minutesTaught: Math.max(0, toMinutes(nextEnd) - toMinutes(nextStart)) },
      })
    }

    if (dto.room?.trim()) {
      await this.prisma.classSchedule.update({
        where: { id: existing.scheduleId },
        data: { room: dto.room.trim() },
      })
    }

    return this.prisma.scheduleSession.update({
      where: { id: sessionId },
      data: {
        date: nextDate,
        startTime: nextStart,
        endTime: nextEnd,
        actualTeacherId: nextActualTeacherId,
        ...(dto.status ? { status: dto.status } : {}),
      },
      include: {
        teacher: true,
        actualTeacher: true,
        teacherSessionAttendance: true,
        schedule: { include: { course: true, classGroup: true } },
      },
    })
  }

  async deleteSession(sessionId: string) {
    const existing = await this.prisma.scheduleSession.findUnique({
      where: { id: sessionId },
      include: { _count: { select: { studentSessionAttendances: true } } },
    })
    if (!existing) throw new NotFoundException("Session not found")
    await assertSessionAcademicYearOpen(this.prisma, sessionId)

    if (existing._count.studentSessionAttendances > 0) {
      await this.prisma.teacherSessionAttendance.updateMany({
        where: { sessionId, deletedAt: null },
        data: { deletedAt: new Date() },
      })
      await this.prisma.scheduleSession.update({
        where: { id: sessionId },
        data: { status: "CANCELLED" },
      })
      return { id: sessionId, cancelled: true, deleted: false }
    }

    await this.prisma.scheduleSession.update({
      where: { id: sessionId },
      data: { deletedAt: new Date(), status: "CANCELLED" },
    })
    return { id: sessionId, cancelled: false, deleted: true }
  }

  // ---- Sessions for a date (auto-generates from weekly timetable) ----
  async sessionsForDate(date: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException("date must be YYYY-MM-DD")
    const jsDay = new Date(`${date}T00:00:00Z`).getUTCDay()
    const isoDay = jsDay === 0 ? 7 : jsDay
    const slots = (await this.prisma.classSchedule.findMany({ where: { dayOfWeek: isoDay } })).filter((s) =>
      isScheduleEffectiveOnDate(s, date)
    )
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
      where: { date },
      include: {
        teacher: true,
        actualTeacher: true,
        teacherSessionAttendance: true,
        _count: { select: { studentSessionAttendances: true } },
        schedule: {
          include: {
            course: true,
            classGroup: { include: { _count: { select: { enrollments: true } } } },
          },
        },
      },
      orderBy: { startTime: "asc" },
    })
    return sessions
  }

}
