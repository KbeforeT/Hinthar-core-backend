import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common"
import { assertAcademicYearOpen } from "../common/utils/academic-year-lock.util"
import { schoolDate } from "../common/utils/date.util"
import { assertCampusAccess, resolveCreateCampusId, type RequestScope } from "../common/guards/scope.guard"
import { PrismaService } from "../prisma/prisma.service"

@Injectable()
export class GradingService {
  constructor(private readonly prisma: PrismaService) {}

  listGradeSystems() {
    return this.prisma.gradeSystem.findMany({
      where: { deletedAt: null },
      include: {
        level: true,
        academicYear: true,
        rules: { orderBy: { minPct: "desc" } },
      },
      orderBy: { createdAt: "desc" },
    })
  }

  createGradeSystem(dto: {
    name: string
    levelId?: string
    academicYearId?: string
    isDefault?: boolean
    rules?: { grade: string; minPct: number; maxPct: number; gradePoint?: number }[]
  }) {
    if (!dto.name?.trim()) throw new BadRequestException("Grade system name is required.")
    const rules = Array.isArray(dto.rules) ? dto.rules : []

    return this.prisma.gradeSystem.create({
      data: {
        name: dto.name.trim(),
        levelId: dto.levelId?.trim() || null,
        academicYearId: dto.academicYearId?.trim() || null,
        isDefault: Boolean(dto.isDefault),
        rules: rules.length
          ? {
              create: rules.map((r) => ({
                grade: String(r.grade).trim(),
                minPct: Number(r.minPct),
                maxPct: Number(r.maxPct),
                gradePoint: r.gradePoint !== undefined ? Number(r.gradePoint) : null,
              })),
            }
          : undefined,
      },
      include: { level: true, academicYear: true, rules: { orderBy: { minPct: "desc" } } },
    })
  }

  deleteGradeSystem(id: string) {
    return this.prisma.gradeSystem.update({
      where: { id },
      data: { deletedAt: new Date() },
    })
  }

  listExams(filters: { campusId?: string; academicYearId?: string; levelId?: string; classId?: string }) {
    const where: Record<string, any> = { deletedAt: null }
    if (filters.campusId) where.campusId = filters.campusId
    if (filters.academicYearId) where.academicYearId = filters.academicYearId
    if (filters.levelId) where.levelId = filters.levelId
    if (filters.classId) where.classId = filters.classId

    return this.prisma.exam.findMany({
      where,
      include: {
        academicYear: true,
        campus: true,
        level: true,
        classGroup: true,
        course: true,
        _count: { select: { marks: true } },
      },
      orderBy: [{ examDate: "asc" }, { startTime: "asc" }, { createdAt: "desc" }],
    })
  }

  async createExam(
    dto: {
      title: string
      academicYearId?: string
      campusId?: string
      levelId?: string
      classId?: string
      courseId?: string
      examDate?: string
      startTime?: string
      endTime?: string
      room?: string
      maxMarks?: number
    },
    scope?: RequestScope,
  ) {
    if (!dto.title?.trim()) throw new BadRequestException("Exam title is required.")
    const maxMarks = Number(dto.maxMarks || 100)
    if (maxMarks <= 0) throw new BadRequestException("Max marks must be positive.")

    let resolvedLevelId = dto.levelId?.trim() || null
    if (!resolvedLevelId && dto.classId?.trim()) {
      const cls = await this.prisma.classGroup.findUnique({
        where: { id: dto.classId.trim() },
        select: { levelId: true },
      })
      resolvedLevelId = cls?.levelId ?? null
    }

    return this.prisma.exam.create({
      data: {
        title: dto.title.trim(),
        academicYearId: dto.academicYearId?.trim() || null,
        campusId: resolveCreateCampusId(scope, dto.campusId),
        levelId: resolvedLevelId,
        classId: dto.classId?.trim() || null,
        courseId: dto.courseId?.trim() || null,
        examDate: dto.examDate?.trim() || schoolDate(),
        startTime: dto.startTime?.trim() || null,
        endTime: dto.endTime?.trim() || null,
        room: dto.room?.trim() || null,
        maxMarks,
      },
      include: {
        academicYear: true,
        campus: true,
        level: true,
        classGroup: true,
        course: true,
        _count: { select: { marks: true } },
      },
    })
  }

