import { Module } from "@nestjs/common"
import { SchedulesController } from "./schedules.controller"
import { SchedulesService } from "./schedules.service"
import { SchedulesSessionsService } from "./schedules-sessions.service"
import { SchedulesVersioningService } from "./schedules-versioning.service"

@Module({
  controllers: [SchedulesController],
  providers: [SchedulesService, SchedulesSessionsService, SchedulesVersioningService],
  exports: [SchedulesService],
})
export class SchedulesModule {}
