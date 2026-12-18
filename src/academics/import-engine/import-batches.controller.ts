import {
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import type { Response } from "express"
import { Roles } from "../../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard"
import { RolesGuard } from "../../common/guards/roles.guard"
import { ScopeGuard } from "../../common/guards/scope.guard"
import { ImportEngineService } from "./import-engine.service"
import { ImportActor, ImportKind } from "./import-engine.types"
import { FullWorkbookImportHandler } from "./workbook-import.handler"

interface AuthenticatedReq {
  user?: { userId?: number; email?: string; role?: string; campusId?: string | null }
  scope?: { campusId?: string | null }
  ip?: string
}

function toActor(req: AuthenticatedReq): ImportActor {
  return {
    actorId: req?.user?.userId ?? null,
    actorEmail: req?.user?.email ?? null,
    actorRole: req?.user?.role ?? null,
    campusId: req?.scope?.campusId ?? req?.user?.campusId ?? null,
    ip: req?.ip ?? null,
  }
}

@ApiTags("Import Batches")
@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)
@Controller("academics")
export class ImportBatchesController {
  constructor(
    private readonly engine: ImportEngineService,
    private readonly workbookHandler: FullWorkbookImportHandler,
  ) {}

  @Get("import-batches")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  listBatches(
    @Query("kind") kind?: string,
    @Query("status") status?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
    @Req() req?: AuthenticatedReq,
  ) {
    return this.engine.listBatches(
      {
        kind,
        status,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      },
      toActor(req ?? {}),
    )
  }

  @Get("import-batches/entity-history")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  entityHistory(
    @Query("entityType") entityType: string,
    @Query("entityId") entityId: string,
    @Req() req?: AuthenticatedReq,
  ) {
    return this.engine.entityHistory(entityType || "STUDENT", entityId || "", toActor(req ?? {}))
  }

  @Get("import-batches/:id")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  getBatch(@Param("id") id: string, @Req() req?: AuthenticatedReq) {
    return this.engine.getBatch(id, toActor(req ?? {}))
  }

  @Get("import-batches/:id/rows")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  listRows(
    @Param("id") id: string,
    @Query("status") status?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
    @Req() req?: AuthenticatedReq,
  ) {
    return this.engine.listBatchRows(
      id,
      {
        status,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      },
      toActor(req ?? {}),
    )
  }

  @Get("import-batches/:id/errors.csv")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  async errorsCsv(
    @Param("id") id: string,
    @Req() req: AuthenticatedReq,
    @Res() res: Response,
  ) {
    const { filename, buffer } = await this.engine.exportErrorsCsv(id, toActor(req))
    res.setHeader("Content-Type", "text/csv; charset=utf-8")
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`)
    res.send(buffer)
  }

  @Post("import-batches/:id/revert")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN)
  revertBatch(@Param("id") id: string, @Req() req: AuthenticatedReq) {
    return this.engine.revert(id, toActor(req))
  }

  @Get("import/templates/:kind")
  @Roles(StaffRole.ADMIN, StaffRole.ACADEMIC_ADMIN, StaffRole.STUDENT_SERVICE_ADMIN)
  async downloadTemplate(@Param("kind") kind: string, @Res() res: Response) {
    if (kind.toLowerCase() === "full-workbook.xlsx" || kind.toLowerCase() === "full-workbook") {
      const buf = await this.workbookHandler.buildWorkbookTemplateBuffer()
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      res.setHeader("Content-Disposition", 'attachment; filename="full-workbook.xlsx"')
      res.send(buf)
      return
    }
    const map: Record<string, ImportKind> = {
      students: "STUDENTS",
      "academic-years": "ACADEMIC_YEARS",
      years: "ACADEMIC_YEARS",
      terms: "TERMS",
      "calendar-events": "CALENDAR_EVENTS",
      classes: "CLASSES",
      courses: "COURSES",
      teachers: "TEACHERS",
      timetable: "TIMETABLE",
    }
    const resolved = map[kind.toLowerCase()] ?? (kind.toUpperCase() as ImportKind)
    const tpl = this.engine.getTemplate(resolved)
    res.setHeader("Content-Type", tpl.contentType)
    res.setHeader("Content-Disposition", `attachment; filename="${tpl.filename}"`)
    res.send(tpl.content)
  }
}
