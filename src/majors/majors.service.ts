import { ConflictException, Injectable } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { CreateMajorDto } from "./dto/create-major.dto"

@Injectable()
export class MajorsService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.major.findMany({
      include: {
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
        courses: courseIds.length > 0 ? { connect: courseIds.map((id) => ({ id })) } : undefined,
      },
      include: {
        courses: { orderBy: { title: "asc" } },
        _count: { select: { courses: true, students: true } },
      },
    })
  }

  remove(id: string) {
    return this.prisma.major.delete({ where: { id } })
  }
}
