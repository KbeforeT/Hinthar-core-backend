import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common"
import { ApiQuery, ApiTags } from "@nestjs/swagger"
import { CreateScheduleDto } from "./dto/create-schedule.dto"
import { SchedulesService } from "./schedules.service"

@ApiTags("schedules")
@Controller("schedules")
export class SchedulesController {
  constructor(private readonly schedulesService: SchedulesService) {}

  @Get()
  @ApiQuery({ name: "dayOfWeek", required: false, type: Number })
  findAll(@Query("dayOfWeek") dayOfWeek?: string) {
    return this.schedulesService.findAll(dayOfWeek ? Number(dayOfWeek) : undefined)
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

  @Patch("sessions/:sessionId")
  updateSession(@Param("sessionId") sessionId: string, @Body() body: any) {
    return this.schedulesService.updateSession(sessionId, body)
  }

  @Delete("sessions/:sessionId")
  removeSession(@Param("sessionId") sessionId: string) {
    return this.schedulesService.removeSession(sessionId)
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
  updateSlot(@Param("id") id: string, @Body() body: any) {
    return this.schedulesService.updateSlot(id, body)
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.schedulesService.remove(id)
  }
}