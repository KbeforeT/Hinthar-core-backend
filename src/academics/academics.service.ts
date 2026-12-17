import { Injectable } from "@nestjs/common"
import {
  CreateAcademicYearDto,
  CreateSubjectSessionDto,
  CreateTeacherCoverSessionDto,
  CreateTermDto,
  MarkStudentAttendanceDto,
  MarkTeacherAttendanceDto,
  UpdateSessionDto,
} from "./dto/academics.dto"
import { AcademicsCohortsService } from "./academics-cohorts.service"
import { AcademicsReportsService } from "./academics-reports.service"
import { AcademicsSheetExportService } from "./academics-sheet-export.service"
import { AcademicsSheetImportService } from "./academics-sheet-import.service"
import { AcademicsBulkImportService } from "./academics-bulk-import.service"
import { AcademicsSheetsService } from "./academics-sheets.service"
import { AcademicsTeachersService } from "./academics-teachers.service"
import { AcademicsWorkflowService } from "./academics-workflow.service"
import { AcademicsYearsService } from "./academics-years.service"

/**
 * Facade delegating to focused Academics domain services:
 * - AcademicsYearsService (academic years, terms, class assignment)
 * - AcademicsSheetsService (per-year/class student sheets, subject history, year close & immutable snapshots)
 * - AcademicsSheetExportService (ExcelJS multi-tab & single-class exports)
 * - AcademicsSheetImportService (Google Sheet xlsx/csv migration import with dry-run preview)
 * - AcademicsCohortsService (cohorts, subjects, sessions, student attendance)
 * - AcademicsTeachersService (teacher overviews, cover sessions, scheduling, teacher attendance)
 * - AcademicsReportsService (subject/teacher/student reports)
 * - AcademicsWorkflowService (attendance workflow UI endpoints)
 */
@Injectable()
export class AcademicsService {
  constructor(
    private readonly years: AcademicsYearsService,
    private readonly sheets: AcademicsSheetsService,
    private readonly sheetExport: AcademicsSheetExportService,
    private readonly sheetImport: AcademicsSheetImportService,
    private readonly bulkImport: AcademicsBulkImportService,
    private readonly cohorts: AcademicsCohortsService,
    private readonly teachers: AcademicsTeachersService,
    private readonly reports: AcademicsReportsService,
    private readonly workflow: AcademicsWorkflowService,
  ) {}

