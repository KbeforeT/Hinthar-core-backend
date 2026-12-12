import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { CreateLevelDto, UpdateLevelDto } from "./dto/create-level.dto"
import { LevelsService } from "./levels.service"

@ApiTags("levels")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.ACADEMIC_ADMIN)
@Controller("levels")
export class LevelsController {
  constructor(private readonly levelsService: LevelsService) {}

  @Get()
  findAll() {
    return this.levelsService.findAll()
  }

  @Post()
  create(@Body() dto: CreateLevelDto) {
    return this.levelsService.create(dto)
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateLevelDto) {
    return this.levelsService.update(id, dto)
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.levelsService.remove(id)
  }
}
