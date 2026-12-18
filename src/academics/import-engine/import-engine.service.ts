import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common"
import { AuditService } from "../../audit/audit.service"
import { PrismaService } from "../../prisma/prisma.service"
import { ParsedImportPayload, parseImportPayload } from "./import-engine.parser"
import {
  buildSafeCsvBuffer,
  canImportKind,
  canRevertKind,
  canViewBatchKind,
  ImportActor,
  ImportFileInput,
  ImportKind,
  ImportOptions,
  ImportPlan,
  MAX_ATOMIC_TX_ROWS,
  MAX_RETURNED_ERRORS,
  normalizeImportOptions,
} from "./import-engine.types"

export interface ImportKindHandler {
  kind: ImportKind
  templateVersion: string
  getTemplate(): { filename: string; content: string; contentType: string }
  plan(
    payload: ParsedImportPayload,
    options: ImportOptions,
    actor: ImportActor,
    db: any,
  ): Promise<ImportPlan>
}

@Injectable()
export class ImportEngineService {
  private readonly handlers = new Map<ImportKind, ImportKindHandler>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  registerHandler(handler: ImportKindHandler) {
    this.handlers.set(handler.kind, handler)
  }

  private getHandler(kind: ImportKind): ImportKindHandler {
    const h = this.handlers.get(kind)
    if (!h) {
      throw new BadRequestException(`Import kind ${kind} is not registered.`)
    }
    return h
  }

  getTemplate(kind: ImportKind) {
    return this.getHandler(kind).getTemplate()
  }

  async dryRun(kind: ImportKind, input: ImportFileInput, actor: ImportActor) {
    if (!canImportKind(actor.actorRole, kind)) {
      throw new ForbiddenException(`Role ${actor.actorRole ?? "UNKNOWN"} cannot import ${kind}.`)
    }
    const options = normalizeImportOptions(input)
    if (options.mode === "HISTORICAL_MIGRATION") {
      const r = (actor.actorRole || "").toUpperCase()
      if (r !== "ADMIN" && r !== "SUPER_ADMIN") {
        throw new ForbiddenException("HISTORICAL_MIGRATION mode is restricted to ADMIN.")
      }
    }

    const payload = await parseImportPayload(input, `${kind.toLowerCase()}.csv`)
    const handler = this.getHandler(kind)
    const plan = await handler.plan(payload, options, actor, this.prisma)

    const page = options.page ?? 1
    const pageSize = options.pageSize ?? 50
    const start = (page - 1) * pageSize
    const pagedRows = plan.rows.slice(start, start + pageSize).map((r) => ({
      rowNumber: r.rowNumber,
      sheetName: r.sheetName,
      entityType: r.entityType,
      entityId: r.entityId ?? null,
      action: r.action,
      message: r.message ?? null,
      changedFields: r.changedFields,
      display: r.display,
    }))

    return {
      valid: plan.errors.length === 0,
      summary: plan.summary,
      errors: plan.errors.slice(0, MAX_RETURNED_ERRORS),
      warnings: plan.warnings.slice(0, MAX_RETURNED_ERRORS),
      referenceData: plan.referenceData,
      optionsEcho: options,
      preview: {
        page,
        pageSize,
        total: plan.rows.length,
        rows: pagedRows,
      },
    }
  }

