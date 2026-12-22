import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { UserRole } from "@prisma/client"
import bcrypt from "bcryptjs"
import { IsDateString, IsEmail, IsNotEmpty, IsOptional, IsString } from "class-validator"
import { JwtAuthGuard } from "../common/jwt-auth.guard"
import { Roles } from "../common/roles.decorator"
import { RolesGuard } from "../common/roles.guard"
import { PrismaService } from "../prisma/prisma.service"

export class CreateLevelDto {
  @IsString() @IsNotEmpty() levelCode!: string
  @IsString() @IsNotEmpty() levelName!: string
}
export class UpdateLevelDto {
  @IsOptional() @IsString() levelCode?: string
  @IsOptional() @IsString() levelName?: string
}

export class CreateMajorDto {
  @IsString() @IsNotEmpty() majorCode!: string
  @IsString() @IsNotEmpty() majorName!: string
}
export class UpdateMajorDto {
  @IsOptional() @IsString() majorCode?: string
  @IsOptional() @IsString() majorName?: string
}

export class CreateBatchDto {
  @IsString() @IsNotEmpty() batchCode!: string
  @IsString() @IsNotEmpty() levelId!: string
  @IsDateString() startDate!: string
  @IsDateString() endDate!: string
}
export class UpdateBatchDto {
  @IsOptional() @IsString() batchCode?: string
  @IsOptional() @IsString() levelId?: string
  @IsOptional() @IsDateString() startDate?: string
  @IsOptional() @IsDateString() endDate?: string
}

export class CreateCalendarDto {
  @IsString() @IsNotEmpty() batchId!: string
  @IsString() @IsNotEmpty() timelineTitle!: string
  @IsDateString() startDate!: string
  @IsDateString() endDate!: string
}
export class UpdateCalendarDto {
  @IsOptional() @IsString() timelineTitle?: string
  @IsOptional() @IsDateString() startDate?: string
  @IsOptional() @IsDateString() endDate?: string
}

export class CreateSubjectDto {
  @IsString() @IsNotEmpty() subjectCode!: string
  @IsString() @IsNotEmpty() subjectName!: string
  @IsString() @IsNotEmpty() levelId!: string
  @IsString() @IsNotEmpty() majorId!: string
}
export class UpdateSubjectDto {
  @IsOptional() @IsString() subjectCode?: string
  @IsOptional() @IsString() subjectName?: string
  @IsOptional() @IsString() levelId?: string
  @IsOptional() @IsString() majorId?: string
}

export class CreateClassRoomDto {
  @IsString() @IsNotEmpty() classCode!: string
  @IsString() @IsNotEmpty() campusId!: string
  @IsString() @IsNotEmpty() levelId!: string
}
export class UpdateClassRoomDto {
  @IsOptional() @IsString() classCode?: string
  @IsOptional() @IsString() campusId?: string
  @IsOptional() @IsString() levelId?: string
}

export class CreateTeacherDto {
  @IsString() @IsNotEmpty() teacherCode!: string
  @IsString() @IsNotEmpty() name!: string
  @IsString() @IsNotEmpty() username!: string
  @IsEmail() email!: string
  @IsString() @IsNotEmpty() password!: string
  @IsOptional() @IsString() phoneNumber?: string
}

@Injectable()
export class ResourcesService {
  constructor(private readonly prisma: PrismaService) {}

  listLevels() { return this.prisma.level.findMany({ orderBy: { levelCode: "asc" } }) }
  createLevel(dto: CreateLevelDto) {
    return this.prisma.level.create({ data: { levelCode: dto.levelCode.trim(), levelName: dto.levelName.trim() } })
  }
  updateLevel(id: string, dto: UpdateLevelDto) {
    return this.prisma.level.update({
      where: { id },
      data: {
        ...(dto.levelCode ? { levelCode: dto.levelCode.trim() } : {}),
        ...(dto.levelName ? { levelName: dto.levelName.trim() } : {}),
      },
    })
  }

  listMajors() { return this.prisma.major.findMany({ orderBy: { majorCode: "asc" } }) }
  createMajor(dto: CreateMajorDto) {
    return this.prisma.major.create({ data: { majorCode: dto.majorCode.trim(), majorName: dto.majorName.trim() } })
  }
  updateMajor(id: string, dto: UpdateMajorDto) {
    return this.prisma.major.update({
      where: { id },
      data: {
        ...(dto.majorCode ? { majorCode: dto.majorCode.trim() } : {}),
        ...(dto.majorName ? { majorName: dto.majorName.trim() } : {}),
      },
    })
  }

