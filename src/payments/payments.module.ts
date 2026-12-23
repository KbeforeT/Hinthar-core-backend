import {
  BadRequestException,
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
import { PaymentStatus, UserRole } from "@prisma/client"
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, Min } from "class-validator"
import { AuthUser, JwtAuthGuard } from "../common/jwt-auth.guard"
import { Roles } from "../common/roles.decorator"
import { RolesGuard } from "../common/roles.guard"
import { PrismaService } from "../prisma/prisma.service"

export class CreatePaymentDto {
  @IsString()
  @IsNotEmpty()
  studentId!: string

  @IsString()
  @IsNotEmpty()
  enrollmentId!: string

  @IsNumber()
  @Min(0)
  amount!: number

  @IsString()
  @IsNotEmpty()
  paymentDate!: string // "YYYY-MM-DD"

  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus
}

export class UpdatePaymentStatusDto {
  @IsEnum(PaymentStatus)
  status!: PaymentStatus
}

@Injectable()
export class PaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreatePaymentDto, actorId: string) {
    const enrollment = await this.prisma.enrollment.findUnique({
      where: { id: dto.enrollmentId },
    })
    if (!enrollment) throw new NotFoundException("Enrollment not found")
    // Guard against studentId / enrollmentId mismatch
    if (enrollment.studentId !== dto.studentId) {
      throw new BadRequestException("studentId does not match the specified enrollment")
    }

    const created = await this.prisma.payment.create({
      data: {
        studentId: dto.studentId,
        enrollmentId: dto.enrollmentId,
        amount: dto.amount,
        paymentDate: dto.paymentDate,
        status: dto.status ?? PaymentStatus.PENDING,
      },
      include: {
        student: { include: { user: { select: { id: true, name: true, email: true } } } },
        enrollment: { include: { batch: true, level: true, major: true } },
      },
    })
    await this.prisma.actionLog
      .create({
        data: { userId: actorId, action: "CREATE_PAYMENT", targetEntity: "PAYMENT", targetId: created.id },
      })
      .catch(() => {})
    return created
  }

  async updateStatus(id: string, dto: UpdatePaymentStatusDto, actorId: string) {
    const existing = await this.prisma.payment.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException("Payment not found")

    const updated = await this.prisma.payment.update({
      where: { id },
      data: { status: dto.status },
      include: {
        student: { include: { user: { select: { id: true, name: true, email: true } } } },
        enrollment: { include: { batch: true, level: true } },
      },
    })
    await this.prisma.actionLog
      .create({
        data: { userId: actorId, action: `PAYMENT_${dto.status}`, targetEntity: "PAYMENT", targetId: id },
      })
      .catch(() => {})
    return updated
  }

  list(user: AuthUser, status?: PaymentStatus, enrollmentId?: string, studentId?: string) {
    const where: Record<string, unknown> = {
      ...(status ? { status } : {}),
      ...(enrollmentId ? { enrollmentId } : {}),
      ...(studentId ? { studentId } : {}),
    }

    if (user.role === UserRole.STUDENT) {
      where.student = { userId: user.id }
    } else if (user.role === UserRole.PARENT) {
      where.student = { parent: { userId: user.id } }
    }

    return this.prisma.payment.findMany({
      where,
      include: {
        student: { include: { user: { select: { id: true, name: true, email: true } } } },
        enrollment: { include: { batch: true, level: true, major: true } },
      },
      orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
    })
  }
}

@ApiTags("payments")
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller("payments")
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Roles(UserRole.FINANCE)
  @Post()
  create(@Body() dto: CreatePaymentDto, @Req() req: { user: AuthUser }) {
    return this.payments.create(dto, req.user.id)
  }

  @Roles(UserRole.FINANCE)
  @Patch(":id/status")
  updateStatus(
    @Param("id") id: string,
    @Body() dto: UpdatePaymentStatusDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.payments.updateStatus(id, dto, req.user.id)
  }

  @Roles(UserRole.FINANCE, UserRole.STUDENT, UserRole.PARENT)
  @Get()
  list(
    @Req() req: { user: AuthUser },
    @Query("status") status?: PaymentStatus,
    @Query("enrollmentId") enrollmentId?: string,
    @Query("studentId") studentId?: string,
  ) {
    return this.payments.list(req.user, status, enrollmentId, studentId)
  }
}

@Module({
  controllers: [PaymentsController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
