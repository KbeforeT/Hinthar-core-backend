import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { CreateGuideDto, MarkGuideAttendanceDto, UpdateGuideDto } from "./dto/create-guide.dto"

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((n) => Number(n))
  if (Number.isNaN(h) || Number.isNaN(m)) return 0
  return h * 60 + m
}

@Injectable()
export class GuidesService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.guide.findMany({
      where: { deletedAt: null },
      include: {
        campus: true,
        _count: { select: { attendances: true } },
      },
      orderBy: { fullName: "asc" },
    })
  }

  async create(dto: CreateGuideDto) {
    const guideCode =
      dto.guideCode?.trim().toUpperCase() ||
      "GDE-" + Math.random().toString(36).substring(2, 6).toUpperCase()
    const dup = await this.prisma.guide.findUnique({ where: { guideCode } })
    if (dup) throw new ConflictException(`Guide code ${guideCode} already exists.`)

    return this.prisma.guide.create({
      data: {
        guideCode,
        fullName: dto.fullName.trim(),
        phone: dto.phone?.trim() || null,
        email: dto.email?.trim() || null,
        specialty: dto.specialty?.trim() || null,
        hourlyRate: typeof dto.hourlyRate === "number" ? dto.hourlyRate : null,
        campusId: dto.campusId?.trim() || null,
        status: dto.status?.trim() || "ACTIVE",
      },
      include: { campus: true, _count: { select: { attendances: true } } },
    })
  }

  async update(id: string, dto: UpdateGuideDto) {
    const existing = await this.prisma.guide.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException(`Guide ${id} not found.`)

    const nextCode = dto.guideCode?.trim().toUpperCase()
    if (nextCode && nextCode !== existing.guideCode) {
      const dup = await this.prisma.guide.findUnique({ where: { guideCode: nextCode } })
      if (dup) throw new ConflictException(`Guide code ${nextCode} already exists.`)
    }

    return this.prisma.guide.update({
      where: { id },
      data: {
        ...(nextCode ? { guideCode: nextCode } : {}),
        ...(typeof dto.fullName === "string" && dto.fullName.trim()
          ? { fullName: dto.fullName.trim() }
          : {}),
        ...("phone" in dto ? { phone: dto.phone?.trim() || null } : {}),
        ...("email" in dto ? { email: dto.email?.trim() || null } : {}),
        ...("specialty" in dto ? { specialty: dto.specialty?.trim() || null } : {}),
        ...("hourlyRate" in dto ? { hourlyRate: dto.hourlyRate ?? null } : {}),
        ...("campusId" in dto ? { campusId: dto.campusId?.trim() || null } : {}),
        ...(dto.status?.trim() ? { status: dto.status.trim() } : {}),
      },
      include: { campus: true, _count: { select: { attendances: true } } },
    })
  }

  remove(id: string) {
    return this.prisma.guide.update({
      where: { id },
      data: { deletedAt: new Date(), status: "ARCHIVED" },
    })
  }

  async listAttendance(filters: { guideId?: string; campusId?: string; month?: string }) {
    const where: Record<string, any> = { deletedAt: null }
    if (filters.guideId) where.guideId = filters.guideId
    if (filters.campusId) where.campusId = filters.campusId
    if (filters.month && /^\d{4}-\d{2}$/.test(filters.month)) {
      where.date = { startsWith: filters.month }
    }

    const rows = await this.prisma.guideAttendance.findMany({
      where,
      include: { guide: true, campus: true },
      orderBy: [{ date: "desc" }, { startTime: "desc" }],
    })

    let presentCount = 0
    let leaveCount = 0
    let absentCount = 0
    let taughtMinutes = 0
    for (const r of rows) {
      if (r.status === "PRESENT") {
        presentCount += 1
        taughtMinutes += r.minutesTaught || 0
      } else if (r.status === "LEAVE") {
        leaveCount += 1
      } else {
        absentCount += 1
      }
    }
    const exactHours = Math.round((taughtMinutes / 60) * 100) / 100
    const h = Math.floor(taughtMinutes / 60)
    const m = taughtMinutes % 60
    const exactHoursLabel = h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`

    return {
      rows,
      summary: {
        total: rows.length,
        presentCount,
        leaveCount,
        absentCount,
        taughtMinutes,
        exactHours,
        exactHoursLabel,
      },
    }
  }

  async markAttendance(dto: MarkGuideAttendanceDto) {
    const guide = await this.prisma.guide.findUnique({ where: { id: dto.guideId } })
    if (!guide) throw new NotFoundException(`Guide ${dto.guideId} not found.`)
    if (dto.startTime >= dto.endTime) {
      throw new BadRequestException("End time must be after start time.")
    }

    const duration = Math.max(0, toMinutes(dto.endTime) - toMinutes(dto.startTime))
    const minutesTaught = dto.status === "PRESENT" ? duration : 0

    return this.prisma.guideAttendance.create({
      data: {
        guideId: dto.guideId,
        campusId: dto.campusId?.trim() || guide.campusId || null,
        className: dto.className?.trim() || null,
        date: dto.date.trim(),
        startTime: dto.startTime.trim(),
        endTime: dto.endTime.trim(),
        minutesTaught,
        status: dto.status,
        note: dto.note?.trim() || null,
      },
      include: { guide: true, campus: true },
    })
  }

  deleteAttendance(id: string) {
    return this.prisma.guideAttendance.update({
      where: { id },
      data: { deletedAt: new Date() },
    })
  }
}
