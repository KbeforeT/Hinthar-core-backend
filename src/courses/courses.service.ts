import { ConflictException, Injectable, NotFoundException } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { CreateCourseDto, UpdateCourseDto } from "./dto/create-course.dto"

@Injectable()
export class CoursesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll() {
    const courses = await this.prisma.course.findMany({
      where: { deletedAt: null },
      include: {
        level: true,
        majors: true,
        _count: { select: { students: true, enrolledStudents: true, majors: true } },
      },
      orderBy: { createdAt: "desc" },
    })
    return courses.map((c) => ({
      ...c,
      _count: {
        students: Math.max(c._count.enrolledStudents, c._count.students),
        majors: c._count.majors,
      },
    }))
  }

  async create(dto: CreateCourseDto) {
    const courseCode =
      dto.courseCode?.trim().toUpperCase() ||
      "SUB-" + Math.random().toString(36).substring(2, 7).toUpperCase()

    const dup = await this.prisma.course.findUnique({ where: { courseCode } })
    if (dup) throw new ConflictException(`Course code ${courseCode} already exists.`)

    return this.prisma.course.create({
      data: {
        courseCode,
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        levelId: dto.levelId?.trim() || null,
      },
      include: {
        level: true,
        majors: true,
        _count: { select: { students: true, enrolledStudents: true, majors: true } },
      },
    })
  }

  async update(id: string, dto: UpdateCourseDto) {
    const existing = await this.prisma.course.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException(`Course ${id} not found.`)

    const nextCode = dto.courseCode?.trim().toUpperCase()
    if (nextCode && nextCode !== existing.courseCode) {
      const dup = await this.prisma.course.findUnique({ where: { courseCode: nextCode } })
      if (dup) throw new ConflictException(`Course code ${nextCode} already exists.`)
    }

    const updated = await this.prisma.course.update({
      where: { id },
      data: {
        ...(nextCode ? { courseCode: nextCode } : {}),
        ...(typeof dto.title === "string" && dto.title.trim() ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.levelId !== undefined ? { levelId: dto.levelId?.trim() || null } : {}),
      },
      include: {
        level: true,
        majors: true,
        _count: { select: { students: true, enrolledStudents: true, majors: true } },
      },
    })

    return {
      ...updated,
      _count: {
        students: Math.max(updated._count.enrolledStudents, updated._count.students),
        majors: updated._count.majors,
      },
    }
  }

  remove(id: string) {
    return this.prisma.course.update({
      where: { id },
      data: { deletedAt: new Date(), status: "ARCHIVED" },
    })
  }
}
