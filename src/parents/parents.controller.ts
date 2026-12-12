import { Body, Controller, Delete, Get, Param, Post, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { CreateParentDto } from "./dto/create-parent.dto"
import { ParentsService } from "./parents.service"

@ApiTags("parents")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
@Controller("parents")
export class ParentsController {
  constructor(private readonly parentsService: ParentsService) {}

  @Get()
  findAll() {
    return this.parentsService.findAll()
  }

  @Get("meta")
  getMeta() {
    return this.parentsService.getMeta()
  }

  @Post()
  create(@Body() dto: CreateParentDto) {
    return this.parentsService.create(dto)
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.parentsService.remove(id)
  }
}
