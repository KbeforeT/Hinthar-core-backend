import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StudentAttendanceStatus, TeacherAttendanceStatus, UserRole } from "@prisma/client"
import { IsEnum, IsNotEmpty, IsNumber, IsString } from "class-validator"
import { AuthUser, JwtAuthGuard } from "../common/jwt-auth.guard"
import { Roles } from "../common/roles.decorator"
import { RolesGuard } from "../common/roles.guard"
import { PrismaService } from "../prisma/prisma.service"

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number)
  return (h || 0) * 60 + (m || 0)
}

function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return toMinutes(aStart) < toMinutes(bEnd) && toMinutes(bStart) < toMinutes(aEnd)
}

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

  // v1 Rule: prevent double-booking of room/teacher EXCEPT intentional combined-class sessions
  // (same teacherId + dayOfWeek + startTime + endTime + subjectId across different batches/classes like K2B + K4)
  async createSchedule(dto: CreateScheduleDto, actorId: string) {
    if (toMinutes(dto.startTime) >= toMinutes(dto.endTime)) {
      throw new BadRequestException("startTime must be before endTime")
    }

    const day = dto.dayOfWeek.trim().toUpperCase()
    const existingOnDay = await this.prisma.schedule.findMany({
      where: { dayOfWeek: day },
      include: { batch: true, classRoom: true, subject: true },
    })

    for (const slot of existingOnDay) {
      if (!overlaps(dto.startTime, dto.endTime, slot.startTime, slot.endTime)) continue

      // Same batch overlapping time is always a conflict
      if (slot.batchId === dto.batchId) {
        throw new ConflictException(
          `Batch ${slot.batch.batchCode} already has ${slot.subject.subjectName} from ${slot.startTime}-${slot.endTime}`,
        )
      }

      // Check intentional combined-class rule
      const isCombinedClass =
        slot.teacherId === dto.teacherId &&
        slot.subjectId === dto.subjectId &&
        slot.startTime === dto.startTime &&
        slot.endTime === dto.endTime

      if (slot.teacherId === dto.teacherId && !isCombinedClass) {
        throw new ConflictException(
          `Teacher conflict with ${slot.subject.subjectName} (${slot.batch.batchCode}) ${slot.startTime}-${slot.endTime}`,
        )
      }

      if (slot.classId === dto.classId && !isCombinedClass) {
        throw new ConflictException(
          `ClassRoom ${slot.classRoom.classCode} is booked for ${slot.subject.subjectName} (${slot.batch.batchCode}) ${slot.startTime}-${slot.endTime}`,
        )
      }
    }

    const created = await this.prisma.schedule.create({
      data: { ...dto, dayOfWeek: day },
    })
    await this.prisma.actionLog
      .create({
        data: { userId: actorId, action: "CREATE_SCHEDULE", targetEntity: "SCHEDULE", targetId: created.id },
      })
      .catch(() => {})
    return created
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

  async deleteSchedule(id: string) {
    try {
      return await this.prisma.schedule.delete({ where: { id } })
    } catch (err) {
      const code = (err as { code?: string })?.code
      if (code === "P2003") throw new ConflictException("Cannot delete schedule because attendance records reference it")
      if (code === "P2025") throw new NotFoundException("Schedule not found")
      throw err
    }
  }

  // v1 Workflow: group combined-class schedules taught simultaneously by the same teacher
  async listCombinedSchedules() {
    const all = await this.listSchedules()
    const groups = new Map<string, typeof all>()
    for (const s of all) {
      const key = `${s.teacherId}|${s.dayOfWeek}|${s.startTime}|${s.endTime}|${s.subjectId}`
      const arr = groups.get(key) ?? []
      arr.push(s)
      groups.set(key, arr)
    }
    return [...groups.values()]
      .filter((g) => g.length > 1)
      .map((schedules) => ({
        teacher: schedules[0].teacher.user.name,
        subject: schedules[0].subject.subjectName,
        dayOfWeek: schedules[0].dayOfWeek,
        startTime: schedules[0].startTime,
        endTime: schedules[0].endTime,
        batches: schedules.map((x) => x.batch.batchCode),
        scheduleIds: schedules.map((x) => x.id),
      }))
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

  async listStudentAttendance(
    user: AuthUser,
    params: { studentId?: string; scheduleId?: string; date?: string; from?: string; to?: string },
  ) {
    let studentFilter: string | { in: string[] } | undefined = params.studentId

    if (user.role === UserRole.STUDENT) {
      const student = await this.prisma.student.findUnique({ where: { userId: user.id } })
      if (!student) return []
      if (params.studentId && params.studentId !== student.id) {
        throw new ForbiddenException("Students can only view their own attendance")
      }
      studentFilter = student.id
    } else if (user.role === UserRole.PARENT) {
      const parent = await this.prisma.parent.findUnique({
        where: { userId: user.id },
        include: { students: { select: { id: true } } },
      })
      const childIds = parent?.students.map((s) => s.id) ?? []
      if (childIds.length === 0) return []
      if (params.studentId) {
        if (!childIds.includes(params.studentId)) {
          throw new ForbiddenException("Parents can only view their own child's attendance")
        }
        studentFilter = params.studentId
      } else {
        studentFilter = { in: childIds }
      }
    }

    const dateFilter = params.date
      ? params.date
      : params.from || params.to
        ? { ...(params.from ? { gte: params.from } : {}), ...(params.to ? { lte: params.to } : {}) }
        : undefined

    return this.prisma.studentAttendance.findMany({
      where: {
        ...(studentFilter ? { studentId: studentFilter } : {}),
        ...(params.scheduleId ? { scheduleId: params.scheduleId } : {}),
        ...(dateFilter ? { attendanceDate: dateFilter } : {}),
      },
      include: {
        student: { include: { user: { select: { name: true } } } },
        schedule: {
          include: {
            batch: { include: { level: true } },
            subject: true,
            classRoom: true,
          },
        },
      },
      orderBy: [{ attendanceDate: "desc" }],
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

  async listTeacherAttendance(
    user: AuthUser,
    params: { teacherId?: string; scheduleId?: string; date?: string; from?: string; to?: string },
  ) {
    let teacherFilter = params.teacherId

    if (user.role === UserRole.TEACHER) {
      const teacher = await this.prisma.teacher.findUnique({ where: { userId: user.id } })
      if (!teacher) throw new ForbiddenException("Teacher profile not found")
      if (params.teacherId && params.teacherId !== teacher.id) {
        throw new ForbiddenException("Teachers can only view their own attendance")
      }
      teacherFilter = teacher.id
    }

    const dateFilter = params.date
      ? params.date
      : params.from || params.to
        ? { ...(params.from ? { gte: params.from } : {}), ...(params.to ? { lte: params.to } : {}) }
        : undefined

    return this.prisma.teacherAttendance.findMany({
      where: {
        ...(teacherFilter ? { teacherId: teacherFilter } : {}),
        ...(params.scheduleId ? { scheduleId: params.scheduleId } : {}),
        ...(dateFilter ? { sessionDate: dateFilter } : {}),
      },
      include: {
        teacher: { include: { user: { select: { name: true } } } },
        schedule: {
          include: {
            batch: { include: { level: true } },
            subject: true,
            classRoom: true,
          },
        },
      },
      orderBy: [{ sessionDate: "desc" }],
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
  createSchedule(@Body() dto: CreateScheduleDto, @Req() req: { user: AuthUser }) {
    return this.scheduling.createSchedule(dto, req.user.id)
  }

  @Roles(UserRole.ACADEMIC, UserRole.STUDENT_SERVICE, UserRole.TEACHER, UserRole.STUDENT, UserRole.PARENT)
  @Get("schedules")
  listSchedules(@Query("batchId") batchId?: string, @Query("teacherId") teacherId?: string) {
    return this.scheduling.listSchedules(batchId, teacherId)
  }

  @Roles(UserRole.ACADEMIC)
  @Delete("schedules/:id")
  deleteSchedule(@Param("id") id: string) {
    return this.scheduling.deleteSchedule(id)
  }

  @Roles(UserRole.ACADEMIC, UserRole.STUDENT_SERVICE, UserRole.FINANCE)
  @Get("combined")
  listCombined() {
    return this.scheduling.listCombinedSchedules()
  }

  @Roles(UserRole.STUDENT_SERVICE)
  @Post("attendance/student")
  markStudentAttendance(@Body() dto: MarkStudentAttendanceDto, @Req() req: { user: AuthUser }) {
    return this.scheduling.markStudentAttendance(dto, req.user.id)
  }

  @Roles(UserRole.STUDENT_SERVICE, UserRole.ACADEMIC, UserRole.TEACHER, UserRole.STUDENT, UserRole.PARENT)
  @Get("attendance/student")
  listStudentAttendance(
    @Req() req: { user: AuthUser },
    @Query("studentId") studentId?: string,
    @Query("scheduleId") scheduleId?: string,
    @Query("date") date?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return this.scheduling.listStudentAttendance(req.user, { studentId, scheduleId, date, from, to })
  }

  @Roles(UserRole.STUDENT_SERVICE)
  @Post("attendance/teacher")
  markTeacherAttendance(@Body() dto: MarkTeacherAttendanceDto, @Req() req: { user: AuthUser }) {
    return this.scheduling.markTeacherAttendance(dto, req.user.id)
  }

  @Roles(UserRole.STUDENT_SERVICE, UserRole.ACADEMIC, UserRole.FINANCE, UserRole.TEACHER)
  @Get("attendance/teacher")
  listTeacherAttendance(
    @Req() req: { user: AuthUser },
    @Query("teacherId") teacherId?: string,
    @Query("scheduleId") scheduleId?: string,
    @Query("date") date?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return this.scheduling.listTeacherAttendance(req.user, { teacherId, scheduleId, date, from, to })
  }
}

@Module({
  controllers: [SchedulingController],
  providers: [SchedulingService],
  exports: [SchedulingService],
})
export class SchedulingModule {}
