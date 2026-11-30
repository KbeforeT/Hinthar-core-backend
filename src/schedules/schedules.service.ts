import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { CreateScheduleDto } from "./dto/create-schedule.dto"

const SCHEDULE_INCLUDE = {
  teacher: true,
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

@Injectable()
export class SchedulesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(dayOfWeek?: number) {
    return this.prisma.classSchedule.findMany({
      where: dayOfWeek ? { dayOfWeek } : undefined,
      include: SCHEDULE_INCLUDE,
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    })
  }

  async findByStudent(studentId: number) {
    return this.prisma.classSchedule.findMany({
      where: {
        classGroup: { enrollments: { some: { studentId, status: "ENROLLED" } } },
      },
      include: SCHEDULE_INCLUDE,
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    })
  }

  async findByTeacher(teacherId: string) {
    return this.prisma.classSchedule.findMany({
      where: { teacherId },
      include: SCHEDULE_INCLUDE,
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    })
  }

  async getMeta() {
    const [levels, classes, teachers, students, courses, majors] = await Promise.all([
      this.prisma.academicLevel.findMany({ orderBy: { sortOrder: "asc" } }),
      this.prisma.classGroup.findMany({ include: { level: true }, orderBy: { title: "asc" } }),
      this.prisma.teacher.findMany({ orderBy: { fullName: "asc" } }),
      this.prisma.student.findMany({ include: { major: true, level: true }, orderBy: { id: "asc" } }),
      this.prisma.course.findMany({ orderBy: { title: "asc" } }),
      this.prisma.major.findMany({ orderBy: { title: "asc" } }),
    ])
    return { levels, classes, teachers, students, courses, majors }
  }

  async create(dto: CreateScheduleDto & { levelId?: string; subject?: string }) {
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
      where: { dayOfWeek: dto.dayOfWeek },
      include: { classGroup: true, teacher: true },
    })

    for (const slot of sameDay) {
      const overlaps = dto.startTime < slot.endTime && dto.endTime > slot.startTime
      if (!overlaps) continue

      if (slot.room.toLowerCase() === room.toLowerCase()) {
        throw new ConflictException(
          `${room} is already booked (${slot.startTime}-${slot.endTime}) by ${slot.classGroup.title}.`
        )
      }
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

    return this.prisma.classSchedule.create({
      data: {
        classId: classGroup.id,
        teacherId: teacher.id,
        dayOfWeek: dto.dayOfWeek,
        startTime: dto.startTime,
        endTime: dto.endTime,
        room,
        subject: dto.subject?.trim() || null,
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

  async updateSlot(id: string, body: { teacherId?: string | null; room?: string; dayOfWeek?: number; startTime?: string; endTime?: string; subject?: string }) {
    const slot = await this.prisma.classSchedule.findUnique({ where: { id } })
    if (!slot) throw new NotFoundException("Schedule not found")

    const dayOfWeek = body.dayOfWeek !== undefined ? Number(body.dayOfWeek) : slot.dayOfWeek
    const startTime = body.startTime ?? slot.startTime
    const endTime = body.endTime ?? slot.endTime
    if (startTime >= endTime) throw new BadRequestException("End time must be after start time.")

    const teacherId = body.teacherId !== undefined ? (body.teacherId || null) : slot.teacherId
    const room = body.room !== undefined ? body.room.trim() : slot.room

    const sameDay = await this.prisma.classSchedule.findMany({
      where: { dayOfWeek, id: { not: id } },
    })
    for (const other of sameDay) {
      if (!(startTime < other.endTime && endTime > other.startTime)) continue
      if (other.room.toLowerCase() === room.toLowerCase()) {
        throw new ConflictException(`${room} is already booked (${other.startTime}-${other.endTime}).`)
      }
      if (teacherId && other.teacherId === teacherId) {
        throw new ConflictException(`Teacher is already booked (${other.startTime}-${other.endTime}).`)
      }
    }

    const updated = await this.prisma.classSchedule.update({
      where: { id },
      data: {
        teacherId,
        room,
        startTime,
        endTime,
        ...(body.subject !== undefined ? { subject: body.subject } : {}),
      },
      include: SCHEDULE_INCLUDE,
    })

    if (body.teacherId !== undefined) {
      const today = new Date().toISOString().slice(0, 10)
      await this.prisma.scheduleSession.updateMany({
        where: { scheduleId: id, date: { gte: today }, actualTeacherId: null, status: "SCHEDULED" },
        data: { teacherId },
      })
    }

    return updated
  }

  async generateSessions(fromDate: string, toDate: string, classId?: string) {
    if (!fromDate || !toDate || fromDate > toDate) {
      throw new BadRequestException("Invalid date range.")
    }

    const slots = await this.prisma.classSchedule.findMany({
      where: classId ? { classId } : undefined,
    })
    if (!slots.length) return { generated: 0, existing: 0 }

    const rows: { scheduleId: string; date: string; startTime: string; endTime: string; teacherId: string | null }[] = []
    const cursor = new Date(`${fromDate}T00:00:00Z`)
    const end = new Date(`${toDate}T00:00:00Z`)

    while (cursor <= end) {
      const jsDay = cursor.getUTCDay()
      const isoDay = jsDay === 0 ? 7 : jsDay
      const dateStr = cursor.toISOString().slice(0, 10)

      for (const s of slots) {
        if (s.dayOfWeek === isoDay) {
          rows.push({
            scheduleId: s.id,
            date: dateStr,
            startTime: s.startTime,
            endTime: s.endTime,
            teacherId: s.teacherId,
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

  async remove(id: string) {
    return this.prisma.classSchedule.delete({ where: { id } })
  }
}