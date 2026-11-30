import { TeachersModule } from "./teachers/teachers.module"
import { ClassesModule } from "./classes/classes.module"
import { ParentsModule } from "./parents/parents.module"
import { StudentManagementModule } from "./student-management/student-management.module"
import { CoursesModule } from "./courses/courses.module"
import { MajorsModule } from "./majors/majors.module"
import { LevelsModule } from "./levels/levels.module"
import { SchedulesModule } from "./schedules/schedules.module"
import { Module } from "@nestjs/common"
import { ConfigModule } from "@nestjs/config"
import { PrismaModule } from "./prisma/prisma.module"
import { AuthModule } from "./modules/auth/auth.module"
import { StudentsModule } from "./modules/students/students.module"
import { AttendanceModule } from "./modules/attendance/attendance.module"

@Module({
  imports: [
    TeachersModule,
    ClassesModule,
    ParentsModule,
    StudentManagementModule,
    CoursesModule,
    MajorsModule,
    LevelsModule,
    SchedulesModule,
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AuthModule,
    StudentsModule,
    AttendanceModule,
    // Future modules plug in cleanly right here:
    // EnrollmentsModule,
    // FinanceModule,
    // WalletModule,
  ],
})
export class AppModule {}