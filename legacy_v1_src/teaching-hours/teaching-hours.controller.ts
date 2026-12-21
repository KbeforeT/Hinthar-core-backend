import { Controller, Get, Query, Req, Res, UseGuards } from "@nestjs/common"
import { ApiQuery, ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import type { Response } from "express"
import { CurrentScope } from "../common/decorators/current-scope.decorator"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { ScopeGuard, type RequestScope } from "../common/guards/scope.guard"
import type { TeachingHoursMonthMode } from "../common/utils/payroll-window.util"
import type { TeachingHoursFilters } from "./teaching-hours.calculator"
import { TeachingHoursService } from "./teaching-hours.service"

interface AuthenticatedRequest {
  user?: {
    role?: StaffRole
    email?: string
  }
}

type ReportQuery = Record<string, string | undefined>

function optional(value?: string): string | undefined {
  return value?.trim() || undefined
}

function parseFilters(query: ReportQuery): TeachingHoursFilters {
  return {
    teacherId: optional(query.teacherId),
    academicYearId: optional(query.academicYearId),
    from: optional(query.from),
    to: optional(query.to),
    month: optional(query.month),
    monthMode: optional(query.monthMode) as TeachingHoursMonthMode | undefined,
    levelId: optional(query.levelId),
    classId: optional(query.classId),
    courseId: optional(query.courseId),
    campusId: optional(query.campusId),
  }
}

function sendBinary(res: Response, contentType: string, filename: string, buffer: Buffer) {
  res.setHeader("Content-Type", contentType)
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`)
  res.setHeader("Cache-Control", "no-store")
  res.status(200).send(buffer)
}

@ApiTags("teaching-hours")
@Controller("teaching-hours")
@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)
@Roles(
  StaffRole.SUPER_ADMIN,
  StaffRole.ADMIN,
  StaffRole.STUDENT_SERVICE_ADMIN,
  StaffRole.ACADEMIC_ADMIN,
  StaffRole.FINANCE_ADMIN,
)
export class TeachingHoursController {
  constructor(private readonly svc: TeachingHoursService) {}

  /** Teachers, years, levels, and classes for the report filters. */
  @Get("meta")
  getMeta(@CurrentScope() scope?: RequestScope) {
    return this.svc.getMeta(scope)
  }

  /**
   * Read-only teaching-hours report.
   * One small table per class, titled by level + class, plus a session appendix.
   */
  @Get("report")
  @ApiQuery({ name: "teacherId", required: false })
  @ApiQuery({ name: "academicYearId", required: false })
  @ApiQuery({ name: "from", required: false, description: "YYYY-MM-DD" })
  @ApiQuery({ name: "to", required: false, description: "YYYY-MM-DD" })
  @ApiQuery({ name: "month", required: false, description: "YYYY-MM" })
  @ApiQuery({ name: "monthMode", required: false, enum: ["CALENDAR", "CUTOFF_26_25"] })
  @ApiQuery({ name: "levelId", required: false })
  @ApiQuery({ name: "classId", required: false })
  @ApiQuery({ name: "courseId", required: false })
  @ApiQuery({ name: "campusId", required: false })
  getReport(@Query() query: ReportQuery, @CurrentScope() scope?: RequestScope) {
    return this.svc.getTeachingHoursReport(parseFilters(query), scope)
  }

  /** PDF hand-out: teacher summary, one class table per class, separate appendix. */
  @Get("report/pdf")
  async exportReportPdf(
    @Query() query: ReportQuery,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @CurrentScope() scope?: RequestScope,
  ) {
    const actor = req?.user?.email || req?.user?.role || "STAFF"
    const { filename, buffer } = await this.svc.buildTeachingHoursReportPdf(
      parseFilters(query),
      actor,
      scope,
    )
    sendBinary(res, "application/pdf", filename, buffer)
  }

  /** Excel copy: class tables on the Summary sheet, flat session list on Appendix. */
  @Get("report/excel")
  async exportReportExcel(
    @Query() query: ReportQuery,
    @Res() res: Response,
    @CurrentScope() scope?: RequestScope,
  ) {
    const { filename, buffer } = await this.svc.buildTeachingHoursReportExcel(
      parseFilters(query),
      scope,
    )
    sendBinary(
      res,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      filename,
      buffer,
    )
  }
}
