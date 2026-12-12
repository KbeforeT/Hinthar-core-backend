import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { CreateCampusDto, UpdateCampusDto } from "./dto/create-campus.dto"
import { CampusesService } from "./campuses.service"

@ApiTags("campuses")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.FINANCE_ADMIN)
@Controller("campuses")
export class CampusesController {
  constructor(private readonly campusesService: CampusesService) {}

  @Get()
  findAll() {
    return this.campusesService.findAll()
  }

  @Post()
  create(@Body() dto: CreateCampusDto) {
    return this.campusesService.create(dto)
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateCampusDto) {
    return this.campusesService.update(id, dto)
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.campusesService.remove(id)
  }
}
