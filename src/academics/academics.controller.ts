import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common"
import { ApiQuery, ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import type { Response } from "express"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { ScopeGuard } from "../common/guards/scope.guard"
import { AcademicsService } from "./academics.service"
import { ImportEngineService } from "./import-engine/import-engine.service"
import type { ImportFileInput } from "./import-engine/import-engine.types"
import {
  AssignClassYearDto,
  CloseAcademicYearDto,
  CreateAcademicYearDto,
  CreateSubjectSessionDto,
  CreateTeacherCoverSessionDto,
  CreateTermDto,
  ImportStudentSheetDto,
  MarkStudentAttendanceDto,
  MarkTeacherAttendanceDto,
  UpdateAcademicYearDto,
  UpdateEnrollmentSheetRowDto,
  UpdateEnrollmentSubjectsDto,
  UpdateSessionDto,
  UpdateTeacherHourlyRateDto,
  UpdateTermDto,
  WorkflowCancelDto,
  WorkflowMonthSaveDto,
  WorkflowSubmitDto,
} from "./dto/academics.dto"

type AuthenticatedReq = {
  ip?: string
  user?: { userId?: number; email?: string; role?: string; campusId?: string | null }
  scope?: { campusId?: string | null }
}

@ApiTags("academics")
@Controller("academics")
@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)
@Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
export class AcademicsController {
  constructor(
    private readonly svc: AcademicsService,
    private readonly importEngine: ImportEngineService,
  ) {}

  @Get("years") listYears() { return this.svc.listYears() }
  @Post("years") createYear(@Body() dto: CreateAcademicYearDto) { return this.svc.createYear(dto) }
  @Patch("years/:id") updateYear(@Param("id") id: string, @Body() body: UpdateAcademicYearDto) { return this.svc.updateYear(id, body) }
  @Patch("years/:id/current") setCurrent(@Param("id") id: string) { return this.svc.setCurrentYear(id) }

  @Get("years/:id/close-preview")
  @Roles(StaffRole.ACADEMIC_ADMIN, StaffRole.ADMIN)
  getYearClosePreview(@Param("id") id: string) {
    return this.svc.getYearClosePreview(id)
  }

  @Post("years/:id/close")
  @Roles(StaffRole.ACADEMIC_ADMIN)
  closeYear(
    @Param("id") id: string,
    @Body() dto: CloseAcademicYearDto,
    @Req() req: AuthenticatedReq,
  ) {
    return this.svc.closeAcademicYear(id, {
      confirmEarlyClose: dto?.confirmEarlyClose,
      closeReason: dto?.closeReason,
      actorId: req?.user?.userId ?? null,
      actorEmail: req?.user?.email ?? null,
      actorRole: req?.user?.role ?? null,
      ip: req?.ip ?? null,
    })
  }

  @Post("years/:id/reopen")
  @Roles(StaffRole.ACADEMIC_ADMIN)
  reopenYear() {
    return this.svc.reopenAcademicYear()
  }

  @Get("years/:id/sheet")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  getYearSheet(
    @Param("id") id: string,
    @Query("q") q?: string,
    @Query("classId") classId?: string,
    @Query("status") status?: string,
  ) {
    return this.svc.getYearSheet(id, { q, classId, status })
  }

  @Patch("years/:id/enrollments/:enrollmentId")
  @Roles(StaffRole.ACADEMIC_ADMIN)
  updateEnrollmentSheetRow(
    @Param("id") id: string,
    @Param("enrollmentId") enrollmentId: string,
    @Body() dto: UpdateEnrollmentSheetRowDto,
    @Req() req: AuthenticatedReq,
  ) {
    return this.svc.updateEnrollmentSheetRow(id, enrollmentId, dto, {
      actorId: req?.user?.userId ?? null,
      actorEmail: req?.user?.email ?? null,
      actorRole: req?.user?.role ?? null,
      ip: req?.ip ?? null,
    })
  }

  @Get("years/:id/enrollments/:enrollmentId/subjects")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  getEnrollmentSubjectHistory(
    @Param("id") id: string,
    @Param("enrollmentId") enrollmentId: string,
  ) {
    return this.svc.getEnrollmentSubjectHistory(id, enrollmentId)
  }

  @Put("years/:id/enrollments/:enrollmentId/subjects")
  @Roles(StaffRole.ACADEMIC_ADMIN)
  updateEnrollmentSubjects(
    @Param("id") id: string,
    @Param("enrollmentId") enrollmentId: string,
    @Body() dto: UpdateEnrollmentSubjectsDto,
    @Req() req: AuthenticatedReq,
  ) {
    return this.svc.updateEnrollmentSubjects(id, enrollmentId, dto, {
      actorId: req?.user?.userId ?? null,
      actorEmail: req?.user?.email ?? null,
      actorRole: req?.user?.role ?? null,
      ip: req?.ip ?? null,
    })
  }

