import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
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
  InactiveStudentDto,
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
  setFrozen(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: FreezeStudentDto,
    @Req() req: { user?: { email?: string } },
  ) {
    return this.studentsService.setFrozen(id, dto, req.user?.email)
  }

  @Post(":id/inactive")
  @Roles(StaffRole.ADMIN)
  setInactive(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: InactiveStudentDto,
    @Req()
    req: {
      ip?: string
      user?: { userId?: number; email?: string; role?: string; campusId?: string | null }
      scope?: { campusId?: string | null }
    },
  ) {
    return this.studentsService.setInactive(id, dto, {
      actorId: req?.user?.userId ?? null,
      actorEmail: req?.user?.email ?? null,
      actorRole: req?.user?.role ?? null,
      campusId: req?.scope?.campusId ?? req?.user?.campusId ?? null,
      ip: req?.ip ?? null,
    })
  }
}
