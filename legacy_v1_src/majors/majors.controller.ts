import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { CreateMajorDto, UpdateMajorDto } from "./dto/create-major.dto"
import { MajorsService } from "./majors.service"

@ApiTags("majors")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.ACADEMIC_ADMIN)
@Controller("majors")
export class MajorsController {
  constructor(private readonly majorsService: MajorsService) {}

  @Get()
  findAll() {
    return this.majorsService.findAll()
  }

  @Get("meta")
  getMeta() {
    return this.majorsService.getMeta()
  }

  @Post()
  create(@Body() dto: CreateMajorDto) {
    return this.majorsService.create(dto)
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateMajorDto) {
    return this.majorsService.update(id, dto)
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.majorsService.remove(id)
  }
}
