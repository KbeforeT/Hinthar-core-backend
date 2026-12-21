import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StudentAttendanceStatus, TeacherAttendanceStatus, UserRole } from "@prisma/client"
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString } from "class-validator"
import { AuthUser, JwtAuthGuard } from "../common/jwt-auth.guard"
import { Roles } from "../common/roles.decorator"
import { RolesGuard } from "../common/roles.guard"
import { PrismaService } from "../prisma/prisma.service"

export class CreateScheduleDto {
  @IsString() @IsNotEmpty() batchId!: string
  @IsString() @IsNotEmpty() classId!: string
  @IsString() @IsNotEmpty() subjectId!: string
  @IsString() @IsNotEmpty() teacherId!: string
  @IsString() @IsNotEmpty() dayOfWeek!: string
  @IsString() @IsNotEmpty() startTime!: string
  @IsString() @IsNotEmpty() endTime!: string
}

export class MarkStudentAttendanceDto {
  @IsString() @IsNotEmpty() studentId!: string
  @IsString() @IsNotEmpty() scheduleId!: string
  @IsString() @IsNotEmpty() attendanceDate!: string
  @IsEnum(StudentAttendanceStatus) status!: StudentAttendanceStatus
}

export class MarkTeacherAttendanceDto {
  @IsString() @IsNotEmpty() teacherId!: string
  @IsString() @IsNotEmpty() scheduleId!: string
  @IsString() @IsNotEmpty() sessionDate!: string
  @IsNumber() teachingHours!: number
  @IsEnum(TeacherAttendanceStatus) status!: TeacherAttendanceStatus
}

@Injectable()
export class SchedulingService {
  constructor(private readonly prisma: PrismaService) {}

  createSchedule(dto: CreateScheduleDto) {
    return this.prisma.schedule.create({ data: dto })
  }

  listSchedules(batchId?: string, teacherId?: string) {
    return this.prisma.schedule.findMany({
      where: {
        ...(batchId ? { batchId } : {}),
        ...(teacherId ? { teacherId } : {}),
      },
      include: {
        batch: { include: { level: true } },
        classRoom: { include: { campus: true } },
        subject: true,
        teacher: { include: { user: { select: { name: true } } } },
      },
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    })
  }

  markStudentAttendance(dto: MarkStudentAttendanceDto, markerId: string) {
    return this.prisma.studentAttendance.upsert({
      where: {
        studentId_scheduleId_attendanceDate: {
          studentId: dto.studentId,
          scheduleId: dto.scheduleId,
          attendanceDate: dto.attendanceDate,
        },
      },
      update: { status: dto.status, markedByUserId: markerId },
      create: { ...dto, markedByUserId: markerId },
    })
  }

  markTeacherAttendance(dto: MarkTeacherAttendanceDto, markerId: string) {
    return this.prisma.teacherAttendance.upsert({
      where: {
        teacherId_scheduleId_sessionDate: {
          teacherId: dto.teacherId,
          scheduleId: dto.scheduleId,
          sessionDate: dto.sessionDate,
        },
      },
      update: {
        teachingHours: dto.teachingHours,
        status: dto.status,
        markedByUserId: markerId,
      },
      create: { ...dto, markedByUserId: markerId },
    })
  }
}

@ApiTags("scheduling")
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller("scheduling")
export class SchedulingController {
  constructor(private readonly scheduling: SchedulingService) {}

  @Roles(UserRole.ACADEMIC)
  @Post("schedules")
  createSchedule(@Body() dto: CreateScheduleDto) {
    return this.scheduling.createSchedule(dto)
  }

  @Roles(UserRole.ACADEMIC, UserRole.STUDENT_SERVICE, UserRole.TEACHER, UserRole.STUDENT, UserRole.PARENT)
  @Get("schedules")
  listSchedules(@Query("batchId") batchId?: string, @Query("teacherId") teacherId?: string) {
    return this.scheduling.listSchedules(batchId, teacherId)
  }

  @Roles(UserRole.STUDENT_SERVICE)
  @Post("attendance/student")
  markStudentAttendance(@Body() dto: MarkStudentAttendanceDto, @Req() req: { user: AuthUser }) {
    return this.scheduling.markStudentAttendance(dto, req.user.id)
  }

  @Roles(UserRole.STUDENT_SERVICE)
  @Post("attendance/teacher")
  markTeacherAttendance(@Body() dto: MarkTeacherAttendanceDto, @Req() req: { user: AuthUser }) {
    return this.scheduling.markTeacherAttendance(dto, req.user.id)
  }
}

@Module({
  controllers: [SchedulingController],
  providers: [SchedulingService],
  exports: [SchedulingService],
})
export class SchedulingModule {}
