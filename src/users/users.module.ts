import {
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { UserRole } from "@prisma/client"
import bcrypt from "bcryptjs"
import { IsEmail, IsEnum, IsNotEmpty, IsOptional, IsString } from "class-validator"
import { AuthUser, JwtAuthGuard } from "../common/jwt-auth.guard"
import { Roles } from "../common/roles.decorator"
import { RolesGuard } from "../common/roles.guard"
import { PrismaService } from "../prisma/prisma.service"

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

  listNotifications(userId: string) {
    return this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 100,
    })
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
