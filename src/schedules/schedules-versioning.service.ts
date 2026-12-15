import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { CreateScheduleDto } from "./dto/create-schedule.dto"
import {
  SCHEDULE_INCLUDE,
  dayBeforeIso,
  resolveCourse,
  resolveOrCreateTeacher,
  todayIsoDate,
} from "./schedules-shared"

@Injectable()
export class SchedulesVersioningService {
  constructor(private readonly prisma: PrismaService) {}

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

    const teacher = await resolveOrCreateTeacher(this.prisma, teacherName)
    const course = await resolveCourse(this.prisma, dto.courseId, dto.subject)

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
      const t = await resolveOrCreateTeacher(this.prisma, body.teacherName)
      teacherId = t?.id ?? null
    }
    const room = body.room !== undefined ? body.room.trim() : slot.room
    const nextSubject = body.subject !== undefined ? body.subject.trim() : slot.subject
    const course = await resolveCourse(
      this.prisma,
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
