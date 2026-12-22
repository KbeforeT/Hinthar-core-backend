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

/**
 * v1 Shwe Padauk cutoff rule: 26th of previous month to 25th of target YYYY-MM.
 */
function resolveWindow(month?: string, mode?: string, from?: string, to?: string) {
  if (from && to) return { from, to, mode: "CUSTOM" }
  const target = month && /^\d{4}-\d{2}$/.test(month) ? month : new Date().toISOString().slice(0, 7)
  const [y, m] = target.split("-").map(Number)
  if (mode === "CUTOFF_26_25") {
    const prevY = m === 1 ? y - 1 : y
    const prevM = m === 1 ? 12 : m - 1
    return {
      from: `${prevY}-${String(prevM).padStart(2, "0")}-26`,
      to: `${y}-${String(m).padStart(2, "0")}-25`,
      mode: "CUTOFF_26_25",
    }
  }
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return {
    from: `${y}-${String(m).padStart(2, "0")}-01`,
    to: `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
    mode: "CALENDAR",
  }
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

  // v1 Combined-Class Deduplication: merge sessions at the same (teacherId, sessionDate, startTime, endTime)
  // so a teacher teaching K2B + K4 simultaneously is counted as EXACTLY 1 session for hours & payroll!
  private deduplicateCombinedSessions<
    T extends {
      teacherId: string
      sessionDate: string
      teachingHours: unknown
      schedule: { startTime: string; endTime: string; batch: { levelId: string; level: { levelCode: string; levelName: string } }; subject: { subjectName: string } }
    },
  >(rows: T[]) {
    const seen = new Map<string, T>()
    for (const row of rows) {
      const slotKey = `${row.teacherId}|${row.sessionDate}|${row.schedule.startTime}|${row.schedule.endTime}`
      if (!seen.has(slotKey)) {
        seen.set(slotKey, row)
      }
    }
    return [...seen.values()]
  }

  async getTeachingHours(params: {
    teacherId?: string
    month?: string
    monthMode?: string
    from?: string
    to?: string
  }) {
    const window = resolveWindow(params.month, params.monthMode, params.from, params.to)
    const raw = await this.prisma.teacherAttendance.findMany({
      where: {
        ...(params.teacherId ? { teacherId: params.teacherId } : {}),
        sessionDate: { gte: window.from, lte: window.to },
        status: { in: [TeacherAttendanceStatus.COMPLETED, TeacherAttendanceStatus.SUBBED] },
      },
      include: {
        teacher: { include: { user: { select: { name: true } } } },
        schedule: {
          include: {
            batch: { include: { level: true } },
            subject: true,
          },
        },
      },
      orderBy: [{ sessionDate: "asc" }],
    })

    const deduped = this.deduplicateCombinedSessions(raw)
    const byTeacher = new Map<
      string,
      {
        teacherId: string
        teacherName: string
        totalSessions: number
        totalHours: number
        byLevel: Record<string, { levelCode: string; sessions: number; hours: number }>
      }
    >()

    for (const row of deduped) {
      const entry = byTeacher.get(row.teacherId) ?? {
        teacherId: row.teacherId,
        teacherName: row.teacher.user.name,
        totalSessions: 0,
        totalHours: 0,
        byLevel: {},
      }
      const lvl = row.schedule.batch.level
      const hrs = Number(row.teachingHours)
      entry.totalSessions += 1
      entry.totalHours += hrs
      const lvlBucket = entry.byLevel[lvl.id] ?? { levelCode: lvl.levelCode, sessions: 0, hours: 0 }
      lvlBucket.sessions += 1
      lvlBucket.hours += hrs
      entry.byLevel[lvl.id] = lvlBucket
      byTeacher.set(row.teacherId, entry)
    }

    return {
      window,
      rawCount: raw.length,
      deduplicatedSessionCount: deduped.length,
      teachers: [...byTeacher.values()],
    }
  }

  // Swimlane 8 + v1 dedup rule: Auto-sum deduplicated professional teaching hours per LEVEL
  async generatePayroll(dto: GeneratePayrollDto) {
    const raw = await this.prisma.teacherAttendance.findMany({
      where: {
        teacherId: dto.teacherId,
        sessionDate: { gte: dto.payPeriodStart, lte: dto.payPeriodEnd },
        status: { in: [TeacherAttendanceStatus.COMPLETED, TeacherAttendanceStatus.SUBBED] },
      },
      include: {
        schedule: { include: { batch: { include: { level: true } }, subject: true } },
      },
    })

    if (!raw.length) {
      throw new BadRequestException("No completed teaching sessions found in this period")
    }

    const attendances = this.deduplicateCombinedSessions(raw)
    const byLevel = new Map<string, { sessions: number; hours: number }>()
    for (const att of attendances) {
      const levelId = att.schedule.batch.levelId
      const current = byLevel.get(levelId) ?? { sessions: 0, hours: 0 }
      current.sessions += 1
      current.hours += Number(att.teachingHours)
      byLevel.set(levelId, current)
    }

    const periodEndDate = new Date(`${dto.payPeriodEnd}T23:59:59Z`)
    const rates = await this.prisma.teacherLevelRate.findMany({
      where: {
        teacherId: dto.teacherId,
        effectiveFrom: { lte: periodEndDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: periodEndDate } }],
      },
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
        throw new BadRequestException(`Missing active TeacherLevelRate for levelId=${levelId}`)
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
        lines: { deleteMany: {}, create: lines },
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

  @Roles(UserRole.FINANCE, UserRole.STUDENT_SERVICE, UserRole.ACADEMIC, UserRole.TEACHER)
  @Get("teaching-hours")
  teachingHours(
    @Query("teacherId") teacherId?: string,
    @Query("month") month?: string,
    @Query("monthMode") monthMode?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return this.payroll.getTeachingHours({ teacherId, month, monthMode, from, to })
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
