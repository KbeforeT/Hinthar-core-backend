import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { ScopeGuard } from "../common/guards/scope.guard"
import { CreateGuideDto, MarkGuideAttendanceDto, UpdateGuideDto } from "./dto/create-guide.dto"
import { GuidesService } from "./guides.service"

@ApiTags("guides")
@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)
@Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.FINANCE_ADMIN)
@Controller("guides")
export class GuidesController {
  constructor(private readonly guidesService: GuidesService) {}

  @Get()
  findAll() {
    return this.guidesService.findAll()
  }

  @Post()
  create(@Body() dto: CreateGuideDto) {
    return this.guidesService.create(dto)
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateGuideDto) {
    return this.guidesService.update(id, dto)
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.guidesService.remove(id)
  }

  @Get("attendance/list")
  listAttendance(
    @Query("guideId") guideId?: string,
    @Query("campusId") campusId?: string,
    @Query("month") month?: string,
  ) {
    return this.guidesService.listAttendance({ guideId, campusId, month })
  }

  @Post("attendance")
  markAttendance(@Body() dto: MarkGuideAttendanceDto) {
    return this.guidesService.markAttendance(dto)
  }

  @Delete("attendance/:id")
  deleteAttendance(@Param("id") id: string) {
    return this.guidesService.deleteAttendance(id)
  }
}
