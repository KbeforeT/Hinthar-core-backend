import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { isEffectiveOnDate } from "./schedules-shared"

@Injectable()
export class SchedulesSessionsService {
  constructor(private readonly prisma: PrismaService) {}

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
    return this.prisma.scheduleSession.update({
      where: { id: sessionId },
      data: { deletedAt: new Date(), status: "CANCELLED" },
    })
  }
}