  listBatches(levelId?: string) {
    return this.prisma.batch.findMany({
      where: levelId ? { levelId } : undefined,
      include: { level: true },
      orderBy: { startDate: "desc" },
    })
  }
  createBatch(dto: CreateBatchDto) {
    return this.prisma.batch.create({
      data: {
        batchCode: dto.batchCode.trim(),
        levelId: dto.levelId,
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
      },
    })
  }
  updateBatch(id: string, dto: UpdateBatchDto) {
    return this.prisma.batch.update({
      where: { id },
      data: {
        ...(dto.batchCode ? { batchCode: dto.batchCode.trim() } : {}),
        ...(dto.levelId ? { levelId: dto.levelId } : {}),
        ...(dto.startDate ? { startDate: new Date(dto.startDate) } : {}),
        ...(dto.endDate ? { endDate: new Date(dto.endDate) } : {}),
      },
    })
  }

  listCalendars(batchId?: string) {
    return this.prisma.academicCalendar.findMany({
      where: batchId ? { batchId } : undefined,
      include: { batch: { include: { level: true } } },
      orderBy: { startDate: "asc" },
    })
  }
  createCalendar(dto: CreateCalendarDto) {
    return this.prisma.academicCalendar.create({
      data: {
        batchId: dto.batchId,
        timelineTitle: dto.timelineTitle.trim(),
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
      },
    })
  }
  updateCalendar(id: string, dto: UpdateCalendarDto) {
    return this.prisma.academicCalendar.update({
      where: { id },
      data: {
        ...(dto.timelineTitle ? { timelineTitle: dto.timelineTitle.trim() } : {}),
        ...(dto.startDate ? { startDate: new Date(dto.startDate) } : {}),
        ...(dto.endDate ? { endDate: new Date(dto.endDate) } : {}),
      },
    })
  }

  listSubjects(levelId?: string, majorId?: string) {
    return this.prisma.subject.findMany({
      where: { ...(levelId ? { levelId } : {}), ...(majorId ? { majorId } : {}) },
      include: { level: true, major: true },
      orderBy: { subjectCode: "asc" },
    })
  }
  createSubject(dto: CreateSubjectDto) {
    return this.prisma.subject.create({
      data: {
        subjectCode: dto.subjectCode.trim(),
        subjectName: dto.subjectName.trim(),
        levelId: dto.levelId,
        majorId: dto.majorId,
      },
    })
  }
  updateSubject(id: string, dto: UpdateSubjectDto) {
    return this.prisma.subject.update({
      where: { id },
      data: {
        ...(dto.subjectCode ? { subjectCode: dto.subjectCode.trim() } : {}),
        ...(dto.subjectName ? { subjectName: dto.subjectName.trim() } : {}),
        ...(dto.levelId ? { levelId: dto.levelId } : {}),
        ...(dto.majorId ? { majorId: dto.majorId } : {}),
      },
    })
  }

  listClassRooms(campusId?: string, levelId?: string) {
    return this.prisma.classRoom.findMany({
      where: { ...(campusId ? { campusId } : {}), ...(levelId ? { levelId } : {}) },
      include: { campus: true, level: true },
      orderBy: { classCode: "asc" },
    })
  }
  createClassRoom(dto: CreateClassRoomDto) {
    return this.prisma.classRoom.create({
      data: { classCode: dto.classCode.trim(), campusId: dto.campusId, levelId: dto.levelId },
    })
  }
  updateClassRoom(id: string, dto: UpdateClassRoomDto) {
    return this.prisma.classRoom.update({
      where: { id },
      data: {
        ...(dto.classCode ? { classCode: dto.classCode.trim() } : {}),
        ...(dto.campusId ? { campusId: dto.campusId } : {}),
        ...(dto.levelId ? { levelId: dto.levelId } : {}),
      },
    })
  }

  listTeachers() {
    return this.prisma.teacher.findMany({
      include: {
        user: { select: { id: true, name: true, email: true, phoneNumber: true, isActive: true } },
        levelRates: { include: { level: true } },
      },
      orderBy: { teacherCode: "asc" },
    })
  }
  async createTeacher(dto: CreateTeacherDto) {
    const passwordHash = await bcrypt.hash(dto.password, 10)
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          role: UserRole.TEACHER,
          name: dto.name.trim(),
          username: dto.username.trim(),
          email: dto.email.trim().toLowerCase(),
          passwordHash,
          phoneNumber: dto.phoneNumber?.trim() || null,
        },
      })
      return tx.teacher.create({
        data: { userId: user.id, teacherCode: dto.teacherCode.trim() },
        include: { user: { select: { id: true, name: true, email: true, phoneNumber: true } } },
      })
    })
  }
}

