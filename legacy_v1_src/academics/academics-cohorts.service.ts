import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common"
import { assertSessionAcademicYearOpen } from "../common/utils/academic-year-lock.util"
import { PrismaService } from "../prisma/prisma.service"
import {
  CreateSubjectSessionDto,
  MarkStudentAttendanceDto,
} from "./dto/academics.dto"
import {
  eachDateBetween,
  formatExactDuration,
  getStudentCourseIds,
  isScheduleEffectiveOnDate,
  lastDayOfMonth,
  statusBucket,
  statusToScore,
  studentTakesCourse,
  toMinutes,
} from "./academics-shared"

@Injectable()
export class AcademicsCohortsService {
  constructor(private readonly prisma: PrismaService) {}

  // ---- Single authoritative subject source: Course ----
  listSubjects() {
    return this.prisma.course.findMany({
      where: { deletedAt: null },
      orderBy: { courseCode: "asc" },
    })
  }

  // ---- Mixed-major cohort & subject helpers ----
  async getCohortStudents(classId: string, onDate?: string) {
    const classGroup = await this.prisma.classGroup.findUnique({ where: { id: classId } })
    if (!classGroup) throw new NotFoundException("Cohort not found")

    const currentRoster = {
      isFrozen: false,
      accountStatus: { notIn: ["INACTIVE", "FROZEN"] },
      OR: [
        { enrollments: { some: { classId, status: "ENROLLED" } } },
        {
          enrollments: { none: {} },
          className: { equals: classGroup.title, mode: "insensitive" as const },
        },
      ],
    }

    // On a given date, a student who left later (leftAt >= date or inactiveAt >= date) still belongs on
    // the roster so attendance before the leave date can be viewed and corrected.
    const leaversOnDate =
      onDate && classGroup.academicYearId
        ? await this.prisma.studentEnrollment.findMany({
            where: {
              classId,
              academicYearId: classGroup.academicYearId,
              deletedAt: null,
              OR: [
                { status: "FROZEN", leftAt: { gte: onDate } },
                { status: "INACTIVE", inactiveAt: { gte: onDate } },
              ],
            },
            select: { studentId: true },
          })
        : []

    return this.prisma.student.findMany({
      where:
        leaversOnDate.length > 0
          ? {
              OR: [
                currentRoster,
                { id: { in: leaversOnDate.map((row) => row.studentId) } },
              ],
            }
          : currentRoster,
      include: {
        major: { include: { courses: true } },
        courses: true,
        course: true,
      },
      orderBy: { name: "asc" },
    })
  }

  async resolveScheduleCourse(schedule: { courseId?: string | null; subject?: string | null }) {
    if (schedule.courseId) {
      const byId = await this.prisma.course.findUnique({ where: { id: schedule.courseId } })
      if (byId) return byId
    }
    const label = schedule.subject?.trim()
    if (!label) return null
    return this.prisma.course.findFirst({
      where: {
        OR: [
          { title: { equals: label, mode: "insensitive" } },
          { courseCode: { equals: label, mode: "insensitive" } },
        ],
      },
    })
  }

  scheduleMatchesCourse(
    schedule: { courseId?: string | null; subject?: string | null },
    course: { id: string; title: string; courseCode: string },
  ): boolean {
    if (schedule.courseId === course.id) return true
    const label = schedule.subject?.trim().toLowerCase()
    if (!label) return false
    return label === course.title.toLowerCase() || label === course.courseCode.toLowerCase()
  }