  // ---- Academic years & terms ----
  listYears() { return this.years.listYears() }
  createYear(dto: CreateAcademicYearDto) { return this.years.createYear(dto) }
  setCurrentYear(id: string) { return this.years.setCurrentYear(id) }
  updateYear(id: string, body: Parameters<AcademicsYearsService["updateYear"]>[1]) {
    return this.years.updateYear(id, body)
  }
  getYearClosePreview(id: string) { return this.sheets.getYearClosePreview(id) }
  closeAcademicYear(id: string, opts: Parameters<AcademicsSheetsService["closeAcademicYear"]>[1]) {
    return this.sheets.closeAcademicYear(id, opts)
  }
  reopenAcademicYear() { return this.sheets.reopenAcademicYear() }
  getYearSheet(id: string, query?: Parameters<AcademicsSheetsService["getYearSheet"]>[1]) {
    return this.sheets.getYearSheet(id, query)
  }
  updateEnrollmentSheetRow(
    yearId: string,
    enrollmentId: string,
    dto: Parameters<AcademicsSheetsService["updateEnrollmentSheetRow"]>[2],
    actor: Parameters<AcademicsSheetsService["updateEnrollmentSheetRow"]>[3],
  ) {
    return this.sheets.updateEnrollmentSheetRow(yearId, enrollmentId, dto, actor)
  }
  updateEnrollmentSubjects(
    yearId: string,
    enrollmentId: string,
    dto: Parameters<AcademicsSheetsService["updateEnrollmentSubjects"]>[2],
    actor: Parameters<AcademicsSheetsService["updateEnrollmentSubjects"]>[3],
  ) {
    return this.sheets.updateEnrollmentSubjects(yearId, enrollmentId, dto, actor)
  }
  getEnrollmentSubjectHistory(yearId: string, enrollmentId: string) {
    return this.sheets.getEnrollmentSubjectHistory(yearId, enrollmentId)
  }
  exportYearWorkbook(yearId: string) {
    return this.sheetExport.exportYearWorkbook(yearId)
  }
  exportSingleClass(yearId: string, classId: string, format: "xlsx" | "csv" = "xlsx") {
    return this.sheetExport.exportSingleClass(yearId, classId, format)
  }
  importYearSheet(
    yearId: string,
    dto: Parameters<AcademicsSheetImportService["importYearSheet"]>[1],
    actor: Parameters<AcademicsSheetImportService["importYearSheet"]>[2],
  ) {
    return this.sheetImport.importYearSheet(yearId, dto, actor)
  }
  importTeachers(
    dto: Parameters<AcademicsBulkImportService["importTeachers"]>[0],
    actor: Parameters<AcademicsBulkImportService["importTeachers"]>[1],
  ) {
    return this.bulkImport.importTeachers(dto, actor)
  }
  importTimetable(
    yearId: string,
    dto: Parameters<AcademicsBulkImportService["importTimetable"]>[1],
    actor: Parameters<AcademicsBulkImportService["importTimetable"]>[2],
  ) {
    return this.bulkImport.importTimetable(yearId, dto, actor)
  }
  importAcademicYears(
    dto: Parameters<AcademicsBulkImportService["importAcademicYears"]>[0],
    actor: Parameters<AcademicsBulkImportService["importAcademicYears"]>[1],
  ) {
    return this.bulkImport.importAcademicYears(dto, actor)
  }
  importClasses(
    dto: Parameters<AcademicsBulkImportService["importClasses"]>[0],
    actor: Parameters<AcademicsBulkImportService["importClasses"]>[1],
  ) {
    return this.bulkImport.importClasses(dto, actor)
  }
  importCourses(
    dto: Parameters<AcademicsBulkImportService["importCourses"]>[0],
    actor: Parameters<AcademicsBulkImportService["importCourses"]>[1],
  ) {
    return this.bulkImport.importCourses(dto, actor)
  }

  importStudents(
    dto: Parameters<AcademicsBulkImportService["importStudents"]>[0],
    actor: Parameters<AcademicsBulkImportService["importStudents"]>[1],
  ) {
    return this.bulkImport.importStudents(dto, actor)
  }
  createTerm(yearId: string, dto: CreateTermDto) { return this.years.createTerm(yearId, dto) }
  updateTerm(termId: string, body: Parameters<AcademicsYearsService["updateTerm"]>[1]) {
    return this.years.updateTerm(termId, body)
  }
  deleteTerm(termId: string) { return this.years.deleteTerm(termId) }
  assignClassAcademicYear(classId: string, academicYearId: string | null) {
    return this.years.assignClassAcademicYear(classId, academicYearId)
  }

  // ---- Cohorts, subjects & student attendance ----
  listSubjects() { return this.cohorts.listSubjects() }
  listCohorts(academicYearId?: string) { return this.cohorts.listCohorts(academicYearId) }
  getCohortSubjects(classId: string) { return this.cohorts.getCohortSubjects(classId) }
  getSubjectSessions(classId: string, courseId: string, date?: string, month?: string) {
    return this.cohorts.getSubjectSessions(classId, courseId, date, month)
  }
  createSubjectSession(classId: string, courseId: string, dto: CreateSubjectSessionDto) {
    return this.cohorts.createSubjectSession(classId, courseId, dto)
  }
  getSessionRoster(sessionId: string) { return this.cohorts.getSessionRoster(sessionId) }
  markStudents(dto: MarkStudentAttendanceDto) { return this.cohorts.markStudents(dto) }