@ApiTags("resources")
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller("resources")
export class ResourcesController {
  constructor(private readonly resources: ResourcesService) {}

  @Roles(UserRole.ACADEMIC, UserRole.STUDENT_SERVICE, UserRole.FINANCE, UserRole.TEACHER, UserRole.STUDENT, UserRole.PARENT)
  @Get("levels") listLevels() { return this.resources.listLevels() }
  @Roles(UserRole.ACADEMIC)
  @Post("levels") createLevel(@Body() dto: CreateLevelDto) { return this.resources.createLevel(dto) }
  @Roles(UserRole.ACADEMIC)
  @Patch("levels/:id") updateLevel(@Param("id") id: string, @Body() dto: UpdateLevelDto) { return this.resources.updateLevel(id, dto) }

  @Roles(UserRole.ACADEMIC, UserRole.STUDENT_SERVICE, UserRole.TEACHER, UserRole.STUDENT)
  @Get("majors") listMajors() { return this.resources.listMajors() }
  @Roles(UserRole.ACADEMIC)
  @Post("majors") createMajor(@Body() dto: CreateMajorDto) { return this.resources.createMajor(dto) }
  @Roles(UserRole.ACADEMIC)
  @Patch("majors/:id") updateMajor(@Param("id") id: string, @Body() dto: UpdateMajorDto) { return this.resources.updateMajor(id, dto) }

  @Roles(UserRole.ACADEMIC, UserRole.STUDENT_SERVICE, UserRole.FINANCE, UserRole.TEACHER, UserRole.STUDENT)
  @Get("batches") listBatches(@Query("levelId") levelId?: string) { return this.resources.listBatches(levelId) }
  @Roles(UserRole.ACADEMIC)
  @Post("batches") createBatch(@Body() dto: CreateBatchDto) { return this.resources.createBatch(dto) }
  @Roles(UserRole.ACADEMIC)
  @Patch("batches/:id") updateBatch(@Param("id") id: string, @Body() dto: UpdateBatchDto) { return this.resources.updateBatch(id, dto) }

  @Roles(UserRole.ACADEMIC, UserRole.STUDENT_SERVICE, UserRole.TEACHER, UserRole.STUDENT, UserRole.PARENT)
  @Get("calendars") listCalendars(@Query("batchId") batchId?: string) { return this.resources.listCalendars(batchId) }
  @Roles(UserRole.ACADEMIC)
  @Post("calendars") createCalendar(@Body() dto: CreateCalendarDto) { return this.resources.createCalendar(dto) }
  @Roles(UserRole.ACADEMIC)
  @Patch("calendars/:id") updateCalendar(@Param("id") id: string, @Body() dto: UpdateCalendarDto) { return this.resources.updateCalendar(id, dto) }

  @Roles(UserRole.ACADEMIC, UserRole.STUDENT_SERVICE, UserRole.TEACHER, UserRole.STUDENT)
  @Get("subjects") listSubjects(@Query("levelId") levelId?: string, @Query("majorId") majorId?: string) {
    return this.resources.listSubjects(levelId, majorId)
  }
  @Roles(UserRole.ACADEMIC)
  @Post("subjects") createSubject(@Body() dto: CreateSubjectDto) { return this.resources.createSubject(dto) }
  @Roles(UserRole.ACADEMIC)
  @Patch("subjects/:id") updateSubject(@Param("id") id: string, @Body() dto: UpdateSubjectDto) { return this.resources.updateSubject(id, dto) }

  @Roles(UserRole.ACADEMIC, UserRole.STUDENT_SERVICE, UserRole.TEACHER)
  @Get("classrooms") listClassRooms(@Query("campusId") campusId?: string, @Query("levelId") levelId?: string) {
    return this.resources.listClassRooms(campusId, levelId)
  }
  @Roles(UserRole.ACADEMIC)
  @Post("classrooms") createClassRoom(@Body() dto: CreateClassRoomDto) { return this.resources.createClassRoom(dto) }
  @Roles(UserRole.ACADEMIC)
  @Patch("classrooms/:id") updateClassRoom(@Param("id") id: string, @Body() dto: UpdateClassRoomDto) { return this.resources.updateClassRoom(id, dto) }

  @Roles(UserRole.ACADEMIC, UserRole.STUDENT_SERVICE, UserRole.FINANCE)
  @Get("teachers") listTeachers() { return this.resources.listTeachers() }
  @Roles(UserRole.ACADEMIC)
  @Post("teachers") createTeacher(@Body() dto: CreateTeacherDto) { return this.resources.createTeacher(dto) }
}

@Module({
  controllers: [ResourcesController],
  providers: [ResourcesService],
  exports: [ResourcesService],
})
export class ResourcesModule {}
