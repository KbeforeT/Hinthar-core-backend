import {
  Body,
  Controller,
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
import { CheckInStatus, UserRole } from "@prisma/client"
import { IsNotEmpty, IsString } from "class-validator"
import { AuthUser, JwtAuthGuard } from "../common/jwt-auth.guard"
import { Roles } from "../common/roles.decorator"
import { RolesGuard } from "../common/roles.guard"
import { PrismaService } from "../prisma/prisma.service"

export class ScanCheckInDto {
  @IsString() @IsNotEmpty() qrCode!: string
  @IsString() @IsNotEmpty() campusId!: string
  @IsString() @IsNotEmpty() checkinDate!: string // "YYYY-MM-DD"
}

@Injectable()
export class CheckInService {
  constructor(private readonly prisma: PrismaService) {}

  async scanQr(dto: ScanCheckInDto) {
    const student = await this.prisma.student.findUnique({ where: { qrCode: dto.qrCode.trim() } })
    if (!student) throw new NotFoundException("Invalid student QR code")

    return this.prisma.checkIn.upsert({
      where: {
        studentId_checkinDate: {
          studentId: student.id,
          checkinDate: dto.checkinDate,
        },
      },
      update: { scanTime: new Date() },
      create: {
        studentId: student.id,
        campusId: dto.campusId,
        checkinDate: dto.checkinDate,
        arrivalStatus: CheckInStatus.PENDING,
      },
      include: {
        student: { include: { user: { select: { name: true } } } },
        campus: true,
      },
    })
  }

  async list(user: AuthUser, date?: string, status?: CheckInStatus) {
    let studentFilter: string | { in: string[] } | undefined

    if (user.role === UserRole.STUDENT) {
      const student = await this.prisma.student.findUnique({ where: { userId: user.id } })
      if (!student) return []
      studentFilter = student.id
    } else if (user.role === UserRole.PARENT) {
      const parent = await this.prisma.parent.findUnique({
        where: { userId: user.id },
        include: { students: { select: { id: true } } },
      })
      const childIds = parent?.students.map((s) => s.id) ?? []
      if (childIds.length === 0) return []
      studentFilter = { in: childIds }
    }

    return this.prisma.checkIn.findMany({
      where: {
        ...(studentFilter ? { studentId: studentFilter } : {}),
        ...(date ? { checkinDate: date } : {}),
        ...(status ? { arrivalStatus: status } : {}),
      },
      include: {
        student: { include: { user: { select: { name: true } } } },
        campus: true,
      },
      orderBy: { scanTime: "desc" },
    })
  }

  async confirmArrival(id: string, confirmerUserId: string) {
    const existing = await this.prisma.checkIn.findUnique({
      where: { id },
      include: {
        student: { include: { user: { select: { name: true } }, parent: true } },
        campus: true,
      },
    })
    if (!existing) throw new NotFoundException("Check-in record not found")

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.checkIn.update({
        where: { id },
        data: {
          arrivalStatus: CheckInStatus.ARRIVED,
          confirmedByUserId: confirmerUserId,
          confirmedAt: new Date(),
        },
      })

      // Swimlane 5: notify linked parent's notification bar
      if (existing.student.parent?.userId) {
        await tx.notification.create({
          data: {
            userId: existing.student.parent.userId,
            type: "CHECK_IN_ARRIVED",
            title: "Child Arrived at School",
            body: `${existing.student.user.name} arrived at ${existing.campus.campusName}.`,
            dataJson: {
              checkInId: updated.id,
              studentId: existing.studentId,
              checkinDate: updated.checkinDate,
              confirmedAt: updated.confirmedAt?.toISOString(),
            },
          },
        })
      }
      return updated
    })
  }
}

@ApiTags("checkin")
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller("checkin")
export class CheckInController {
  constructor(private readonly checkIn: CheckInService) {}

  @Roles(UserRole.STUDENT, UserRole.STUDENT_SERVICE)
  @Post("scan")
  scan(@Body() dto: ScanCheckInDto) {
    return this.checkIn.scanQr(dto)
  }

  @Roles(UserRole.STUDENT_SERVICE, UserRole.ACADEMIC, UserRole.PARENT, UserRole.STUDENT)
  @Get()
  list(
    @Req() req: { user: AuthUser },
    @Query("date") date?: string,
    @Query("status") status?: CheckInStatus,
  ) {
    return this.checkIn.list(req.user, date, status)
  }

  @Roles(UserRole.STUDENT_SERVICE)
  @Patch(":id/confirm")
  confirm(@Param("id") id: string, @Req() req: { user: AuthUser }) {
    return this.checkIn.confirmArrival(id, req.user.id)
  }
}

@Module({
  controllers: [CheckInController],
  providers: [CheckInService],
  exports: [CheckInService],
})
export class CheckInModule {}
