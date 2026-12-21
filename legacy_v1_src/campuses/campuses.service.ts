import { ConflictException, Injectable, NotFoundException } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { CreateCampusDto, UpdateCampusDto } from "./dto/create-campus.dto"

@Injectable()
export class CampusesService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.campus.findMany({
      where: { deletedAt: null },
      include: {
        _count: {
          select: {
            classes: true,
            schedules: true,
            students: true,
            checkIns: true,
            guides: true,
          },
        },
      },
      orderBy: { name: "asc" },
    })
  }

  async create(dto: CreateCampusDto) {
    const name = dto.name.trim()
    const dupName = await this.prisma.campus.findUnique({ where: { name } })
    if (dupName) throw new ConflictException(`Campus "${name}" already exists.`)

    const campusCode =
      dto.campusCode?.trim().toUpperCase() ||
      "CMP-" + Math.random().toString(36).substring(2, 6).toUpperCase()
    const dupCode = await this.prisma.campus.findUnique({ where: { campusCode } })
    if (dupCode) throw new ConflictException(`Campus code "${campusCode}" already exists.`)

    return this.prisma.campus.create({
      data: {
        campusCode,
        name,
        address: dto.address?.trim() || null,
        phone: dto.phone?.trim() || null,
        status: dto.status?.trim() || "ACTIVE",
        notes: dto.notes?.trim() || null,
      },
      include: {
        _count: {
          select: {
            classes: true,
            schedules: true,
            students: true,
            checkIns: true,
            guides: true,
          },
        },
      },
    })
  }

  async update(id: string, dto: UpdateCampusDto) {
    const existing = await this.prisma.campus.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException(`Campus ${id} not found.`)

    const nextName = typeof dto.name === "string" ? dto.name.trim() : undefined
    if (nextName !== undefined) {
      if (!nextName) throw new ConflictException("Campus name cannot be empty.")
      const dupName = await this.prisma.campus.findFirst({
        where: { name: nextName, NOT: { id } },
      })
      if (dupName) throw new ConflictException(`Campus "${nextName}" already exists.`)
    }

    const nextCode =
      typeof dto.campusCode === "string" && dto.campusCode.trim()
        ? dto.campusCode.trim().toUpperCase()
        : undefined
    if (nextCode !== undefined) {
      const dupCode = await this.prisma.campus.findFirst({
        where: { campusCode: nextCode, NOT: { id } },
      })
      if (dupCode) throw new ConflictException(`Campus code "${nextCode}" already exists.`)
    }

    return this.prisma.campus.update({
      where: { id },
      data: {
        ...(nextName !== undefined ? { name: nextName } : {}),
        ...(nextCode !== undefined ? { campusCode: nextCode } : {}),
        ...("address" in dto ? { address: dto.address?.trim() || null } : {}),
        ...("phone" in dto ? { phone: dto.phone?.trim() || null } : {}),
        ...(dto.status?.trim() ? { status: dto.status.trim() } : {}),
        ...("notes" in dto ? { notes: dto.notes?.trim() || null } : {}),
      },
      include: {
        _count: {
          select: {
            classes: true,
            schedules: true,
            students: true,
            checkIns: true,
            guides: true,
          },
        },
      },
    })
  }

  remove(id: string) {
    return this.prisma.campus.update({
      where: { id },
      data: { deletedAt: new Date(), status: "ARCHIVED" },
    })
  }
}
