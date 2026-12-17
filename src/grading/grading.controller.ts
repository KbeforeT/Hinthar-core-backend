import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { CurrentScope } from "../common/decorators/current-scope.decorator"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { resolveScopedCampusId, ScopeGuard, type RequestScope } from "../common/guards/scope.guard"
import { CreateExamDto, CreateGradeSystemDto } from "./dto/grading.dto"
import { GradingService } from "./grading.service"

@ApiTags("grading")
@Controller("grading")
@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)
@Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.TEACHER)
export class GradingController {
  constructor(private readonly svc: GradingService) {}

  @Get("systems")
  listGradeSystems() {
    return this.svc.listGradeSystems()
  }

  @Post("systems")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  createGradeSystem(@Body() dto: CreateGradeSystemDto) {
    return this.svc.createGradeSystem(dto)
  }

  @Delete("systems/:id")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  deleteGradeSystem(@Param("id") id: string) {
    return this.svc.deleteGradeSystem(id)
  }

  @Get("exams")
  listExams(
    @Query("campusId") campusId?: string,
    @Query("academicYearId") academicYearId?: string,
    @Query("levelId") levelId?: string,
    @Query("classId") classId?: string,
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.svc.listExams({
      campusId: resolveScopedCampusId(scope, campusId),
      academicYearId: academicYearId?.trim() || undefined,
      levelId: levelId?.trim() || undefined,
      classId: classId?.trim() || undefined,
    })
  }

  @Post("exams")
  createExam(@Body() dto: CreateExamDto, @CurrentScope() scope?: RequestScope) {
    return this.svc.createExam(dto, scope)
  }

  @Patch("exams/:id/lock")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  toggleExamLock(
    @Param("id") id: string,
    @Body() body: { isLocked: boolean },
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.svc.toggleExamLock(id, body.isLocked, scope)
  }

  @Delete("exams/:id")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  deleteExam(@Param("id") id: string, @CurrentScope() scope?: RequestScope) {
    return this.svc.deleteExam(id, scope)
  }

  @Get("exams/:id/marks")
  getExamMarks(@Param("id") id: string, @CurrentScope() scope?: RequestScope) {
    return this.svc.getExamMarks(id, scope)
  }

  @Post("exams/:id/marks")
  saveExamMarks(
    @Param("id") id: string,
    @Body() body: { marks: { studentId: number; obtainedMarks: number; remark?: string }[] },
    @Req() req: { user?: { email?: string } },
    @CurrentScope() scope?: RequestScope,
  ) {
    return this.svc.saveExamMarks(id, body.marks || [], req.user?.email || null, scope)
  }
}
