import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { ApplicationStatus, PlacementApprovalStatus, StaffRole } from "@prisma/client"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import {
  CreatePlacementQuestionDto,
  ReviewApplicationDto,
  ReviewPlacementTestDto,
  SubmitApplicationDto,
  SubmitPlacementTestDto,
} from "./admissions.dto"
import { AdmissionsService } from "./admissions.service"

@ApiTags("admissions")
@Controller("admissions")
export class AdmissionsController {
  constructor(private readonly admissionsService: AdmissionsService) {}

  // ===== PUBLIC ONLINE MCQ PLACEMENT TEST =====

  @Get("placement-questions/public")
  listPublicQuestions(
    @Query("levelId") levelId?: string,
    @Query("majorId") majorId?: string,
  ) {
    return this.admissionsService.listQuestions(levelId, majorId, false)
  }

  @Post("placement-tests/submit")
  submitPlacementTest(@Body() dto: SubmitPlacementTestDto) {
    return this.admissionsService.submitPlacementTest(dto)
  }

  @Get("placement-tests/:id/result")
  getPlacementTestResult(@Param("id") id: string) {
    return this.admissionsService.getPlacementTestResultPublic(id)
  }

  @Post("applications")
  submitApplication(@Body() dto: SubmitApplicationDto) {
    return this.admissionsService.submitApplication(dto)
  }

  // ===== ACADEMIC: QUESTION BANK & PLACEMENT REVIEW =====

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.SUPER_ADMIN, StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  @Get("placement-questions")
  listQuestionsAdmin(
    @Query("levelId") levelId?: string,
    @Query("majorId") majorId?: string,
  ) {
    return this.admissionsService.listQuestions(levelId, majorId, true)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.SUPER_ADMIN, StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  @Post("placement-questions")
  createQuestion(@Body() dto: CreatePlacementQuestionDto) {
    return this.admissionsService.createQuestion(dto)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.SUPER_ADMIN, StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  @Delete("placement-questions/:id")
  deleteQuestion(@Param("id") id: string) {
    return this.admissionsService.deleteQuestion(id)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(
    StaffRole.SUPER_ADMIN,
    StaffRole.ADMIN,
    StaffRole.ACADEMIC_ADMIN,
    StaffRole.STUDENT_SERVICE_ADMIN,
  )
  @Get("placement-tests")
  listPlacementTests(@Query("status") status?: PlacementApprovalStatus) {
    return this.admissionsService.listPlacementTests(status)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.SUPER_ADMIN, StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  @Patch("placement-tests/:id/review")
  reviewPlacementTest(
    @Param("id") id: string,
    @Body() dto: ReviewPlacementTestDto,
    @Req() req: { user?: { id?: number; sub?: number } },
  ) {
    const reviewerId = Number(req.user?.id ?? req.user?.sub ?? 0)
    return this.admissionsService.reviewPlacementTest(id, dto, reviewerId)
  }

  // ===== STUDENT SERVICE: APPLICATION REVIEW & NON-DESTRUCTIVE ENROLLMENT =====

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.SUPER_ADMIN, StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  @Get("applications")
  listApplications(@Query("status") status?: ApplicationStatus) {
    return this.admissionsService.listApplications(status)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.SUPER_ADMIN, StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  @Patch("applications/:id/review")
  reviewApplication(
    @Param("id") id: string,
    @Body() dto: ReviewApplicationDto,
    @Req() req: { user?: { id?: number; sub?: number } },
  ) {
    const processorId = Number(req.user?.id ?? req.user?.sub ?? 0)
    return this.admissionsService.reviewApplication(id, dto, processorId)
  }
}
