import { Injectable, OnModuleInit } from "@nestjs/common"
import ExcelJS from "exceljs"
import { ParsedImportPayload } from "./import-engine.parser"
import { ImportEngineService, ImportKindHandler } from "./import-engine.service"
import {
  ImportActor,
  ImportIssue,
  ImportKind,
  ImportOptions,
  ImportPlan,
  ImportPreviewRow,
  normKey,
} from "./import-engine.types"
import {
  AcademicYearsImportHandler,
  CalendarEventsImportHandler,
  ClassesImportHandler,
  CoursesImportHandler,
  TeachersImportHandler,
  TermsImportHandler,
} from "./structure-import.handlers"
import { StudentImportHandler } from "./student-import.handler"
import { TimetableImportHandler } from "./timetable-import.handler"

const SHEET_ORDER: Array<{ sheet: string; kind: ImportKind }> = [
  { sheet: "Years", kind: "ACADEMIC_YEARS" },
  { sheet: "Terms", kind: "TERMS" },
  { sheet: "CalendarEvents", kind: "CALENDAR_EVENTS" },
  { sheet: "Classes", kind: "CLASSES" },
  { sheet: "Courses", kind: "COURSES" },
  { sheet: "Teachers", kind: "TEACHERS" },
  { sheet: "Students", kind: "STUDENTS" },
  { sheet: "Timetable", kind: "TIMETABLE" },
]

@Injectable()
export class FullWorkbookImportHandler implements ImportKindHandler, OnModuleInit {
  readonly kind = "FULL_WORKBOOK" as const
  readonly templateVersion = "v1"

  constructor(
    private readonly engine: ImportEngineService,
    private readonly yearsHandler: AcademicYearsImportHandler,
    private readonly termsHandler: TermsImportHandler,
    private readonly eventsHandler: CalendarEventsImportHandler,
    private readonly classesHandler: ClassesImportHandler,
    private readonly coursesHandler: CoursesImportHandler,
    private readonly teachersHandler: TeachersImportHandler,
    private readonly studentsHandler: StudentImportHandler,
    private readonly timetableHandler: TimetableImportHandler,
  ) {}

  onModuleInit() {
    this.engine.registerHandler(this)
  }

  private getSubHandler(kind: ImportKind): ImportKindHandler {
    switch (kind) {
      case "ACADEMIC_YEARS": return this.yearsHandler
      case "TERMS": return this.termsHandler
      case "CALENDAR_EVENTS": return this.eventsHandler
      case "CLASSES": return this.classesHandler
      case "COURSES": return this.coursesHandler
      case "TEACHERS": return this.teachersHandler
      case "STUDENTS": return this.studentsHandler
      case "TIMETABLE": return this.timetableHandler
      default: throw new Error(`Unsupported sheet kind ${kind}`)
    }
  }

  getTemplate() {
    // Synchronous placeholder; controller uses buildWorkbookTemplateBuffer for full-workbook.xlsx
    return {
      filename: "full-workbook-readme.txt",
      content: "Sheets: Years, Terms, CalendarEvents, Classes, Courses, Teachers, Students, Timetable\n",
      contentType: "text/plain; charset=utf-8",
    }
  }

  async buildWorkbookTemplateBuffer(): Promise<Buffer> {
    const wb = new ExcelJS.Workbook()
    for (const entry of SHEET_ORDER) {
      const ws = wb.addWorksheet(entry.sheet)
      const tpl = this.getSubHandler(entry.kind).getTemplate()
      const lines = tpl.content.replace(/^\uFEFF/, "").trim().split(/\r?\n/)
      for (const line of lines) {
        ws.addRow(line.split(",").map((c) => c.replace(/^"|"$/g, "")))
      }
    }
    const buf = await wb.xlsx.writeBuffer()
    return Buffer.from(buf)
  }

