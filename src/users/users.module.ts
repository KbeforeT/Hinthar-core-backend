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
import { UserRole } from "@prisma/client"
import bcrypt from "bcryptjs"
import { IsEmail, IsEnum, IsNotEmpty, IsOptional, IsString, MinLength } from "class-validator"
import { AuthUser, JwtAuthGuard } from "../common/jwt-auth.guard"
import { Roles } from "../common/roles.decorator"
import { RolesGuard } from "../common/roles.guard"
import { PrismaService } from "../prisma/prisma.service"

export class ResetStaffPasswordDto {
  @IsString()
  @MinLength(8)
  newPassword!: string
}

export class CreateStaffUserDto {
  @IsEnum(UserRole)
  role!: UserRole

  @IsString()
  @IsNotEmpty()
  name!: string

  @IsString()
  @IsNotEmpty()
  username!: string

  @IsEmail()
  email!: string

  @IsString()
  @IsNotEmpty()
  password!: string

  @IsOptional()
  @IsString()
  phoneNumber?: string
}

export class CreateCampusDto {
  @IsString()
  @IsNotEmpty()
  campusName!: string

  @IsOptional()
  @IsString()
  address?: string
}

export class CreateParentDto {
  @IsString()
  @IsNotEmpty()
  name!: string

  @IsString()
  @IsNotEmpty()
  username!: string

  @IsEmail()
  email!: string

  @IsString()
  @IsNotEmpty()
  password!: string

  @IsOptional()
  @IsString()
  phoneNumber?: string
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async logAction(userId: string, action: string, targetEntity: string, targetId?: string) {
    await this.prisma.actionLog.create({
      data: { userId, action, targetEntity, targetId: targetId ?? null },
    })
  }

  async createStaff(dto: CreateStaffUserDto, actorId: string) {
    const email = dto.email.trim().toLowerCase()
    const dup = await this.prisma.user.findFirst({
      where: { OR: [{ email }, { username: dto.username.trim() }] },
    })
    if (dup) throw new ConflictException("Email or username already exists")

    const passwordHash = await bcrypt.hash(dto.password, 10)
    const user = await this.prisma.user.create({
      data: {
        role: dto.role,
        name: dto.name.trim(),
        username: dto.username.trim(),
        email,
        passwordHash,
        phoneNumber: dto.phoneNumber?.trim() || null,
      },
      select: { id: true, role: true, name: true, username: true, email: true, phoneNumber: true },
    })
    await this.logAction(actorId, "CREATE_USER", "USER", user.id)
    return user
  }

