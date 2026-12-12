import { Module } from "@nestjs/common"
import { CardCoversController } from "./card-covers.controller"
import { CardCoversService } from "./card-covers.service"

@Module({
  controllers: [CardCoversController],
  providers: [CardCoversService],
})
export class CardCoversModule {}
