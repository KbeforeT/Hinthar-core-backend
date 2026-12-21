import { Injectable } from "@nestjs/common"
import {
  CreateTeacherCoverSessionDto,
  MarkTeacherAttendanceDto,
  UpdateSessionDto,
} from "./dto/academics.dto"
import { AcademicsTeacherAttendanceService } from "./academics-teacher-attendance.service"
import { AcademicsTeacherSessionsService } from "./academics-teacher-sessions.service"

/**
 * Thin facade delegating teacher attendance/payroll queries and cohort session operations
 * to focused sub-services (keeps AcademicsService & controller imports unchanged).
 */
@Injectable()
export class AcademicsTeachersService {
  constructor(
    private readonly attendance: AcademicsTeacherAttendanceService,
    private readonly sessions: AcademicsTeacherSessionsService,
  ) {}

  getTeachersOverview() {
    return this.attendance.getTeachersOverview()
  }

  getTeacherSessions(
    teacherId: string,
    opts: { mode?: string; month?: string; until?: string; classId?: string; courseId?: string },
  ) {
    return this.attendance.getTeacherSessions(teacherId, opts)
  }

  getCohortTeachers(classId: string) {
    return this.sessions.getCohortTeachers(classId)
  }

  getCohortTeacherSessions(
    classId: string,
    teacherId: string,
    opts: { mode?: string; month?: string; until?: string },
  ) {
    return this.sessions.getCohortTeacherSessions(classId, teacherId, opts)
  }

  getCohortSessionsByDate(classId: string, date: string) {
    return this.sessions.getCohortSessionsByDate(classId, date)
  }

  createTeacherCoverSession(
    classId: string,
    teacherId: string,
    dto: CreateTeacherCoverSessionDto,
  ) {
    return this.sessions.createTeacherCoverSession(classId, teacherId, dto)
  }

  updateSession(sessionId: string, dto: UpdateSessionDto) {
    return this.sessions.updateSession(sessionId, dto)
  }

  deleteSession(sessionId: string) {
    return this.sessions.deleteSession(sessionId)
  }

  teacherSchedule(teacherId: string) {
    return this.attendance.teacherSchedule(teacherId)
  }

  teacherSessionsForDate(date: string, teacherId?: string) {
    return this.attendance.teacherSessionsForDate(date, teacherId)
  }

  updateTeacherHourlyRate(teacherId: string, hourlyRate: number | null) {
    return this.attendance.updateTeacherHourlyRate(teacherId, hourlyRate)
  }

  markTeacher(dto: MarkTeacherAttendanceDto) {
    return this.attendance.markTeacher(dto)
  }

  markTeachersBatch(records: MarkTeacherAttendanceDto[]) {
    return this.attendance.markTeachersBatch(records)
  }

  sessionsForDate(date: string) {
    return this.sessions.sessionsForDate(date)
  }
}
