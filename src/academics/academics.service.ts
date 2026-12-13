import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import {
  CreateAcademicYearDto,
  CreateClassSubjectDto,
  CreateSubjectDto,
  CreateSubjectSessionDto,
  CreateTeacherCoverSessionDto,
  CreateTermDto,
  MarkStudentAttendanceDto,
  MarkTeacherAttendanceDto,
  UpdateSessionDto,
} from "./dto/academics.dto"

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]

function lastDayOfMonth(yyyyMm: string): string {
  const [y, m] = yyyyMm.split("-").map(Number)
  const d = new Date(Date.UTC(y, m, 0))
  return `${y}-${String(m).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`
}

function isScheduleEffectiveOnDate(
  slot: { effectiveFrom?: string | null; effectiveTo?: string | null; isActive?: boolean },
  dateStr: string
): boolean {
  if (slot.effectiveFrom && slot.effectiveFrom > dateStr) return false
  if (slot.effectiveTo && slot.effectiveTo < dateStr) return false
  if (!slot.effectiveTo && slot.isActive === false) return false
  return true
}

function formatMonthLabel(yyyyMm: string): string {
  const [y, m] = yyyyMm.split("-").map(Number)
  const name = MONTH_NAMES[(m ?? 1) - 1] ?? yyyyMm
  return `${name} ${y}`
}

function eachDateBetween(start: string, end: string): Array<{ date: string; isoDay: number }> {
  if (start > end) return []
  const cur = new Date(`${start}T00:00:00Z`)
  const stop = new Date(`${end}T00:00:00Z`)
  const out: Array<{ date: string; isoDay: number }> = []
  let guard = 0
  while (cur <= stop && guard < 1200) {
    guard += 1
    const y = cur.getUTCFullYear()
    const m = String(cur.getUTCMonth() + 1).padStart(2, "0")
    const d = String(cur.getUTCDate()).padStart(2, "0")
    const jsDay = cur.getUTCDay()
    out.push({ date: `${y}-${m}-${d}`, isoDay: jsDay === 0 ? 7 : jsDay })
    cur.setUTCDate(cur.getUTCDate() + 1)
  }
  return out
}

function enumerateMonths(startDate: string, endDate: string, extraDates: string[] = []): Array<{ value: string; label: string }> {
  const set = new Set<string>()
  const [sy, sm] = startDate.split("-").map(Number)
  const [ey, em] = endDate.split("-").map(Number)
  if (sy && sm && ey && em) {
    let y = sy
    let m = sm
    let guard = 0
    while ((y < ey || (y === ey && m <= em)) && guard < 60) {
      guard += 1
      set.add(`${y}-${String(m).padStart(2, "0")}`)
      m += 1
      if (m > 12) {
        m = 1
        y += 1
      }
    }
  }
  for (const dt of extraDates) {
    if (dt.length >= 7) set.add(dt.slice(0, 7))
  }
  return [...set].sort().map((value) => ({ value, label: formatMonthLabel(value) }))
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number)
  return h * 60 + m
}

function formatExactDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes))
  const h = Math.floor(m / 60)
  const rem = m % 60
  if (h > 0 && rem > 0) return `${h}h ${rem}m`
  if (h > 0) return `${h}h`
  return `${rem}m`
}

function statusToScore(status: string): number {
  if (status === "PRESENT" || status === "SUBSTITUTED") return 1
  if (status === "LEAVE" || status === "EXCUSED" || status === "LATE") return 0.5
  return 0
}

function statusBucket(status: string): "present" | "leave" | "absent" {
  const score = statusToScore(status)
  if (score === 1) return "present"
  if (score === 0.5) return "leave"
  return "absent"
}

const CORE_CAMPUSES = ["Shwe Padauk", "Shwe Hinthar", "Ywama"] as const

function normalizeCampus(room?: string | null): string {
  const raw = (room || "").trim()
  const low = raw.toLowerCase()
  if (!low || low.includes("padauk") || low.includes("paduk")) return "Shwe Padauk"
  if (low.includes("hinthar")) return "Shwe Hinthar"
  if (low.includes("ywama")) return "Ywama"
  // Online is a deliveryMode inside a host campus, never a standalone campus.
  if (low.includes("online")) return "Shwe Padauk"
  return raw
}

type StudentCourseHolder = {
  courseId?: string | null
  courses?: { id: string }[]
  major?: { title?: string | null; courses?: { id: string }[] } | null
}

function getStudentCourseIds(student: StudentCourseHolder): string[] {
  if (student.courses && student.courses.length > 0) return student.courses.map((c) => c.id)
  if (student.courseId) return [student.courseId]
  if (student.major?.courses?.length) return student.major.courses.map((c) => c.id)
  return []
}

function studentTakesCourse(student: StudentCourseHolder, courseId: string): boolean {
  return getStudentCourseIds(student).includes(courseId)
}

@Injectable()
export class AcademicsService {
  constructor(private readonly prisma: PrismaService) {}

  // ---- Academic years & terms ----
  listYears() {
    return this.prisma.academicYear.findMany({
      include: {
        terms: { orderBy: { startDate: "asc" } },
        classes: {
          include: {
            level: true,
            _count: { select: { enrollments: true, schedules: true } },
          },
          orderBy: { title: "asc" },
        },
      },
      orderBy: { startDate: "desc" },
    })
  }

  async createYear(dto: CreateAcademicYearDto) {
    if (dto.startDate >= dto.endDate) throw new BadRequestException("End date must be after start date.")
    return this.prisma.$transaction(async (tx) => {
      if (dto.isCurrent) await tx.academicYear.updateMany({ data: { isCurrent: false } })
      return tx.academicYear.create({
        data: {
          label: dto.label.trim(),
          batchSeries: dto.batchSeries?.trim() || null,
          startDate: dto.startDate,
          endDate: dto.endDate,
          isCurrent: dto.isCurrent ?? false,
        },
      })
    })
  }

  async setCurrentYear(id: string) {
    const year = await this.prisma.academicYear.findUnique({ where: { id } })
    if (!year) throw new NotFoundException("Academic year not found")
    await this.prisma.$transaction([
      this.prisma.academicYear.updateMany({ data: { isCurrent: false } }),
      this.prisma.academicYear.update({ where: { id }, data: { isCurrent: true } }),
    ])
    return { id, isCurrent: true }
  }

