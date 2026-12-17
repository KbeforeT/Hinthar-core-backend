import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { CurrentScope } from "../common/decorators/current-scope.decorator"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { type RequestScope, ScopeGuard } from "../common/guards/scope.guard"
import { CreateTeacherDto, UpdateTeacherDto, UpsertTeacherLevelRatesDto } from "./dto/create-teacher.dto"
import { TeachersService } from "./teachers.service"

@ApiTags("teachers")
@UseGuards(JwtAuthGuard, RolesGuard, ScopeGuard)
@Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
@Controller("teachers")
export class TeachersController {
  constructor(private readonly teachersService: TeachersService) {}

  @Get()
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.FINANCE_ADMIN)
  findAll(
    @CurrentScope() scope?: RequestScope,
    @Query("campusId") campusId?: string,
  ) {
    return this.teachersService.findAll(scope, campusId)
  }

  @Post()
  create(
    @Body() dto: CreateTeacherDto,
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.teachersService.create(dto, scope)
  }

  @Patch(":id")
  update(
    @Param("id") id: string,
    @Body() body: UpdateTeacherDto,
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.teachersService.update(id, body, scope)
  }

  @Put(":id")
  replace(
    @Param("id") id: string,
    @Body() body: UpdateTeacherDto,
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.teachersService.update(id, body, scope)
  }

  @Put(":id/level-rates")
  @Roles(StaffRole.ADMIN, StaffRole.FINANCE_ADMIN, StaffRole.ACADEMIC_ADMIN)
  upsertLevelRates(
    @Param("id") id: string,
    @Body() body: UpsertTeacherLevelRatesDto,
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.teachersService.upsertLevelRates(id, body, scope)
  }

  @Delete(":id")
  remove(
    @Param("id") id: string,
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.teachersService.remove(id, scope)
  }
}