  async plan(payload: ParsedImportPayload, options: ImportOptions, actor: ImportActor, db: any): Promise<ImportPlan> {
    const warnings: ImportIssue[] = []
    const errors: ImportIssue[] = []
    const allRows: ImportPreviewRow[] = []
    const knownSheets = new Map(SHEET_ORDER.map((s) => [normKey(s.sheet), s]))

    for (const tab of payload.tabs) {
      if (!knownSheets.has(normKey(tab.sheetName))) {
        warnings.push({
          rowNumber: 1,
          sheetName: tab.sheetName,
          field: "Sheet",
          message: `Unknown sheet "${tab.sheetName}" skipped.`,
        })
      }
    }

    const activeSheets: Array<{ sheet: string; kind: ImportKind; tab: ParsedImportPayload["tabs"][number] }> = []
    for (const entry of SHEET_ORDER) {
      const tab = payload.tabs.find((t) => normKey(t.sheetName) === normKey(entry.sheet))
      if (!tab) {
        warnings.push({ rowNumber: 1, sheetName: entry.sheet, field: "Sheet", message: `Sheet "${entry.sheet}" not present; skipped.` })
      } else {
        activeSheets.push({ ...entry, tab })
      }
    }

    // Validate each present sheet against current DB state
    const sheetPlans: Array<{ kind: ImportKind; sheet: string; plan: ImportPlan }> = []
    for (const item of activeSheets) {
      const subPayload: ParsedImportPayload = {
        ...payload,
        tabs: [item.tab],
      }
      const subPlan = await this.getSubHandler(item.kind).plan(subPayload, options, actor, db)
      sheetPlans.push({ kind: item.kind, sheet: item.sheet, plan: subPlan })
      errors.push(...subPlan.errors)
      warnings.push(...subPlan.warnings)
      allRows.push(...subPlan.rows)
    }

    const summary = {
      total: allRows.length,
      create: allRows.filter((r) => r.action === "CREATE").length,
      update: allRows.filter((r) => r.action === "UPDATE").length,
      noop: allRows.filter((r) => r.action === "NOOP").length,
      error: allRows.filter((r) => r.action === "ERROR").length,
      warning: warnings.length,
    }

    return {
      kind: this.kind,
      templateVersion: this.templateVersion,
      academicYearId: options.academicYearId ?? null,
      summary,
      errors,
      warnings,
      rows: allRows,
      executeCommit: async (tx, parentBatchId) => {
        for (const item of activeSheets) {
          const subPayload: ParsedImportPayload = { ...payload, tabs: [item.tab] }
          const subPlan = await this.getSubHandler(item.kind).plan(subPayload, options, actor, tx)
          if (subPlan.errors.length > 0) {
            throw new Error(`Sheet ${item.sheet} failed validation: ${subPlan.errors[0].message}`)
          }
          const childBatch = await tx.importBatch.create({
            data: {
              type: item.kind,
              kind: item.kind,
              status: "COMMITTED",
              fileName: `${payload.fileName}#${item.sheet}`,
              fileHash: payload.fileHash,
              templateVersion: subPlan.templateVersion,
              parentBatchId,
              academicYearId: subPlan.academicYearId ?? options.academicYearId ?? null,
              campusId: actor.campusId ?? null,
              importedBy: actor.actorEmail ?? "system",
              importedById: actor.actorId ?? null,
              importedByEmail: actor.actorEmail ?? null,
              rowCount: subPlan.summary.total,
              createdCount: subPlan.summary.create,
              updatedCount: subPlan.summary.update,
              skippedCount: subPlan.summary.noop,
              errorCount: subPlan.summary.error,
              startedAt: new Date(),
              committedAt: new Date(),
            },
          })
          if (subPlan.executeCommit) {
            await subPlan.executeCommit(tx, childBatch.id, actor, options)
          }
          if (subPlan.rows.length > 0) {
            await tx.importRow.createMany({
              data: subPlan.rows.map((r) => ({
                batchId: childBatch.id,
                rowNumber: r.rowNumber,
                sheetName: item.sheet,
                entityType: r.entityType,
                entityId: r.entityId ?? null,
                action: r.action,
                status: r.action === "ERROR" ? "FAILED" : "COMMITTED",
                message: r.message ?? null,
                changedFieldsJson: r.changedFields.length ? JSON.stringify(r.changedFields) : null,
                beforeJson: r.before ? JSON.stringify(r.before) : null,
                afterJson: r.after ? JSON.stringify(r.after) : null,
              })),
            })
          }
        }
      },
    }
  }
}
