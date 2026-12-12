import { BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from "@nestjs/common"
import { ApiQuery, ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { ScopeGuard } from "../common/guards/scope.guard"
import { AcademicsService } from "./academics.service"
import {
  AssignClassYearDto,
  CreateAcademicYearDto,
  CreateClassSubjectDto,
  CreateSubjectDto,
  CreateSubjectSessionDto,
  CreateTeacherCoverSessionDto,
  CreateTermDto,
  MarkStudentAttendanceDto,
  MarkTeacherAttendanceDto,
  UpdateAcademicYearDto,
  UpdateSessionDto,
  UpdateTeacherHourlyRateDto,
  UpdateTermDto,
  WorkflowCancelDto,
  WorkflowMonthSaveDto,
  WorkflowSubmitDto,
} from "./dto/academics.dto"

@ApiTags("academics")
@Controller("academics")
@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)
@Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
export class AcademicsController {
  constructor(private readonly svc: AcademicsService) {}

  @Get("years") listYears() { return this.svc.listYears() }
  @Post("years") createYear(@Body() dto: CreateAcademicYearDto) { return this.svc.createYear(dto) }
  @Patch("years/:id") updateYear(@Param("id") id: string, @Body() body: UpdateAcademicYearDto) { return this.svc.updateYear(id, body) }
  @Patch("years/:id/current") setCurrent(@Param("id") id: string) { return this.svc.setCurrentYear(id) }
  @Post("years/:id/close") @Roles(StaffRole.ADMIN) closeYear(@Param("id") id: string) { return this.svc.setYearClosed(id, true) }
  @Post("years/:id/reopen") @Roles(StaffRole.ADMIN) reopenYear(@Param("id") id: string) { return this.svc.setYearClosed(id, false) }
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
  @Post("subjects") createSubject(@Body() dto: CreateSubjectDto) { return this.svc.createSubject(dto) }

  @Get("class-subjects")
  @ApiQuery({ name: "classId", required: false })
  listClassSubjects(@Query("classId") classId?: string) { return this.svc.listClassSubjects(classId) }
  @Post("class-subjects") assign(@Body() dto: CreateClassSubjectDto) { return this.svc.assignClassSubject(dto) }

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
  @Post("attendance/teachers") markTeacher(@Body() dto: MarkTeacherAttendanceDto) { return this.svc.markTeacher(dto) }
  @Post("attendance/teachers/batch") markTeachersBatch(@Body() body: { records: MarkTeacherAttendanceDto[] }) {
    return this.svc.markTeachersBatch(body?.records || [])
  }

  @Get("teachers/overview")
  getTeachersOverview() {
    return this.svc.getTeachersOverview()
  }

  @Get("teachers/sessions")
  @ApiQuery({ name: "teacherId", required: false })
  teacherSessionsForDate(@Query("date") date: string, @Query("teacherId") teacherId?: string) {
    return this.svc.teacherSessionsForDate(date, teacherId)
  }

  @Get("teachers/:teacherId/sessions-list")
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
