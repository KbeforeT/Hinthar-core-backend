import { Module } from "@nestjs/common"
import { TeachingHoursModule } from "../teaching-hours/teaching-hours.module"
import { AcademicsCohortsService } from "./academics-cohorts.service"
import { AcademicsController } from "./academics.controller"
import { AcademicsReportsService } from "./academics-reports.service"
import { AcademicsService } from "./academics.service"
import { AcademicsSheetExportService } from "./academics-sheet-export.service"
import { AcademicsSheetImportService } from "./academics-sheet-import.service"
import { AcademicsBulkImportService } from "./academics-bulk-import.service"
import { AcademicsSheetsService } from "./academics-sheets.service"
import { AcademicsTeacherAttendanceService } from "./academics-teacher-attendance.service"
import { AcademicsTeacherSessionsService } from "./academics-teacher-sessions.service"
import { AcademicsTeachersService } from "./academics-teachers.service"
import { AcademicsWorkflowService } from "./academics-workflow.service"
import { AcademicsYearsService } from "./academics-years.service"

@Module({
  imports: [TeachingHoursModule],
  controllers: [AcademicsController],
  providers: [
    AcademicsYearsService,
    AcademicsSheetsService,
    AcademicsSheetExportService,
    AcademicsSheetImportService,
    AcademicsBulkImportService,
    AcademicsCohortsService,
    AcademicsTeacherAttendanceService,
    AcademicsTeacherSessionsService,
    AcademicsTeachersService,
    AcademicsReportsService,
    AcademicsWorkflowService,
    AcademicsService,
  ],
  exports: [
    AcademicsService,
    AcademicsSheetsService,
    AcademicsSheetExportService,
    AcademicsSheetImportService,
    AcademicsBulkImportService,
  ],
})
export class AcademicsModule {}
