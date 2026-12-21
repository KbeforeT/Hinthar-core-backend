import { Body, Controller, Get, Param, ParseIntPipe, Post, Query, Req, Res, UseGuards } from "@nestjs/common"
import { ApiQuery, ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import type { Response } from "express"
import { CurrentScope } from "../common/decorators/current-scope.decorator"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { ScopeGuard, type RequestScope } from "../common/guards/scope.guard"
import { ReportsDetailService } from "./reports-detail.service"
import { ReportsService } from "./reports.service"
import { ReportsSnapshotService } from "./reports-snapshot.service"

interface AuthenticatedRequest {
  user?: {
    role?: StaffRole
    email?: string
  }
}

function sendBinary(res: Response, contentType: string, filename: string, buffer: Buffer) {
  res.setHeader("Content-Type", contentType)
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`)
  res.setHeader("Cache-Control", "no-store")
  res.status(200).send(buffer)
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
  constructor(
    private readonly svc: ReportsService,
    private readonly detail: ReportsDetailService,
    private readonly snapshots: ReportsSnapshotService,
  ) {}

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
    sendBinary(res, "application/pdf", filename, buffer)
  }

  @Get("academic-years/:academicYearId/classes/:classId/students/:studentId/attendance/csv")
  async exportStudentAttendanceCsv(
    @Param("academicYearId") academicYearId: string,
    @Param("classId") classId: string,
    @Param("studentId", ParseIntPipe) studentId: number,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @CurrentScope() scope?: RequestScope,
  ) {
    const role = req?.user?.role || StaffRole.STAFF
    const { filename, buffer } = await this.svc.buildStudentAttendanceCsv(
      academicYearId,
      classId,
      studentId,
      role,
      req?.user?.email || null,
      scope,
    )
    sendBinary(res, "text/csv; charset=utf-8", filename, buffer)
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
    sendBinary(res, "application/pdf", filename, buffer)
  }

  @Get("academic-years/:academicYearId/archive")
  getAcademicYearArchive(
    @Param("academicYearId") academicYearId: string,
    @Req() req: AuthenticatedRequest,
    @CurrentScope() scope?: RequestScope,
  ) {
    const role = req?.user?.role || StaffRole.STAFF
    return this.svc.getAcademicYearArchive(
      academicYearId,
      role,
      req?.user?.email || null,
      scope,
    )
  }

  @Get("academic-years/:academicYearId/archive/pdf")
  async exportAcademicYearArchivePdf(
    @Param("academicYearId") academicYearId: string,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @CurrentScope() scope?: RequestScope,
  ) {
    const role = req?.user?.role || StaffRole.STAFF
    const { filename, buffer } = await this.svc.buildAcademicYearArchivePdf(
      academicYearId,
      role,
      req?.user?.email || null,
      scope,
    )
    sendBinary(res, "application/pdf", filename, buffer)
  }

  @Get("academic-years/:academicYearId/archive/csv")
  async exportAcademicYearArchiveCsv(
    @Param("academicYearId") academicYearId: string,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @CurrentScope() scope?: RequestScope,
  ) {
    const role = req?.user?.role || StaffRole.STAFF
    const { filename, buffer } = await this.svc.buildAcademicYearArchiveCsv(
      academicYearId,
      role,
      req?.user?.email || null,
      scope,
    )
    sendBinary(res, "text/csv; charset=utf-8", filename, buffer)
  }

  // ---- Phase 2: Teacher Yearly Detail, 25th Payroll Cutoff, 3-Day Absence Alert ----
  @Get("academic-years/:academicYearId/teachers/:teacherId/detail")
  getTeacherYearDetail(
    @Param("academicYearId") academicYearId: string,
    @Param("teacherId") teacherId: string,
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.detail.getTeacherYearDetail(academicYearId, teacherId, scope)
  }

  @Get("academic-years/:academicYearId/teachers/:teacherId/detail/pdf")
  async exportTeacherYearDetailPdf(
    @Param("academicYearId") academicYearId: string,
    @Param("teacherId") teacherId: string,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @CurrentScope() scope?: RequestScope,
  ) {
    const actor = req?.user?.email || req?.user?.role || "STAFF"
    const { filename, buffer } = await this.detail.buildTeacherYearDetailPdf(
      academicYearId,
      teacherId,
      actor,
      scope,
    )
    sendBinary(res, "application/pdf", filename, buffer)
  }

  @Get("payroll-cutoff")
  @Roles(StaffRole.SUPER_ADMIN, StaffRole.ADMIN, StaffRole.FINANCE_ADMIN)
  @ApiQuery({ name: "month", required: false })
  getPayrollCutoff(
    @Query("month") month?: string,
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.detail.getPayrollCutoffReport(month, scope)
  }

  @Get("payroll-cutoff/pdf")
  @Roles(StaffRole.SUPER_ADMIN, StaffRole.ADMIN, StaffRole.FINANCE_ADMIN)
  @ApiQuery({ name: "month", required: false })
  async exportPayrollCutoffPdf(
    @Query("month") month: string | undefined,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @CurrentScope() scope?: RequestScope,
  ) {
    const actor = req?.user?.email || req?.user?.role || "STAFF"
    const { filename, buffer } = await this.detail.buildPayrollCutoffPdf(month, actor, scope)
    sendBinary(res, "application/pdf", filename, buffer)
  }

  @Get("payroll-cutoff/csv")
  @Roles(StaffRole.SUPER_ADMIN, StaffRole.ADMIN, StaffRole.FINANCE_ADMIN)
  @ApiQuery({ name: "month", required: false })
  async exportPayrollCutoffCsv(
    @Query("month") month: string | undefined,
    @Res() res: Response,
    @CurrentScope() scope?: RequestScope,
  ) {
    const { filename, buffer } = await this.detail.buildPayrollCutoffCsv(month, scope)
    sendBinary(res, "text/csv; charset=utf-8", filename, buffer)
  }

  @Get("absences/weekly-alert")
  @Roles(StaffRole.SUPER_ADMIN, StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.ACADEMIC_ADMIN)
  @ApiQuery({ name: "days", required: false })
  @ApiQuery({ name: "minAbsentDays", required: false })
  getWeeklyAbsenceAlert(
    @Query("days") days?: string,
    @Query("minAbsentDays") minAbsentDays?: string,
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.detail.getWeeklyAbsenceAlert(
      days ? Number(days) : 7,
      minAbsentDays ? Number(minAbsentDays) : 3,
      scope,
    )
  }

  // ---- Phase 4: Immutable Official Report Snapshots ----
  @Get("snapshots")
  @ApiQuery({ name: "academicYearId", required: false })
  @ApiQuery({ name: "type", required: false })
  listSnapshots(
    @Query("academicYearId") academicYearId?: string,
    @Query("type") type?: string,
  ) {
    return this.snapshots.listSnapshots({ academicYearId, type })
  }

  @Post("snapshots/academic-year/:academicYearId")
  @Roles(StaffRole.SUPER_ADMIN, StaffRole.ADMIN)
  async freezeAcademicYearSnapshot(
    @Param("academicYearId") academicYearId: string,
    @Req() req: AuthenticatedRequest,
    @CurrentScope() scope?: RequestScope,
  ) {
    const role = req?.user?.role || StaffRole.ADMIN
    const actor = req?.user?.email || role
    const archive = await this.svc.getAcademicYearArchive(academicYearId, role, actor, scope)
    return this.snapshots.createSnapshot({
      type: "ACADEMIC_YEAR_ARCHIVE",
      academicYearId,
      entityId: academicYearId,
      title: `Academic Year Archive — ${archive.academicYear.label}`,
      payload: archive,
      issuedBy: actor,
    })
  }
}
