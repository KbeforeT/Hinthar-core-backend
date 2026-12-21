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
import { CalendarEventsController } from "./calendar-events.controller"
import { CalendarEventsService } from "./calendar-events.service"
import { ImportBatchesController } from "./import-engine/import-batches.controller"
import { ImportEngineService } from "./import-engine/import-engine.service"
import {
  AcademicYearsImportHandler,
  CalendarEventsImportHandler,
  ClassesImportHandler,
  CoursesImportHandler,
  TeachersImportHandler,
  TermsImportHandler,
} from "./import-engine/structure-import.handlers"
import { StudentImportHandler } from "./import-engine/student-import.handler"
import { TimetableImportHandler } from "./import-engine/timetable-import.handler"
import { FullWorkbookImportHandler } from "./import-engine/workbook-import.handler"

@Module({
  imports: [TeachingHoursModule],
  controllers: [AcademicsController, ImportBatchesController, CalendarEventsController],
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
    CalendarEventsService,
    ImportEngineService,
    StudentImportHandler,
    AcademicYearsImportHandler,
    TermsImportHandler,
    CalendarEventsImportHandler,
    ClassesImportHandler,
    CoursesImportHandler,
    TeachersImportHandler,
    TimetableImportHandler,
    FullWorkbookImportHandler,
  ],
  exports: [
    AcademicsService,
    AcademicsSheetsService,
    AcademicsSheetExportService,
    AcademicsSheetImportService,
    AcademicsBulkImportService,
    ImportEngineService,
  ],
})
export class AcademicsModule {}
