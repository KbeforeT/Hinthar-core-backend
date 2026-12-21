import { Module } from "@nestjs/common"
import { TeachingHoursController } from "./teaching-hours.controller"
import { TeachingHoursService } from "./teaching-hours.service"

@Module({
  controllers: [TeachingHoursController],
  providers: [TeachingHoursService],
  exports: [TeachingHoursService],
})
export class TeachingHoursModule {}
