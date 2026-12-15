import { Body, Controller, Delete, Get, Param, Post, Query, Req, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { CurrentScope } from "../common/decorators/current-scope.decorator"
import { schoolMonth } from "../common/utils/date.util"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { resolveScopedCampusId, ScopeGuard, type RequestScope } from "../common/guards/scope.guard"
import {
  CreateExpenseDto,
  CreateFeeStructureDto,
  CreateInvoiceDto,
  LockPayrollDto,
  RecordPaymentDto,
} from "./dto/finance.dto"
import { FinanceService } from "./finance.service"

@ApiTags("finance")
@Controller("finance")
@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)
@Roles(StaffRole.ADMIN, StaffRole.FINANCE_ADMIN)
export class FinanceController {
  constructor(private readonly svc: FinanceService) {}

  @Get("summary")
  getSummary(
    @Query("month") month?: string,
    @Query("campusId") campusId?: string,
    @CurrentScope() scope?: RequestScope,
  ) {
    const targetMonth = month?.trim() || schoolMonth()
    return this.svc.getMonthlySummary(targetMonth, resolveScopedCampusId(scope, campusId))
  }

  @Get("fee-structures")
  @Roles(StaffRole.ADMIN, StaffRole.FINANCE_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  listFeeStructures(@CurrentScope() scope?: RequestScope) {
    return this.svc.listFeeStructures(resolveScopedCampusId(scope))
  }

  @Post("fee-structures")
  createFeeStructure(@Body() dto: CreateFeeStructureDto, @CurrentScope() scope?: RequestScope) {
    return this.svc.createFeeStructure(dto, scope)
  }

  @Delete("fee-structures/:id")
  deleteFeeStructure(@Param("id") id: string, @CurrentScope() scope?: RequestScope) {
    return this.svc.deleteFeeStructure(id, scope)
  }

  @Get("invoices")
  @Roles(StaffRole.ADMIN, StaffRole.FINANCE_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  listInvoices(
    @Query("campusId") campusId?: string,
    @Query("status") status?: string,
    @Query("studentId") studentId?: string,
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.svc.listInvoices({
      campusId: resolveScopedCampusId(scope, campusId),
      status: status?.trim() || undefined,
      studentId: studentId ? Number(studentId) : undefined,
    })
  }

  @Post("invoices")
  createInvoice(@Body() dto: CreateInvoiceDto, @CurrentScope() scope?: RequestScope) {
    return this.svc.createInvoice(dto, scope)
  }

  @Post("invoices/:id/payments")
  recordPayment(
    @Param("id") id: string,
    @Body() dto: RecordPaymentDto,
    @Req() req: { user?: { email?: string } },
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.svc.recordPayment(id, dto, req.user?.email || null, scope)
  }

  @Get("expenses")
  listExpenses(
    @Query("month") month?: string,
    @Query("campusId") campusId?: string,
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.svc.listExpenses({
      month: month?.trim() || undefined,
      campusId: resolveScopedCampusId(scope, campusId),
    })
  }

  @Post("expenses")
  createExpense(
    @Body() dto: CreateExpenseDto,
    @Req() req: { user?: { email?: string } },
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.svc.createExpense(dto, req.user?.email || null, scope)
  }

  @Delete("expenses/:id")
  deleteExpense(@Param("id") id: string, @CurrentScope() scope?: RequestScope) {
    return this.svc.deleteExpense(id, scope)
  }

  @Get("payroll-locks")
  listPayrollLocks(@Query("month") month?: string, @CurrentScope() scope?: RequestScope) {
    return this.svc.listPayrollLocks(month?.trim() || undefined, resolveScopedCampusId(scope))
  }

  @Post("payroll-locks")
  lockPayroll(
    @Body() dto: LockPayrollDto,
    @Req() req: { user?: { email?: string } },
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.svc.lockPayroll(dto, req.user?.email || null, scope)
  }
}
