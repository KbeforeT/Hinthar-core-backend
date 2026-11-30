import { ConflictException, Injectable } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { CreateCourseDto } from "./dto/create-course.dto"

@Injectable()
export class CoursesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll() {
    const courses = await this.prisma.course.findMany({
      include: {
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
      },
      include: {
        majors: true,
        _count: { select: { students: true, enrolledStudents: true, majors: true } },
      },
    })
  }

  remove(id: string) {
    return this.prisma.course.delete({ where: { id } })
  }
}
