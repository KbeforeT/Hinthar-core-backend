import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, Req, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { ScopeGuard } from "../common/guards/scope.guard"
import { CreateStudentDto, ToggleFreezeStudentDto, ToggleInactiveStudentDto } from "./dto/create-student.dto"
import { StudentManagementService } from "./student-management.service"

@ApiTags("student-management")
@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)
@Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
@Controller("student-management")
export class StudentManagementController {
  constructor(private readonly service: StudentManagementService) {}

  @Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.FINANCE_ADMIN)
  @Get()
  findAll(
    @Query("page") page?: string,
    @Query("limit") limit?: string,
    @Query("q") q?: string,
  ) {
    return this.service.findAll({ page, limit, q })
  }

  @Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.FINANCE_ADMIN)
  @Get("meta")
  getMeta() {
    return this.service.getMeta()
  }

  @Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.FINANCE_ADMIN)
  @Get(":id/qr")
  getQr(@Param("id", ParseIntPipe) id: number) {
    return this.service.getQr(id)
  }

  @Post()
  create(@Body() dto: CreateStudentDto) {
    return this.service.create(dto)
  }

  @Post("promote")
  @Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.ACADEMIC_ADMIN)
  promoteStudents(
    @Body()
    body: {
      studentIds: number[]
      targetAcademicYearId: string
      targetClassId?: string
      targetLevelId?: string
      targetMajorId?: string
      targetCampusId?: string
      notes?: string
    }
  ) {
    return this.service.promoteStudents(body)
  }

  @Patch(":id/regenerate-qr")
  regenerateQr(@Param("id", ParseIntPipe) id: number) {
    return this.service.regenerateQr(id)
  }

  @Patch(":id")
  updateStudent(@Param("id", ParseIntPipe) id: number, @Body() body: Record<string, any>) {
    return this.service.updateStudent(id, body)
  }

  @Patch(":id/freeze")
  setFrozen(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: ToggleFreezeStudentDto,
    @Req() req: { user?: { email?: string } },
  ) {
    return this.service.setFrozen(id, dto, req.user?.email)
  }

  @Patch(":id/inactive")
  @Roles(StaffRole.ADMIN)
  setInactive(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: ToggleInactiveStudentDto,
    @Req()
    req: {
      ip?: string
      user?: { userId?: number; email?: string; role?: string; campusId?: string | null }
      scope?: { campusId?: string | null }
    },
  ) {
    return this.service.setInactive(id, dto, {
      actorId: req?.user?.userId ?? null,
      actorEmail: req?.user?.email ?? null,
      actorRole: req?.user?.role ?? null,
      campusId: req?.scope?.campusId ?? req?.user?.campusId ?? null,
      ip: req?.ip ?? null,
    })
  }

  @Delete(":id")
  remove(@Param("id", ParseIntPipe) id: number) {
    return this.service.remove(id)
  }
}
