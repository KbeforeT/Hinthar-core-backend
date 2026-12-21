import { TeachersModule } from "./teachers/teachers.module"
import { CampusesModule } from "./campuses/campuses.module"
import { GuidesModule } from "./guides/guides.module"
import { ClassesModule } from "./classes/classes.module"
import { ParentsModule } from "./parents/parents.module"
import { StudentManagementModule } from "./student-management/student-management.module"
import { CoursesModule } from "./courses/courses.module"
import { MajorsModule } from "./majors/majors.module"
import { LevelsModule } from "./levels/levels.module"
import { SchedulesModule } from "./schedules/schedules.module"
import { AcademicsModule } from "./academics/academics.module"
import { CardCoversModule } from "./card-covers/card-covers.module"
import { EventsModule } from "./events/events.module"
import { AuditModule } from "./audit/audit.module"
import { FinanceModule } from "./finance/finance.module"
import { GradingModule } from "./grading/grading.module"
import { PortalModule } from "./portal/portal.module"
import { Module } from "@nestjs/common"
import { HealthController } from "./health.controller"
import { APP_GUARD } from "@nestjs/core"
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler"
import { ConfigModule } from "@nestjs/config"
import { PrismaModule } from "./prisma/prisma.module"
import { AuthModule } from "./modules/auth/auth.module"
import { StudentsModule } from "./modules/students/students.module"
import { AttendanceModule } from "./modules/attendance/attendance.module"
import { CommunicationsModule } from "./modules/communications/communications.module"
import { ReportsModule } from "./reports/reports.module"
import { PeriodRecordsModule } from "./records/period-records.module"
import { TeachingHoursModule } from "./teaching-hours/teaching-hours.module"
import { AdmissionsModule } from "./admissions/admissions.module"

@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
    CampusesModule,
    GuidesModule,
    TeachersModule,
    ClassesModule,
    ParentsModule,
    StudentManagementModule,
    CoursesModule,
    MajorsModule,
    LevelsModule,
    SchedulesModule,
    AcademicsModule,
    CardCoversModule,
    EventsModule,
    AuditModule,
    FinanceModule,
    GradingModule,
    PortalModule,
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AuthModule,
    StudentsModule,
    AttendanceModule,
    CommunicationsModule,
    ReportsModule,
    PeriodRecordsModule,
    TeachingHoursModule,
    AdmissionsModule,
    // Future modules plug in cleanly right here:
    // EnrollmentsModule,
    // WalletModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}