  async updateYear(id: string, body: { label?: string; batchSeries?: string | null; startDate?: string; endDate?: string }) {
    const year = await this.prisma.academicYear.findUnique({ where: { id } })
    if (!year) throw new NotFoundException("Academic year not found")
    const startDate = body.startDate ?? year.startDate
    const endDate = body.endDate ?? year.endDate
    if (startDate >= endDate) throw new BadRequestException("End date must be after start date.")
    const updated = await this.prisma.academicYear.update({
      where: { id },
      data: {
        ...(body.label !== undefined ? { label: body.label.trim() } : {}),
        ...(body.batchSeries !== undefined ? { batchSeries: body.batchSeries?.trim() || null } : {}),
        startDate,
        endDate,
      },
      include: { terms: { orderBy: { startDate: "asc" } }, classes: { include: { level: true } } },
    })
    if (body.label !== undefined && updated.label !== year.label) {
      await this.prisma.student.updateMany({
        where: { academicYearId: id },
        data: { academicYear: updated.label },
      })
    }
    return updated
  }

  async setYearClosed(id: string, isClosed: boolean) {
    const year = await this.prisma.academicYear.findUnique({ where: { id } })
    if (!year) throw new NotFoundException("Academic year not found")
    return this.prisma.academicYear.update({
      where: { id },
      data: {
        isClosed,
        closedAt: isClosed ? new Date() : null,
      },
      include: { terms: { orderBy: { startDate: "asc" } }, classes: { include: { level: true } } },
    })
  }

  async createTerm(yearId: string, dto: CreateTermDto) {
    const year = await this.prisma.academicYear.findUnique({ where: { id: yearId } })
    if (!year) throw new NotFoundException("Academic year not found")
    if (year.isClosed) throw new BadRequestException("Academic year is closed (read-only).")
    if (dto.startDate >= dto.endDate) throw new BadRequestException("End date must be after start date.")
    return this.prisma.term.create({ data: { ...dto, academicYearId: yearId } })
  }

  async updateTerm(termId: string, body: { name?: string; startDate?: string; endDate?: string }) {
    const term = await this.prisma.term.findUnique({
      where: { id: termId },
      include: { academicYear: true },
    })
    if (!term) throw new NotFoundException("Term not found")
    if (term.academicYear?.isClosed) throw new BadRequestException("Academic year is closed (read-only).")
    const startDate = body.startDate ?? term.startDate
    const endDate = body.endDate ?? term.endDate
    if (startDate >= endDate) throw new BadRequestException("End date must be after start date.")
    return this.prisma.term.update({
      where: { id: termId },
      data: {
        ...(body.name !== undefined ? { name: body.name.trim() } : {}),
        startDate,
        endDate,
      },
    })
  }

  async deleteTerm(termId: string) {
    const term = await this.prisma.term.findUnique({
      where: { id: termId },
      include: { academicYear: true },
    })
    if (!term) throw new NotFoundException("Term not found")
    if (term.academicYear?.isClosed) throw new BadRequestException("Academic year is closed (read-only).")
    return this.prisma.term.delete({ where: { id: termId } })
  }

  async assignClassAcademicYear(classId: string, academicYearId: string | null) {
    const cls = await this.prisma.classGroup.findUnique({ where: { id: classId } })
    if (!cls) throw new NotFoundException("Cohort not found")
    if (academicYearId) {
      const year = await this.prisma.academicYear.findUnique({ where: { id: academicYearId } })
      if (!year) throw new NotFoundException("Academic year not found")
    }
    return this.prisma.classGroup.update({
      where: { id: classId },
      data: { academicYearId: academicYearId || null },
      include: { level: true, academicYear: true },
    })
  }

  // ---- Subjects & class-subject assignments ----
  listSubjects() {
    return this.prisma.subject.findMany({ orderBy: { code: "asc" } })
  }

  createSubject(dto: CreateSubjectDto) {
    return this.prisma.subject.create({ data: { ...dto, code: dto.code.trim().toUpperCase() } })
  }

  listClassSubjects(classId?: string) {
    return this.prisma.classSubject.findMany({
      where: classId ? { classId } : undefined,
      include: { subject: true, teacher: true, classGroup: { include: { level: true, academicYear: true } } },
    })
  }

  async assignClassSubject(dto: CreateClassSubjectDto) {
    return this.prisma.classSubject.upsert({
      where: { classId_subjectId: { classId: dto.classId, subjectId: dto.subjectId } },
      update: { teacherId: dto.teacherId ?? null, hoursPerWeek: dto.hoursPerWeek ?? null },
      create: dto,
      include: { subject: true, teacher: true },
    })
  }

  // ---- Mixed-major cohort & subject helpers ----
  private async getCohortStudents(classId: string) {
    const classGroup = await this.prisma.classGroup.findUnique({ where: { id: classId } })
    if (!classGroup) throw new NotFoundException("Cohort not found")
    return this.prisma.student.findMany({
      where: {
        isFrozen: false,
        accountStatus: { notIn: ["INACTIVE", "FROZEN"] },
        OR: [
          { enrollments: { some: { classId, status: "ENROLLED" } } },
          {
            enrollments: { none: {} },
            className: { equals: classGroup.title, mode: "insensitive" },
          },
        ],
      },
      include: {
        major: { include: { courses: true } },
        courses: true,
        course: true,
      },
      orderBy: { name: "asc" },
    })
  }

