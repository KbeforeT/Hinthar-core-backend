import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import {
  buildPaginatedResponse,
  parseOptionalPagination,
  type PaginationQuery,
} from "../common/pagination"
import { assertClassAcademicYearOpen } from "../common/utils/academic-year-lock.util"
import { CreateScheduleDto } from "./dto/create-schedule.dto"
import { SchedulesSessionsService } from "./schedules-sessions.service"
import { SchedulesVersioningService } from "./schedules-versioning.service"
import { SCHEDULE_INCLUDE, dayBeforeIso, todayIsoDate } from "./schedules-shared"

@Injectable()
export class SchedulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SchedulesSessionsService,
    private readonly versioning: SchedulesVersioningService,
  ) {}

  async findAll(dayOfWeek?: number, status = "ACTIVE", query: PaginationQuery = {}) {
    const normalized = (status || "ACTIVE").toUpperCase()
    const statusWhere =
      normalized === "PENDING"
        ? { status: "PENDING" }
        : normalized === "ARCHIVED"
          ? { OR: [{ status: "ARCHIVED" }, { isActive: false, status: "ACTIVE" }] }
          : normalized === "ALL"
            ? {}
            : { isActive: true, status: "ACTIVE" }

    const where = {
      deletedAt: null,
      ...statusWhere,
      ...(dayOfWeek ? { dayOfWeek } : { dayOfWeek: { gte: 1, lte: 7 } }),
    }

    const pagination = parseOptionalPagination(query)
    if (!pagination) {
      return this.prisma.classSchedule.findMany({
        where,
        include: SCHEDULE_INCLUDE,
        orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
      })
    }

    const [items, total] = await Promise.all([
      this.prisma.classSchedule.findMany({
        where,
        include: SCHEDULE_INCLUDE,
        orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
        skip: pagination.skip,
        take: pagination.take,
      }),
      this.prisma.classSchedule.count({ where }),
    ])
    return buildPaginatedResponse(items, total, pagination)
  }

  async findByStudent(studentId: number) {
    return this.prisma.classSchedule.findMany({
      where: {
        isActive: true,
        dayOfWeek: { gte: 1, lte: 7 },
        classGroup: { enrollments: { some: { studentId, status: "ENROLLED" } } },
      },
      include: SCHEDULE_INCLUDE,
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    })
  }

  async findByTeacher(teacherId: string) {
    return this.prisma.classSchedule.findMany({
      where: { isActive: true, teacherId, dayOfWeek: { gte: 1, lte: 7 } },
      include: SCHEDULE_INCLUDE,
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    })
  }

  async getMeta() {
    const [levels, classes, teachers, students, courses, majors, academicYears] = await Promise.all([
      this.prisma.academicLevel.findMany({ orderBy: { sortOrder: "asc" } }),
      this.prisma.classGroup.findMany({ include: { level: true, academicYear: true }, orderBy: { title: "asc" } }),
      this.prisma.teacher.findMany({ orderBy: { fullName: "asc" } }),
      this.prisma.student.findMany({ include: { major: true, level: true }, orderBy: { id: "asc" } }),
      this.prisma.course.findMany({ orderBy: { title: "asc" } }),
      this.prisma.major.findMany({ orderBy: { title: "asc" } }),
      this.prisma.academicYear.findMany({
        orderBy: [{ startDate: "desc" }, { label: "asc" }],
        include: {
          terms: { orderBy: { startDate: "asc" } },
          classes: { select: { id: true, title: true } },
        },
      }),
    ])
    return { levels, classes, teachers, students, courses, majors, academicYears }
  }

  private async resolveCourse(courseId?: string | null, subject?: string | null) {
    if (courseId?.trim()) {
      const byId = await this.prisma.course.findUnique({ where: { id: courseId.trim() } })
      if (byId) return byId
    }
    const label = subject?.trim()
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

  async create(dto: CreateScheduleDto & { levelId?: string; subject?: string; courseId?: string }) {
    if (dto.startTime >= dto.endTime) {
      throw new BadRequestException("End time must be after start time.")
    }

    const className = dto.className.trim()
    const teacherName = dto.teacherName.trim()
    const room = dto.room.trim()

    let classGroup = await this.prisma.classGroup.findFirst({
      where: { title: { equals: className, mode: "insensitive" } },
    })
    if (classGroup) {
      await assertClassAcademicYearOpen(this.prisma, classGroup.id)
    }
    if (!classGroup) {
      const code = "CLS-" + Math.random().toString(36).substring(2, 7).toUpperCase()
      classGroup = await this.prisma.classGroup.create({
        data: { classCode: code, title: className, room, levelId: dto.levelId || null },
      })
    } else if (dto.levelId && !classGroup.levelId) {
      classGroup = await this.prisma.classGroup.update({
        where: { id: classGroup.id },
        data: { levelId: dto.levelId },
      })
    }

    let teacher = await this.prisma.teacher.findFirst({
      where: { fullName: { equals: teacherName, mode: "insensitive" } },
    })
    if (!teacher) {
      const code = "TCH-" + Math.random().toString(36).substring(2, 7).toUpperCase()
      teacher = await this.prisma.teacher.create({
        data: { teacherCode: code, fullName: teacherName },
      })
    }

    const sameDay = await this.prisma.classSchedule.findMany({
      where: { dayOfWeek: dto.dayOfWeek, isActive: true },
      include: { classGroup: true, teacher: true },
    })

    for (const slot of sameDay) {
      const overlaps = dto.startTime < slot.endTime && dto.endTime > slot.startTime
      if (!overlaps) continue

      // Note: `room` stores Campus/Building name (multiple classes share a campus at the same time).
      if (slot.teacherId === teacher.id) {
        throw new ConflictException(
          `${teacher.fullName} is already teaching ${slot.classGroup.title} (${slot.startTime}-${slot.endTime}).`
        )
      }
    }

    if (dto.studentIds && dto.studentIds.length > 0) {
      const numericIds = dto.studentIds.map(Number)
      await Promise.all(
        numericIds.map((studentId) =>
          this.prisma.classEnrollment.upsert({
            where: { studentId_classId: { studentId, classId: classGroup.id } },
            update: { status: "ENROLLED" },
            create: { studentId, classId: classGroup.id, status: "ENROLLED" },
          })
        )
      )
    }

    const course = await this.resolveCourse(dto.courseId, dto.subject)

    return this.prisma.classSchedule.create({
      data: {
        classId: classGroup.id,
        teacherId: teacher.id,
        dayOfWeek: dto.dayOfWeek,
        startTime: dto.startTime,
        endTime: dto.endTime,
        room,
        courseId: course?.id ?? null,
        subject: dto.subject?.trim() || course?.title || null,
      },
      include: SCHEDULE_INCLUDE,
    })
  }

  async syncStudents(scheduleId: string, studentIds: number[]) {
    const schedule = await this.prisma.classSchedule.findUnique({ where: { id: scheduleId } })
    if (!schedule) throw new NotFoundException("Schedule not found")

    const numericIds = studentIds.map(Number)

    await this.prisma.classEnrollment.deleteMany({
      where: { classId: schedule.classId, studentId: { notIn: numericIds } },
    })

    await Promise.all(
      numericIds.map((studentId) =>
        this.prisma.classEnrollment.upsert({
          where: { studentId_classId: { studentId, classId: schedule.classId } },
          update: { status: "ENROLLED" },
          create: { studentId, classId: schedule.classId, status: "ENROLLED" },
        })
      )
    )

    return this.prisma.classSchedule.findUnique({
      where: { id: scheduleId },
      include: SCHEDULE_INCLUDE,
    })
  }

  private async resolveOrCreateTeacher(teacherName?: string | null) {
    const name = teacherName?.trim()
    if (!name) return null
    let teacher = await this.prisma.teacher.findFirst({
      where: { fullName: { equals: name, mode: "insensitive" } },
    })
    if (!teacher) {
      const code = "TCH-" + Math.random().toString(36).substring(2, 7).toUpperCase()
      teacher = await this.prisma.teacher.create({
        data: { teacherCode: code, fullName: name },
      })
    }
    return teacher
  }

  async updateSlot(
    id: string,
    body: {
      teacherId?: string | null
      teacherName?: string | null
      room?: string
      dayOfWeek?: number
      startTime?: string
      endTime?: string
      subject?: string
      courseId?: string | null
      studentIds?: number[]
      effectiveFrom?: string
    }
  ) {
    const slot = await this.prisma.classSchedule.findUnique({ where: { id } })
    if (!slot) throw new NotFoundException("Schedule not found")

    const effectiveFrom = body.effectiveFrom && /^\d{4}-\d{2}-\d{2}$/.test(body.effectiveFrom)
      ? body.effectiveFrom
      : todayIsoDate()

    const dayOfWeek = body.dayOfWeek !== undefined ? Number(body.dayOfWeek) : slot.dayOfWeek
    const startTime = body.startTime ?? slot.startTime
    const endTime = body.endTime ?? slot.endTime
    if (startTime >= endTime) throw new BadRequestException("End time must be after start time.")

    let teacherId = body.teacherId !== undefined ? (body.teacherId || null) : slot.teacherId
    if (body.teacherId === undefined && body.teacherName !== undefined) {
      const t = await this.resolveOrCreateTeacher(body.teacherName)
      teacherId = t?.id ?? null
    }
    const room = body.room !== undefined ? body.room.trim() : slot.room

    const sameDay = await this.prisma.classSchedule.findMany({
      where: { dayOfWeek, isActive: true, id: { not: id } },
    })
    for (const other of sameDay) {
      if (!(startTime < other.endTime && endTime > other.startTime)) continue
      // Note: `room` stores Campus/Building name (multiple classes share a campus at the same time).
      if (teacherId && other.teacherId === teacherId) {
        throw new ConflictException(`Teacher is already booked (${other.startTime}-${other.endTime}).`)
      }
    }

    const resolvedCourse =
      body.courseId !== undefined || body.subject !== undefined
        ? await this.resolveCourse(body.courseId ?? slot.courseId, body.subject ?? slot.subject)
        : undefined

    const nextSubject = body.subject !== undefined ? body.subject : slot.subject
    const nextCourseId = resolvedCourse !== undefined ? (resolvedCourse?.id ?? null) : slot.courseId

    const scheduleChanged =
      dayOfWeek !== slot.dayOfWeek ||
      startTime !== slot.startTime ||
      endTime !== slot.endTime ||
      teacherId !== slot.teacherId ||
      room !== slot.room ||
      (nextSubject ?? null) !== (slot.subject ?? null) ||
      (nextCourseId ?? null) !== (slot.courseId ?? null)

    if (body.studentIds !== undefined) {
      await this.syncStudents(id, body.studentIds)
    }

    const [pastOrMarkedCount] = await Promise.all([
      this.prisma.scheduleSession.count({
        where: {
          scheduleId: id,
          OR: [
            { date: { lt: effectiveFrom } },
            { studentSessionAttendances: { some: {} } },
            { teacherSessionAttendance: { isNot: null } },
          ],
        },
      }),
    ])

    if (scheduleChanged && pastOrMarkedCount > 0) {
      // Preserve past sessions and any marked attendance on the old schedule version
      const prevDay = dayBeforeIso(effectiveFrom)
      await this.prisma.classSchedule.update({
        where: { id },
        data: {
          effectiveTo: prevDay,
          isActive: false,
          status: "ARCHIVED",
        },
      })

      // Remove un-marked future sessions on the old schedule so future dates use the new schedule
      await this.prisma.scheduleSession.deleteMany({
        where: {
          scheduleId: id,
          date: { gte: effectiveFrom },
          studentSessionAttendances: { none: {} },
          teacherSessionAttendance: { is: null },
        },
      })

      return this.prisma.classSchedule.create({
        data: {
          classId: slot.classId,
          teacherId,
          dayOfWeek,
          startTime,
          endTime,
          room,
          subject: nextSubject ?? null,
          courseId: nextCourseId ?? null,
          effectiveFrom,
          effectiveTo: null,
          isActive: true,
        },
        include: SCHEDULE_INCLUDE,
      })
    }

    const updated = await this.prisma.classSchedule.update({
      where: { id },
      data: {
        dayOfWeek,
        teacherId,
        room,
        startTime,
        endTime,
        ...(body.subject !== undefined ? { subject: body.subject } : {}),
        ...(resolvedCourse !== undefined ? { courseId: resolvedCourse?.id ?? null } : {}),
      },
      include: SCHEDULE_INCLUDE,
    })

    if (scheduleChanged) {
      if (dayOfWeek !== slot.dayOfWeek) {
        await this.prisma.scheduleSession.deleteMany({
          where: {
            scheduleId: id,
            date: { gte: effectiveFrom },
            studentSessionAttendances: { none: {} },
            teacherSessionAttendance: { is: null },
          },
        })
      } else {
        await this.prisma.scheduleSession.updateMany({
          where: {
            scheduleId: id,
            date: { gte: effectiveFrom },
            actualTeacherId: null,
            status: "SCHEDULED",
            studentSessionAttendances: { none: {} },
            teacherSessionAttendance: { is: null },
          },
          data: {
            teacherId,
            startTime,
            endTime,
            subject: nextSubject ?? null,
            courseId: nextCourseId ?? null,
            room,
          },
        })
      }
    }

    return updated
  }

  generateSessions(fromDate: string, toDate: string, classId?: string) {
    return this.sessions.generateSessions(fromDate, toDate, classId)
  }

  findSessions(scheduleId: string) {
    return this.sessions.findSessions(scheduleId)
  }

  updateSession(
    sessionId: string,
    body: { status?: string; notes?: string; room?: string; startTime?: string; endTime?: string; teacherId?: string | null },
  ) {
    return this.sessions.updateSession(sessionId, body)
  }

  removeSession(sessionId: string) {
    return this.sessions.removeSession(sessionId)
  }

  async remove(id: string, effectiveFrom?: string) {
    const slot = await this.prisma.classSchedule.findUnique({ where: { id } })
    if (!slot) throw new NotFoundException("Schedule not found")

    const cutoff = effectiveFrom && /^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)
      ? effectiveFrom
      : todayIsoDate()

    const pastOrMarkedCount = await this.prisma.scheduleSession.count({
      where: {
        scheduleId: id,
        OR: [
          { date: { lt: cutoff } },
          { studentSessionAttendances: { some: {} } },
          { teacherSessionAttendance: { isNot: null } },
        ],
      },
    })

    if (pastOrMarkedCount > 0) {
      await this.prisma.scheduleSession.updateMany({
        where: {
          scheduleId: id,
          date: { gte: cutoff },
          studentSessionAttendances: { none: {} },
          teacherSessionAttendance: { is: null },
        },
        data: { deletedAt: new Date(), status: "CANCELLED" },
      })
      await this.prisma.classSchedule.update({
        where: { id },
        data: {
          effectiveTo: dayBeforeIso(cutoff),
          isActive: false,
          status: "ARCHIVED",
        },
      })
      return { archived: true, id }
    }

    return this.prisma.classSchedule.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        isActive: false,
        status: "ARCHIVED",
      },
    })
  }

  async batchSync(body: {
    effectiveFrom?: string
    creates?: Array<CreateScheduleDto & { levelId?: string; subject?: string; courseId?: string }>
    updates?: Array<{
      id: string
      teacherId?: string | null
      teacherName?: string | null
      room?: string
      dayOfWeek?: number
      startTime?: string
      endTime?: string
      subject?: string
      courseId?: string | null
      studentIds?: number[]
    }>
    deletes?: string[]
  }) {
    const effectiveFrom =
      body.effectiveFrom && /^\d{4}-\d{2}-\d{2}$/.test(body.effectiveFrom)
        ? body.effectiveFrom
        : todayIsoDate()

    let deletedCount = 0
    let updatedCount = 0
    let createdCount = 0

    for (const id of body.deletes ?? []) {
      await this.remove(id, effectiveFrom)
      deletedCount++
    }

    for (const upd of body.updates ?? []) {
      const { id, ...rest } = upd
      await this.updateSlot(id, { ...rest, effectiveFrom })
      updatedCount++
    }

    for (const crt of body.creates ?? []) {
      await this.create(crt)
      createdCount++
    }

    const schedules = await this.findAll()
    return { createdCount, updatedCount, deletedCount, schedules }
  }

  stageCreate(
    dto: CreateScheduleDto & {
      levelId?: string
      subject?: string
      courseId?: string
      effectiveFrom?: string
    },
  ) {
    return this.versioning.stageCreate(dto)
  }

  stageUpdate(
    id: string,
    body: {
      teacherId?: string | null
      teacherName?: string | null
      room?: string
      dayOfWeek?: number
      startTime?: string
      endTime?: string
      subject?: string
      courseId?: string | null
      effectiveFrom?: string
    },
  ) {
    return this.versioning.stageUpdate(id, body)
  }

  stageDelete(id: string, effectiveFrom?: string) {
    return this.versioning.stageDelete(id, effectiveFrom)
  }

  confirmPending(id: string, actorEmail?: string) {
    return this.versioning.confirmPending(id, actorEmail)
  }

  discardPending(id: string) {
    return this.versioning.discardPending(id)
  }

  restoreArchived(id: string) {
    return this.versioning.restoreArchived(id)
  }
}
