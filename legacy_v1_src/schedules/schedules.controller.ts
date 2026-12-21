import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common"
import { ApiQuery, ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { ScopeGuard } from "../common/guards/scope.guard"
import {
  BatchSyncSchedulesDto,
  CreateScheduleDto,
  UpdateScheduleSessionDto,
  UpdateScheduleSlotDto,
} from "./dto/create-schedule.dto"
import { SchedulesService } from "./schedules.service"

@ApiTags("schedules")
@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)
@Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
@Controller("schedules")
export class SchedulesController {
  constructor(private readonly schedulesService: SchedulesService) {}

  @Get()
  @ApiQuery({ name: "dayOfWeek", required: false, type: Number })
  @ApiQuery({ name: "status", required: false, type: String })
  @ApiQuery({ name: "page", required: false, type: Number })
  @ApiQuery({ name: "limit", required: false, type: Number })
  findAll(
    @Query("dayOfWeek") dayOfWeek?: string,
    @Query("status") status?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
  ) {
    return this.schedulesService.findAll(
      dayOfWeek ? Number(dayOfWeek) : undefined,
      status,
      { page, limit },
    )
  }

  @Get("meta")
  getMeta() {
    return this.schedulesService.getMeta()
  }

  @Get("student/:studentId")
  findByStudent(@Param("studentId") studentId: string) {
    return this.schedulesService.findByStudent(Number(studentId))
  }

  @Get("teacher/:teacherId")
  findByTeacher(@Param("teacherId") teacherId: string) {
    return this.schedulesService.findByTeacher(teacherId)
  }

  @Post("generate")
  generateSessions(@Body() body: { fromDate: string; toDate: string; classId?: string }) {
    return this.schedulesService.generateSessions(body.fromDate, body.toDate, body.classId)
  }

  @Post("batch")
  batchSync(@Body() body: BatchSyncSchedulesDto) {
    return this.schedulesService.batchSync(body)
  }

  @Patch("sessions/:sessionId")
  updateSession(@Param("sessionId") sessionId: string, @Body() body: UpdateScheduleSessionDto) {
    return this.schedulesService.updateSession(sessionId, body)
  }

  @Delete("sessions/:sessionId")
  removeSession(@Param("sessionId") sessionId: string) {
    return this.schedulesService.removeSession(sessionId)
  }

  @Post("stage")
  stageCreate(@Body() dto: CreateScheduleDto & { effectiveFrom?: string }) {
    return this.schedulesService.stageCreate(dto)
  }

  @Post(":id/stage-update")
  stageUpdate(@Param("id") id: string, @Body() body: UpdateScheduleSlotDto) {
    return this.schedulesService.stageUpdate(id, body)
  }

  @Post(":id/stage-delete")
  stageDelete(@Param("id") id: string, @Body("effectiveFrom") effectiveFrom?: string) {
    return this.schedulesService.stageDelete(id, effectiveFrom)
  }

  @Post(":id/confirm")
  confirmPending(@Param("id") id: string, @Req() req: any) {
    return this.schedulesService.confirmPending(id, req?.user?.email)
  }

  @Delete(":id/pending")
  discardPending(@Param("id") id: string) {
    return this.schedulesService.discardPending(id)
  }

  @Post(":id/restore")
  @Roles(StaffRole.ADMIN)
  restoreArchived(@Param("id") id: string) {
    return this.schedulesService.restoreArchived(id)
  }

  @Post()
  create(@Body() dto: CreateScheduleDto) {
    return this.schedulesService.create(dto)
  }

  @Get(":id/sessions")
  findSessions(@Param("id") id: string) {
    return this.schedulesService.findSessions(id)
  }

  @Patch(":id/students")
  syncStudents(@Param("id") id: string, @Body("studentIds") studentIds: number[]) {
    return this.schedulesService.syncStudents(id, studentIds || [])
  }

  @Patch(":id")
  updateSlot(@Param("id") id: string, @Body() body: UpdateScheduleSlotDto) {
    return this.schedulesService.updateSlot(id, body)
  }

  @Delete(":id")
  remove(@Param("id") id: string, @Query("effectiveFrom") effectiveFrom?: string) {
    return this.schedulesService.remove(id, effectiveFrom)
  }
}