  async commit(kind: ImportKind, input: ImportFileInput, actor: ImportActor) {
    if (!canImportKind(actor.actorRole, kind)) {
      throw new ForbiddenException(`Role ${actor.actorRole ?? "UNKNOWN"} cannot import ${kind}.`)
    }
    const options = normalizeImportOptions(input)
    if (options.mode === "HISTORICAL_MIGRATION") {
      const r = (actor.actorRole || "").toUpperCase()
      if (r !== "ADMIN" && r !== "SUPER_ADMIN") {
        throw new ForbiddenException("HISTORICAL_MIGRATION mode is restricted to ADMIN.")
      }
    }

    const payload = await parseImportPayload(input, `${kind.toLowerCase()}.csv`)
    if (payload.totalDataRows > MAX_ATOMIC_TX_ROWS) {
      throw new BadRequestException(
        `File has ${payload.totalDataRows} rows, exceeding the atomic transaction limit of ${MAX_ATOMIC_TX_ROWS} rows. Split the file into smaller batches.`,
      )
    }

    const handler = this.getHandler(kind)
    const scopeYear = options.academicYearId ?? "all"
    const idempotencyKey = `${kind}:${payload.fileHash}:${scopeYear}`

    if (!options.reimportAsCorrection) {
      const existing = await this.prisma.importBatch.findFirst({
        where: { idempotencyKey, status: "COMMITTED" },
        select: { id: true, committedAt: true },
      })
      if (existing) {
        throw new ConflictException({
          message: `This file was already imported (batch ${existing.id}). Enable reimportAsCorrection to re-import.`,
          existingBatchId: existing.id,
        })
      }
    }

    const startedAt = new Date()

    const result = await this.prisma.$transaction(
      async (tx) => {
        const lockKey = `import:${kind}:${scopeYear}`
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`

        if (!options.reimportAsCorrection) {
          const dup = await tx.importBatch.findFirst({
            where: { idempotencyKey, status: "COMMITTED" },
            select: { id: true },
          })
          if (dup) {
            throw new ConflictException({
              message: `This file was already imported (batch ${dup.id}). Enable reimportAsCorrection to re-import.`,
              existingBatchId: dup.id,
            })
          }
        }

        const plan = await handler.plan(payload, options, actor, tx)
        const maxErr = options.allowPartial ? Math.max(0, options.maxErrorThreshold ?? 0) : 0
        if (plan.errors.length > maxErr) {
          throw new BadRequestException({
            message: `Validation failed with ${plan.errors.length} error(s). Fix errors before committing.`,
            summary: plan.summary,
            errors: plan.errors.slice(0, MAX_RETURNED_ERRORS),
          })
        }

        const batch = await tx.importBatch.create({
          data: {
            type: kind,
            kind,
            status: "VALIDATED",
            fileName: payload.fileName,
            fileHash: payload.fileHash,
            templateVersion: plan.templateVersion,
            academicYearId: plan.academicYearId ?? options.academicYearId ?? null,
            campusId: actor.campusId ?? null,
            importedBy: actor.actorEmail ?? "system",
            importedById: actor.actorId ?? null,
            importedByEmail: actor.actorEmail ?? null,
            rowCount: plan.summary.total,
            createdCount: plan.summary.create,
            updatedCount: plan.summary.update,
            skippedCount: plan.summary.noop,
            errorCount: plan.summary.error,
            optionsJson: JSON.stringify(options),
            idempotencyKey,
            startedAt,
          },
        })

        if (plan.executeCommit) {
          await plan.executeCommit(tx, batch.id, actor, options)
        }

        if (plan.rows.length > 0) {
          await tx.importRow.createMany({
            data: plan.rows.map((r) => ({
              batchId: batch.id,
              rowNumber: r.rowNumber,
              sheetName: r.sheetName ?? null,
              entityType: r.entityType,
              entityId: r.entityId ?? null,
              action: r.action,
              status: r.action === "ERROR" ? "FAILED" : r.action === "NOOP" ? "SKIPPED" : "COMMITTED",
              message: r.message ?? null,
              changedFieldsJson: r.changedFields.length ? JSON.stringify(r.changedFields) : null,
              beforeJson: r.before ? JSON.stringify(r.before) : null,
              afterJson: r.after ? JSON.stringify(r.after) : null,
            })),
          })
        }

        const committedAt = new Date()
        await tx.importBatch.update({
          where: { id: batch.id },
          data: { status: "COMMITTED", committedAt },
        })

        await tx.auditLog.create({
          data: {
            actorId: actor.actorId ?? null,
            actorEmail: actor.actorEmail ?? null,
            actorRole: actor.actorRole ?? null,
            campusId: actor.campusId ?? null,
            method: "POST",
            path: `/api/v1/academics/import/${kind.toLowerCase()}`,
            entity: "ImportBatch",
            entityId: batch.id,
            action: "IMPORT_COMMIT",
            ip: actor.ip ?? null,
            payloadJson: JSON.stringify({
              importBatchId: batch.id,
              kind,
              fileName: payload.fileName,
              summary: plan.summary,
              mode: options.mode ?? "STANDARD",
            }),
          },
        })

        return {
          batchId: batch.id,
          status: "COMMITTED" as const,
          summary: plan.summary,
          errors: plan.errors.slice(0, MAX_RETURNED_ERRORS),
        }
      },
      { timeout: 60000 },
    )

    return result
  }

  async listBatches(
    query: { kind?: string; status?: string; page?: number; limit?: number },
    actor: ImportActor,
  ) {
    const role = (actor.actorRole || "").trim().toUpperCase()
    const isAdminOrAcademic = role === "SUPER_ADMIN" || role === "ADMIN" || role === "ACADEMIC_ADMIN"
    const isSsa = role === "STUDENT_SERVICE_ADMIN"
    if (!isAdminOrAcademic && !isSsa) {
      throw new ForbiddenException("Insufficient permissions to view import batches.")
    }

    const page = Math.max(1, Number(query.page ?? 1))
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 25)))
    const where: Record<string, unknown> = {}
    if (query.kind) {
      if (!canViewBatchKind(role, query.kind)) {
        throw new ForbiddenException(`Role ${role} cannot view ${query.kind} batches.`)
      }
      where.kind = query.kind.toUpperCase()
    } else if (isSsa) {
      where.kind = "STUDENTS"
    }
    if (query.status) {
      where.status = query.status.toUpperCase()
    }

    const [items, total] = await Promise.all([
      this.prisma.importBatch.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          _count: { select: { rows: true, childBatches: true } },
        },
      }),
      this.prisma.importBatch.count({ where }),
    ])

    return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) }
  }

  async getBatch(batchId: string, actor: ImportActor) {
    const batch = await this.prisma.importBatch.findUnique({
      where: { id: batchId },
      include: {
        childBatches: { orderBy: { createdAt: "asc" } },
        _count: { select: { rows: true } },
      },
    })
    if (!batch) throw new NotFoundException("Import batch not found.")
    if (!canViewBatchKind(actor.actorRole, batch.kind)) {
      throw new ForbiddenException(`Role ${actor.actorRole ?? "UNKNOWN"} cannot view ${batch.kind} batch.`)
    }
    return batch
  }

  async listBatchRows(
    batchId: string,
    query: { status?: string; page?: number; limit?: number },
    actor: ImportActor,
  ) {
    const batch = await this.prisma.importBatch.findUnique({
      where: { id: batchId },
      select: { id: true, kind: true },
    })
    if (!batch) throw new NotFoundException("Import batch not found.")
    if (!canViewBatchKind(actor.actorRole, batch.kind)) {
      throw new ForbiddenException(`Role ${actor.actorRole ?? "UNKNOWN"} cannot view ${batch.kind} rows.`)
    }

    const page = Math.max(1, Number(query.page ?? 1))
    const limit = Math.min(200, Math.max(1, Number(query.limit ?? 50)))
    const where: Record<string, unknown> = { batchId }
    if (query.status) where.status = query.status.toUpperCase()

    const [items, total] = await Promise.all([
      this.prisma.importRow.findMany({
        where,
        orderBy: [{ rowNumber: "asc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.importRow.count({ where }),
    ])

    return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) }
  }

  async exportErrorsCsv(batchId: string, actor: ImportActor): Promise<{ filename: string; buffer: Buffer }> {
    const batch = await this.prisma.importBatch.findUnique({
      where: { id: batchId },
      select: { id: true, kind: true, fileName: true },
    })
    if (!batch) throw new NotFoundException("Import batch not found.")
    if (!canViewBatchKind(actor.actorRole, batch.kind)) {
      throw new ForbiddenException(`Role ${actor.actorRole ?? "UNKNOWN"} cannot export ${batch.kind} errors.`)
    }

    const rows = await this.prisma.importRow.findMany({
      where: { batchId, status: { in: ["FAILED", "SKIPPED"] } },
      orderBy: { rowNumber: "asc" },
    })

    const buffer = buildSafeCsvBuffer(
      ["Row", "Sheet", "EntityType", "EntityId", "Action", "Status", "Message"],
      rows.map((r) => [
        r.rowNumber,
        r.sheetName ?? "",
        r.entityType,
        r.entityId ?? "",
        r.action,
        r.status,
        r.message ?? "",
      ]),
    )

    return { filename: `import-errors-${batch.id}.csv`, buffer }
  }

  async entityHistory(entityType: string, entityId: string, actor: ImportActor) {
    const role = (actor.actorRole || "").trim().toUpperCase()
    if (!["SUPER_ADMIN", "ADMIN", "ACADEMIC_ADMIN", "STUDENT_SERVICE_ADMIN"].includes(role)) {
      throw new ForbiddenException("Insufficient permissions to view entity import history.")
    }
    if (role === "STUDENT_SERVICE_ADMIN" && entityType.toUpperCase() !== "STUDENT") {
      throw new ForbiddenException("STUDENT_SERVICE_ADMIN can only view Student import history.")
    }

    const rows = await this.prisma.importRow.findMany({
      where: { entityType: entityType.toUpperCase(), entityId },
      orderBy: { createdAt: "desc" },
      take: 50,
      include: {
        batch: {
          select: {
            id: true,
            kind: true,
            fileName: true,
            status: true,
            importedByEmail: true,
            committedAt: true,
            createdAt: true,
          },
        },
      },
    })

    return { items: rows }
  }

  async revert(batchId: string, actor: ImportActor) {
    const batch = await this.prisma.importBatch.findUnique({
      where: { id: batchId },
      include: { rows: { orderBy: { rowNumber: "desc" } } },
    })
    if (!batch) throw new NotFoundException("Import batch not found.")
    if (!canRevertKind(actor.actorRole, batch.kind)) {
      throw new ForbiddenException(
        `Role ${actor.actorRole ?? "UNKNOWN"} is not permitted to revert ${batch.kind} batches.`,
      )
    }
    if (batch.status !== "COMMITTED") {
      throw new BadRequestException(`Only COMMITTED batches can be reverted (current: ${batch.status}).`)
    }

    let revertedCount = 0
    let skippedCount = 0
    const skippedReasons: Array<{ rowNumber: number; entityType: string; entityId: string | null; reason: string }> = []

    await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"revert:" + batch.id}))`

        for (const row of batch.rows) {
          if (row.action !== "CREATE" && row.action !== "UPDATE") continue
          if (!row.entityId) {
            skippedCount++
            skippedReasons.push({
              rowNumber: row.rowNumber,
              entityType: row.entityType,
              entityId: null,
              reason: "Missing entityId",
            })
            continue
          }

          const outcome = await this.revertSingleRow(tx, batch, row)
          if (outcome.reverted) {
            revertedCount++
            await tx.importRow.update({
              where: { id: row.id },
              data: { status: "REVERTED", message: "Reverted by " + (actor.actorEmail ?? "admin") },
            })
          } else {
            skippedCount++
            skippedReasons.push({
              rowNumber: row.rowNumber,
              entityType: row.entityType,
              entityId: row.entityId,
              reason: outcome.reason ?? "Skipped",
            })
            await tx.importRow.update({
              where: { id: row.id },
              data: { status: "SKIPPED", message: outcome.reason ?? "Revert skipped" },
            })
          }
        }

        await tx.importBatch.update({
          where: { id: batch.id },
          data: {
            status: "REVERTED",
            revertedAt: new Date(),
            revertedBy: actor.actorEmail ?? "admin",
          },
        })

        await tx.auditLog.create({
          data: {
            actorId: actor.actorId ?? null,
            actorEmail: actor.actorEmail ?? null,
            actorRole: actor.actorRole ?? null,
            campusId: actor.campusId ?? null,
            method: "POST",
            path: `/api/v1/academics/import-batches/${batch.id}/revert`,
            entity: "ImportBatch",
            entityId: batch.id,
            action: "IMPORT_REVERT",
            ip: actor.ip ?? null,
            payloadJson: JSON.stringify({
              importBatchId: batch.id,
              kind: batch.kind,
              revertedCount,
              skippedCount,
            }),
          },
        })
      },
      { timeout: 60000 },
    )

    return {
      batchId: batch.id,
      status: "REVERTED" as const,
      revertedCount,
      skippedCount,
      skippedReasons: skippedReasons.slice(0, MAX_RETURNED_ERRORS),
    }
  }