  async toggleExamLock(id: string, isLocked: boolean, scope?: RequestScope) {
    const exam = await this.prisma.exam.findUnique({ where: { id } })
    if (!exam || exam.deletedAt) throw new NotFoundException("Exam not found.")
    assertCampusAccess(scope, exam.campusId)
    return this.prisma.exam.update({
      where: { id },
      data: { isLocked: Boolean(isLocked) },
    })
  }

  async deleteExam(id: string, scope?: RequestScope) {
    const exam = await this.prisma.exam.findUnique({ where: { id } })
    if (!exam || exam.deletedAt) throw new NotFoundException("Exam not found.")
    assertCampusAccess(scope, exam.campusId)
    return this.prisma.exam.update({
      where: { id },
      data: { deletedAt: new Date() },
    })
  }

  async getExamMarks(examId: string, scope?: RequestScope) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      include: {
        classGroup: {
          include: {
            enrollments: {
              where: { status: "ENROLLED" },
              include: {
                student: { select: { id: true, uniqueCode: true, name: true, isFrozen: true, deletedAt: true } },
              },
            },
          },
        },
        marks: {
          include: { student: { select: { id: true, uniqueCode: true, name: true } } },
          orderBy: { student: { name: "asc" } },
        },
      },
    })
    if (!exam || exam.deletedAt) throw new NotFoundException("Exam not found.")
    assertCampusAccess(scope, exam.campusId)
    return exam
  }

  async saveExamMarks(
    examId: string,
    marks: { studentId: number; obtainedMarks: number; remark?: string }[],
    enteredBy?: string | null,
    scope?: RequestScope,
  ) {
    const exam = await this.prisma.exam.findUnique({ where: { id: examId } })
    if (!exam || exam.deletedAt) throw new NotFoundException("Exam not found.")
    assertCampusAccess(scope, exam.campusId)
    if (exam.isLocked) throw new BadRequestException("Exam is locked and read-only.")
    await assertAcademicYearOpen(this.prisma, exam.academicYearId)

    const gradeSystems = await this.prisma.gradeSystem.findMany({
      where: { deletedAt: null },
      include: { rules: { orderBy: { minPct: "desc" } } },
    })
    const matchedSystem =
      gradeSystems.find(
        (g) =>
          (exam.levelId && g.levelId === exam.levelId) ||
          (exam.academicYearId && g.academicYearId === exam.academicYearId),
      ) || gradeSystems.find((g) => g.isDefault) || gradeSystems[0]

    const resolveGrade = (obtained: number): string | null => {
      if (!matchedSystem || exam.maxMarks <= 0) return null
      const pct = (obtained / exam.maxMarks) * 100
      const rule = matchedSystem.rules.find((r) => pct >= r.minPct && pct <= r.maxPct)
      return rule?.grade || null
    }

    await this.prisma.$transaction(async (tx) => {
      for (const row of marks || []) {
        const obtained = Number(row.obtainedMarks)
        if (Number.isNaN(obtained) || obtained < 0 || obtained > exam.maxMarks) {
          throw new BadRequestException(
            `Marks for student ${row.studentId} must be between 0 and ${exam.maxMarks}.`,
          )
        }
        await tx.examMark.upsert({
          where: { examId_studentId: { examId: exam.id, studentId: Number(row.studentId) } },
          update: {
            obtainedMarks: obtained,
            gradeLabel: resolveGrade(obtained),
            remark: row.remark?.trim() || null,
            enteredBy: enteredBy || null,
          },
          create: {
            examId: exam.id,
            studentId: Number(row.studentId),
            obtainedMarks: obtained,
            gradeLabel: resolveGrade(obtained),
            remark: row.remark?.trim() || null,
            enteredBy: enteredBy || null,
          },
        })
      }
    })

    return this.getExamMarks(examId)
  }
}
