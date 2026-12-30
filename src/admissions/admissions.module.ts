import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { ApplicationStatus, EnrollmentStatus, PlacementApprovalStatus, UserRole } from "@prisma/client"
import bcrypt from "bcryptjs"
import { randomUUID } from "crypto"
import { Type } from "class-transformer"
import {
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from "class-validator"
import { AuthUser, JwtAuthGuard } from "../common/jwt-auth.guard"
import { Roles } from "../common/roles.decorator"
import { RolesGuard } from "../common/roles.guard"
import { PrismaService } from "../prisma/prisma.service"

export class CreateQuestionDto {
  @IsString() @IsNotEmpty() quizTitle!: string
  @IsString() @IsNotEmpty() questionText!: string
  @IsString() @IsNotEmpty() optionA!: string
  @IsString() @IsNotEmpty() optionB!: string
  @IsString() @IsNotEmpty() optionC!: string
  @IsString() @IsNotEmpty() optionD!: string
  @IsIn(["A", "B", "C", "D"]) correctOption!: "A" | "B" | "C" | "D"
  @IsOptional() @IsInt() @Min(1) points?: number
}

export class AnswerDto {
  @IsString() @IsNotEmpty() questionId!: string
  @IsIn(["A", "B", "C", "D"]) selectedOption!: "A" | "B" | "C" | "D"
}

export class SubmitPlacementDto {
  @IsString() @IsNotEmpty() applicantName!: string
  @IsEmail() email!: string
  @IsOptional() @IsString() phoneNumber?: string
  @IsString() @IsNotEmpty() quizTitle!: string
  @IsArray() @ValidateNested({ each: true }) @Type(() => AnswerDto) answers!: AnswerDto[]
}

export class ReviewPlacementDto {
  @IsIn(["APPROVED", "REJECTED"]) approvalStatus!: "APPROVED" | "REJECTED"
  @IsOptional() @IsString() resultReleaseDate?: string
  @IsOptional() @IsString() reviewNote?: string
}

export class SubmitApplicationDto {
  @IsString() @IsNotEmpty() placementTestId!: string
  @IsOptional() @IsString() note?: string
}

export class ReviewApplicationDto {
  @IsIn(["APPROVED", "REJECTED"]) status!: "APPROVED" | "REJECTED"
  @IsString() @IsNotEmpty() batchId!: string
  @IsString() @IsNotEmpty() majorId!: string
  @IsOptional() @IsString() note?: string
}

@Injectable()
export class AdmissionsService {
  constructor(private readonly prisma: PrismaService) {}

  async listQuizTitles() {
    const rows = await this.prisma.placementQuestion.findMany({
      where: { isActive: true },
      select: { quizTitle: true },
      distinct: ["quizTitle"],
      orderBy: { quizTitle: "asc" },
    })
    return rows.map((r) => r.quizTitle)
  }

  // Academic manages standalone MCQ quiz questions grouped by quizTitle
  listQuestions(quizTitle?: string, includeCorrect = false) {
    return this.prisma.placementQuestion.findMany({
      where: {
        isActive: true,
        ...(quizTitle ? { quizTitle } : {}),
      },
      select: {
        id: true,
        quizTitle: true,
        questionText: true,
        optionA: true,
        optionB: true,
        optionC: true,
        optionD: true,
        points: true,
        ...(includeCorrect ? { correctOption: true } : {}),
      },
      orderBy: { createdAt: "asc" },
    })
  }

  createQuestion(dto: CreateQuestionDto) {
    return this.prisma.placementQuestion.create({
      data: {
        quizTitle: dto.quizTitle.trim(),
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

  // Standalone entry test — zero link to Student, Level, or Major
  async submitPlacementTest(dto: SubmitPlacementDto) {
    const title = dto.quizTitle.trim()
    const questions = await this.prisma.placementQuestion.findMany({
      where: { quizTitle: title, isActive: true },
    })
    if (!questions.length) {
      throw new BadRequestException("No MCQ questions found for this quizTitle")
    }
    const qMap = new Map(questions.map((q) => [q.id, q]))
    const maxScore = questions.reduce((sum, q) => sum + q.points, 0)
    let totalScore = 0
    const answerRows = dto.answers.map((a) => {
      const q = qMap.get(a.questionId)
      if (!q) throw new BadRequestException(`Invalid questionId: ${a.questionId}`)
      const isCorrect = a.selectedOption === q.correctOption
      if (isCorrect) totalScore += q.points
      return { questionId: q.id, selectedOption: a.selectedOption, isCorrect }
    })

    const created = await this.prisma.placementTest.create({
      data: {
        applicantName: dto.applicantName.trim(),
        email: dto.email.trim().toLowerCase(),
        phoneNumber: dto.phoneNumber?.trim() || null,
        quizTitle: title,
        totalScore,
        maxScore,
        approvalStatus: PlacementApprovalStatus.PENDING,
        answers: { create: answerRows },
      },
    })

    // Hide score/result from applicant until resultReleaseDate (Swimlane 1)
    return {
      id: created.id,
      applicantName: created.applicantName,
      email: created.email,
      phoneNumber: created.phoneNumber,
      quizTitle: created.quizTitle,
      registerDate: created.registerDate,
      status: "SUBMITTED",
      message: "Test submitted. Results will be announced on the result date.",
    }
  }

  async getPublicResult(id: string) {
    const test = await this.prisma.placementTest.findUnique({ where: { id } })
    if (!test) throw new NotFoundException("Placement test not found")
    const released = Boolean(test.resultReleaseDate && test.resultReleaseDate <= new Date())
    if (!released) {
      return {
        id: test.id,
        quizTitle: test.quizTitle,
        released: false,
        resultReleaseDate: test.resultReleaseDate,
        message: "Result not released yet.",
      }
    }
    return {
      id: test.id,
      quizTitle: test.quizTitle,
      released: true,
      resultReleaseDate: test.resultReleaseDate,
      totalScore: test.totalScore,
      maxScore: test.maxScore,
      approvalStatus: test.approvalStatus,
    }
  }

  listPlacementTests(status?: PlacementApprovalStatus, quizTitle?: string) {
    return this.prisma.placementTest.findMany({
      where: {
        ...(status ? { approvalStatus: status } : {}),
        ...(quizTitle ? { quizTitle } : {}),
      },
      include: { application: true },
      orderBy: { registerDate: "desc" },
    })
  }

  reviewPlacementTest(id: string, dto: ReviewPlacementDto, reviewerId: string) {
    return this.prisma.placementTest.update({
      where: { id },
      data: {
        approvalStatus: dto.approvalStatus as PlacementApprovalStatus,
        resultReleaseDate: dto.resultReleaseDate ? new Date(dto.resultReleaseDate) : undefined,
        reviewedById: reviewerId,
        reviewedAt: new Date(),
        reviewNote: dto.reviewNote?.trim() || null,
      },
    })
  }

  listApplications(status?: ApplicationStatus) {
    return this.prisma.application.findMany({
      where: status ? { status } : undefined,
      include: {
        placementTest: true,
        student: { include: { user: { select: { id: true, name: true, email: true } } } },
        enrollment: { include: { batch: true, level: true, major: true } },
      },
      orderBy: { submittedDate: "desc" },
    })
  }

  async submitApplication(dto: SubmitApplicationDto) {
    const test = await this.prisma.placementTest.findUnique({
      where: { id: dto.placementTestId },
      include: { application: true },
    })
    if (!test) throw new NotFoundException("Placement test not found")
    if (test.approvalStatus !== PlacementApprovalStatus.APPROVED) {
      throw new BadRequestException("Placement test must be APPROVED by Academic first")
    }
    if (test.application) {
      throw new ConflictException("Application already submitted for this placement test")
    }
    // Never trust studentId/isOldStudent from the public application form
    return this.prisma.application.create({
      data: {
        placementTestId: test.id,
        studentId: null,
        isOldStudent: false,
        status: ApplicationStatus.PENDING,
        note: dto.note?.trim() || null,
      },
    })
  }

  async reviewApplication(id: string, dto: ReviewApplicationDto, processorId: string) {
    const app = await this.prisma.application.findUnique({
      where: { id },
      include: { placementTest: true, enrollment: true },
    })
    if (!app) throw new NotFoundException("Application not found")
    if (app.enrollment) throw new ConflictException("Application already enrolled")

    if (dto.status === "REJECTED") {
      return this.prisma.application.update({
        where: { id },
        data: { status: ApplicationStatus.REJECTED, processedByUserId: processorId, reviewedAt: new Date() },
      })
    }

    const batch = await this.prisma.batch.findUnique({ where: { id: dto.batchId } })
    if (!batch) throw new NotFoundException("Target batch not found")

    return this.prisma.$transaction(async (tx) => {
      let studentId = app.studentId
      if (!studentId) {
        const tempHash = await bcrypt.hash(randomUUID(), 10)
        const code = `STU-${Date.now().toString(36).toUpperCase()}`
        const user = await tx.user.create({
          data: {
            role: UserRole.STUDENT,
            name: app.placementTest.applicantName,
            username: code.toLowerCase(),
            email: app.placementTest.email,
            phoneNumber: app.placementTest.phoneNumber,
            passwordHash: tempHash,
          },
        })
        const student = await tx.student.create({
          data: {
            userId: user.id,
            studentCode: code,
            qrCode: randomUUID(),
            firstEnrolledDate: new Date(),
          },
        })
        studentId = student.id
      }

      // Non-destructive: always insert a NEW Enrollment row preserving old history
      const enrollment = await tx.enrollment.create({
        data: {
          studentId,
          applicationId: app.id,
          batchId: batch.id,
          levelId: batch.levelId,
          majorId: dto.majorId,
          status: EnrollmentStatus.ACTIVE,
        },
      })

      const updatedApp = await tx.application.update({
        where: { id: app.id },
        data: {
          studentId,
          status: ApplicationStatus.APPROVED,
          processedByUserId: processorId,
          reviewedAt: new Date(),
        },
      })

      return { application: updatedApp, enrollment }
    })
  }

  async deleteQuestion(id: string) {
    try {
      return await this.prisma.placementQuestion.delete({ where: { id } })
    } catch (err) {
      const code = (err as { code?: string })?.code
      if (code === "P2003" || code === "P2014") {
        throw new ConflictException("Cannot delete question because placement tests reference it")
      }
      if (code === "P2025") throw new NotFoundException("Placement question not found")
      throw err
    }
  }

  async deletePlacementTest(id: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.application.deleteMany({ where: { placementTestId: id, enrollment: null } })
        return tx.placementTest.delete({ where: { id } })
      })
    } catch (err) {
      const code = (err as { code?: string })?.code
      if (code === "P2003" || code === "P2014") {
        throw new ConflictException("Cannot delete placement test because an enrolled application references it")
      }
      if (code === "P2025") throw new NotFoundException("Placement test not found")
      throw err
    }
  }
}

@ApiTags("admissions")
@Controller("admissions")
export class AdmissionsController {
  constructor(private readonly admissions: AdmissionsService) {}

  @Get("quizzes")
  listQuizzes() {
    return this.admissions.listQuizTitles()
  }

  @Get("placement-questions/public")
  listPublicQuestions(@Query("quizTitle") quizTitle?: string) {
    return this.admissions.listQuestions(quizTitle, false)
  }

  @Post("placement-tests/submit")
  submitPlacement(@Body() dto: SubmitPlacementDto) {
    return this.admissions.submitPlacementTest(dto)
  }

  @Get("placement-tests/:id/result")
  publicResult(@Param("id") id: string) {
    return this.admissions.getPublicResult(id)
  }

  @Post("applications")
  submitApplication(@Body() dto: SubmitApplicationDto) {
    return this.admissions.submitApplication(dto)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ACADEMIC)
  @Post("placement-questions")
  createQuestion(@Body() dto: CreateQuestionDto) {
    return this.admissions.createQuestion(dto)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ACADEMIC)
  @Delete("placement-questions/:id")
  deleteQuestion(@Param("id") id: string) {
    return this.admissions.deleteQuestion(id)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ACADEMIC)
  @Delete("placement-tests/:id")
  deletePlacementTest(@Param("id") id: string) {
    return this.admissions.deletePlacementTest(id)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ACADEMIC, UserRole.STUDENT_SERVICE)
  @Get("placement-tests")
  listTests(
    @Query("status") status?: PlacementApprovalStatus,
    @Query("quizTitle") quizTitle?: string,
  ) {
    return this.admissions.listPlacementTests(status, quizTitle)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ACADEMIC)
  @Patch("placement-tests/:id/review")
  reviewTest(@Param("id") id: string, @Body() dto: ReviewPlacementDto, @Req() req: { user: AuthUser }) {
    return this.admissions.reviewPlacementTest(id, dto, req.user.id)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STUDENT_SERVICE, UserRole.ACADEMIC)
  @Get("applications")
  listApplications(@Query("status") status?: ApplicationStatus) {
    return this.admissions.listApplications(status)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.STUDENT_SERVICE)
  @Patch("applications/:id/review")
  reviewApplication(@Param("id") id: string, @Body() dto: ReviewApplicationDto, @Req() req: { user: AuthUser }) {
    return this.admissions.reviewApplication(id, dto, req.user.id)
  }
}

@Module({
  controllers: [AdmissionsController],
  providers: [AdmissionsService],
  exports: [AdmissionsService],
})
export class AdmissionsModule {}
