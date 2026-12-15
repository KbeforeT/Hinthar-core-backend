import { Controller, Get, Param, ParseIntPipe, Query, Req, Res, UseGuards } from "@nestjs/common"
import { ApiQuery, ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import type { Response } from "express"
import { CurrentScope } from "../common/decorators/current-scope.decorator"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { ScopeGuard, type RequestScope } from "../common/guards/scope.guard"
import { ReportsService } from "./reports.service"

interface AuthenticatedRequest {
  user?: {
    role?: StaffRole
    email?: string
  }
}

@ApiTags("reports")
@Controller("reports")
@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)
@Roles(
  StaffRole.SUPER_ADMIN,
  StaffRole.ADMIN,
  StaffRole.ACADEMIC_ADMIN,
  StaffRole.STUDENT_SERVICE_ADMIN,
  StaffRole.FINANCE_ADMIN,
)
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}

  @Get("dashboard")
  @ApiQuery({ name: "academicYearId", required: false })
  @ApiQuery({ name: "campusId", required: false })
  getDashboard(
    @Query("academicYearId") academicYearId?: string,
    @Query("campusId") campusId?: string,
    @Req() req?: AuthenticatedRequest,
    @CurrentScope() scope?: RequestScope,
  ) {
    const role = req?.user?.role || StaffRole.STAFF
    return this.svc.getDashboardSummary({ academicYearId, campusId }, role, scope)
  }

  @Get("academic-years/:academicYearId/classes/:classId/students/:studentId")
  getStudentYearlyRecord(
    @Param("academicYearId") academicYearId: string,
    @Param("classId") classId: string,
    @Param("studentId", ParseIntPipe) studentId: number,
    @Req() req?: AuthenticatedRequest,
    @CurrentScope() scope?: RequestScope,
  ) {
    const role = req?.user?.role || StaffRole.STAFF
    return this.svc.getStudentYearlyRecord(
      academicYearId,
      classId,
      studentId,
      role,
      req?.user?.email || null,
      scope,
    )
  }

  @Get("academic-years/:academicYearId/classes/:classId/students/:studentId/pdf")
  async exportStudentYearlyPdf(
    @Param("academicYearId") academicYearId: string,
    @Param("classId") classId: string,
    @Param("studentId", ParseIntPipe) studentId: number,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @CurrentScope() scope?: RequestScope,
  ) {
    const role = req?.user?.role || StaffRole.STAFF
    const { filename, buffer } = await this.svc.buildStudentYearlyPdf(
      academicYearId,
      classId,
      studentId,
      role,
      req?.user?.email || null,
      scope,
    )
    res.setHeader("Content-Type", "application/pdf")
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`)
    res.setHeader("Cache-Control", "no-store")
    res.status(200).send(buffer)
  }

  @Get("academic-years/:academicYearId/classes/:classId/pdf")
  async exportClassRosterPdf(
    @Param("academicYearId") academicYearId: string,
    @Param("classId") classId: string,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @CurrentScope() scope?: RequestScope,
  ) {
    const role = req?.user?.role || StaffRole.STAFF
    const { filename, buffer } = await this.svc.buildClassRosterPdf(
      academicYearId,
      classId,
      role,
      req?.user?.email || null,
      scope,
    )
    res.setHeader("Content-Type", "application/pdf")
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`)
    res.setHeader("Cache-Control", "no-store")
    res.status(200).send(buffer)
  }
}
