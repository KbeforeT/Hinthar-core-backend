import { Module } from "@nestjs/common"
import { TeachingHoursModule } from "../teaching-hours/teaching-hours.module"
import { ReportsController } from "./reports.controller"
import { ReportsDetailService } from "./reports-detail.service"
import { ReportsService } from "./reports.service"
import { ReportsSnapshotService } from "./reports-snapshot.service"

@Module({
  imports: [TeachingHoursModule],
  controllers: [ReportsController],
  providers: [ReportsService, ReportsDetailService, ReportsSnapshotService],
  exports: [ReportsService, ReportsDetailService, ReportsSnapshotService],
})
export class ReportsModule {}
