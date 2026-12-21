import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common"
import { ApplicationStatus, PlacementApprovalStatus } from "@prisma/client"
import { randomUUID } from "crypto"
import { PrismaService } from "../prisma/prisma.service"
import {
  CreatePlacementQuestionDto,
  ReviewApplicationDto,
  ReviewPlacementTestDto,
  SubmitApplicationDto,
  SubmitPlacementTestDto,
} from "./admissions.dto"

@Injectable()
export class AdmissionsService {
  constructor(private readonly prisma: PrismaService) {}

  // ===== MCQ PLACEMENT QUESTION BANK (Academic) =====

  listQuestions(levelId?: string, majorId?: string, includeCorrect = false) {
    return this.prisma.placementQuestion.findMany({
      where: {
        deletedAt: null,
        isActive: true,
        ...(levelId ? { levelId } : {}),
        ...(majorId ? { majorId } : {}),
      },
      select: {
        id: true,
        levelId: true,
        majorId: true,
        questionText: true,
        optionA: true,
        optionB: true,
        optionC: true,
        optionD: true,
        points: true,
        ...(includeCorrect ? { correctOption: true } : {}),
        level: { select: { id: true, levelCode: true, title: true } },
        major: { select: { id: true, majorCode: true, title: true } },
      },
      orderBy: { createdAt: "asc" },
    })
  }

  async createQuestion(dto: CreatePlacementQuestionDto) {
    const [level, major] = await Promise.all([
      this.prisma.academicLevel.findUnique({ where: { id: dto.levelId } }),
      this.prisma.major.findUnique({ where: { id: dto.majorId } }),
    ])
    if (!level) throw new NotFoundException("Academic level not found")
    if (!major) throw new NotFoundException("Major not found")

    return this.prisma.placementQuestion.create({
      data: {
        levelId: dto.levelId,
        majorId: dto.majorId,
        questionText: dto.questionText.trim(),
        optionA: dto.optionA.trim(),
        optionB: dto.optionB.trim(),
        optionC: dto.optionC.trim(),
        optionD: dto.optionD.trim(),
        correctOption: dto.correctOption,
        points: dto.points ?? 1,
      },
    })
  }

  async deleteQuestion(id: string) {
    const existing = await this.prisma.placementQuestion.findUnique({ where: { id } })
    if (!existing || existing.deletedAt) {
      throw new NotFoundException("Placement question not found")
    }
    return this.prisma.placementQuestion.update({
      where: { id },
      data: { isActive: false, deletedAt: new Date() },
    })
  }

  // ===== ONLINE MCQ PLACEMENT TEST (Applicant / Returning Student) =====

  async submitPlacementTest(dto: SubmitPlacementTestDto) {
    if (!dto.answers?.length) {
      throw new BadRequestException("At least one MCQ answer is required")
    }
    if (dto.studentId) {
      const student = await this.prisma.student.findUnique({ where: { id: dto.studentId } })
      if (!student) throw new NotFoundException("Returning student not found")
    }

    const questions = await this.prisma.placementQuestion.findMany({
      where: {
        levelId: dto.levelId,
        majorId: dto.majorId,
        isActive: true,
        deletedAt: null,
      },
    })
    if (!questions.length) {
      throw new BadRequestException("No placement questions configured for this level and major")
    }

    const questionMap = new Map(questions.map((q) => [q.id, q]))
    const maxScore = questions.reduce((sum, q) => sum + q.points, 0)
    let totalScore = 0

    const answerRows = dto.answers.map((ans) => {
      const q = questionMap.get(ans.questionId)
      if (!q) {
        throw new BadRequestException(`Question ${ans.questionId} does not match this level/major`)
      }
      const isCorrect = ans.selectedOption === q.correctOption
      if (isCorrect) totalScore += q.points
      return {
        questionId: q.id,
        selectedOption: ans.selectedOption,
        isCorrect,
      }
    })

    const created = await this.prisma.placementTest.create({
      data: {
        studentId: dto.studentId ?? null,
        applicantName: dto.applicantName.trim(),
        email: dto.email.trim().toLowerCase(),
        phoneNumber: dto.phoneNumber?.trim() || null,
        levelId: dto.levelId,
        majorId: dto.majorId,
        totalScore,
        maxScore,
        approvalStatus: PlacementApprovalStatus.PENDING,
        answers: {
          create: answerRows,
        },
      },
      include: {
        level: { select: { id: true, levelCode: true, title: true } },
        major: { select: { id: true, majorCode: true, title: true } },
      },
    })

    // Swimlane 1 rule: auto-check answers immediately, but HIDE score/result from applicant until resultReleaseDate
    return {
      id: created.id,
      applicantName: created.applicantName,
      email: created.email,
      level: created.level,
      major: created.major,
      takenAt: created.takenAt,
      resultReleaseDate: created.resultReleaseDate,
      status: "SUBMITTED",
      message: "Placement test submitted. Your result will be released on the result date.",
    }
  }

