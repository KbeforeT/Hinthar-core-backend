import { Module } from "@nestjs/common"
import { AcademicsCohortsService } from "./academics-cohorts.service"
import { AcademicsController } from "./academics.controller"
import { AcademicsReportsService } from "./academics-reports.service"
import { AcademicsService } from "./academics.service"
import { AcademicsTeacherAttendanceService } from "./academics-teacher-attendance.service"
import { AcademicsTeacherSessionsService } from "./academics-teacher-sessions.service"
import { AcademicsTeachersService } from "./academics-teachers.service"
import { AcademicsWorkflowService } from "./academics-workflow.service"
import { AcademicsYearsService } from "./academics-years.service"

@Module({
  controllers: [AcademicsController],
  providers: [
    AcademicsYearsService,
    AcademicsCohortsService,
    AcademicsTeacherAttendanceService,
    AcademicsTeacherSessionsService,
    AcademicsTeachersService,
    AcademicsReportsService,
    AcademicsWorkflowService,
    AcademicsService,
  ],
  exports: [AcademicsService],
})
export class AcademicsModule {}