  listUsers(role?: UserRole) {
    return this.prisma.user.findMany({
      where: role ? { role } : undefined,
      select: {
        id: true,
        role: true,
        name: true,
        username: true,
        email: true,
        phoneNumber: true,
        isActive: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    })
  }

  listActionLogs() {
    return this.prisma.actionLog.findMany({
      include: { user: { select: { id: true, name: true, email: true, role: true } } },
      orderBy: { createdAt: "desc" },
      take: 200,
    })
  }

  listCampuses() {
    return this.prisma.campus.findMany({ orderBy: { campusName: "asc" } })
  }

  async createCampus(dto: CreateCampusDto, actorId: string) {
    const campus = await this.prisma.campus.create({
      data: { campusName: dto.campusName.trim(), address: dto.address?.trim() || null },
    })
    await this.logAction(actorId, "CREATE_CAMPUS", "CAMPUS", campus.id)
    return campus
  }

  async updateCampus(id: string, dto: Partial<CreateCampusDto>, actorId: string) {
    const updated = await this.prisma.campus.update({
      where: { id },
      data: {
        ...(dto.campusName ? { campusName: dto.campusName.trim() } : {}),
        ...(dto.address !== undefined ? { address: dto.address.trim() || null } : {}),
      },
    })
    await this.logAction(actorId, "UPDATE_CAMPUS", "CAMPUS", id)
    return updated
  }

  async deleteCampus(id: string, actorId: string) {
    try {
      const deleted = await this.prisma.campus.delete({ where: { id } })
      await this.logAction(actorId, "DELETE_CAMPUS", "CAMPUS", id)
      return deleted
    } catch (err) {
      const code = (err as { code?: string })?.code
      if (code === "P2003" || code === "P2014") throw new ConflictException("Cannot delete campus because it is in use")
      if (code === "P2025") throw new NotFoundException("Campus not found")
      throw err
    }
  }

  async updateStudent(
    id: string,
    dto: { name?: string; phoneNumber?: string; address?: string; parentId?: string | null },
    actorId: string,
  ) {
    const existing = await this.prisma.student.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException("Student not found")
    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.name || dto.phoneNumber !== undefined) {
        await tx.user.update({
          where: { id: existing.userId },
          data: {
            ...(dto.name ? { name: dto.name.trim() } : {}),
            ...(dto.phoneNumber !== undefined ? { phoneNumber: dto.phoneNumber.trim() || null } : {}),
          },
        })
      }
      return tx.student.update({
        where: { id },
        data: {
          ...(dto.address !== undefined ? { address: dto.address.trim() || null } : {}),
          ...(dto.parentId !== undefined ? { parentId: dto.parentId || null } : {}),
        },
        include: { user: { select: { id: true, name: true, email: true, phoneNumber: true } } },
      })
    })
    await this.logAction(actorId, "UPDATE_STUDENT", "STUDENT", id)
    return updated
  }

  async deleteParent(id: string, actorId: string) {
    try {
      const existing = await this.prisma.parent.findUnique({ where: { id } })
      if (!existing) throw new NotFoundException("Parent not found")
      const deleted = await this.prisma.$transaction(async (tx) => {
        await tx.student.updateMany({ where: { parentId: id }, data: { parentId: null } })
        const removed = await tx.parent.delete({ where: { id } })
        await tx.user.delete({ where: { id: existing.userId } })
        return removed
      })
      await this.logAction(actorId, "DELETE_PARENT", "PARENT", id)
      return deleted
    } catch (err) {
      const code = (err as { code?: string })?.code
      if (code === "P2003" || code === "P2014") throw new ConflictException("Cannot delete parent because it is referenced by other records")
      if (code === "P2025") throw new NotFoundException("Parent not found")
      throw err
    }
  }

  async deleteStudent(id: string, actorId: string) {
    try {
      const existing = await this.prisma.student.findUnique({ where: { id } })
      if (!existing) throw new NotFoundException("Student not found")
      const deleted = await this.prisma.$transaction(async (tx) => {
        await tx.examMark.deleteMany({ where: { studentId: id } })
        await tx.studentAttendance.deleteMany({ where: { studentId: id } })
        await tx.checkIn.deleteMany({ where: { studentId: id } })
        await tx.payment.deleteMany({ where: { studentId: id } })
        await tx.enrollment.deleteMany({ where: { studentId: id } })
        await tx.application.updateMany({ where: { studentId: id }, data: { studentId: null } })
        const removed = await tx.student.delete({ where: { id } })
        await tx.user.delete({ where: { id: existing.userId } })
        return removed
      })
      await this.logAction(actorId, "DELETE_STUDENT", "STUDENT", id)
      return deleted
    } catch (err) {
      const code = (err as { code?: string })?.code
      if (code === "P2003" || code === "P2014") throw new ConflictException("Cannot delete student because it is referenced by other records")
      if (code === "P2025") throw new NotFoundException("Student not found")
      throw err
    }
  }

  async deleteStaffUser(id: string, actorId: string) {
    if (id === actorId) {
      throw new BadRequestException("You cannot delete your own account")
    }
    try {
      const existing = await this.prisma.user.findUnique({ where: { id } })
      if (!existing) throw new NotFoundException("Staff user not found")
      const deleted = await this.prisma.user.delete({ where: { id } })
      await this.logAction(actorId, "DELETE_STAFF", "USER", id)
      return { id: deleted.id, email: deleted.email }
    } catch (err) {
      const code = (err as { code?: string })?.code
      if (code === "P2003" || code === "P2014") {
        throw new ConflictException("Cannot delete staff user because they have linked audit logs or reviews")
      }
      if (code === "P2025") throw new NotFoundException("Staff user not found")
      throw err
    }
  }

  async createParent(dto: CreateParentDto, actorId: string) {
    const email = dto.email.trim().toLowerCase()
    const passwordHash = await bcrypt.hash(dto.password, 10)
    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          role: UserRole.PARENT,
          name: dto.name.trim(),
          username: dto.username.trim(),
          email,
          passwordHash,
          phoneNumber: dto.phoneNumber?.trim() || null,
        },
      })
      const parent = await tx.parent.create({
        data: { userId: user.id },
        include: {
          user: { select: { id: true, name: true, email: true, phoneNumber: true } },
        },
      })
      return parent
    })
    await this.logAction(actorId, "CREATE_PARENT", "PARENT", result.id)
    return result
  }

  async linkParentToStudent(parentId: string, studentId: string, actorId: string) {
    const [parent, student] = await Promise.all([
      this.prisma.parent.findUnique({ where: { id: parentId } }),
      this.prisma.student.findUnique({ where: { id: studentId } }),
    ])
    if (!parent) throw new NotFoundException("Parent not found")
    if (!student) throw new NotFoundException("Student not found")

    const updated = await this.prisma.student.update({
      where: { id: studentId },
      data: { parentId },
      include: {
        user: { select: { name: true, email: true } },
        parent: { include: { user: { select: { name: true, phoneNumber: true } } } },
      },
    })
    await this.logAction(actorId, "LINK_PARENT_STUDENT", "STUDENT", studentId)
    return updated
  }

  listParents() {
    return this.prisma.parent.findMany({
      include: {
        user: { select: { id: true, name: true, email: true, phoneNumber: true } },
        students: {
          include: { user: { select: { id: true, name: true, email: true } } },
        },
      },
      orderBy: { id: "desc" },
    })
  }

  listStudents() {
    return this.prisma.student.findMany({
      include: {
        user: { select: { id: true, name: true, email: true, phoneNumber: true } },
        parent: { include: { user: { select: { id: true, name: true, phoneNumber: true } } } },
        enrollments: {
          include: { batch: true, level: true, major: true },
          orderBy: { enrolledAt: "desc" },
        },
      },
      orderBy: { studentCode: "asc" },
    })
  }

  async listTeacherStudents(user: AuthUser, subjectId?: string, levelId?: string) {
    let teacherId: string | undefined
    if (user.role === UserRole.TEACHER) {
      const teacher = await this.prisma.teacher.findUnique({ where: { userId: user.id } })
      if (!teacher) return { subjects: [], levels: [], students: [] }
      teacherId = teacher.id
    }

    const schedules = await this.prisma.schedule.findMany({
      where: teacherId ? { teacherId } : undefined,
      include: {
        subject: true,
        batch: { include: { level: true } },
      },
    })

    const subjectMap = new Map<string, { id: string; subjectCode: string; subjectName: string }>()
    for (const s of schedules) {
      subjectMap.set(s.subject.id, {
        id: s.subject.id,
        subjectCode: s.subject.subjectCode,
        subjectName: s.subject.subjectName,
      })
    }

    const bySubject = subjectId ? schedules.filter((s) => s.subjectId === subjectId) : schedules
    const levelMap = new Map<string, { id: string; levelCode: string; levelName: string }>()
    for (const s of bySubject) {
      levelMap.set(s.batch.level.id, {
        id: s.batch.level.id,
        levelCode: s.batch.level.levelCode,
        levelName: s.batch.level.levelName,
      })
    }

    const filteredSchedules = levelId
      ? bySubject.filter((s) => s.batch.levelId === levelId)
      : bySubject
    const batchIds = [...new Set(filteredSchedules.map((s) => s.batchId))]

    if (batchIds.length === 0) {
      return {
        subjects: [...subjectMap.values()],
        levels: [...levelMap.values()],
        students: [],
      }
    }

    const students = await this.prisma.student.findMany({
      where: {
        enrollments: {
          some: {
            batchId: { in: batchIds },
            status: "ACTIVE",
          },
        },
      },
      include: {
        user: { select: { id: true, name: true, email: true, phoneNumber: true } },
        enrollments: {
          where: { batchId: { in: batchIds }, status: "ACTIVE" },
          include: { batch: true, level: true, major: true },
        },
      },
      orderBy: { studentCode: "asc" },
    })

    return {
      subjects: [...subjectMap.values()],
      levels: [...levelMap.values()],
      students,
    }
  }

  listNotifications(userId: string) {
    return this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 100,
    })
  }

  async resetStaffPassword(id: string, dto: ResetStaffPasswordDto, actorId: string) {
    const existing = await this.prisma.user.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException("Staff user not found")
    const passwordHash = await bcrypt.hash(dto.newPassword, 10)
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { passwordHash, tokenVersion: { increment: 1 } },
      })
      await tx.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      })
    })
    await this.logAction(actorId, "RESET_STAFF_PASSWORD", "USER", id)
    return { success: true }
  }
}

