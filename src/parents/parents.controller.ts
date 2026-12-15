import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { CurrentScope } from "../common/decorators/current-scope.decorator"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { type RequestScope, ScopeGuard } from "../common/guards/scope.guard"
import { CreateParentDto } from "./dto/create-parent.dto"
import { ParentsService } from "./parents.service"

@ApiTags("parents")
@UseGuards(JwtAuthGuard, RolesGuard, ScopeGuard)
@Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
@Controller("parents")
export class ParentsController {
  constructor(private readonly parentsService: ParentsService) {}

  @Get()
  findAll(
    @CurrentScope() scope?: RequestScope,
    @Query("campusId") campusId?: string,
  ) {
    return this.parentsService.findAll(scope, campusId)
  }

  @Get("meta")
  getMeta(
    @CurrentScope() scope?: RequestScope,
    @Query("campusId") campusId?: string,
  ) {
    return this.parentsService.getMeta(scope, campusId)
  }

  @Post()
  create(
    @Body() dto: CreateParentDto,
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.parentsService.create(dto, scope)
  }

  @Delete(":id")
  remove(
    @Param("id") id: string,
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.parentsService.remove(id, scope)
  }
}
