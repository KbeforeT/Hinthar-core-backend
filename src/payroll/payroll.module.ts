import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { PayrollStatus, TeacherAttendanceStatus, UserRole } from "@prisma/client"
import { IsNotEmpty, IsNumber, IsString, Min } from "class-validator"
import { JwtAuthGuard } from "../common/jwt-auth.guard"
import { Roles } from "../common/roles.decorator"
import { RolesGuard } from "../common/roles.guard"
import { PrismaService } from "../prisma/prisma.service"

export class SetTeacherLevelRateDto {
  @IsString() @IsNotEmpty() teacherId!: string
  @IsString() @IsNotEmpty() levelId!: string
  @IsNumber() @Min(0) hourlyRate!: number
}

export class GeneratePayrollDto {
  @IsString() @IsNotEmpty() teacherId!: string
  @IsString() @IsNotEmpty() payPeriodStart!: string // "YYYY-MM-DD"
  @IsString() @IsNotEmpty() payPeriodEnd!: string   // "YYYY-MM-DD"
}

@Injectable()
export class PayrollService {
  constructor(private readonly prisma: PrismaService) {}

  setRate(dto: SetTeacherLevelRateDto) {
    return this.prisma.teacherLevelRate.create({
      data: {
        teacherId: dto.teacherId,
        levelId: dto.levelId,
        hourlyRate: dto.hourlyRate,
      },
      include: { level: true },
    })
  }

  listRates(teacherId?: string) {
    return this.prisma.teacherLevelRate.findMany({
      where: teacherId ? { teacherId } : undefined,
      include: { level: true, teacher: { include: { user: { select: { name: true } } } } },
      orderBy: { effectiveFrom: "desc" },
    })
  }

  // Swimlane 8: Auto-sum professional teaching hours per LEVEL via Schedule -> Batch -> Level
  async generatePayroll(dto: GeneratePayrollDto) {
    const attendances = await this.prisma.teacherAttendance.findMany({
      where: {
        teacherId: dto.teacherId,
        sessionDate: { gte: dto.payPeriodStart, lte: dto.payPeriodEnd },
        status: { in: [TeacherAttendanceStatus.COMPLETED, TeacherAttendanceStatus.SUBBED] },
      },
      include: {
        schedule: { include: { batch: true } },
      },
    })

    if (!attendances.length) {
      throw new BadRequestException("No completed teaching sessions found in this period")
    }

    // Group hours & session counts by Level
    const byLevel = new Map<string, { sessions: number; hours: number }>()
    for (const att of attendances) {
      const levelId = att.schedule.batch.levelId
      const current = byLevel.get(levelId) ?? { sessions: 0, hours: 0 }
      current.sessions += 1
      current.hours += Number(att.teachingHours)
      byLevel.set(levelId, current)
    }

    const rates = await this.prisma.teacherLevelRate.findMany({
      where: { teacherId: dto.teacherId },
      orderBy: { effectiveFrom: "desc" },
    })

    const lines: Array<{
      levelId: string
      rateId: string
      sessionCount: number
      levelTeachingHours: number
      subtotalAmount: number
    }> = []

    let totalHours = 0
    let totalAmount = 0

    for (const [levelId, agg] of byLevel.entries()) {
      const rate = rates.find((r) => r.levelId === levelId)
      if (!rate) {
        throw new BadRequestException(`Missing TeacherLevelRate for levelId=${levelId}`)
      }
      const subtotal = agg.hours * Number(rate.hourlyRate)
      totalHours += agg.hours
      totalAmount += subtotal
      lines.push({
        levelId,
        rateId: rate.id,
        sessionCount: agg.sessions,
        levelTeachingHours: agg.hours,
        subtotalAmount: subtotal,
      })
    }

    return this.prisma.payroll.upsert({
      where: {
        teacherId_payPeriodStart_payPeriodEnd: {
          teacherId: dto.teacherId,
          payPeriodStart: dto.payPeriodStart,
          payPeriodEnd: dto.payPeriodEnd,
        },
      },
      update: {
        totalTeachingHours: totalHours,
        totalPayrollAmount: totalAmount,
        lines: {
          deleteMany: {},
          create: lines,
        },
      },
      create: {
        teacherId: dto.teacherId,
        totalTeachingHours: totalHours,
        totalPayrollAmount: totalAmount,
        payrollStatus: PayrollStatus.PENDING,
        payPeriodStart: dto.payPeriodStart,
        payPeriodEnd: dto.payPeriodEnd,
        lines: { create: lines },
      },
      include: { lines: { include: { level: true, rate: true } } },
    })
  }

  listPayrolls(teacherId?: string) {
    return this.prisma.payroll.findMany({
      where: teacherId ? { teacherId } : undefined,
      include: {
        teacher: { include: { user: { select: { name: true } } } },
        lines: { include: { level: true, rate: true } },
      },
      orderBy: { createdAt: "desc" },
    })
  }
}

@ApiTags("payroll")
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller("payroll")
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  @Roles(UserRole.FINANCE)
  @Post("rates")
  setRate(@Body() dto: SetTeacherLevelRateDto) {
    return this.payroll.setRate(dto)
  }

  @Roles(UserRole.FINANCE, UserRole.TEACHER)
  @Get("rates")
  listRates(@Query("teacherId") teacherId?: string) {
    return this.payroll.listRates(teacherId)
  }

  @Roles(UserRole.FINANCE)
  @Post("generate")
  generate(@Body() dto: GeneratePayrollDto) {
    return this.payroll.generatePayroll(dto)
  }

  @Roles(UserRole.FINANCE, UserRole.STUDENT_SERVICE, UserRole.TEACHER)
  @Get()
  list(@Query("teacherId") teacherId?: string) {
    return this.payroll.listPayrolls(teacherId)
  }
}

@Module({
  controllers: [PayrollController],
  providers: [PayrollService],
  exports: [PayrollService],
})
export class PayrollModule {}