  async getPlacementTestResultPublic(id: string) {
    const test = await this.prisma.placementTest.findUnique({
      where: { id },
      include: {
        level: { select: { id: true, levelCode: true, title: true } },
        major: { select: { id: true, majorCode: true, title: true } },
      },
    })
    if (!test) throw new NotFoundException("Placement test not found")

    const now = new Date()
    const isReleased = Boolean(test.resultReleaseDate && test.resultReleaseDate <= now)
    if (!isReleased) {
      return {
        id: test.id,
        applicantName: test.applicantName,
        level: test.level,
        major: test.major,
        takenAt: test.takenAt,
        resultReleaseDate: test.resultReleaseDate,
        released: false,
        message: "Result is not released yet. Please check back on the result date.",
      }
    }

    return {
      id: test.id,
      applicantName: test.applicantName,
      level: test.level,
      major: test.major,
      takenAt: test.takenAt,
      resultReleaseDate: test.resultReleaseDate,
      released: true,
      totalScore: test.totalScore,
      maxScore: test.maxScore,
      approvalStatus: test.approvalStatus,
      reviewNote: test.reviewNote,
    }
  }

  listPlacementTests(status?: PlacementApprovalStatus) {
    return this.prisma.placementTest.findMany({
      where: status ? { approvalStatus: status } : undefined,
      include: {
        level: { select: { id: true, levelCode: true, title: true } },
        major: { select: { id: true, majorCode: true, title: true } },
        student: { select: { id: true, uniqueCode: true, name: true } },
        reviewedBy: { select: { id: true, email: true, fullName: true } },
        application: { select: { id: true, status: true } },
      },
      orderBy: { createdAt: "desc" },
    })
  }

  async reviewPlacementTest(id: string, dto: ReviewPlacementTestDto, reviewerId: number) {
    const test = await this.prisma.placementTest.findUnique({ where: { id } })
    if (!test) throw new NotFoundException("Placement test not found")

    return this.prisma.placementTest.update({
      where: { id },
      data: {
        approvalStatus: dto.approvalStatus as PlacementApprovalStatus,
        resultReleaseDate: dto.resultReleaseDate ? new Date(dto.resultReleaseDate) : test.resultReleaseDate,
        reviewedById: reviewerId,
        reviewedAt: new Date(),
        reviewNote: dto.reviewNote?.trim() || null,
      },
    })
  }

  // ===== APPLICATION & NON-DESTRUCTIVE ENROLLMENT (Student Service) =====

