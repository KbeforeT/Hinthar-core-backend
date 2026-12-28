import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { UserRole } from "@prisma/client"
import { IsNotEmpty, IsNumber, IsOptional, IsString } from "class-validator"
import { AuthUser, JwtAuthGuard } from "../common/jwt-auth.guard"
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
  @IsOptional() @IsString() gradedByTeacherId?: string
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
  async enterMark(user: AuthUser, dto: EnterExamMarkDto) {
    let teacherId = dto.gradedByTeacherId?.trim()

    if (user.role === UserRole.TEACHER) {
      const teacher = await this.prisma.teacher.findUnique({ where: { userId: user.id } })
      if (!teacher) throw new ForbiddenException("Teacher profile not found")
      if (teacherId && teacherId !== teacher.id) {
        throw new ForbiddenException("Teachers can only enter marks as themselves")
      }
      teacherId = teacher.id

      const timetable = await this.prisma.examTimetable.findUnique({
        where: { id: dto.examTimetableId },
      })
      if (!timetable) throw new NotFoundException("Exam timetable not found")

      const teachesSubject = await this.prisma.schedule.findFirst({
        where: { teacherId: teacher.id, subjectId: timetable.subjectId },
      })
      if (!teachesSubject) {
        throw new ForbiddenException("Teachers can only enter marks for subjects they teach")
      }
    } else if (!teacherId) {
      throw new BadRequestException("gradedByTeacherId is required")
    }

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
        gradedByTeacherId: teacherId,
        gradedDate: new Date(),
      },
      create: {
        examTimetableId: dto.examTimetableId,
        studentId: dto.studentId,
        gradedByTeacherId: teacherId,
        score: dto.score,
        grade,
      },
    })
  }

  async listMarks(user: AuthUser, studentId?: string, examTimetableId?: string) {
    let studentFilter: string | { in: string[] } | undefined = studentId

    if (user.role === UserRole.STUDENT) {
      const student = await this.prisma.student.findUnique({ where: { userId: user.id } })
      if (!student) return []
      if (studentId && studentId !== student.id) {
        throw new ForbiddenException("Students can only view their own exam marks")
      }
      studentFilter = student.id
    } else if (user.role === UserRole.PARENT) {
      const parent = await this.prisma.parent.findUnique({
        where: { userId: user.id },
        include: { students: { select: { id: true } } },
      })
      const childIds = parent?.students.map((s) => s.id) ?? []
      if (childIds.length === 0) return []
      if (studentId) {
        if (!childIds.includes(studentId)) {
          throw new ForbiddenException("Parents can only view their own child's exam marks")
        }
        studentFilter = studentId
      } else {
        studentFilter = { in: childIds }
      }
    }

    return this.prisma.examMark.findMany({
      where: {
        ...(studentFilter ? { studentId: studentFilter } : {}),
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

  @Roles(UserRole.TEACHER, UserRole.ACADEMIC)
  @Post("marks")
  enterMark(@Req() req: { user: AuthUser }, @Body() dto: EnterExamMarkDto) {
    return this.exams.enterMark(req.user, dto)
  }

  @Roles(UserRole.ACADEMIC, UserRole.STUDENT_SERVICE, UserRole.TEACHER, UserRole.STUDENT, UserRole.PARENT)
  @Get("marks")
  listMarks(
    @Req() req: { user: AuthUser },
    @Query("studentId") studentId?: string,
    @Query("examTimetableId") examTimetableId?: string,
  ) {
    return this.exams.listMarks(req.user, studentId, examTimetableId)
  }
}

@Module({
  controllers: [ExamsController],
  providers: [ExamsService],
  exports: [ExamsService],
})
export class ExamsModule {}
