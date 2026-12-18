import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { ScopeGuard } from "../common/guards/scope.guard"
import { CalendarEventsService } from "./calendar-events.service"

interface AuthenticatedReq {
  user?: { userId?: number; email?: string; role?: string; campusId?: string | null }
  scope?: { campusId?: string | null }
  ip?: string
}

function toActor(req: AuthenticatedReq) {
  return {
    actorId: req?.user?.userId ?? null,
    actorEmail: req?.user?.email ?? null,
    actorRole: req?.user?.role ?? null,
    campusId: req?.scope?.campusId ?? req?.user?.campusId ?? null,
    ip: req?.ip ?? null,
  }
}

@ApiTags("Calendar Events")
@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)
@Controller("academics/calendar/events")
export class CalendarEventsController {
  constructor(private readonly svc: CalendarEventsService) {}

  @Get()
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  list(
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("academicYearId") academicYearId?: string,
    @Query("campusId") campusId?: string,
    @Query("type") type?: string,
  ) {
    return this.svc.list({ from, to, academicYearId, campusId, type })
  }

  @Post()
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  create(@Body() dto: any, @Req() req: AuthenticatedReq) {
    return this.svc.create(dto, toActor(req))
  }

  @Patch(":id")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  update(@Param("id") id: string, @Body() dto: any, @Req() req: AuthenticatedReq) {
    return this.svc.update(id, dto, toActor(req))
  }

  @Delete(":id")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  remove(@Param("id") id: string, @Req() req: AuthenticatedReq) {
    return this.svc.remove(id, toActor(req))
  }
}
