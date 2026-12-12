import { Global, Module } from "@nestjs/common"
import { APP_INTERCEPTOR } from "@nestjs/core"
import { EventsController } from "./events.controller"
import { EventsInterceptor } from "./events.interceptor"
import { EventsService } from "./events.service"

@Global()
@Module({
  controllers: [EventsController],
  providers: [
    EventsService,
    {
      provide: APP_INTERCEPTOR,
      useClass: EventsInterceptor,
    },
  ],
  exports: [EventsService],
})
export class EventsModule {}
