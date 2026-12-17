import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from "@nestjs/common"
import { ApiQuery, ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { CurrentScope } from "../common/decorators/current-scope.decorator"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { resolveScopedCampusId, ScopeGuard, type RequestScope } from "../common/guards/scope.guard"
import { schoolMonth } from "../common/utils/date.util"
import { PeriodRecordsService, previousMonthKey } from "./period-records.service"

interface AuthenticatedRequest {
  user?: {
    role?: StaffRole
    email?: string
  }
}

@ApiTags("records")
@Controller("records")
@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)
@Roles(
  StaffRole.SUPER_ADMIN,
  StaffRole.ADMIN,
  StaffRole.ACADEMIC_ADMIN,
  StaffRole.STUDENT_SERVICE_ADMIN,
  StaffRole.FINANCE_ADMIN,
)
export class PeriodRecordsController {
  constructor(private readonly svc: PeriodRecordsService) {}

  @Get()
  @ApiQuery({ name: "periodType", required: false })
  @ApiQuery({ name: "periodKey", required: false })
  @ApiQuery({ name: "subjectType", required: false })
  @ApiQuery({ name: "subjectId", required: false })
  @ApiQuery({ name: "academicYearId", required: false })
  list(
    @Query("periodType") periodType?: string,
    @Query("periodKey") periodKey?: string,
    @Query("subjectType") subjectType?: string,
    @Query("subjectId") subjectId?: string,
    @Query("academicYearId") academicYearId?: string,
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.svc.listPeriodRecords({
      periodType,
      periodKey,
      subjectType,
      subjectId,
      academicYearId,
      scope,
    })
  }

  @Get(":id")
  getOne(@Param("id") id: string, @Req() req?: AuthenticatedRequest) {
    return this.svc.getPeriodRecordById(id, req?.user?.role)
  }

  @Post("generate-month")
  @Roles(StaffRole.SUPER_ADMIN, StaffRole.ADMIN)
  generateMonth(
    @Body() body: { month?: string; academicYearId?: string },
    @CurrentScope() scope?: RequestScope,
  ) {
    const month = body?.month?.trim() || previousMonthKey(schoolMonth())
    const campusId = resolveScopedCampusId(scope)
    return this.svc.generateMonthRecords(month, {
      academicYearId: body?.academicYearId?.trim() || undefined,
      campusId,
    })
  }
}
