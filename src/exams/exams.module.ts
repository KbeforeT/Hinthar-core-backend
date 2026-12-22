import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
  Module,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { UserRole } from "@prisma/client"
import { IsNotEmpty, IsNumber, IsOptional, IsString } from "class-validator"
import { JwtAuthGuard } from "../common/jwt-auth.guard"
import { Roles } from "../common/roles.decorator"
import { RolesGuard } from "../common/roles.guard"
import { PrismaService } from "../prisma/prisma.service"

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number)
  return (h || 0) * 60 + (m || 0)
}

function autoComputeGrade(score: number): string {
  if (score >= 90) return "A*"
  if (score >= 80) return "A"
  if (score >= 70) return "B"
  if (score >= 60) return "C"
  if (score >= 50) return "D"
  if (score >= 40) return "E"
  return "U"
}

export class CreateExamTimetableDto {
  @IsString() @IsNotEmpty() levelId!: string
  @IsOptional() @IsString() batchId?: string
  @IsString() @IsNotEmpty() subjectId!: string
  @IsString() @IsNotEmpty() classId!: string
  @IsString() @IsNotEmpty() examDate!: string
  @IsString() @IsNotEmpty() startTime!: string
  @IsString() @IsNotEmpty() endTime!: string
}

export class EnterExamMarkDto {
  @IsString() @IsNotEmpty() examTimetableId!: string
  @IsString() @IsNotEmpty() studentId!: string
  @IsString() @IsNotEmpty() gradedByTeacherId!: string
  @IsNumber() score!: number
  @IsOptional() @IsString() grade?: string
}

@Injectable()
export class ExamsService {
  constructor(private readonly prisma: PrismaService) {}

  // v1 Rule: prevent overlapping exam room bookings on the same date & time
  async createTimetable(dto: CreateExamTimetableDto) {
    if (toMinutes(dto.startTime) >= toMinutes(dto.endTime)) {
      throw new BadRequestException("startTime must be before endTime")
    }
    const sameDay = await this.prisma.examTimetable.findMany({
      where: { examDate: dto.examDate, classId: dto.classId },
      include: { subject: true },
    })
    for (const ex of sameDay) {
      const overlaps =
        toMinutes(dto.startTime) < toMinutes(ex.endTime) &&
        toMinutes(ex.startTime) < toMinutes(dto.endTime)
      if (overlaps) {
        throw new ConflictException(
          `Room already booked for ${ex.subject.subjectName} exam (${ex.startTime}-${ex.endTime})`,
        )
      }
    }
    return this.prisma.examTimetable.create({ data: dto })
  }

  listTimetables(levelId?: string, batchId?: string) {
    return this.prisma.examTimetable.findMany({
      where: {
        ...(levelId ? { levelId } : {}),
        ...(batchId ? { batchId } : {}),
      },
      include: { level: true, batch: true, subject: true, classRoom: true },
      orderBy: [{ examDate: "asc" }, { startTime: "asc" }],
    })
  }

  // v1 Rule: auto-compute letter grade if not explicitly provided
  enterMark(dto: EnterExamMarkDto) {
    const grade = dto.grade?.trim() || autoComputeGrade(dto.score)
    return this.prisma.examMark.upsert({
      where: {
        examTimetableId_studentId: {
          examTimetableId: dto.examTimetableId,
          studentId: dto.studentId,
        },
      },
      update: {
        score: dto.score,
        grade,
        gradedByTeacherId: dto.gradedByTeacherId,
        gradedDate: new Date(),
      },
      create: {
        examTimetableId: dto.examTimetableId,
        studentId: dto.studentId,
        gradedByTeacherId: dto.gradedByTeacherId,
        score: dto.score,
        grade,
      },
    })
  }

  listMarks(studentId?: string, examTimetableId?: string) {
    return this.prisma.examMark.findMany({
      where: {
        ...(studentId ? { studentId } : {}),
        ...(examTimetableId ? { examTimetableId } : {}),
      },
      include: {
        examTimetable: { include: { level: true, subject: true } },
        student: { include: { user: { select: { name: true } } } },
        gradedBy: { include: { user: { select: { name: true } } } },
      },
      orderBy: { gradedDate: "desc" },
    })
  }
}

@ApiTags("exams")
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller("exams")
export class ExamsController {
  constructor(private readonly exams: ExamsService) {}

  @Roles(UserRole.ACADEMIC)
  @Post("timetables")
  createTimetable(@Body() dto: CreateExamTimetableDto) {
    return this.exams.createTimetable(dto)
  }

  @Roles(UserRole.ACADEMIC, UserRole.STUDENT_SERVICE, UserRole.TEACHER, UserRole.STUDENT, UserRole.PARENT)
  @Get("timetables")
  listTimetables(@Query("levelId") levelId?: string, @Query("batchId") batchId?: string) {
    return this.exams.listTimetables(levelId, batchId)
  }

  @Roles(UserRole.TEACHER)
  @Post("marks")
  enterMark(@Body() dto: EnterExamMarkDto) {
    return this.exams.enterMark(dto)
  }

  @Roles(UserRole.ACADEMIC, UserRole.STUDENT_SERVICE, UserRole.TEACHER, UserRole.STUDENT, UserRole.PARENT)
  @Get("marks")
  listMarks(@Query("studentId") studentId?: string, @Query("examTimetableId") examTimetableId?: string) {
    return this.exams.listMarks(studentId, examTimetableId)
  }
}

@Module({
  controllers: [ExamsController],
  providers: [ExamsService],
  exports: [ExamsService],
})
export class ExamsModule {}
