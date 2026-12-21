import { Module } from "@nestjs/common"
import { PeriodRecordsController } from "./period-records.controller"
import { PeriodRecordsScheduler } from "./period-records.scheduler"
import { PeriodRecordsService } from "./period-records.service"

@Module({
  controllers: [PeriodRecordsController],
  providers: [PeriodRecordsService, PeriodRecordsScheduler],
  exports: [PeriodRecordsService],
})
export class PeriodRecordsModule {}