  async submitApplication(dto: SubmitApplicationDto) {
    const test = await this.prisma.placementTest.findUnique({
      where: { id: dto.placementTestId },
      include: { application: true },
    })
    if (!test) throw new NotFoundException("Placement test not found")
    if (test.approvalStatus !== PlacementApprovalStatus.APPROVED) {
      throw new BadRequestException("Placement test must be APPROVED by Academic before applying")
    }
    if (test.application) {
      throw new ConflictException("An application already exists for this placement test")
    }

    const linkedStudentId = dto.studentId ?? test.studentId ?? null
    const isOldStudent = dto.isOldStudent ?? Boolean(linkedStudentId)
    if (isOldStudent && !linkedStudentId) {
      throw new BadRequestException("studentId is required when isOldStudent is true")
    }
    if (linkedStudentId) {
      const student = await this.prisma.student.findUnique({ where: { id: linkedStudentId } })
      if (!student) throw new NotFoundException("Existing student record not found")
    }

    return this.prisma.application.create({
      data: {
        placementTestId: test.id,
        studentId: linkedStudentId,
        isOldStudent,
        status: ApplicationStatus.PENDING,
        note: dto.note?.trim() || null,
      },
      include: {
        placementTest: {
          include: {
            level: { select: { id: true, levelCode: true, title: true } },
            major: { select: { id: true, majorCode: true, title: true } },
          },
        },
        student: { select: { id: true, uniqueCode: true, name: true } },
      },
    })
  }

  listApplications(status?: ApplicationStatus) {
    return this.prisma.application.findMany({
      where: status ? { status } : undefined,
      include: {
        placementTest: {
          include: {
            level: { select: { id: true, levelCode: true, title: true } },
            major: { select: { id: true, majorCode: true, title: true } },
          },
        },
        student: { select: { id: true, uniqueCode: true, name: true } },
        processedBy: { select: { id: true, email: true, fullName: true } },
        enrollment: { select: { id: true, academicYearId: true, status: true } },
      },
      orderBy: { submittedDate: "desc" },
    })
  }

  async reviewApplication(id: string, dto: ReviewApplicationDto, processorId: number) {
    const app = await this.prisma.application.findUnique({
      where: { id },
      include: { placementTest: true, enrollment: true },
    })
    if (!app) throw new NotFoundException("Application not found")
    if (app.enrollment) {
      throw new ConflictException("Application has already been enrolled")
    }

    if (dto.status === "REJECTED") {
      return this.prisma.application.update({
        where: { id },
        data: {
          status: ApplicationStatus.REJECTED,
          processedByUserId: processorId,
          reviewedAt: new Date(),
          note: dto.note?.trim() || app.note,
        },
      })
    }

    // APPROVED: require target academicYearId to create a non-destructive StudentEnrollment row
    const year = dto.academicYearId
      ? await this.prisma.academicYear.findUnique({ where: { id: dto.academicYearId } })
      : await this.prisma.academicYear.findFirst({ where: { isCurrent: true } })
    if (!year) {
      throw new BadRequestException("No active academic year found; specify academicYearId")
    }

    return this.prisma.$transaction(async (tx) => {
      let studentId = app.studentId

      if (!studentId) {
        // New student: create one canonical Student profile with unique code & QR token
        const uniqueCode = `STU-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`
        const created = await tx.student.create({
          data: {
            uniqueCode,
            name: app.placementTest.applicantName,
            email: app.placementTest.email,
            phone: app.placementTest.phoneNumber,
            levelId: app.placementTest.levelId,
            majorId: app.placementTest.majorId,
            campusId: dto.campusId ?? null,
            academicYearId: year.id,
            academicYear: year.label,
            enrollmentDate: new Date().toISOString().slice(0, 10),
            checkInToken: randomUUID(),
            accountStatus: "ACTIVE",
          },
          select: { id: true },
        })
        studentId = created.id
      }
      // Returning student: DO NOT overwrite prior StudentEnrollment, attendance, or exam marks!
      // Instead insert a brand-new StudentEnrollment row for the new academic year/batch.
      const enrollment = await tx.studentEnrollment.create({
        data: {
          studentId,
          academicYearId: year.id,
          campusId: dto.campusId ?? null,
          levelId: app.placementTest.levelId,
          majorId: app.placementTest.majorId,
          classId: dto.classId ?? null,
          applicationId: app.id,
          status: "ACTIVE",
        },
      })

      const updatedApp = await tx.application.update({
        where: { id: app.id },
        data: {
          studentId,
          status: ApplicationStatus.APPROVED,
          processedByUserId: processorId,
          reviewedAt: new Date(),
          note: dto.note?.trim() || app.note,
        },
      })

      return { application: updatedApp, enrollment }
    })
  }
}
