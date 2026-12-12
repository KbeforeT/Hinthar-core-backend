import { ConflictException, Injectable, NotFoundException } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { CreateMajorDto, UpdateMajorDto } from "./dto/create-major.dto"

@Injectable()
export class MajorsService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.major.findMany({
      include: {
        level: true,
        courses: { orderBy: { title: "asc" } },
        _count: { select: { courses: true, students: true } },
      },
      orderBy: { createdAt: "desc" },
    })
  }

  async getMeta() {
    const courses = await this.prisma.course.findMany({ orderBy: { title: "asc" } })
    return { courses }
  }

  async create(dto: CreateMajorDto) {
    const majorCode =
      dto.majorCode?.trim().toUpperCase() ||
      "MAJ-" + Math.random().toString(36).substring(2, 7).toUpperCase()

    const dup = await this.prisma.major.findUnique({ where: { majorCode } })
    if (dup) throw new ConflictException(`Major code ${majorCode} already exists.`)

    const courseIds = Array.from(new Set((dto.courseIds || []).filter(Boolean)))

    return this.prisma.major.create({
      data: {
        majorCode,
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        levelId: dto.levelId?.trim() || null,
        courses: courseIds.length > 0 ? { connect: courseIds.map((id) => ({ id })) } : undefined,
      },
      include: {
        level: true,
        courses: { orderBy: { title: "asc" } },
        _count: { select: { courses: true, students: true } },
      },
    })
  }

  async update(id: string, dto: UpdateMajorDto) {
    const existing = await this.prisma.major.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException(`Major ${id} not found.`)

    const nextCode = dto.majorCode?.trim().toUpperCase()
    if (nextCode && nextCode !== existing.majorCode) {
      const dup = await this.prisma.major.findUnique({ where: { majorCode: nextCode } })
      if (dup) throw new ConflictException(`Major code ${nextCode} already exists.`)
    }

    const courseIds = Array.isArray(dto.courseIds)
      ? Array.from(new Set(dto.courseIds.filter(Boolean)))
      : undefined

    return this.prisma.major.update({
      where: { id },
      data: {
        ...(nextCode ? { majorCode: nextCode } : {}),
        ...(typeof dto.title === "string" && dto.title.trim() ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.levelId !== undefined ? { levelId: dto.levelId?.trim() || null } : {}),
        ...(courseIds !== undefined
          ? { courses: { set: courseIds.map((cid) => ({ id: cid })) } }
          : {}),
      },
      include: {
        level: true,
        courses: { orderBy: { title: "asc" } },
        _count: { select: { courses: true, students: true } },
      },
    })
  }

  remove(id: string) {
    return this.prisma.major.delete({ where: { id } })
  }
}