  // ---- Cohorts & Subject Icon navigation ----
  async listCohorts(academicYearId?: string) {
    const [years, rawCohorts] = await Promise.all([
      this.prisma.academicYear.findMany({ orderBy: { startDate: "desc" } }),
      this.prisma.classGroup.findMany({
        where: academicYearId ? { academicYearId } : undefined,
        include: {
          level: true,
          academicYear: true,
          schedules: {
            where: { dayOfWeek: { gte: 1, lte: 7 } },
            select: { id: true, courseId: true, subject: true, teacherId: true },
          },
          _count: { select: { enrollments: true, schedules: true } },
        },
        orderBy: [{ level: { sortOrder: "asc" } }, { title: "asc" }],
      }),
    ])
    const allCourses = await this.prisma.course.findMany()
    const cohorts = await Promise.all(
      rawCohorts.map(async (c) => {
        const students = await this.getCohortStudents(c.id)
        const courseIds = new Set<string>()
        for (const s of students) {
          for (const cid of getStudentCourseIds(s)) courseIds.add(cid)
        }
        for (const sc of c.schedules) {
          const matched = allCourses.find((course) => this.scheduleMatchesCourse(sc, course))
          if (matched) courseIds.add(matched.id)
        }
        const teacherIds = new Set(c.schedules.map((sc) => sc.teacherId).filter((id): id is string => Boolean(id)))
        return {
          ...c,
          studentCount: students.length,
          subjectCount: courseIds.size,
          teacherCount: teacherIds.size,
          weeklyScheduleCount: c.schedules.length,
        }
      }),
    )
    return { years, cohorts }
  }

  async getCohortSubjects(classId: string) {
    const cohort = await this.prisma.classGroup.findUnique({
      where: { id: classId },
      include: {
        level: true,
        academicYear: true,
        schedules: {
          where: { dayOfWeek: { gte: 1, lte: 7 } },
          include: { teacher: true, course: true },
          orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
        },
      },
    })
    if (!cohort) throw new NotFoundException("Cohort not found")

    const [allCourses, students] = await Promise.all([
      this.prisma.course.findMany({ orderBy: { title: "asc" } }),
      this.getCohortStudents(classId),
    ])

    const courseMap = new Map(allCourses.map((c) => [c.id, c]))
    const relevantIds = new Set<string>()

    for (const s of students) {
      for (const cid of getStudentCourseIds(s)) relevantIds.add(cid)
    }
    for (const sc of cohort.schedules) {
      const matched = allCourses.find((course) => this.scheduleMatchesCourse(sc, course))
      if (matched) relevantIds.add(matched.id)
    }

    const subjects = [...relevantIds]
      .map((cid) => courseMap.get(cid))
      .filter((c): c is NonNullable<typeof c> => Boolean(c))
      .map((course) => {
        const assignedStudents = students.filter((s) => studentTakesCourse(s, course.id))
        const majors = [...new Set(assignedStudents.map((s) => s.major?.title).filter((m): m is string => Boolean(m)))].sort()
        const schedules = cohort.schedules
          .filter((sc) => this.scheduleMatchesCourse(sc, course))
          .map((sc) => {
            const durationMinutes = Math.max(0, toMinutes(sc.endTime) - toMinutes(sc.startTime))
            return {
              id: sc.id,
              dayOfWeek: sc.dayOfWeek,
              startTime: sc.startTime,
              endTime: sc.endTime,
              durationMinutes,
              durationLabel: formatExactDuration(durationMinutes),
              room: sc.room,
              teacher: sc.teacher,
            }
          })
        return {
          courseId: course.id,
          courseCode: course.courseCode,
          title: course.title,
          assignedStudentCount: assignedStudents.length,
          majors,
          schedules,
        }
      })
      .sort((a, b) => a.title.localeCompare(b.title))

    return { cohort, subjects }
  }

  async getSubjectSessions(classId: string, courseId: string, date?: string, month?: string) {
    const [cohort, course] = await Promise.all([
      this.prisma.classGroup.findUnique({
        where: { id: classId },
        include: { level: true, academicYear: true },
      }),
      this.prisma.course.findUnique({ where: { id: courseId } }),
    ])
    if (!cohort) throw new NotFoundException("Cohort not found")
    if (!course) throw new NotFoundException("Subject not found")

    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException("date must be YYYY-MM-DD")
    }
    if (month && !/^\d{4}-\d{2}$/.test(month)) {
      throw new BadRequestException("month must be YYYY-MM")
    }

    const allClassSchedules = await this.prisma.classSchedule.findMany({
      where: { classId, dayOfWeek: { gte: 1, lte: 7 } },
      include: { teacher: true, course: true },
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    })
    const weeklySchedules = allClassSchedules.filter((sc) => this.scheduleMatchesCourse(sc, course))
    const scheduleIds = weeklySchedules.map((s) => s.id)