@ApiTags("users")
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller("users")
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Roles(UserRole.SUPER_ADMIN)
  @Post("staff")
  createStaff(@Body() dto: CreateStaffUserDto, @Req() req: { user: AuthUser }) {
    return this.usersService.createStaff(dto, req.user.id)
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Post("staff/:id/reset-password")
  resetStaffPassword(
    @Param("id") id: string,
    @Body() dto: ResetStaffPasswordDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.usersService.resetStaffPassword(id, dto, req.user.id)
  }

  @Roles(UserRole.SUPER_ADMIN, UserRole.STUDENT_SERVICE, UserRole.ACADEMIC, UserRole.FINANCE)
  @Get()
  listUsers() {
    return this.usersService.listUsers()
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Get("action-logs")
  listActionLogs() {
    return this.usersService.listActionLogs()
  }

  @Roles(UserRole.SUPER_ADMIN, UserRole.STUDENT_SERVICE, UserRole.ACADEMIC, UserRole.FINANCE)
  @Get("campuses")
  listCampuses() {
    return this.usersService.listCampuses()
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Post("campuses")
  createCampus(@Body() dto: CreateCampusDto, @Req() req: { user: AuthUser }) {
    return this.usersService.createCampus(dto, req.user.id)
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Patch("campuses/:id")
  updateCampus(@Param("id") id: string, @Body() dto: Partial<CreateCampusDto>, @Req() req: { user: AuthUser }) {
    return this.usersService.updateCampus(id, dto, req.user.id)
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Delete("campuses/:id")
  deleteCampus(@Param("id") id: string, @Req() req: { user: AuthUser }) {
    return this.usersService.deleteCampus(id, req.user.id)
  }

  @Roles(UserRole.SUPER_ADMIN, UserRole.STUDENT_SERVICE)
  @Patch("students/:id")
  updateStudent(
    @Param("id") id: string,
    @Body() dto: { name?: string; phoneNumber?: string; address?: string; parentId?: string | null },
    @Req() req: { user: AuthUser },
  ) {
    return this.usersService.updateStudent(id, dto, req.user.id)
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Delete("staff/:id")
  deleteStaff(@Param("id") id: string, @Req() req: { user: AuthUser }) {
    return this.usersService.deleteStaffUser(id, req.user.id)
  }

  @Roles(UserRole.SUPER_ADMIN, UserRole.STUDENT_SERVICE)
  @Delete("students/:id")
  deleteStudent(@Param("id") id: string, @Req() req: { user: AuthUser }) {
    return this.usersService.deleteStudent(id, req.user.id)
  }

  @Roles(UserRole.SUPER_ADMIN, UserRole.STUDENT_SERVICE)
  @Delete("parents/:id")
  deleteParent(@Param("id") id: string, @Req() req: { user: AuthUser }) {
    return this.usersService.deleteParent(id, req.user.id)
  }

  @Roles(UserRole.SUPER_ADMIN, UserRole.STUDENT_SERVICE, UserRole.ACADEMIC)
  @Get("parents")
  listParents() {
    return this.usersService.listParents()
  }

  @Roles(UserRole.SUPER_ADMIN, UserRole.STUDENT_SERVICE, UserRole.ACADEMIC, UserRole.FINANCE)
  @Get("students")
  listStudents() {
    return this.usersService.listStudents()
  }

  @Roles(UserRole.TEACHER, UserRole.ACADEMIC, UserRole.SUPER_ADMIN)
  @Get("students/my-classes")
  listTeacherStudents(
    @Req() req: { user: AuthUser },
    @Query("subjectId") subjectId?: string,
    @Query("levelId") levelId?: string,
  ) {
    return this.usersService.listTeacherStudents(req.user, subjectId, levelId)
  }

  @Roles(UserRole.SUPER_ADMIN, UserRole.STUDENT_SERVICE)
  @Post("parents")
  createParent(@Body() dto: CreateParentDto, @Req() req: { user: AuthUser }) {
    return this.usersService.createParent(dto, req.user.id)
  }

  @Roles(UserRole.SUPER_ADMIN, UserRole.STUDENT_SERVICE)
  @Patch("parents/:parentId/students/:studentId")
  linkParentToStudent(
    @Param("parentId") parentId: string,
    @Param("studentId") studentId: string,
    @Req() req: { user: AuthUser },
  ) {
    return this.usersService.linkParentToStudent(parentId, studentId, req.user.id)
  }

  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.STUDENT_SERVICE,
    UserRole.ACADEMIC,
    UserRole.FINANCE,
    UserRole.TEACHER,
    UserRole.STUDENT,
    UserRole.PARENT,
  )
  @Get("notifications/me")
  myNotifications(@Req() req: { user: AuthUser }) {
    return this.usersService.listNotifications(req.user.id)
  }
}

@Module({
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
