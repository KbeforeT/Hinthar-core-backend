import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common"
import { AuditService } from "../audit/audit.service"
import { PrismaService } from "../prisma/prisma.service"

export const CALENDAR_EVENT_TYPES = [
  "HOLIDAY",
  "EXAM_PERIOD",
  "TERM_BREAK",
  "SCHOOL_EVENT",
  "MEETING",
  "OTHER",
] as const

export interface CalendarEventActor {
  actorId?: number | null
  actorEmail?: string | null
  actorRole?: string | null
  campusId?: string | null
  ip?: string | null
}

@Injectable()
export class CalendarEventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: {
    from?: string
    to?: string
    academicYearId?: string
    campusId?: string
    type?: string
  }) {
    const where: Record<string, unknown> = { deletedAt: null }
    if (query.academicYearId) where.academicYearId = query.academicYearId
    if (query.campusId) where.campusId = query.campusId
    if (query.type) where.type = query.type.toUpperCase()
    if (query.from && query.to) {
      where.AND = [{ endDate: { gte: query.from } }, { startDate: { lte: query.to } }]
    } else if (query.from) {
      where.endDate = { gte: query.from }
    } else if (query.to) {
      where.startDate = { lte: query.to }
    }

    return this.prisma.calendarEvent.findMany({
      where,
      orderBy: [{ startDate: "asc" }, { title: "asc" }],
      include: {
        academicYear: { select: { id: true, label: true, isClosed: true } },
        campus: { select: { id: true, name: true } },
        sourceImportBatch: { select: { id: true, fileName: true, kind: true } },
      },
    })
  }

  async create(
    dto: {
      academicYearId: string
      campusId?: string | null
      type: string
      title: string
      startDate: string
      endDate: string
      allDay?: boolean
      startTime?: string | null
      endTime?: string | null
      notes?: string | null
    },
    actor: CalendarEventActor,
  ) {
    const year = await this.prisma.academicYear.findUnique({ where: { id: dto.academicYearId } })
    if (!year) throw new NotFoundException("Academic year not found.")
    if (year.isClosed) {
      throw new ForbiddenException(`Academic year "${year.label}" is closed and read-only.`)
    }
    const type = (dto.type || "OTHER").toUpperCase()
    if (!CALENDAR_EVENT_TYPES.includes(type as any)) {
      throw new BadRequestException(`Invalid event type "${dto.type}".`)
    }
    if (!dto.title?.trim()) throw new BadRequestException("Title is required.")
    if (!dto.startDate || !dto.endDate || dto.endDate < dto.startDate) {
      throw new BadRequestException("endDate must be on or after startDate.")
    }

    const ev = await this.prisma.calendarEvent.create({
      data: {
        academicYearId: dto.academicYearId,
        campusId: dto.campusId ?? actor.campusId ?? null,
        type,
        title: dto.title.trim(),
        startDate: dto.startDate,
        endDate: dto.endDate,
        allDay: dto.allDay !== false,
        startTime: dto.allDay === false ? (dto.startTime || null) : null,
        endTime: dto.allDay === false ? (dto.endTime || null) : null,
        notes: dto.notes?.trim() || null,
        createdBy: actor.actorEmail ?? "admin",
      },
    })

    await this.audit.record({
      actorId: actor.actorId ?? null,
      actorEmail: actor.actorEmail ?? null,
      actorRole: actor.actorRole ?? null,
      campusId: actor.campusId ?? null,
      method: "POST",
      path: "/api/v1/academics/calendar/events",
      action: "CREATE_CALENDAR_EVENT",
      entity: "CalendarEvent",
      entityId: ev.id,
      ip: actor.ip ?? null,
      payloadJson: JSON.stringify({ title: ev.title, type: ev.type, startDate: ev.startDate, endDate: ev.endDate }),
    })

    return ev
  }

  async update(
    id: string,
    dto: {
      type?: string
      title?: string
      startDate?: string
      endDate?: string
      allDay?: boolean
      startTime?: string | null
      endTime?: string | null
      notes?: string | null
    },
    actor: CalendarEventActor,
  ) {
    const existing = await this.prisma.calendarEvent.findUnique({
      where: { id },
      include: { academicYear: { select: { label: true, isClosed: true } } },
    })
    if (!existing || existing.deletedAt) throw new NotFoundException("Calendar event not found.")
    if (existing.academicYear.isClosed) {
      throw new ForbiddenException(`Academic year "${existing.academicYear.label}" is closed and read-only.`)
    }
    const nextStart = dto.startDate ?? existing.startDate
    const nextEnd = dto.endDate ?? existing.endDate
    if (nextEnd < nextStart) throw new BadRequestException("endDate must be on or after startDate.")
    const nextType = dto.type ? dto.type.toUpperCase() : existing.type
    if (!CALENDAR_EVENT_TYPES.includes(nextType as any)) {
      throw new BadRequestException(`Invalid event type "${nextType}".`)
    }
    const nextAllDay = dto.allDay !== undefined ? dto.allDay : existing.allDay

    const updated = await this.prisma.calendarEvent.update({
      where: { id },
      data: {
        type: nextType,
        title: dto.title !== undefined ? dto.title.trim() : existing.title,
        startDate: nextStart,
        endDate: nextEnd,
        allDay: nextAllDay,
        startTime: nextAllDay ? null : (dto.startTime !== undefined ? dto.startTime : existing.startTime),
        endTime: nextAllDay ? null : (dto.endTime !== undefined ? dto.endTime : existing.endTime),
        notes: dto.notes !== undefined ? (dto.notes?.trim() || null) : existing.notes,
        updatedBy: actor.actorEmail ?? "admin",
      },
    })

    await this.audit.record({
      actorId: actor.actorId ?? null,
      actorEmail: actor.actorEmail ?? null,
      actorRole: actor.actorRole ?? null,
      campusId: actor.campusId ?? null,
      method: "PATCH",
      path: `/api/v1/academics/calendar/events/${id}`,
      action: "UPDATE_CALENDAR_EVENT",
      entity: "CalendarEvent",
      entityId: id,
      ip: actor.ip ?? null,
      payloadJson: JSON.stringify(dto),
    })

    return updated
  }

  async remove(id: string, actor: CalendarEventActor) {
    const existing = await this.prisma.calendarEvent.findUnique({
      where: { id },
      include: { academicYear: { select: { label: true, isClosed: true } } },
    })
    if (!existing || existing.deletedAt) throw new NotFoundException("Calendar event not found.")
    if (existing.academicYear.isClosed) {
      throw new ForbiddenException(`Academic year "${existing.academicYear.label}" is closed and read-only.`)
    }

    await this.prisma.calendarEvent.update({
      where: { id },
      data: { deletedAt: new Date(), updatedBy: actor.actorEmail ?? "admin" },
    })

    await this.audit.record({
      actorId: actor.actorId ?? null,
      actorEmail: actor.actorEmail ?? null,
      actorRole: actor.actorRole ?? null,
      campusId: actor.campusId ?? null,
      method: "DELETE",
      path: `/api/v1/academics/calendar/events/${id}`,
      action: "DELETE_CALENDAR_EVENT",
      entity: "CalendarEvent",
      entityId: id,
      ip: actor.ip ?? null,
    })

    return { ok: true, id }
  }
}