  private async resolveScheduleCourse(schedule: { courseId?: string | null; subject?: string | null }) {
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

  private scheduleMatchesCourse(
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
        : new Date().toISOString().slice(0, 10)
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
        : new Date().toISOString().slice(0, 10)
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
    const [cohort, teacher] = await Promise.all([
      this.prisma.classGroup.findUnique({ where: { id: classId } }),
      this.prisma.teacher.findUnique({ where: { id: teacherId } }),
    ])
    if (!cohort) throw new NotFoundException("Cohort not found")
    if (!teacher) throw new NotFoundException("Teacher not found")

    const course = await this.resolveScheduleCourse({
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

    if (existing._count.studentSessionAttendances > 0) {
      await this.prisma.teacherSessionAttendance.deleteMany({ where: { sessionId } })
      await this.prisma.scheduleSession.update({
        where: { id: sessionId },
        data: { status: "CANCELLED" },
      })
      return { id: sessionId, cancelled: true, deleted: false }
    }

    await this.prisma.scheduleSession.delete({ where: { id: sessionId } })
    return { id: sessionId, cancelled: false, deleted: true }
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
            classSubject: { include: { subject: true } },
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
            classSubject: { include: { subject: true } },
          },
        },
      },
      orderBy: { startTime: "asc" },
    })
    return sessions
  }

  // ---- Reports ----
  async subjectStudentReport(classId: string, courseId: string, from?: string, to?: string) {
    const [cohort, course] = await Promise.all([
      this.prisma.classGroup.findUnique({ where: { id: classId }, include: { level: true, academicYear: true } }),
      this.prisma.course.findUnique({ where: { id: courseId } }),
    ])
    if (!cohort) throw new NotFoundException("Cohort not found")
    if (!course) throw new NotFoundException("Subject not found")

    const [cohortStudents, allClassSchedules] = await Promise.all([
      this.getCohortStudents(classId),
      this.prisma.classSchedule.findMany({ where: { classId } }),
    ])
    const assignedStudents = cohortStudents.filter((s) => studentTakesCourse(s, course.id))
    const scheduleIds = allClassSchedules.filter((sc) => this.scheduleMatchesCourse(sc, course)).map((sc) => sc.id)

    const sessions =
      scheduleIds.length > 0
        ? await this.prisma.scheduleSession.findMany({
            where: {
              scheduleId: { in: scheduleIds },
              ...(from || to
                ? {
                    date: {
                      ...(from ? { gte: from } : {}),
                      ...(to ? { lte: to } : {}),
                    },
                  }
                : {}),
            },
            include: { studentSessionAttendances: true },
            orderBy: [{ date: "asc" }, { startTime: "asc" }],
          })
        : []

    type StudentRecordItem = {
      sessionId: string
      date: string
      startTime: string
      endTime: string
      durationLabel: string
      status: string
      score: number
    }

    const byStudent = new Map<number, StudentRecordItem[]>()
    for (const s of assignedStudents) byStudent.set(s.id, [])

    let totalRecords = 0
    let presentCount = 0
    let leaveCount = 0
    let absentCount = 0
    let scoreSum = 0

    for (const sess of sessions) {
      const dur = formatExactDuration(Math.max(0, toMinutes(sess.endTime) - toMinutes(sess.startTime)))
      for (const att of sess.studentSessionAttendances) {
        const list = byStudent.get(att.studentId)
        if (!list) continue
        const score = statusToScore(att.status)
        const bucket = statusBucket(att.status)
        totalRecords += 1
        scoreSum += score
        if (bucket === "present") presentCount += 1
        else if (bucket === "leave") leaveCount += 1
        else absentCount += 1
        list.push({
          sessionId: sess.id,
          date: sess.date,
          startTime: sess.startTime,
          endTime: sess.endTime,
          durationLabel: dur,
          status: att.status,
          score,
        })
      }
    }

    const totals = assignedStudents.map((s) => {
      const records = byStudent.get(s.id) ?? []
      let p = 0
      let l = 0
      let a = 0
      let sum = 0
      for (const r of records) {
        sum += r.score
        const b = statusBucket(r.status)
        if (b === "present") p += 1
        else if (b === "leave") l += 1
        else a += 1
      }
      const totalSessions = records.length
      return {
        studentId: s.id,
        uniqueCode: s.uniqueCode,
        name: s.name,
        majorTitle: s.major?.title ?? null,
        totalSessions,
        presentCount: p,
        leaveCount: l,
        absentCount: a,
        scoreSum: sum,
        attendanceRate: totalSessions > 0 ? Math.round((sum / totalSessions) * 1000) / 10 : null,
        records,
      }
    })

    return {
      cohort,
      course,
      from: from ?? null,
      to: to ?? null,
      summary: {
        totalStudents: assignedStudents.length,
        sessionsHeld: sessions.length,
        totalRecords,
        presentCount,
        leaveCount,
        absentCount,
        overallRate: totalRecords > 0 ? Math.round((scoreSum / totalRecords) * 1000) / 10 : null,
      },
      totals,
    }
  }

  async teacherHours(from: string, to: string, teacherId?: string, campusFilter?: string) {
    const rawRows = await this.prisma.teacherSessionAttendance.findMany({
      where: {
        teacherId,
        session: { date: { gte: from, lte: to } },
      },
      include: {
        teacher: true,
        session: {
          include: {
            schedule: {
              include: {
                classGroup: true,
                course: true,
                classSubject: { include: { subject: true } },
              },
            },
          },
        },
      },
      orderBy: { session: { date: "asc" } },
    })

    // Deduplicate combined-cohort rows at the same teacherId + date + time slot
    const slotGroups = new Map<string, typeof rawRows>()
    for (const r of rawRows) {
      const key = `${r.teacherId}|${r.session.date}|${r.session.startTime}|${r.session.endTime}`
      const list = slotGroups.get(key)
      if (list) list.push(r)
      else slotGroups.set(key, [r])
    }
    const dedupedRows = [...slotGroups.values()].map((group) => {
      const sorted = [...group].sort((a, b) =>
        a.session.schedule.classGroup.title.localeCompare(b.session.schedule.classGroup.title),
      )
      const rep = sorted[0]
      const cohortTitles = [...new Set(sorted.map((g) => g.session.schedule.classGroup.title))].sort()
      return {
        ...rep,
        campus: normalizeCampus(rep.session.schedule.room),
        session: {
          ...rep.session,
          schedule: {
            ...rep.session.schedule,
            classGroup: {
              ...rep.session.schedule.classGroup,
              title: cohortTitles.join(" + "),
            },
          },
        },
      }
    })

    const campusStats = new Map<
      string,
      { campus: string; sessions: number; minutes: number; teacherCost: number }
    >()
    for (const c of CORE_CAMPUSES) {
      campusStats.set(c, { campus: c, sessions: 0, minutes: 0, teacherCost: 0 })
    }
    for (const r of dedupedRows) {
      const taughtMin = r.minutesTaught ?? 0
      const rate = r.teacher.hourlyRate ?? 0
      const cost = (taughtMin / 60) * rate
      const entry = campusStats.get(r.campus) ?? {
        campus: r.campus,
        sessions: 0,
        minutes: 0,
        teacherCost: 0,
      }
      entry.sessions += 1
      entry.minutes += taughtMin
      entry.teacherCost += cost
      campusStats.set(r.campus, entry)
    }

    const rows = campusFilter
      ? dedupedRows.filter((r) => r.campus.toLowerCase() === campusFilter.trim().toLowerCase())
      : dedupedRows

    const campusBreakdown = [...campusStats.values()].map((c) => ({
      campus: c.campus,
      sessions: c.sessions,
      minutes: c.minutes,
      hours: Math.round((c.minutes / 60) * 100) / 100,
      exactHoursLabel: formatExactDuration(c.minutes),
      teacherCost: Math.round(c.teacherCost * 100) / 100,
    }))
    const totals = new Map<
      string,
      {
        teacherId: string
        name: string
        hourlyRate: number | null
        sessions: number
        presentCount: number
        leaveCount: number
        absentCount: number
        scoreSum: number
        minutes: number
        scheduledMinutes: number
      }
    >()
    const enrichedRows = rows.map((r) => {
      const schedMin = Math.max(0, toMinutes(r.session.endTime) - toMinutes(r.session.startTime))
      const taughtMin = r.minutesTaught ?? 0
      const score = statusToScore(r.status)
      const bucket = statusBucket(r.status)
      const rate = r.teacher.hourlyRate ?? null
      const exactHours = Math.round((taughtMin / 60) * 100) / 100
      const t = totals.get(r.teacherId) ?? {
        teacherId: r.teacherId,
        name: r.teacher.fullName,
        hourlyRate: rate,
        sessions: 0,
        presentCount: 0,
        leaveCount: 0,
        absentCount: 0,
        scoreSum: 0,
        minutes: 0,
        scheduledMinutes: 0,
      }
      t.sessions += 1
      if (bucket === "present") t.presentCount += 1
      else if (bucket === "leave") t.leaveCount += 1
      else t.absentCount += 1
      t.scoreSum += score
      t.minutes += taughtMin
      t.scheduledMinutes += schedMin
      totals.set(r.teacherId, t)
      return {
        ...r,
        score,
        scheduledMinutes: schedMin,
        durationMinutes: schedMin,
        durationLabel: formatExactDuration(schedMin),
        exactHours,
        exactHoursLabel: formatExactDuration(taughtMin),
        hourlyRate: rate,
        sessionPay: rate !== null ? Math.round((taughtMin / 60) * rate * 100) / 100 : null,
      }
    })
    return {
      from,
      to,
      campus: campusFilter ?? null,
      campusBreakdown,
      totals: [...totals.values()].map((t) => {
        const hours = Math.round((t.minutes / 60) * 100) / 100
        return {
          ...t,
          absences: t.absentCount,
          hours,
          exactHoursLabel: formatExactDuration(t.minutes),
          scheduledHours: Math.round((t.scheduledMinutes / 60) * 100) / 100,
          scheduledHoursLabel: formatExactDuration(t.scheduledMinutes),
          teachingHourRate:
            t.scheduledMinutes > 0 ? Math.round((t.minutes / t.scheduledMinutes) * 1000) / 10 : null,
          attendanceRate: t.sessions > 0 ? Math.round((t.scoreSum / t.sessions) * 1000) / 10 : null,
          totalPay: t.hourlyRate !== null ? Math.round((t.minutes / 60) * t.hourlyRate * 100) / 100 : null,
        }
      }),
      rows: enrichedRows,
    }
  }

  async studentsReport(from: string, to: string, classId?: string) {
    const rows = await this.prisma.studentSessionAttendance.findMany({
      where: {
        session: {
          date: { gte: from, lte: to },
          ...(classId ? { schedule: { classId } } : {}),
        },
      },
      include: {
        student: true,
        session: { include: { schedule: { include: { classGroup: true } } } },
      },
    })
    const byStudent = new Map<
      number,
      {
        studentId: number
        uniqueCode: string
        name: string
        className: string | null
        totalSessions: number
        presentCount: number
        leaveCount: number
        absentCount: number
        scoreSum: number
      }
    >()
    let presentCount = 0
    let leaveCount = 0
    let absentCount = 0
    let scoreSum = 0

    for (const r of rows) {
      const score = statusToScore(r.status)
      const bucket = statusBucket(r.status)
      scoreSum += score
      if (bucket === "present") presentCount += 1
      else if (bucket === "leave") leaveCount += 1
      else absentCount += 1

      const entry = byStudent.get(r.studentId) ?? {
        studentId: r.studentId,
        uniqueCode: r.student.uniqueCode,
        name: r.student.name,
        className: r.session.schedule.classGroup.title || r.student.className || null,
        totalSessions: 0,
        presentCount: 0,
        leaveCount: 0,
        absentCount: 0,
        scoreSum: 0,
      }
      entry.totalSessions += 1
      if (bucket === "present") entry.presentCount += 1
      else if (bucket === "leave") entry.leaveCount += 1
      else entry.absentCount += 1
      entry.scoreSum += score
      byStudent.set(r.studentId, entry)
    }

    const totalRecords = rows.length
    const totals = [...byStudent.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => ({
        ...s,
        attendanceRate: s.totalSessions > 0 ? Math.round((s.scoreSum / s.totalSessions) * 1000) / 10 : null,
      }))

    return {
      from,
      to,
      classId: classId ?? null,
      summary: {
        totalRecords,
        presentCount,
        leaveCount,
        absentCount,
        scoreSum,
        overallRate: totalRecords > 0 ? Math.round((scoreSum / totalRecords) * 1000) / 10 : null,
      },
      totals,
    }
  }

  async studentSummary(studentId: number, from: string, to: string) {
    const rows = await this.prisma.studentSessionAttendance.findMany({
      where: { studentId, session: { date: { gte: from, lte: to } } },
      include: {
        session: {
          include: {
            schedule: {
              include: {
                course: true,
                classSubject: { include: { subject: true } },
              },
            },
          },
        },
      },
      orderBy: { session: { date: "asc" } },
    })
    const counts: Record<string, number> = { PRESENT: 0, LEAVE: 0, ABSENT: 0, LATE: 0, EXCUSED: 0 }
    let presentCount = 0
    let leaveCount = 0
    let absentCount = 0
    let scoreSum = 0
    const enrichedRows = rows.map((r) => {
      counts[r.status] = (counts[r.status] ?? 0) + 1
      const score = statusToScore(r.status)
      const bucket = statusBucket(r.status)
      scoreSum += score
      if (bucket === "present") presentCount += 1
      else if (bucket === "leave") leaveCount += 1
      else absentCount += 1
      return { ...r, score }
    })
    const total = rows.length
    return {
      studentId,
      from,
      to,
      total,
      presentCount,
      leaveCount,
      absentCount,
      scoreSum,
      counts,
      attendanceRate: total ? Math.round((scoreSum / total) * 1000) / 10 : null,
      rows: enrichedRows,
    }
  }

  // =====================================================================
  // STUDENT ATTENDANCE WORKFLOW (New/Edit Entry, Report, Coverage, Month Entry, Live)
  // =====================================================================

  async workflowMeta() {
    const [classes, courses, students, sessionDates] = await Promise.all([
      this.prisma.classGroup.findMany({
        include: { level: true, academicYear: true },
        orderBy: { title: "asc" },
      }),
      this.prisma.course.findMany({ orderBy: { title: "asc" } }),
      this.prisma.student.findMany({
        where: { accountStatus: { not: "INACTIVE" } },
        select: { id: true, name: true, uniqueCode: true, className: true },
        orderBy: { name: "asc" },
      }),
      this.prisma.scheduleSession.findMany({
        select: { date: true },
        distinct: ["date"],
      }),
    ])

    const monthSet = new Set<string>()
    monthSet.add(new Date().toISOString().slice(0, 7))
    for (const s of sessionDates) {
      if (s.date && s.date.length >= 7) monthSet.add(s.date.slice(0, 7))
    }
    const months = [...monthSet]
      .sort()
      .reverse()
      .map((ym) => {
        const [y, m] = ym.split("-")
        const label = `${MONTH_NAMES[Number(m) - 1] || m} ${y}`
        return { value: ym, label }
      })

    return { classes, courses, students, months }
  }

  private async findCombinedSchedules(slot: {
    id: string
    classId: string
    teacherId: string | null
    dayOfWeek: number
    startTime: string
    endTime: string
    room?: string | null
    courseId: string | null
    subject: string | null
    effectiveFrom?: string | null
    effectiveTo?: string | null
    isActive?: boolean
  }) {
    if (!slot.teacherId) return [slot]
    const candidates = await this.prisma.classSchedule.findMany({
      where: {
        teacherId: slot.teacherId,
        dayOfWeek: slot.dayOfWeek,
        startTime: slot.startTime,
        endTime: slot.endTime,
        isActive: slot.isActive ?? true,
      },
      include: { classGroup: true, course: true },
    })
    const label = (slot.subject ?? "").trim().toLowerCase()
    const matched = candidates.filter(
      (c) =>
        (slot.courseId && c.courseId === slot.courseId) ||
        (label && (c.subject ?? "").trim().toLowerCase() === label),
    )
    return matched.length > 0 ? matched : [slot]
  }

  async workflowPeriods(classId: string, date: string) {
    if (!classId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException("classId and valid date (YYYY-MM-DD) are required")
    }
    const jsDay = new Date(`${date}T00:00:00Z`).getUTCDay()
    const isoDay = jsDay === 0 ? 7 : jsDay

    const [classSlots, allDaySlots, courses] = await Promise.all([
      this.prisma.classSchedule.findMany({
        where: { classId, dayOfWeek: isoDay },
        include: { course: true, teacher: true, classGroup: true },
        orderBy: { startTime: "asc" },
      }),
      this.prisma.classSchedule.findMany({
        where: { dayOfWeek: isoDay },
        include: { classGroup: true },
      }),
      this.prisma.course.findMany({ orderBy: { title: "asc" } }),
    ])

    const effectiveSlots = classSlots.filter((s) => isScheduleEffectiveOnDate(s, date))
    const scheduleIds = effectiveSlots.map((s) => s.id)
    const existingSessions =
      scheduleIds.length > 0
        ? await this.prisma.scheduleSession.findMany({
            where: { scheduleId: { in: scheduleIds }, date },
            include: { _count: { select: { studentSessionAttendances: true } } },
          })
        : []
    const sessionByScheduleId = new Map(existingSessions.map((s) => [s.scheduleId, s]))

    const periods = effectiveSlots.map((s) => {
      const peers = s.teacherId
        ? allDaySlots.filter(
            (other) =>
              isScheduleEffectiveOnDate(other, date) &&
              other.teacherId === s.teacherId &&
              other.startTime === s.startTime &&
              other.endTime === s.endTime &&
              ((s.courseId && other.courseId === s.courseId) ||
                ((s.subject ?? "").toLowerCase() === (other.subject ?? "").toLowerCase())),
          )
        : [s]
      const cohortTitles = [...new Set(peers.map((p) => p.classGroup.title))].sort()
      const combined = cohortTitles.length > 1
      const subj = s.course?.title ?? s.subject ?? "General"
      const sess = sessionByScheduleId.get(s.id)
      return {
        scheduleId: s.id,
        courseId: s.courseId,
        subject: subj,
        startTime: s.startTime,
        endTime: s.endTime,
        combined,
        cohortTitles,
        hasExisting: Boolean(sess && sess._count.studentSessionAttendances > 0),
        isCancelled: sess?.status === "CANCELLED",
        label: `${s.startTime} – ${subj}${combined ? " (Combined)" : ""}`,
      }
    })

    return { periods, courses }
  }

  async workflowRoster(opts: {
    classId: string
    date: string
    scheduleId?: string
    courseId?: string
    isExtra?: boolean
  }) {
    const { classId, date, scheduleId, courseId, isExtra } = opts
    if (!classId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException("classId and valid date (YYYY-MM-DD) are required")
    }

    if (isExtra) {
      if (!courseId) throw new BadRequestException("courseId is required for Extra Period")
      const [students, course, extraContainer] = await Promise.all([
        this.getCohortStudents(classId),
        this.prisma.course.findUnique({ where: { id: courseId } }),
        this.prisma.classSchedule.findFirst({
          where: { classId, dayOfWeek: 0, courseId },
        }),
      ])
      const filtered = students.filter((s) => studentTakesCourse(s, courseId))
      const existingSess = extraContainer
        ? await this.prisma.scheduleSession.findUnique({
            where: { scheduleId_date: { scheduleId: extraContainer.id, date } },
            include: { studentSessionAttendances: true },
          })
        : null
      const statusByStudent = new Map<number, string>()
      for (const a of existingSess?.studentSessionAttendances ?? []) {
        statusByStudent.set(a.studentId, a.status)
      }
      return {
        combined: false,
        cohortsLabel: "",
        subject: course?.title ?? "Extra",
        hasExisting: (existingSess?.studentSessionAttendances.length ?? 0) > 0,
        roster: filtered.map((s) => ({
          studentId: s.id,
          name: s.name,
          uniqueCode: s.uniqueCode,
          className: s.className ?? "",
          status: statusByStudent.get(s.id) === "ABSENT" ? "ABSENT" : "PRESENT",
        })),
      }
    }

    if (!scheduleId) throw new BadRequestException("scheduleId is required")
    const slot = await this.prisma.classSchedule.findUnique({
      where: { id: scheduleId },
      include: { classGroup: true, course: true },
    })
    if (!slot) throw new NotFoundException("Schedule not found")

    const combinedSlots = await this.findCombinedSchedules(slot)
    const effectiveSlots = combinedSlots.filter((s) => isScheduleEffectiveOnDate(s, date))
    const activeSlots = effectiveSlots.length > 0 ? effectiveSlots : [slot]
    const classIds = [...new Set(activeSlots.map((s) => s.classId))]
    const scheduleIds = activeSlots.map((s) => s.id)

    const resolvedCourse = await this.resolveScheduleCourse(slot)

    const [studentsPerClass, sessions] = await Promise.all([
      Promise.all(classIds.map((cid) => this.getCohortStudents(cid))),
      this.prisma.scheduleSession.findMany({
        where: { scheduleId: { in: scheduleIds }, date },
        include: { studentSessionAttendances: true },
      }),
    ])

    const statusByStudent = new Map<number, string>()
    let hasExisting = false
    for (const sess of sessions) {
      if (sess.studentSessionAttendances.length > 0) hasExisting = true
      for (const a of sess.studentSessionAttendances) {
        statusByStudent.set(a.studentId, a.status)
      }
    }

    const seenStudent = new Set<number>()
    const roster: Array<{ studentId: number; name: string; uniqueCode: string; className: string; status: string }> = []
    for (const list of studentsPerClass) {
      for (const s of list) {
        if (seenStudent.has(s.id)) continue
        if (resolvedCourse && !studentTakesCourse(s, resolvedCourse.id)) continue
        seenStudent.add(s.id)
        const raw = statusByStudent.get(s.id)
        roster.push({
          studentId: s.id,
          name: s.name,
          uniqueCode: s.uniqueCode,
          className: s.className ?? "",
          status: raw === "ABSENT" ? "ABSENT" : "PRESENT",
        })
      }
    }
    roster.sort((a, b) => a.name.localeCompare(b.name))

    return {
      combined: classIds.length > 1,
      cohortsLabel: classIds.length > 1 ? `${classIds.length} combined classes` : slot.classGroup.title,
      subject: slot.course?.title ?? slot.subject ?? "General",
      hasExisting,
      roster,
    }
  }

  async workflowSubmit(body: {
    classId: string
    date: string
    scheduleId?: string
    courseId?: string
    isExtra?: boolean
    entries: Array<{ studentId: number; status: "PRESENT" | "LEAVE" | "ABSENT" | "N/A" }>
  }) {
    const { classId, date, scheduleId, courseId, isExtra, entries } = body
    if (!classId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException("classId and valid date (YYYY-MM-DD) are required")
    }

    if (isExtra) {
      if (!courseId) throw new BadRequestException("courseId is required for Extra Period")
      const course = await this.prisma.course.findUnique({ where: { id: courseId } })
      let container = await this.prisma.classSchedule.findFirst({
        where: { classId, dayOfWeek: 0, courseId },
      })
      if (!container) {
        container = await this.prisma.classSchedule.create({
          data: {
            classId,
            dayOfWeek: 0,
            startTime: "00:00",
            endTime: "01:00",
            room: "Extra",
            courseId,
            subject: course?.title ?? "Extra",
          },
        })
      }
      const session = await this.prisma.scheduleSession.upsert({
        where: { scheduleId_date: { scheduleId: container.id, date } },
        update: { status: "SCHEDULED" },
        create: {
          scheduleId: container.id,
          date,
          startTime: container.startTime,
          endTime: container.endTime,
          subject: container.subject,
          courseId: container.courseId,
          room: container.room,
          status: "SCHEDULED",
        },
      })
      let count = 0
      for (const e of entries || []) {
        if (e.status === "N/A") {
          await this.prisma.studentSessionAttendance.deleteMany({
            where: { sessionId: session.id, studentId: Number(e.studentId) },
          })
          continue
        }
        await this.prisma.studentSessionAttendance.upsert({
          where: { sessionId_studentId: { sessionId: session.id, studentId: Number(e.studentId) } },
          update: { status: e.status, source: "MANUAL", markedAt: new Date() },
          create: {
            sessionId: session.id,
            studentId: Number(e.studentId),
            status: e.status,
            source: "MANUAL",
          },
        })
        count++
      }
      return { success: true, count }
    }

    if (!scheduleId) throw new BadRequestException("scheduleId is required")
    const slot = await this.prisma.classSchedule.findUnique({ where: { id: scheduleId } })
    if (!slot) throw new NotFoundException("Schedule not found")

    const combinedSlots = await this.findCombinedSchedules(slot)
    const effectiveSlots = combinedSlots.filter((s) => isScheduleEffectiveOnDate(s, date))
    const activeSlots = effectiveSlots.length > 0 ? effectiveSlots : [slot]

    // Ensure a ScheduleSession exists for each cohort slot in the combined group
    const sessionByClassId = new Map<string, string>()
    for (const s of activeSlots) {
      const sess = await this.prisma.scheduleSession.upsert({
        where: { scheduleId_date: { scheduleId: s.id, date } },
        update: { status: "SCHEDULED" },
        create: {
          scheduleId: s.id,
          date,
          startTime: s.startTime,
          endTime: s.endTime,
          teacherId: s.teacherId,
          subject: s.subject ?? null,
          courseId: s.courseId ?? null,
          room: s.room ?? null,
          status: "SCHEDULED",
        },
      })
      sessionByClassId.set(s.classId, sess.id)
    }

    // Map each student to their enrolled cohort's session
    const studentIds = (entries || []).map((e) => Number(e.studentId))
    const enrollments =
      studentIds.length > 0
        ? await this.prisma.classEnrollment.findMany({
            where: { studentId: { in: studentIds }, classId: { in: [...sessionByClassId.keys()] }, status: "ENROLLED" },
          })
        : []
    const classByStudent = new Map(enrollments.map((en) => [en.studentId, en.classId]))
    const fallbackSessionId = sessionByClassId.get(classId) ?? [...sessionByClassId.values()][0]

    let count = 0
    for (const e of entries || []) {
      const sid = Number(e.studentId)
      const targetClassId = classByStudent.get(sid)
      const sessionId = (targetClassId && sessionByClassId.get(targetClassId)) || fallbackSessionId
      if (!sessionId) continue
      if (e.status === "N/A") {
        await this.prisma.studentSessionAttendance.deleteMany({
          where: { sessionId, studentId: sid },
        })
        continue
      }
      await this.prisma.studentSessionAttendance.upsert({
        where: { sessionId_studentId: { sessionId, studentId: sid } },
        update: { status: e.status, source: "MANUAL", markedAt: new Date() },
        create: { sessionId, studentId: sid, status: e.status, source: "MANUAL" },
      })
      count++
    }
    return { success: true, count }
  }

  async workflowCancel(body: { classId: string; date: string; scheduleId?: string; courseId?: string; isExtra?: boolean }) {
    const { classId, date, scheduleId, courseId, isExtra } = body
    if (!classId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException("classId and valid date (YYYY-MM-DD) are required")
    }
    if (isExtra && courseId) {
      const container = await this.prisma.classSchedule.findFirst({ where: { classId, dayOfWeek: 0, courseId } })
      if (container) {
        const sess = await this.prisma.scheduleSession.findUnique({
          where: { scheduleId_date: { scheduleId: container.id, date } },
        })
        if (sess) {
          await this.prisma.studentSessionAttendance.deleteMany({ where: { sessionId: sess.id } })
          await this.prisma.scheduleSession.update({ where: { id: sess.id }, data: { status: "CANCELLED" } })
        }
      }
      return { success: true }
    }
    if (!scheduleId) return { success: true }
    const slot = await this.prisma.classSchedule.findUnique({ where: { id: scheduleId } })
    if (!slot) return { success: true }
    const combinedSlots = await this.findCombinedSchedules(slot)
    for (const s of combinedSlots) {
      const sess = await this.prisma.scheduleSession.upsert({
        where: { scheduleId_date: { scheduleId: s.id, date } },
        update: { status: "CANCELLED" },
        create: {
          scheduleId: s.id,
          date,
          startTime: s.startTime,
          endTime: s.endTime,
          teacherId: s.teacherId,
          subject: s.subject ?? null,
          courseId: s.courseId ?? null,
          room: s.room ?? null,
          status: "CANCELLED",
        },
      })
      await this.prisma.studentSessionAttendance.deleteMany({ where: { sessionId: sess.id } })
    }
    return { success: true }
  }

  async workflowCoverage(date: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException("date must be YYYY-MM-DD")
    const jsDay = new Date(`${date}T00:00:00Z`).getUTCDay()
    const isoDay = jsDay === 0 ? 7 : jsDay

    const rawSlots = await this.prisma.classSchedule.findMany({
      where: { dayOfWeek: isoDay },
      include: { classGroup: true, course: true, teacher: true },
      orderBy: [{ startTime: "asc" }],
    })
    const effective = rawSlots.filter((s) => isScheduleEffectiveOnDate(s, date))
    const scheduleIds = effective.map((s) => s.id)

    const sessions =
      scheduleIds.length > 0
        ? await this.prisma.scheduleSession.findMany({
            where: { scheduleId: { in: scheduleIds }, date },
            include: { _count: { select: { studentSessionAttendances: true } } },
          })
        : []
    const sessionBySchedule = new Map(sessions.map((s) => [s.scheduleId, s]))

    const groups = new Map<string, typeof effective>()
    for (const s of effective) {
      const subj = (s.course?.title ?? s.subject ?? "General").trim()
      const key = `${s.teacherId ?? "NONE"}|${s.startTime}|${s.endTime}|${subj.toLowerCase()}`
      const list = groups.get(key)
      if (list) list.push(s)
      else groups.set(key, [s])
    }

    const rows = [...groups.values()].map((group) => {
      const sorted = [...group].sort((a, b) => a.classGroup.title.localeCompare(b.classGroup.title))
      const primary = sorted[0]
      const cohortTitles = [...new Set(sorted.map((g) => g.classGroup.title))]
      let completed = false
      let cancelled = false
      for (const g of sorted) {
        const sess = sessionBySchedule.get(g.id)
        if (sess && sess._count.studentSessionAttendances > 0) completed = true
        if (sess && sess.status === "CANCELLED") cancelled = true
      }
      const status = completed ? "Completed" : cancelled ? "Cancelled" : "Not entered"
      return {
        scheduleId: primary.id,
        classId: primary.classId,
        primaryClassTitle: primary.classGroup.title,
        majors: cohortTitles.join(", "),
        startTime: primary.startTime,
        endTime: primary.endTime,
        courseId: primary.courseId,
        subject: primary.course?.title ?? primary.subject ?? "General",
        status,
      }
    })
    rows.sort((a, b) => a.majors.localeCompare(b.majors) || a.startTime.localeCompare(b.startTime))
    return { rows }
  }

  async workflowMonth(classId: string, month: string) {
    if (!classId || !/^\d{4}-\d{2}$/.test(month)) {
      throw new BadRequestException("classId and month (YYYY-MM")
    }
    const mStart = `${month}-01`
    const mEnd = lastDayOfMonth(month)
    const rangeEnd = mEnd

    const [classSlots, allWeeklySlots, existingSessions] = await Promise.all([
      this.prisma.classSchedule.findMany({
        where: { classId, dayOfWeek: { gte: 1, lte: 7 } },
        include: { classGroup: true, course: true },
        orderBy: { startTime: "asc" },
      }),
      this.prisma.classSchedule.findMany({
        where: { dayOfWeek: { gte: 1, lte: 7 } },
        include: { classGroup: true, course: true },
      }),
      this.prisma.scheduleSession.findMany({
        where: { date: { gte: mStart, lte: rangeEnd } },
        include: { studentSessionAttendances: true },
      }),
    ])

    // Preload active students for any class involved
    const involvedClassIds = new Set<string>([classId])
    for (const s of allWeeklySlots) involvedClassIds.add(s.classId)
    const studentsByClass = new Map<string, Awaited<ReturnType<AcademicsService["getCohortStudents"]>>>()
    await Promise.all(
      [...involvedClassIds].map(async (cid) => {
        studentsByClass.set(cid, await this.getCohortStudents(cid))
      }),
    )

    const sessionMap = new Map<string, (typeof existingSessions)[number]>()
    for (const sess of existingSessions) {
      sessionMap.set(`${sess.scheduleId}|${sess.date}`, sess)
    }

    const days: Array<{
      date: string
      weekday: string
      sessions: Array<{
        scheduleId: string
        courseId: string | null
        date: string
        startTime: string
        endTime: string
        subject: string
        majorsKey: string
        combined: boolean
        entered: boolean
        cancelled: boolean
        roster: Array<{ studentId: number; name: string; className: string; status: "PRESENT" | "LEAVE" | "ABSENT" }>
      }>
    }> = []
    let totalSessions = 0

    if (mStart <= rangeEnd) {
      for (const { date: dateStr, isoDay } of eachDateBetween(mStart, rangeEnd)) {
        const daySlots = classSlots.filter((s) => s.dayOfWeek === isoDay && isScheduleEffectiveOnDate(s, dateStr))
        if (daySlots.length === 0) continue

        const sessionsForDay: (typeof days)[number]["sessions"] = []
        for (const slot of daySlots) {
          const peers = slot.teacherId
            ? allWeeklySlots.filter(
                (other) =>
                  other.dayOfWeek === isoDay &&
                  isScheduleEffectiveOnDate(other, dateStr) &&
                  other.teacherId === slot.teacherId &&
                  other.startTime === slot.startTime &&
                  other.endTime === slot.endTime &&
                  ((slot.courseId && other.courseId === slot.courseId) ||
                    ((slot.subject ?? "").toLowerCase() === (other.subject ?? "").toLowerCase())),
              )
            : [slot]
          const peerClassIds = [...new Set(peers.map((p) => p.classId))]
          const majorsKey = [...new Set(peers.map((p) => p.classGroup.title))].sort().join(", ")

          let entered = false
          let cancelled = false
          const statusByStudent = new Map<number, string>()
          for (const p of peers) {
            const sess = sessionMap.get(`${p.id}|${dateStr}`)
            if (sess) {
              if (sess.studentSessionAttendances.length > 0) entered = true
              if (sess.status === "CANCELLED") cancelled = true
              for (const a of sess.studentSessionAttendances) {
                statusByStudent.set(a.studentId, a.status)
              }
            }
          }
          if (entered) cancelled = false

          const resolvedCourse = await this.resolveScheduleCourse(slot)
          const seenSt = new Set<number>()
          const roster: Array<{ studentId: number; name: string; className: string; status: "PRESENT" | "LEAVE" | "ABSENT" }> = []
          for (const cid of peerClassIds) {
            for (const st of studentsByClass.get(cid) ?? []) {
              if (seenSt.has(st.id)) continue
              if (resolvedCourse && !studentTakesCourse(st, resolvedCourse.id)) continue
              seenSt.add(st.id)
              const rawStatus = (statusByStudent.get(st.id) || "").toUpperCase()
              const status: "PRESENT" | "LEAVE" | "ABSENT" =
                rawStatus === "ABSENT" ? "ABSENT" : rawStatus === "LEAVE" ? "LEAVE" : "PRESENT"
              roster.push({
                studentId: st.id,
                name: st.name,
                className: st.className ?? "",
                status,
              })
            }
          }
          roster.sort((a, b) => a.name.localeCompare(b.name))

          sessionsForDay.push({
            scheduleId: slot.id,
            courseId: slot.courseId,
            date: dateStr,
            startTime: slot.startTime,
            endTime: slot.endTime,
            subject: slot.course?.title ?? slot.subject ?? "General",
            majorsKey,
            combined: peerClassIds.length > 1,
            entered,
            cancelled,
            roster,
          })
        }

        if (sessionsForDay.length > 0) {
          const jsDay = new Date(`${dateStr}T00:00:00Z`).getUTCDay()
          const weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
          days.push({ date: dateStr, weekday: weekdayNames[jsDay], sessions: sessionsForDay })
          totalSessions += sessionsForDay.length
        }
      }
    }

    return { days, totalSessions, classId, month }
  }

  async workflowMonthSave(body: {
    classId: string
    month: string
    sessions: Array<{
      scheduleId: string
      date: string
      action: "save" | "cancel"
      entries: Array<{ studentId: number; status: "PRESENT" | "LEAVE" | "ABSENT" }>
    }>
  }) {
    let saved = 0
    let cancelled = 0
    let absences = 0
    for (const s of body.sessions || []) {
      if (s.action === "cancel") {
        await this.workflowCancel({ classId: body.classId, date: s.date, scheduleId: s.scheduleId })
        cancelled++
      } else {
        await this.workflowSubmit({
          classId: body.classId,
          date: s.date,
          scheduleId: s.scheduleId,
          entries: s.entries,
        })
        saved++
        for (const e of s.entries || []) {
          if (e.status === "ABSENT") absences++
        }
      }
    }
    return { success: true, saved, cancelled, absences }
  }

  async workflowStudentReport(studentId: number, month: string) {
    const rows = await this.prisma.studentSessionAttendance.findMany({
      where: {
        studentId,
        ...(month && month !== "ALL"
          ? { session: { date: { gte: `${month}-01`, lte: lastDayOfMonth(month) } } }
          : {}),
      },
      include: {
        session: {
          include: {
            schedule: { include: { course: true } },
          },
        },
      },
      orderBy: { session: { date: "desc" } },
    })

    const total = rows.length
    const present = rows.filter((r) => r.status === "PRESENT" || r.status === "LATE").length
    const absent = total - present

    const bySubject = new Map<string, { subject: string; total: number; present: number; absentDates: string[] }>()
    for (const r of rows) {
      const subj = r.session.subject ?? r.session.schedule.course?.title ?? r.session.schedule.subject ?? "General"
      const entry = bySubject.get(subj) ?? { subject: subj, total: 0, present: 0, absentDates: [] }
      entry.total++
      if (r.status === "PRESENT" || r.status === "LATE") entry.present++
      else entry.absentDates.push(r.session.date)
      bySubject.set(subj, entry)
    }

    const subjects = [...bySubject.values()]
      .map((b) => ({
        subject: b.subject,
        total: b.total,
        present: b.present,
        absent: b.total - b.present,
        presentPct: b.total > 0 ? b.present / b.total : 0,
        absentDates: b.absentDates,
      }))
      .sort((a, b) => a.presentPct - b.presentPct)

    return {
      total,
      present,
      absent,
      presentPct: total > 0 ? present / total : 0,
      subjects,
    }
  }

  async workflowLive(classId: string, month: string) {
    const students = await this.getCohortStudents(classId)
    const studentIds = students.map((s) => s.id)
    const records =
      studentIds.length > 0
        ? await this.prisma.studentSessionAttendance.findMany({
            where: {
              studentId: { in: studentIds },
              ...(month && month !== "ALL"
                ? { session: { date: { gte: `${month}-01`, lte: lastDayOfMonth(month) } } }
                : {}),
            },
            select: { studentId: true, status: true },
          })
        : []

    const stats = new Map<
      number,
      { total: number; present: number; leave: number; absent: number }
    >()
    for (const r of records) {
      const st = stats.get(r.studentId) ?? { total: 0, present: 0, leave: 0, absent: 0 }
      st.total++
      const code = (r.status || "").toUpperCase()
      if (code === "PRESENT") {
        st.present++
      } else if (code === "LEAVE" || code === "LATE" || code === "EXCUSED") {
        st.leave++
      } else {
        st.absent++
      }
      stats.set(r.studentId, st)
    }

    const rows = students
      .map((s) => {
        const st = stats.get(s.id) ?? { total: 0, present: 0, leave: 0, absent: 0 }
        return {
          studentId: s.id,
          name: s.name,
          total: st.total,
          present: st.present,
          leave: st.leave,
          absent: st.absent,
          presentPct: st.total > 0 ? st.present / st.total : null,
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name))

    const withData = rows.filter((r) => r.total > 0)
    const avgPresentPct =
      withData.length > 0 ? withData.reduce((sum, r) => sum + (r.presentPct ?? 0), 0) / withData.length : null

    return { rows, totalStudents: rows.length, avgPresentPct }
  }
}
