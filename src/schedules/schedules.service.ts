import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { CreateScheduleDto } from "./dto/create-schedule.dto"

const SCHEDULE_INCLUDE = {
  teacher: true,
  course: true,
  classGroup: {
    include: {
      level: true,
      enrollments: {
        where: { status: "ENROLLED" },
        include: { student: true },
      },
    },
  },
} as const

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10)
}

function dayBeforeIso(dateStr: string) {
  const d = new Date(`${dateStr}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

function isEffectiveOnDate(slot: { effectiveFrom?: string | null; effectiveTo?: string | null; isActive?: boolean }, dateStr: string) {
  if (slot.effectiveFrom && slot.effectiveFrom > dateStr) return false
  if (slot.effectiveTo && slot.effectiveTo < dateStr) return false
  if (!slot.effectiveTo && slot.isActive === false) return false
  return true
}

@Injectable()
export class SchedulesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(dayOfWeek?: number, status = "ACTIVE") {
    const normalized = (status || "ACTIVE").toUpperCase()
    const statusWhere =
      normalized === "PENDING"
        ? { status: "PENDING" }
        : normalized === "ARCHIVED"
          ? { OR: [{ status: "ARCHIVED" }, { isActive: false, status: "ACTIVE" }] }
          : normalized === "ALL"
            ? {}
            : { isActive: true, status: "ACTIVE" }

    return this.prisma.classSchedule.findMany({
      where: {
        ...statusWhere,
        ...(dayOfWeek ? { dayOfWeek } : { dayOfWeek: { gte: 1, lte: 7 } }),
      },
      include: SCHEDULE_INCLUDE,
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    })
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
          classSubjectId: slot.classSubjectId,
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

  async generateSessions(fromDate: string, toDate: string, classId?: string) {
    if (!fromDate || !toDate || fromDate > toDate) {
      throw new BadRequestException("Invalid date range.")
    }

    const slots = await this.prisma.classSchedule.findMany({
      where: {
        dayOfWeek: { gte: 1, lte: 7 },
        ...(classId ? { classId } : {}),
      },
    })
    if (!slots.length) return { generated: 0, existing: 0 }

    const rows: {
      scheduleId: string
      date: string
      startTime: string
      endTime: string
      teacherId: string | null
      subject: string | null
      courseId: string | null
      room: string | null
    }[] = []
    const cursor = new Date(`${fromDate}T00:00:00Z`)
    const end = new Date(`${toDate}T00:00:00Z`)

    while (cursor <= end) {
      const jsDay = cursor.getUTCDay()
      const isoDay = jsDay === 0 ? 7 : jsDay
      const dateStr = cursor.toISOString().slice(0, 10)

      for (const s of slots) {
        if (s.dayOfWeek === isoDay && isEffectiveOnDate(s, dateStr)) {
          rows.push({
            scheduleId: s.id,
            date: dateStr,
            startTime: s.startTime,
            endTime: s.endTime,
            teacherId: s.teacherId,
            subject: s.subject ?? null,
            courseId: s.courseId ?? null,
            room: s.room ?? null,
          })
        }
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    }

    if (!rows.length) return { generated: 0, existing: 0 }

    const res = await this.prisma.scheduleSession.createMany({
      data: rows,
      skipDuplicates: true,
    })
    return { generated: res.count, existing: rows.length - res.count }
  }

  async findSessions(scheduleId: string) {
    return this.prisma.scheduleSession.findMany({
      where: { scheduleId },
      include: { teacher: true, actualTeacher: true },
      orderBy: { date: "asc" },
    })
  }

  async updateSession(
    sessionId: string,
    body: { actualTeacherId?: string | null; teacherId?: string | null; status?: string; startTime?: string; endTime?: string }
  ) {
    const session = await this.prisma.scheduleSession.findUnique({ where: { id: sessionId } })
    if (!session) throw new NotFoundException("Session not found")

    const effectiveRegular = body.teacherId !== undefined ? (body.teacherId || null) : session.teacherId
    let actualTeacherId = body.actualTeacherId !== undefined ? (body.actualTeacherId || null) : session.actualTeacherId
    if (actualTeacherId && actualTeacherId === effectiveRegular) {
      actualTeacherId = null
    }

    return this.prisma.scheduleSession.update({
      where: { id: sessionId },
      data: {
        ...(body.teacherId !== undefined ? { teacherId: effectiveRegular } : {}),
        ...(body.actualTeacherId !== undefined || body.teacherId !== undefined ? { actualTeacherId } : {}),
        ...(body.status !== undefined ? { status: body.status } : {}),
        ...(body.startTime !== undefined ? { startTime: body.startTime } : {}),
        ...(body.endTime !== undefined ? { endTime: body.endTime } : {}),
      },
      include: { teacher: true, actualTeacher: true },
    })
  }

  async removeSession(sessionId: string) {
    return this.prisma.scheduleSession.delete({ where: { id: sessionId } })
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
      await this.prisma.scheduleSession.deleteMany({
        where: {
          scheduleId: id,
          date: { gte: cutoff },
          studentSessionAttendances: { none: {} },
          teacherSessionAttendance: { is: null },
        },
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

    return this.prisma.classSchedule.delete({ where: { id } })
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

  async stageCreate(
    dto: CreateScheduleDto & {
      levelId?: string
      subject?: string
      courseId?: string
      effectiveFrom?: string
    }
  ) {
    if (dto.startTime >= dto.endTime) {
      throw new BadRequestException("End time must be after start time.")
    }
    const effectiveFrom =
      dto.effectiveFrom && /^\d{4}-\d{2}-\d{2}$/.test(dto.effectiveFrom)
        ? dto.effectiveFrom
        : todayIsoDate()

    const className = dto.className.trim()
    const teacherName = dto.teacherName.trim()
    const room = dto.room.trim()

    let classGroup = await this.prisma.classGroup.findFirst({
      where: {
        OR: [
          { title: { equals: className, mode: "insensitive" } },
          { classCode: { equals: className, mode: "insensitive" } },
        ],
      },
    })
    if (!classGroup) {
      classGroup = await this.prisma.classGroup.create({
        data: {
          classCode: `CLS-${Date.now().toString(36).toUpperCase()}`,
          title: className,
          room,
          levelId: dto.levelId || null,
        },
      })
    }

    const teacher = await this.resolveOrCreateTeacher(teacherName)
    const course = await this.resolveCourse(dto.courseId, dto.subject)

    return this.prisma.classSchedule.create({
      data: {
        classId: classGroup.id,
        teacherId: teacher?.id ?? null,
        dayOfWeek: dto.dayOfWeek,
        startTime: dto.startTime,
        endTime: dto.endTime,
        room,
        subject: dto.subject?.trim() || course?.title || null,
        courseId: course?.id ?? null,
        effectiveFrom,
        effectiveTo: null,
        isActive: false,
        status: "PENDING",
        actionType: "CREATE",
      },
      include: SCHEDULE_INCLUDE,
    })
  }

  async stageUpdate(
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
    }
  ) {
    const slot = await this.prisma.classSchedule.findUnique({ where: { id } })
    if (!slot) throw new NotFoundException("Schedule not found")

    const effectiveFrom =
      body.effectiveFrom && /^\d{4}-\d{2}-\d{2}$/.test(body.effectiveFrom)
        ? body.effectiveFrom
        : todayIsoDate()

    const dayOfWeek = body.dayOfWeek !== undefined ? Number(body.dayOfWeek) : slot.dayOfWeek
    const startTime = body.startTime ?? slot.startTime
    const endTime = body.endTime ?? slot.endTime
    if (startTime >= endTime) throw new BadRequestException("End time must be after start time.")

    let teacherId = body.teacherId !== undefined ? body.teacherId || null : slot.teacherId
    if (body.teacherId === undefined && body.teacherName !== undefined) {
      const t = await this.resolveOrCreateTeacher(body.teacherName)
      teacherId = t?.id ?? null
    }
    const room = body.room !== undefined ? body.room.trim() : slot.room
    const nextSubject = body.subject !== undefined ? body.subject.trim() : slot.subject
    const course = await this.resolveCourse(
      body.courseId !== undefined ? body.courseId : slot.courseId,
      nextSubject
    )

    // Replace any previous pending draft for this same slot
    await this.prisma.classSchedule.deleteMany({
      where: { replacesId: id, status: "PENDING" },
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
        courseId: course?.id ?? slot.courseId ?? null,
        classSubjectId: slot.classSubjectId,
        effectiveFrom,
        effectiveTo: null,
        isActive: false,
        status: "PENDING",
        replacesId: id,
        actionType: "UPDATE",
      },
      include: SCHEDULE_INCLUDE,
    })
  }

  async stageDelete(id: string, effectiveFrom?: string) {
    const slot = await this.prisma.classSchedule.findUnique({ where: { id } })
    if (!slot) throw new NotFoundException("Schedule not found")

    const cutoff =
      effectiveFrom && /^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom) ? effectiveFrom : todayIsoDate()

    await this.prisma.classSchedule.deleteMany({
      where: { replacesId: id, status: "PENDING" },
    })

    return this.prisma.classSchedule.create({
      data: {
        classId: slot.classId,
        teacherId: slot.teacherId,
        dayOfWeek: slot.dayOfWeek,
        startTime: slot.startTime,
        endTime: slot.endTime,
        room: slot.room,
        subject: slot.subject,
        courseId: slot.courseId,
        classSubjectId: slot.classSubjectId,
        effectiveFrom: cutoff,
        effectiveTo: null,
        isActive: false,
        status: "PENDING",
        replacesId: id,
        actionType: "DELETE",
      },
      include: SCHEDULE_INCLUDE,
    })
  }

  async confirmPending(id: string, actorEmail?: string) {
    const pending = await this.prisma.classSchedule.findUnique({ where: { id } })
    if (!pending || pending.status !== "PENDING") {
      throw new NotFoundException("Pending schedule not found")
    }

    const cutoff = pending.effectiveFrom || todayIsoDate()
    const prevDay = dayBeforeIso(cutoff)
    const now = new Date()

    return this.prisma.$transaction(async (tx) => {
      if (pending.replacesId) {
        await tx.scheduleSession.deleteMany({
          where: {
            scheduleId: pending.replacesId,
            date: { gte: cutoff },
            studentSessionAttendances: { none: {} },
            teacherSessionAttendance: { is: null },
          },
        })
        await tx.classSchedule.update({
          where: { id: pending.replacesId },
          data: {
            effectiveTo: prevDay,
            isActive: false,
            status: "ARCHIVED",
          },
        })
      }

      if (pending.actionType === "DELETE") {
        await tx.classSchedule.delete({ where: { id: pending.id } })
        return { confirmed: true, actionType: "DELETE", archivedId: pending.replacesId }
      }

      const activated = await tx.classSchedule.update({
        where: { id: pending.id },
        data: {
          status: "ACTIVE",
          isActive: true,
          confirmedBy: actorEmail || "ADMIN",
          confirmedAt: now,
        },
        include: SCHEDULE_INCLUDE,
      })
      return { confirmed: true, actionType: pending.actionType, schedule: activated }
    })
  }

  async discardPending(id: string) {
    const pending = await this.prisma.classSchedule.findUnique({ where: { id } })
    if (!pending || pending.status !== "PENDING") {
      throw new NotFoundException("Pending schedule not found")
    }
    return this.prisma.classSchedule.delete({ where: { id } })
  }

  async restoreArchived(id: string) {
    const archived = await this.prisma.classSchedule.findUnique({ where: { id } })
    if (!archived) throw new NotFoundException("Schedule not found")

    return this.prisma.classSchedule.update({
      where: { id },
      data: {
        status: "ACTIVE",
        isActive: true,
        effectiveTo: null,
      },
      include: SCHEDULE_INCLUDE,
    })
  }
}