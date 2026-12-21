import { Controller, MessageEvent, Sse, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { Observable } from "rxjs"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { EventsService } from "./events.service"

@ApiTags("events")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(
  StaffRole.ADMIN,
  StaffRole.STUDENT_SERVICE_ADMIN,
  StaffRole.ACADEMIC_ADMIN,
  StaffRole.FINANCE_ADMIN,
  StaffRole.RECEPTION,
  StaffRole.GATE_KIOSK,
  StaffRole.TEACHER,
  StaffRole.STAFF,
)
@Controller("events")
export class EventsController {
  constructor(private readonly eventsService: EventsService) {}

  @Sse("stream")
  stream(): Observable<MessageEvent> {
    return this.eventsService.stream()
  }
}
