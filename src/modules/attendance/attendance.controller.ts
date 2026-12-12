import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common"
import { StaffRole } from "@prisma/client"
import { Roles } from "../../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard"
import { RolesGuard } from "../../common/guards/roles.guard"
import { ScopeGuard } from "../../common/guards/scope.guard"
import { AttendanceService } from "./attendance.service"
import {
  ArchiveDailyDto,
  BulkDeleteCheckInsDto,
  CommitCheckInDto,
  EnqueueScanDto,
} from "./dto/attendance.dto"

@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)
@Controller("attendance")
export class AttendanceController {
  constructor(private readonly attendanceService: AttendanceService) {}

  // Station 1 & Station 2 (Gate Kiosk & Reception)
  @Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.RECEPTION)
  @Get("pending")
  getPending() {
    return this.attendanceService.getPendingQueue()
  }

  @Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.RECEPTION, StaffRole.GATE_KIOSK)
  @Post("pending")
  enqueueScan(@Body() dto: EnqueueScanDto) {
    return this.attendanceService.enqueueScan(dto)
  }

  @Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.RECEPTION)
  @Delete("pending/:id")
  removePending(@Param("id") id: string) {
    return this.attendanceService.removePending(id)
  }

  @Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.RECEPTION)
  @Post("commit")
  commitCheckIn(@Body() dto: CommitCheckInDto) {
    return this.attendanceService.commitCheckIn(dto)
  }

  // Protected Admin Dashboard Endpoints (Station 3)
  @Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  @Get("roll")
  getRoll(@Query("date") date?: string) {
    return this.attendanceService.getDailyRoll(date)
  }

  @Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  @Delete("records/:id")
  deleteRecord(@Param("id", ParseIntPipe) id: number) {
    return this.attendanceService.deleteCheckIn(id)
  }

  @Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  @Post("records/bulk-delete")
  bulkDeleteRecords(@Body() dto: BulkDeleteCheckInsDto) {
    return this.attendanceService.bulkDeleteCheckIns(dto)
  }

  @Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  @Get("history")
  getHistory() {
    return this.attendanceService.getArchives()
  }

  @Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  @Post("history/archive")
  archiveDaily(@Body() dto: ArchiveDailyDto) {
    return this.attendanceService.createArchive(dto)
  }
}