  private async revertSingleRow(
    tx: any,
    batch: { id: string; committedAt: Date | null },
    row: { entityType: string; entityId: string | null; action: string; beforeJson: string | null },
  ): Promise<{ reverted: boolean; reason?: string }> {
    const id = row.entityId!
    const before = row.beforeJson ? (JSON.parse(row.beforeJson) as Record<string, unknown>) : null
    const now = new Date()

    if (row.entityType === "STUDENT") {
      const studentId = Number(id)
      const cur = await tx.student.findUnique({ where: { id: studentId } })
      if (!cur) return { reverted: false, reason: "Student not found" }
      if (cur.lastImportBatchId && cur.lastImportBatchId !== batch.id) {
        return { reverted: false, reason: "Modified by a later import batch" }
      }
      if (batch.committedAt && cur.updatedAt > batch.committedAt && !cur.lastImportBatchId) {
        return { reverted: false, reason: "Modified manually after batch commit" }
      }
      if (row.action === "CREATE") {
        const [attCount, checkInCount, invCount, markCount] = await Promise.all([
          tx.studentSessionAttendance.count({ where: { studentId, deletedAt: null } }),
          tx.checkIn.count({ where: { studentId, deletedAt: null } }),
          tx.studentInvoice.count({ where: { studentId } }),
          tx.examMark.count({ where: { studentId } }),
        ])
        if (attCount + checkInCount + invCount + markCount > 0) {
          return { reverted: false, reason: "Blocked: referenced by attendance, check-in, invoice, or exam marks" }
        }
        await tx.studentEnrollment.updateMany({ where: { studentId }, data: { deletedAt: now, status: "REVERTED" } })
        await tx.studentSubjectEnrollment.updateMany({ where: { studentId }, data: { deletedAt: now, status: "REVERTED" } })
        await tx.classEnrollment.updateMany({ where: { studentId }, data: { deletedAt: now } })
        await tx.student.update({
          where: { id: studentId },
          data: { deletedAt: now, isFrozen: true, accountStatus: "INACTIVE" },
        })
        return { reverted: true }
      }
      if (before) {
        await tx.student.update({
          where: { id: studentId },
          data: {
            name: typeof before.name === "string" ? before.name : cur.name,
            phone: (before.phone as string | null) ?? null,
            email: (before.email as string | null) ?? null,
            address: (before.address as string | null) ?? null,
            remark: (before.remark as string | null) ?? null,
            className: (before.className as string | null) ?? null,
            levelId: (before.levelId as string | null) ?? null,
            academicYearId: (before.academicYearId as string | null) ?? null,
            academicYear: (before.academicYear as string | null) ?? null,
            parentId: (before.parentId as string | null) ?? null,
            guardianContact: (before.guardianContact as string | null) ?? null,
            isFrozen: typeof before.isFrozen === "boolean" ? before.isFrozen : cur.isFrozen,
            accountStatus: typeof before.accountStatus === "string" ? before.accountStatus : cur.accountStatus,
            lastImportBatchId: (before.lastImportBatchId as string | null) ?? null,
          },
        })
        return { reverted: true }
      }
    }

    if (row.entityType === "TEACHER") {
      const cur = await tx.teacher.findUnique({ where: { id } })
      if (!cur) return { reverted: false, reason: "Teacher not found" }
      if (cur.lastImportBatchId && cur.lastImportBatchId !== batch.id) {
        return { reverted: false, reason: "Modified by a later import batch" }
      }
      if (row.action === "CREATE") {
        const [schedCount, sessCount, attCount] = await Promise.all([
          tx.classSchedule.count({ where: { teacherId: id, deletedAt: null } }),
          tx.scheduleSession.count({ where: { OR: [{ teacherId: id }, { actualTeacherId: id }], deletedAt: null } }),
          tx.teacherSessionAttendance.count({ where: { teacherId: id, deletedAt: null } }),
        ])
        if (schedCount + sessCount + attCount > 0) {
          return { reverted: false, reason: "Blocked: teacher referenced by schedule or attendance" }
        }
        await tx.teacher.update({ where: { id }, data: { deletedAt: now, status: "ARCHIVED" } })
        return { reverted: true }
      }
      if (before) {
        await tx.teacher.update({
          where: { id },
          data: {
            fullName: typeof before.fullName === "string" ? before.fullName : cur.fullName,
            email: (before.email as string | null) ?? null,
            phone: (before.phone as string | null) ?? null,
            specialty: (before.specialty as string | null) ?? null,
            hourlyRate: typeof before.hourlyRate === "number" ? before.hourlyRate : null,
            status: typeof before.status === "string" ? before.status : cur.status,
            lastImportBatchId: (before.lastImportBatchId as string | null) ?? null,
          },
        })
        return { reverted: true }
      }
    }

    if (row.entityType === "CLASS_GROUP") {
      const cur = await tx.classGroup.findUnique({ where: { id } })
      if (!cur) return { reverted: false, reason: "Class not found" }
      if (cur.lastImportBatchId && cur.lastImportBatchId !== batch.id) {
        return { reverted: false, reason: "Modified by a later import batch" }
      }
      if (row.action === "CREATE") {
        const [enrCount, schedCount] = await Promise.all([
          tx.studentEnrollment.count({ where: { classId: id, deletedAt: null } }),
          tx.classSchedule.count({ where: { classId: id, deletedAt: null } }),
        ])
        if (enrCount + schedCount > 0) {
          return { reverted: false, reason: "Blocked: class referenced by enrollments or schedules" }
        }
        await tx.classGroup.update({ where: { id }, data: { deletedAt: now } })
        return { reverted: true }
      }
    }

    if (row.entityType === "COURSE") {
      const cur = await tx.course.findUnique({ where: { id } })
      if (!cur) return { reverted: false, reason: "Course not found" }
      if (cur.lastImportBatchId && cur.lastImportBatchId !== batch.id) {
        return { reverted: false, reason: "Modified by a later import batch" }
      }
      if (row.action === "CREATE") {
        const [schedCount, subjCount] = await Promise.all([
          tx.classSchedule.count({ where: { courseId: id, deletedAt: null } }),
          tx.studentSubjectEnrollment.count({ where: { courseId: id, deletedAt: null } }),
        ])
        if (schedCount + subjCount > 0) {
          return { reverted: false, reason: "Blocked: course referenced by schedules or enrollments" }
        }
        await tx.course.update({ where: { id }, data: { deletedAt: now } })
        return { reverted: true }
      }
    }

    if (row.entityType === "TERM") {
      const cur = await tx.term.findUnique({ where: { id } })
      if (!cur) return { reverted: false, reason: "Term not found" }
      if (row.action === "CREATE") {
        await tx.term.update({ where: { id }, data: { deletedAt: now } })
        return { reverted: true }
      }
    }

    if (row.entityType === "CALENDAR_EVENT") {
      const cur = await (tx as any).calendarEvent?.findUnique({ where: { id } })
      if (!cur) return { reverted: false, reason: "CalendarEvent not found" }
      if (row.action === "CREATE") {
        await (tx as any).calendarEvent.update({ where: { id }, data: { deletedAt: now } })
        return { reverted: true }
      }
      if (before) {
        await (tx as any).calendarEvent.update({
          where: { id },
          data: {
            title: before.title ?? cur.title,
            type: before.type ?? cur.type,
            startDate: before.startDate ?? cur.startDate,
            endDate: before.endDate ?? cur.endDate,
            notes: before.notes ?? null,
          },
        })
        return { reverted: true }
      }
    }

    if (row.entityType === "TIMETABLE_SLOT") {
      const cur = await tx.classSchedule.findUnique({ where: { id } })
      if (!cur) return { reverted: false, reason: "Schedule slot not found" }
      if (row.action === "CREATE") {
        const attCount = await tx.studentSessionAttendance.count({
          where: { session: { scheduleId: id }, deletedAt: null },
        })
        if (attCount > 0) {
          return { reverted: false, reason: "Blocked: generated sessions have recorded attendance" }
        }
        await tx.scheduleSession.updateMany({ where: { scheduleId: id }, data: { deletedAt: now } })
        await tx.classSchedule.update({ where: { id }, data: { deletedAt: now, isActive: false } })
        return { reverted: true }
      }
    }

    return { reverted: false, reason: `Revert not supported for ${row.entityType} (${row.action})` }
  }
}
