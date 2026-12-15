import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common"
import { StaffRole } from "@prisma/client"
import { CurrentScope } from "../../common/decorators/current-scope.decorator"
import { Roles } from "../../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard"
import { RolesGuard } from "../../common/guards/roles.guard"
import { ScopeGuard, type RequestScope } from "../../common/guards/scope.guard"
import {
  BulkImportStudentsDto,
  CreateStudentDto,
  FreezeStudentDto,
} from "./dto/students.dto"
import { StudentsService } from "./students.service"

@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)
@Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
@Controller("students")
export class StudentsController {
  constructor(private readonly studentsService: StudentsService) {}

  @Get()
  findAll(
    @CurrentScope() scope?: RequestScope,
    @Query("includeFrozen") includeFrozen?: string,
  ) {
    const include = includeFrozen !== "false"
    return this.studentsService.findAll(scope, include)
  }

  @Post()
  create(@Body() dto: CreateStudentDto, @CurrentScope() scope?: RequestScope) {
    return this.studentsService.create(dto, scope)
  }

  @Post("bulk-import")
  bulkImport(@Body() dto: BulkImportStudentsDto, @CurrentScope() scope?: RequestScope) {
    return this.studentsService.bulkImport(dto, scope)
  }

  @Post(":id/rotate-token")
  rotateToken(@Param("id", ParseIntPipe) id: number) {
    return this.studentsService.rotateToken(id)
  }

  @Post(":id/freeze")
  setFrozen(@Param("id", ParseIntPipe) id: number, @Body() dto: FreezeStudentDto) {
    return this.studentsService.setFrozen(id, dto)
  }
}