  // ---- Teacher schedules, sessions & attendance ----
  getTeachersOverview() { return this.teachers.getTeachersOverview() }
  getTeacherSessions(
    teacherId: string,
    opts: Parameters<AcademicsTeachersService["getTeacherSessions"]>[1],
  ) {
    return this.teachers.getTeacherSessions(teacherId, opts)
  }
  getCohortTeachers(classId: string) { return this.teachers.getCohortTeachers(classId) }
  getCohortTeacherSessions(
    classId: string,
    teacherId: string,
    opts: Parameters<AcademicsTeachersService["getCohortTeacherSessions"]>[2],
  ) {
    return this.teachers.getCohortTeacherSessions(classId, teacherId, opts)
  }
  getCohortSessionsByDate(classId: string, date: string) {
    return this.teachers.getCohortSessionsByDate(classId, date)
  }
  createTeacherCoverSession(classId: string, teacherId: string, dto: CreateTeacherCoverSessionDto) {
    return this.teachers.createTeacherCoverSession(classId, teacherId, dto)
  }
  updateSession(sessionId: string, dto: UpdateSessionDto) {
    return this.teachers.updateSession(sessionId, dto)
  }
  deleteSession(sessionId: string) { return this.teachers.deleteSession(sessionId) }
  teacherSchedule(teacherId: string) { return this.teachers.teacherSchedule(teacherId) }
  teacherSessionsForDate(date: string, teacherId?: string) {
    return this.teachers.teacherSessionsForDate(date, teacherId)
  }
  updateTeacherHourlyRate(teacherId: string, hourlyRate: number | null) {
    return this.teachers.updateTeacherHourlyRate(teacherId, hourlyRate)
  }
  markTeacher(dto: MarkTeacherAttendanceDto) { return this.teachers.markTeacher(dto) }
  markTeachersBatch(records: MarkTeacherAttendanceDto[]) {
    return this.teachers.markTeachersBatch(records)
  }
  sessionsForDate(date: string) { return this.teachers.sessionsForDate(date) }

  // ---- Reports ----
  subjectStudentReport(classId: string, courseId: string, from?: string, to?: string) {
    return this.reports.subjectStudentReport(classId, courseId, from, to)
  }
  teacherHours(from: string, to: string, teacherId?: string, campusFilter?: string) {
    return this.reports.teacherHours(from, to, teacherId, campusFilter)
  }
  studentsReport(from: string, to: string, classId?: string) {
    return this.reports.studentsReport(from, to, classId)
  }
  studentSummary(studentId: number, from: string, to: string) {
    return this.reports.studentSummary(studentId, from, to)
  }

  // ---- Student Attendance Workflow ----
  workflowMeta() { return this.workflow.workflowMeta() }
  workflowPeriods(classId: string, date: string) { return this.workflow.workflowPeriods(classId, date) }
  workflowRoster(opts: Parameters<AcademicsWorkflowService["workflowRoster"]>[0]) {
    return this.workflow.workflowRoster(opts)
  }
  workflowSubmit(body: Parameters<AcademicsWorkflowService["workflowSubmit"]>[0]) {
    return this.workflow.workflowSubmit(body)
  }
  workflowCancel(body: Parameters<AcademicsWorkflowService["workflowCancel"]>[0]) {
    return this.workflow.workflowCancel(body)
  }
  workflowCoverage(date: string) { return this.workflow.workflowCoverage(date) }
  workflowMonth(classId: string, month: string) { return this.workflow.workflowMonth(classId, month) }
  workflowMonthSave(body: Parameters<AcademicsWorkflowService["workflowMonthSave"]>[0]) {
    return this.workflow.workflowMonthSave(body)
  }
  workflowStudentReport(studentId: number, month: string) {
    return this.workflow.workflowStudentReport(studentId, month)
  }
  workflowLive(classId: string, month: string) { return this.workflow.workflowLive(classId, month) }
}
