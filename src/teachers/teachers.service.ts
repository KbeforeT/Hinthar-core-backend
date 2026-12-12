import { ConflictException, Injectable, NotFoundException } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { CreateTeacherDto } from "./dto/create-teacher.dto"

@Injectable()
export class TeachersService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.teacher.findMany({
      orderBy: { fullName: "asc" },
    })
  }

  async create(dto: CreateTeacherDto) {
    const teacherCode =
      dto.teacherCode?.trim().toUpperCase() ||
      "TCH-" + Math.random().toString(36).substring(2, 6).toUpperCase()

    const dupCode = await this.prisma.teacher.findUnique({ where: { teacherCode } })
    if (dupCode) {
      throw new ConflictException(`Teacher code ${teacherCode} already exists.`)
    }

    const fullName = dto.fullName.trim()
    return this.prisma.teacher.create({
      data: {
        teacherCode,
        fullName,
        name: dto.name?.trim() || fullName,
        phone: dto.phone?.trim() || null,
        email: dto.email?.trim().toLowerCase() || null,
        specialty: dto.specialty?.trim() || null,
        hourlyRate: dto.hourlyRate ?? null,
        status: dto.status?.trim() || "ACTIVE",
      },
    })
  }

  async update(
    id: string,
    body: {
      teacherCode?: string
      fullName?: string
      name?: string
      phone?: string | null
      email?: string | null
      specialty?: string | null
      hourlyRate?: number | null
      status?: string
    },
  ) {
    const existing = await this.prisma.teacher.findUnique({ where: { id } })
    if (!existing) {
      throw new NotFoundException(`Teacher ${id} not found.`)
    }

    const nextCode = body.teacherCode?.trim().toUpperCase()
    if (nextCode && nextCode !== existing.teacherCode) {
      const dup = await this.prisma.teacher.findUnique({ where: { teacherCode: nextCode } })
      if (dup) {
        throw new ConflictException(`Teacher code ${nextCode} already exists.`)
      }
    }

    const nextFullName = body.fullName?.trim() || body.name?.trim() || existing.fullName
    return this.prisma.teacher.update({
      where: { id },
      data: {
        ...(nextCode ? { teacherCode: nextCode } : {}),
        fullName: nextFullName,
        name: body.name?.trim() || nextFullName,
        ...(body.phone !== undefined ? { phone: body.phone?.trim() || null } : {}),
        ...(body.email !== undefined ? { email: body.email?.trim().toLowerCase() || null } : {}),
        ...(body.specialty !== undefined ? { specialty: body.specialty?.trim() || null } : {}),
        ...(body.hourlyRate !== undefined
          ? {
              hourlyRate:
                body.hourlyRate === null || body.hourlyRate === ("" as unknown)
                  ? null
                  : Number(body.hourlyRate),
            }
          : {}),
        ...(body.status !== undefined ? { status: body.status?.trim() || existing.status } : {}),
      },
    })
  }

  async remove(id: string) {
    const existing = await this.prisma.teacher.findUnique({ where: { id } })
    if (!existing) {
      throw new NotFoundException(`Teacher ${id} not found.`)
    }
    return this.prisma.teacher.delete({ where: { id } })
  }
}