    if (month && weeklySchedules.length > 0) {
      const mStart = `${month}-01`
      const mEnd = lastDayOfMonth(month)
      const slotsByDay = new Map<number, typeof weeklySchedules>()
      for (const s of weeklySchedules) {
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
      const cyStart = cohort.academicYear?.startDate
      const cyEnd = cohort.academicYear?.endDate
      for (const { date: dStr, isoDay } of eachDateBetween(mStart, mEnd)) {
        if (cyStart && dStr < cyStart) continue
        if (cyEnd && dStr > cyEnd) continue
        const daySlots = slotsByDay.get(isoDay)
        if (!daySlots) continue
        for (const s of daySlots) {
          if (!isScheduleEffectiveOnDate(s, dStr)) continue
          toCreate.push({
            scheduleId: s.id,
            date: dStr,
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
    } else if (date && weeklySchedules.length > 0) {
      const jsDay = new Date(`${date}T00:00:00Z`).getUTCDay()
      const isoDay = jsDay === 0 ? 7 : jsDay
      const daySlots = weeklySchedules.filter((s) => s.dayOfWeek === isoDay && isScheduleEffectiveOnDate(s, date))
      if (daySlots.length > 0) {
        await this.prisma.scheduleSession.createMany({
          data: daySlots.map((s) => ({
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
    }

    const sessionInclude = {
      teacher: true,
      actualTeacher: true,
      teacherSessionAttendance: true,
      _count: { select: { studentSessionAttendances: true } },
      schedule: { include: { classGroup: true, course: true } },
    } as const

    const mStart = month ? `${month}-01` : undefined
    const mEnd = month ? lastDayOfMonth(month) : undefined

    const [rawDateSessions, rawMonthSessions, rawRecentSessions, cohortStudents] = await Promise.all([
      date && scheduleIds.length > 0
        ? this.prisma.scheduleSession.findMany({
            where: { scheduleId: { in: scheduleIds }, date },
            include: sessionInclude,
            orderBy: { startTime: "asc" },
          })
        : Promise.resolve([]),
      mStart && mEnd && scheduleIds.length > 0
        ? this.prisma.scheduleSession.findMany({
            where: { scheduleId: { in: scheduleIds }, date: { gte: mStart, lte: mEnd } },
            include: sessionInclude,
            orderBy: [{ date: "asc" }, { startTime: "asc" }],
          })
        : Promise.resolve([]),
      scheduleIds.length > 0
        ? this.prisma.scheduleSession.findMany({
            where: { scheduleId: { in: scheduleIds } },
            include: sessionInclude,
            orderBy: [{ date: "desc" }, { startTime: "asc" }],
            take: 30,
          })
        : Promise.resolve([]),
      this.getCohortStudents(classId),
    ])

    const enrichSession = <T extends { startTime: string; endTime: string }>(s: T) => {
      const durationMinutes = Math.max(0, toMinutes(s.endTime) - toMinutes(s.startTime))
      return { ...s, durationMinutes, durationLabel: formatExactDuration(durationMinutes) }
    }

    const assignedStudentCount = cohortStudents.filter((s) => studentTakesCourse(s, course.id)).length

    return {
      cohort,
      course,
      assignedStudentCount,
      weeklySchedules: weeklySchedules.map((sc) => {
        const durationMinutes = Math.max(0, toMinutes(sc.endTime) - toMinutes(sc.startTime))
        return { ...sc, durationMinutes, durationLabel: formatExactDuration(durationMinutes) }
      }),
      dateSessions: rawDateSessions.map(enrichSession),
      monthSessions: rawMonthSessions.map(enrichSession),
      recentSessions: rawRecentSessions.map(enrichSession),
    }
  }

  async createSubjectSession(classId: string, courseId: string, dto: CreateSubjectSessionDto) {
    if (dto.startTime >= dto.endTime) {
      throw new BadRequestException("End time must be after start time.")
    }
    const [cohort, course] = await Promise.all([
      this.prisma.classGroup.findUnique({ where: { id: classId } }),
      this.prisma.course.findUnique({ where: { id: courseId } }),
    ])
    if (!cohort) throw new NotFoundException("Cohort not found")
    if (!course) throw new NotFoundException("Subject not found")

    const jsDay = new Date(`${dto.date}T00:00:00Z`).getUTCDay()
    const isoDay = jsDay === 0 ? 7 : jsDay

    const existingClassSchedules = await this.prisma.classSchedule.findMany({
      where: { classId, dayOfWeek: isoDay, startTime: dto.startTime, endTime: dto.endTime },
    })
    let schedule = existingClassSchedules.find((sc) => this.scheduleMatchesCourse(sc, course))

    if (!schedule) {
      schedule = await this.prisma.classSchedule.create({
        data: {
          classId,
          courseId: course.id,
          subject: course.title,
          teacherId: dto.teacherId?.trim() || null,
          dayOfWeek: isoDay,
          startTime: dto.startTime,
          endTime: dto.endTime,
          room: dto.room?.trim() || cohort.room || "TBD",
        },
      })
    }

    const session = await this.prisma.scheduleSession.upsert({
      where: { scheduleId_date: { scheduleId: schedule.id, date: dto.date } },
      update: {
        ...(dto.teacherId ? { teacherId: dto.teacherId.trim() } : {}),
      },
      create: {
        scheduleId: schedule.id,
        date: dto.date,
        startTime: dto.startTime,
        endTime: dto.endTime,
        teacherId: dto.teacherId?.trim() || schedule.teacherId,
      },
      include: {
        teacher: true,
        actualTeacher: true,
        teacherSessionAttendance: true,
        _count: { select: { studentSessionAttendances: true } },
        schedule: { include: { classGroup: true, course: true } },
      },
    })

    const durationMinutes = Math.max(0, toMinutes(session.endTime) - toMinutes(session.startTime))
    return { ...session, durationMinutes, durationLabel: formatExactDuration(durationMinutes) }
  }

  // ---- Student attendance per session ----
  async getSessionRoster(sessionId: string) {
    const session = await this.prisma.scheduleSession.findUnique({
      where: { id: sessionId },
      include: {
        teacher: true,
        actualTeacher: true,
        teacherSessionAttendance: true,
        schedule: {
          include: {
            course: true,
            classGroup: true,
          },
        },
      },
    })
    if (!session) throw new NotFoundException("Session not found")

    const [course, cohortStudents, marks] = await Promise.all([
      this.resolveScheduleCourse(session.schedule),
      this.getCohortStudents(session.schedule.classId),
      this.prisma.studentSessionAttendance.findMany({ where: { sessionId } }),
    ])

    const rosterStudents = course
      ? cohortStudents.filter((s) => studentTakesCourse(s, course.id))
      : cohortStudents
    const byStudent = new Map(marks.map((m) => [m.studentId, m]))
    const durationMinutes = Math.max(0, toMinutes(session.endTime) - toMinutes(session.startTime))

    return {
      session: {
        ...session,
        durationMinutes,
        durationLabel: formatExactDuration(durationMinutes),
      },
      course,
      roster: rosterStudents.map((s) => ({
        studentId: s.id,
        name: s.name,
        uniqueCode: s.uniqueCode,
        majorTitle: s.major?.title ?? null,
        attendance: byStudent.get(s.id) ?? null,
      })),
    }
  }

  async markStudents(dto: MarkStudentAttendanceDto) {
    const session = await this.prisma.scheduleSession.findUnique({
      where: { id: dto.sessionId },
      include: { schedule: true },
    })
    if (!session) throw new NotFoundException("Session not found")
    await assertSessionAcademicYearOpen(this.prisma, dto.sessionId)
    const cohortStudents = await this.getCohortStudents(session.schedule.classId)
    const allowed = new Set(cohortStudents.map((s) => s.id))
    const outsiders = dto.records.filter((r) => !allowed.has(r.studentId)).map((r) => r.studentId)
    if (outsiders.length) {
      throw new BadRequestException(`Students not in this cohort: ${outsiders.join(", ")}`)
    }
    await this.prisma.$transaction(
      dto.records.map((r) =>
        this.prisma.studentSessionAttendance.upsert({
          where: { sessionId_studentId: { sessionId: dto.sessionId, studentId: r.studentId } },
          update: { status: r.status, note: r.note ?? null, markedBy: dto.markedBy ?? null, markedAt: new Date() },
          create: {
            sessionId: dto.sessionId,
            studentId: r.studentId,
            status: r.status,
            note: r.note ?? null,
            source: dto.source ?? "MANUAL",
            markedBy: dto.markedBy ?? null,
          },
        }),
      ),
    )
    return { saved: dto.records.length }
  }

}
