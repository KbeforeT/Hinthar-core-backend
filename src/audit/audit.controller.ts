import { Controller, Get, Query, UseGuards } from "@nestjs/common"
import { StaffRole } from "@prisma/client"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { AuditService } from "./audit.service"

@Controller("audit-logs")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(StaffRole.ADMIN)
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  findRecent(
    @Query("entity") entity?: string,
    @Query("limit") limit?: string,
  ) {
    return this.auditService.findRecent({
      entity: entity?.trim() || undefined,
      limit: limit ? Number(limit) : 50,
    })
  }
}
