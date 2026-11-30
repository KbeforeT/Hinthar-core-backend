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
import { AttendanceService } from "./attendance.service"
import {
  ArchiveDailyDto,
  BulkDeleteCheckInsDto,
  CommitCheckInDto,
  EnqueueScanDto,
} from "./dto/attendance.dto"

@Controller("attendance")
export class AttendanceController {
  constructor(private readonly attendanceService: AttendanceService) {}

  // Public Kiosk & Reception Endpoints (Station 1 & Station 2)
  @Get("pending")
  getPending() {
    return this.attendanceService.getPendingQueue()
  }

  @Post("pending")
  enqueueScan(@Body() dto: EnqueueScanDto) {
    return this.attendanceService.enqueueScan(dto)
  }

  @Delete("pending/:id")
  removePending(@Param("id") id: string) {
    return this.attendanceService.removePending(id)
  }

  @Post("commit")
  commitCheckIn(@Body() dto: CommitCheckInDto) {
    return this.attendanceService.commitCheckIn(dto)
  }

  // Protected Admin Dashboard Endpoints (Station 3)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Get("roll")
  getRoll(@Query("date") date?: string) {
    return this.attendanceService.getDailyRoll(date)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Delete("records/:id")
  deleteRecord(@Param("id", ParseIntPipe) id: number) {
    return this.attendanceService.deleteCheckIn(id)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Post("records/bulk-delete")
  bulkDeleteRecords(@Body() dto: BulkDeleteCheckInsDto) {
    return this.attendanceService.bulkDeleteCheckIns(dto)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Get("history")
  getHistory() {
    return this.attendanceService.getArchives()
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Post("history/archive")
  archiveDaily(@Body() dto: ArchiveDailyDto) {
    return this.attendanceService.createArchive(dto)
  }
}
