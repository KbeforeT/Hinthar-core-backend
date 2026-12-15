import { Body, Controller, Get, Put, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { CardCoversService, UpsertCardCoverDto } from "./card-covers.service"

@ApiTags("card-covers")
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller("card-covers")
export class CardCoversController {
  constructor(private readonly cardCoversService: CardCoversService) {}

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
  @Get()
  findAll() {
    return this.cardCoversService.findAll()
  }

  @Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.ACADEMIC_ADMIN)
  @Put()
  upsert(@Body() dto: UpsertCardCoverDto) {
    return this.cardCoversService.upsert(dto)
  }
}