  @Get("years/:id/export")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  async exportYearWorkbook(@Param("id") id: string, @Res() res: Response) {
    const { buffer, fileName } = await this.svc.exportYearWorkbook(id)
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`)
    res.setHeader("Cache-Control", "no-store")
    res.send(buffer)
  }

  @Get("years/:id/classes/:classId/export")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  async exportSingleClass(
    @Param("id") id: string,
    @Param("classId") classId: string,
    @Query("format") format: string | undefined,
    @Res() res: Response,
  ) {
    const fmt = (format || "xlsx").toLowerCase() === "csv" ? "csv" : "xlsx"
    const { buffer, fileName, contentType } = await this.svc.exportSingleClass(id, classId, fmt)
    res.setHeader("Content-Type", contentType)
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`)
    res.setHeader("Cache-Control", "no-store")
    res.send(buffer)
  }

  @Post("years/:id/import")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  importYearSheet(
    @Param("id") id: string,
    @Body() dto: ImportFileInput,
    @Req() req: AuthenticatedReq,
  ) {
    const actor = {
      actorId: req?.user?.userId ?? null,
      actorEmail: req?.user?.email ?? null,
      actorRole: req?.user?.role ?? null,
      campusId: req?.scope?.campusId ?? req?.user?.campusId ?? null,
      ip: req?.ip ?? null,
    }
    const payload: ImportFileInput = { ...dto, academicYearId: dto.academicYearId ?? id }
    return dto.dryRun !== false
      ? this.importEngine.dryRun("STUDENTS", payload, actor)
      : this.importEngine.commit("STUDENTS", payload, actor)
  }

  private runEngineImport(
    kind: "STUDENTS" | "ACADEMIC_YEARS" | "TERMS" | "CALENDAR_EVENTS" | "CLASSES" | "COURSES" | "TEACHERS" | "TIMETABLE" | "FULL_WORKBOOK",
    dto: ImportFileInput,
    req: AuthenticatedReq,
  ) {
    const actor = {
      actorId: req?.user?.userId ?? null,
      actorEmail: req?.user?.email ?? null,
      actorRole: req?.user?.role ?? null,
      campusId: req?.scope?.campusId ?? req?.user?.campusId ?? null,
      ip: req?.ip ?? null,
    }
    return dto.dryRun !== false
      ? this.importEngine.dryRun(kind, dto, actor)
      : this.importEngine.commit(kind, dto, actor)
  }

  @Post("import/teachers")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  importTeachers(@Body() dto: ImportFileInput, @Req() req: AuthenticatedReq) {
    return this.runEngineImport("TEACHERS", dto, req)
  }

  @Post("years/:id/import-timetable")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  importTimetable(@Param("id") id: string, @Body() dto: ImportFileInput, @Req() req: AuthenticatedReq) {
    return this.runEngineImport("TIMETABLE", { ...dto, academicYearId: dto.academicYearId ?? id }, req)
  }

  @Post("import/timetable")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  importTimetableAll(@Body() dto: ImportFileInput, @Req() req: AuthenticatedReq) {
    return this.runEngineImport("TIMETABLE", dto, req)
  }

  @Post("import/years")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  importAcademicYears(@Body() dto: ImportFileInput, @Req() req: AuthenticatedReq) {
    return this.runEngineImport("ACADEMIC_YEARS", dto, req)
  }

  @Post("import/terms")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  importTerms(@Body() dto: ImportFileInput, @Req() req: AuthenticatedReq) {
    return this.runEngineImport("TERMS", dto, req)
  }

  @Post("import/calendar-events")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  importCalendarEvents(@Body() dto: ImportFileInput, @Req() req: AuthenticatedReq) {
    return this.runEngineImport("CALENDAR_EVENTS", dto, req)
  }

  @Post("import/classes")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  importClasses(@Body() dto: ImportFileInput, @Req() req: AuthenticatedReq) {
    return this.runEngineImport("CLASSES", dto, req)
  }

  @Post("import/courses")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  importCourses(@Body() dto: ImportFileInput, @Req() req: AuthenticatedReq) {
    return this.runEngineImport("COURSES", dto, req)
  }

  @Post("import/workbook")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  importWorkbook(@Body() dto: ImportFileInput, @Req() req: AuthenticatedReq) {
    return this.runEngineImport("FULL_WORKBOOK", dto, req)
  }

  @Post("import/students")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  importStudents(@Body() dto: ImportFileInput, @Req() req: AuthenticatedReq) {
    const actor = {
      actorId: req?.user?.userId ?? null,
      actorEmail: req?.user?.email ?? null,
      actorRole: req?.user?.role ?? null,
      campusId: req?.scope?.campusId ?? req?.user?.campusId ?? null,
      ip: req?.ip ?? null,
    }
    return dto.dryRun !== false
      ? this.importEngine.dryRun("STUDENTS", dto, actor)
      : this.importEngine.commit("STUDENTS", dto, actor)
  }

  @Post("years/:id/terms") createTerm(@Param("id") id: string, @Body() dto: CreateTermDto) { return this.svc.createTerm(id, dto) }
  @Patch("terms/:termId") updateTerm(@Param("termId") termId: string, @Body() body: UpdateTermDto) { return this.svc.updateTerm(termId, body) }
  @Delete("terms/:termId") deleteTerm(@Param("termId") termId: string) { return this.svc.deleteTerm(termId) }

  @Patch("classes/:classId/academic-year")
  assignClassAcademicYear(@Param("classId") classId: string, @Body() dto: AssignClassYearDto) {
    return this.svc.assignClassAcademicYear(classId, dto.academicYearId ?? null)
  }

  @Get("cohorts")
  @ApiQuery({ name: "academicYearId", required: false })
  listCohorts(@Query("academicYearId") academicYearId?: string) {
    return this.svc.listCohorts(academicYearId)
  }

  @Get("cohorts/:classId/subjects")
  getCohortSubjects(@Param("classId") classId: string) {
    return this.svc.getCohortSubjects(classId)
  }

  @Get("cohorts/:classId/teachers")
  getCohortTeachers(@Param("classId") classId: string) {
    return this.svc.getCohortTeachers(classId)
  }

  @Get("cohorts/:classId/teachers/:teacherId/sessions")
  @ApiQuery({ name: "mode", required: false })
  @ApiQuery({ name: "month", required: false })
  @ApiQuery({ name: "until", required: false })
  getCohortTeacherSessions(
    @Param("classId") classId: string,
    @Param("teacherId") teacherId: string,
    @Query("mode") mode?: string,
    @Query("month") month?: string,
    @Query("until") until?: string,
  ) {
    return this.svc.getCohortTeacherSessions(classId, teacherId, { mode, month, until })
  }

  @Post("cohorts/:classId/teachers/:teacherId/sessions")
  createTeacherCoverSession(
    @Param("classId") classId: string,
    @Param("teacherId") teacherId: string,
    @Body() dto: CreateTeacherCoverSessionDto,
  ) {
    return this.svc.createTeacherCoverSession(classId, teacherId, dto)
  }

  @Get("cohorts/:classId/sessions-by-date")
  getCohortSessionsByDate(@Param("classId") classId: string, @Query("date") date: string) {
    return this.svc.getCohortSessionsByDate(classId, date)
  }

  @Get("cohorts/:classId/subjects/:courseId/sessions")
  @ApiQuery({ name: "date", required: false })
  @ApiQuery({ name: "month", required: false })
  getSubjectSessions(
    @Param("classId") classId: string,
    @Param("courseId") courseId: string,
    @Query("date") date?: string,
    @Query("month") month?: string,
  ) {
    return this.svc.getSubjectSessions(classId, courseId, date, month)
  }

  @Post("cohorts/:classId/subjects/:courseId/sessions")
  createSubjectSession(
    @Param("classId") classId: string,
    @Param("courseId") courseId: string,
    @Body() dto: CreateSubjectSessionDto,
  ) {
    return this.svc.createSubjectSession(classId, courseId, dto)
  }

  @Get("cohorts/:classId/subjects/:courseId/report")
  @ApiQuery({ name: "from", required: false })
  @ApiQuery({ name: "to", required: false })
  subjectStudentReport(
    @Param("classId") classId: string,
    @Param("courseId") courseId: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return this.svc.subjectStudentReport(classId, courseId, from, to)
  }

  @Get("subjects") listSubjects() { return this.svc.listSubjects() }

  @Get("sessions") sessionsForDate(@Query("date") date: string) { return this.svc.sessionsForDate(date) }
  @Get("sessions/:sessionId/roster") roster(@Param("sessionId") id: string) { return this.svc.getSessionRoster(id) }
  @Patch("sessions/:sessionId")
  updateSession(@Param("sessionId") id: string, @Body() dto: UpdateSessionDto) {
    return this.svc.updateSession(id, dto)
  }
  @Delete("sessions/:sessionId")
  deleteSession(@Param("sessionId") id: string) {
    return this.svc.deleteSession(id)
  }
  @Post("attendance/students") markStudents(@Body() dto: MarkStudentAttendanceDto) { return this.svc.markStudents(dto) }
  @Post("attendance/teachers")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  markTeacher(@Body() dto: MarkTeacherAttendanceDto) { return this.svc.markTeacher(dto) }

  @Post("attendance/teachers/batch")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  markTeachersBatch(@Body() body: { records: MarkTeacherAttendanceDto[] }) {
    return this.svc.markTeachersBatch(body?.records || [])
  }

  @Get("teachers/overview")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  getTeachersOverview() {
    return this.svc.getTeachersOverview()
  }

  @Get("teachers/sessions")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  @ApiQuery({ name: "teacherId", required: false })
  teacherSessionsForDate(@Query("date") date: string, @Query("teacherId") teacherId?: string) {
    return this.svc.teacherSessionsForDate(date, teacherId)
  }

  @Get("teachers/:teacherId/sessions-list")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  @ApiQuery({ name: "mode", required: false })
  @ApiQuery({ name: "month", required: false })
  @ApiQuery({ name: "until", required: false })
  @ApiQuery({ name: "classId", required: false })
  getTeacherSessions(
    @Param("teacherId") teacherId: string,
    @Query("mode") mode?: string,
    @Query("month") month?: string,
    @Query("until") until?: string,
    @Query("classId") classId?: string,
  ) {
    return this.svc.getTeacherSessions(teacherId, { mode, month, until, classId })
  }

  @Post("teachers/:teacherId/cover-session")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  createTeacherDirectCoverSession(
    @Param("teacherId") teacherId: string,
    @Body() dto: CreateTeacherCoverSessionDto,
  ) {
    if (!dto.classId) {
      throw new BadRequestException("classId is required")
    }
    return this.svc.createTeacherCoverSession(dto.classId, teacherId, dto)
  }

  @Get("teachers/:teacherId/schedule")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  teacherSchedule(@Param("teacherId") teacherId: string) {
    return this.svc.teacherSchedule(teacherId)
  }

  @Patch("teachers/:teacherId/hourly-rate")
  updateTeacherHourlyRate(@Param("teacherId") teacherId: string, @Body() dto: UpdateTeacherHourlyRateDto) {
    return this.svc.updateTeacherHourlyRate(teacherId, dto.hourlyRate ?? null)
  }

  @Get("reports/teacher-hours")
  @ApiQuery({ name: "teacherId", required: false })
  @ApiQuery({ name: "campus", required: false })
  teacherHours(
    @Query("from") from: string,
    @Query("to") to: string,
    @Query("teacherId") teacherId?: string,
    @Query("campus") campus?: string,
  ) {
    return this.svc.teacherHours(from, to, teacherId, campus)
  }

  @Get("reports/students")
  @ApiQuery({ name: "classId", required: false })
  studentsReport(
    @Query("from") from: string,
    @Query("to") to: string,
    @Query("classId") classId?: string,
  ) {
    return this.svc.studentsReport(from, to, classId)
  }

  @Get("reports/student/:studentId")
  studentSummary(@Param("studentId", ParseIntPipe) studentId: number, @Query("from") from: string, @Query("to") to: string) {
    return this.svc.studentSummary(studentId, from, to)
  }

  // ---- Student Attendance Workflow endpoints ----
  @Get("attendance-workflow/meta")
  workflowMeta() {
    return this.svc.workflowMeta()
  }

  @Get("attendance-workflow/periods")
  workflowPeriods(@Query("classId") classId: string, @Query("date") date: string) {
    return this.svc.workflowPeriods(classId, date)
  }

  @Get("attendance-workflow/roster")
  workflowRoster(
    @Query("classId") classId: string,
    @Query("date") date: string,
    @Query("scheduleId") scheduleId?: string,
    @Query("courseId") courseId?: string,
    @Query("isExtra") isExtra?: string,
  ) {
    return this.svc.workflowRoster({
      classId,
      date,
      scheduleId,
      courseId,
      isExtra: isExtra === "true",
    })
  }

  @Post("attendance-workflow/submit")
  workflowSubmit(@Body() body: WorkflowSubmitDto) {
    return this.svc.workflowSubmit(body)
  }

  @Post("attendance-workflow/cancel")
  workflowCancel(@Body() body: WorkflowCancelDto) {
    return this.svc.workflowCancel(body)
  }

  @Get("attendance-workflow/coverage")
  workflowCoverage(@Query("date") date: string) {
    return this.svc.workflowCoverage(date)
  }

  @Get("attendance-workflow/month")
  workflowMonth(@Query("classId") classId: string, @Query("month") month: string) {
    return this.svc.workflowMonth(classId, month)
  }

  @Post("attendance-workflow/month/save")
  workflowMonthSave(@Body() body: WorkflowMonthSaveDto) {
    return this.svc.workflowMonthSave(body)
  }

  @Get("attendance-workflow/student-report")
  workflowStudentReport(
    @Query("studentId", ParseIntPipe) studentId: number,
    @Query("month") month = "ALL",
  ) {
    return this.svc.workflowStudentReport(studentId, month)
  }

  @Get("attendance-workflow/live")
  workflowLive(@Query("classId") classId: string, @Query("month") month = "ALL") {
    return this.svc.workflowLive(classId, month)
  }
}
