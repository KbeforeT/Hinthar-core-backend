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
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard"
import { RolesGuard } from "../../common/guards/roles.guard"
import { ScopeGuard, type RequestScope } from "../../common/guards/scope.guard"
import { Roles } from "../../common/decorators/roles.decorator"
import { CommunicationsService } from "./communications.service"
import {
  CreateAnnouncementDto,
  CreateStudentNoticeDto,
  UpdateAnnouncementDto,
  UpdateStudentNoticeStatusDto,
} from "./dto/communications.dto"

type ScopedRequest = { scope?: RequestScope }

/**
 * Confirmed policy:
 * - Only STUDENT_SERVICE_ADMIN (plus ADMIN / SUPER_ADMIN via RolesGuard hierarchy).
 * - TEACHER and other operational roles are strictly denied (403).
 */
@ApiTags("communications")
@ApiBearerAuth()
@Controller("communications")
@UseGuards(JwtAuthGuard, RolesGuard, ScopeGuard)
@Roles(StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.ADMIN)
export class CommunicationsController {
  constructor(private readonly service: CommunicationsService) {}

  @Get("announcements")
  listAnnouncements(
    @Req() req: ScopedRequest,
    @Query("status") status?: string,
    @Query("campusId") campusId?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
    @Query("q") q?: string,
  ) {
    return this.service.listAnnouncements(req.scope, status, campusId, { page, limit, q })
  }

  @Post("announcements")
  createAnnouncement(@Req() req: ScopedRequest, @Body() dto: CreateAnnouncementDto) {
    return this.service.createAnnouncement(dto, req.scope)
  }

  @Patch("announcements/:id")
  updateAnnouncement(
    @Req() req: ScopedRequest,
    @Param("id") id: string,
    @Body() dto: UpdateAnnouncementDto,
  ) {
    return this.service.updateAnnouncement(id, dto, req.scope)
  }

  @Post("announcements/:id/publish")
  publishAnnouncement(@Req() req: ScopedRequest, @Param("id") id: string) {
    return this.service.publishAnnouncement(id, req.scope)
  }

  @Delete("announcements/:id")
  deleteAnnouncement(@Req() req: ScopedRequest, @Param("id") id: string) {
    return this.service.deleteAnnouncement(id, req.scope)
  }

  @Get("student-notices")
  listStudentNotices(
    @Req() req: ScopedRequest,
    @Query("studentId") studentId?: string,
    @Query("status") status?: string,
    @Query("campusId") campusId?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
    @Query("q") q?: string,
  ) {
    const parsedStudentId =
      studentId && /^\d+$/.test(studentId) ? Number(studentId) : undefined
    return this.service.listStudentNotices(req.scope, parsedStudentId, status, campusId, {
      page,
      limit,
      q,
    })
  }

  @Post("student-notices")
  createStudentNotice(@Req() req: ScopedRequest, @Body() dto: CreateStudentNoticeDto) {
    return this.service.createStudentNotice(dto, req.scope)
  }

  @Patch("student-notices/:id/status")
  updateStudentNoticeStatus(
    @Req() req: ScopedRequest,
    @Param("id") id: string,
    @Body() dto: UpdateStudentNoticeStatusDto,
  ) {
    return this.service.updateStudentNoticeStatus(id, dto, req.scope)
  }

  @Delete("student-notices/:id")
  deleteStudentNotice(@Req() req: ScopedRequest, @Param("id") id: string) {
    return this.service.deleteStudentNotice(id, req.scope)
  }
}
