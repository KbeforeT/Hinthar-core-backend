import { Module } from "@nestjs/common"
import { ConfigModule } from "@nestjs/config"
import { APP_GUARD } from "@nestjs/core"
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler"
import { HealthController } from "./health.controller"
import { PrismaModule } from "./prisma/prisma.module"
import { AuthModule } from "./auth/auth.module"
import { UsersModule } from "./users/users.module"
import { ResourcesModule } from "./resources/resources.module"
import { AdmissionsModule } from "./admissions/admissions.module"
import { SchedulingModule } from "./scheduling/scheduling.module"
import { CheckInModule } from "./checkin/checkin.module"
import { ExamsModule } from "./exams/exams.module"
import { PayrollModule } from "./payroll/payroll.module"
import { PaymentsModule } from "./payments/payments.module"

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
    PrismaModule,
    AuthModule,
    UsersModule,
    ResourcesModule,
    AdmissionsModule,
    SchedulingModule,
    CheckInModule,
    ExamsModule,
    PayrollModule,
    PaymentsModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
