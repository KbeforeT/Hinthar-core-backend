import { Injectable, OnModuleInit } from "@nestjs/common"
import { CALENDAR_EVENT_TYPES } from "../calendar-events.service"
import { findHeaderColumns, ParsedImportPayload, pickColumn } from "./import-engine.parser"
import { ImportEngineService, ImportKindHandler } from "./import-engine.service"
import {
  ImportActor,
  ImportIssue,
  ImportOptions,
  ImportPlan,
  ImportPreviewRow,
  normKey,
} from "./import-engine.types"

function toBool(raw: string): boolean {
  return ["true", "1", "yes", "y"].includes(raw.trim().toLowerCase())
}

function isIsoDate(raw: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())
}

@Injectable()
export class AcademicYearsImportHandler implements ImportKindHandler, OnModuleInit {
  readonly kind = "ACADEMIC_YEARS" as const
  readonly templateVersion = "v1"

  constructor(private readonly engine: ImportEngineService) {}
  onModuleInit() {
    this.engine.registerHandler(this)
  }

  getTemplate() {
    const content = [
      "Year Label,Series,Start Date,End Date,Is Current",
      "2026-2027,L Series,2026-06-01,2027-03-31,Y",
    ].join("\r\n")
    return { filename: "academic-years-template.csv", content: `\uFEFF${content}\r\n`, contentType: "text/csv; charset=utf-8" }
  }

  async plan(payload: ParsedImportPayload, options: ImportOptions, actor: ImportActor, db: any): Promise<ImportPlan> {
    const isAdmin = ["ADMIN", "SUPER_ADMIN"].includes((actor.actorRole || "").toUpperCase())
    const isHistorical = options.mode === "HISTORICAL_MIGRATION" && isAdmin
    const existing = await db.academicYear.findMany()
    const byLabel = new Map<string, any>(existing.map((y: any) => [normKey(y.label), y]))
    const errors: ImportIssue[] = []
    const warnings: ImportIssue[] = []
    const rows: ImportPreviewRow[] = []
    const seen = new Set<string>()

    const items: Array<{ label: string; series: string; startDate: string; endDate: string; isCurrent: boolean; row: ImportPreviewRow; existing: any }> = []

    for (const tab of payload.tabs) {
      const hdr = findHeaderColumns(tab.rows, ["year label", "label", "start date"])
      if (!hdr) continue
      for (let r = hdr.idx + 1; r < tab.rows.length; r++) {
        const row = tab.rows[r]
        const rowNumber = r + 1
        const label = pickColumn(row, hdr.cols, ["year label", "label"]).value
        const series = pickColumn(row, hdr.cols, ["series", "batch series"]).value
        const startDate = pickColumn(row, hdr.cols, ["start date", "start"]).value
        const endDate = pickColumn(row, hdr.cols, ["end date", "end"]).value
        const isCurrent = toBool(pickColumn(row, hdr.cols, ["is current", "current"]).value)
        if (!label && !startDate) continue

        const rowErrs: string[] = []
        const addErr = (field: string, message: string) => {
          rowErrs.push(message)
          errors.push({ rowNumber, sheetName: tab.sheetName, field, message })
        }
        if (!label) addErr("Year Label", "Year Label is required.")
        if (label && seen.has(normKey(label))) addErr("Year Label", `Duplicate Year Label "${label}" in file.`)
        if (label) seen.add(normKey(label))
        if (!isIsoDate(startDate)) addErr("Start Date", "Start Date must be YYYY-MM-DD.")
        if (!isIsoDate(endDate)) addErr("End Date", "End Date must be YYYY-MM-DD.")
        if (isIsoDate(startDate) && isIsoDate(endDate) && endDate <= startDate) {
          addErr("End Date", "End Date must be after Start Date.")
        }

        const matched = label ? byLabel.get(normKey(label)) ?? null : null
        if (matched?.isClosed && !isHistorical) {
          addErr("Year Label", `Academic Year "${matched.label}" is closed.`)
        }
        const action = rowErrs.length > 0 ? "ERROR" : matched ? "UPDATE" : "CREATE"
        const preview: ImportPreviewRow = {
          rowNumber,
          sheetName: tab.sheetName,
          entityType: "ACADEMIC_YEAR",
          entityId: matched?.id ?? null,
          action,
          message: rowErrs.join(" ") || null,
          changedFields: matched ? ["startDate", "endDate", "isCurrent"] : ["create"],
          before: matched ? { label: matched.label, startDate: matched.startDate, endDate: matched.endDate, isCurrent: matched.isCurrent } : null,
          after: null,
          display: { label, startDate, endDate, isCurrent: isCurrent ? "Y" : "N" },
        }
        rows.push(preview)
        items.push({ label, series, startDate, endDate, isCurrent, row: preview, existing: matched })
      }
    }

    return {
      kind: this.kind,
      templateVersion: this.templateVersion,
      academicYearId: null,
      summary: {
        total: rows.length,
        create: rows.filter((r) => r.action === "CREATE").length,
        update: rows.filter((r) => r.action === "UPDATE").length,
        noop: 0,
        error: rows.filter((r) => r.action === "ERROR").length,
        warning: warnings.length,
      },
      errors,
      warnings,
      rows,
      executeCommit: async (tx, batchId) => {
        for (const it of items) {
          if (it.row.action === "ERROR") continue
          if (it.isCurrent && !isHistorical) {
            await tx.academicYear.updateMany({ where: { isCurrent: true }, data: { isCurrent: false } })
          }
          const saved = it.existing
            ? await tx.academicYear.update({
                where: { id: it.existing.id },
                data: {
                  batchSeries: it.series || it.existing.batchSeries,
                  startDate: it.startDate,
                  endDate: it.endDate,
                  isCurrent: isHistorical ? false : it.isCurrent,
                  updatedBy: actor.actorEmail ?? "import",
                  lastImportBatchId: batchId,
                  lastImportRow: it.row.rowNumber,
                },
              })
            : await tx.academicYear.create({
                data: {
                  label: it.label,
                  batchSeries: it.series || null,
                  startDate: it.startDate,
                  endDate: it.endDate,
                  isCurrent: isHistorical ? false : it.isCurrent,
                  ...(isHistorical
                    ? {
                        isClosed: true,
                        closedAt: new Date(),
                        closedBy: actor.actorEmail ?? "admin",
                        closeReason: "Historical migration",
                      }
                    : {}),
                  createdBy: actor.actorEmail ?? "import",
                  lastImportBatchId: batchId,
                  lastImportRow: it.row.rowNumber,
                },
              })
          it.row.entityId = saved.id
          it.row.after = { label: saved.label, startDate: saved.startDate, endDate: saved.endDate, isCurrent: saved.isCurrent, isClosed: saved.isClosed }
        }
      },
    }
  }
}

@Injectable()
export class TermsImportHandler implements ImportKindHandler, OnModuleInit {
  readonly kind = "TERMS" as const
  readonly templateVersion = "v1"

  constructor(private readonly engine: ImportEngineService) {}
  onModuleInit() {
    this.engine.registerHandler(this)
  }

  getTemplate() {
    const content = ["Year Label,Term Name,Start Date,End Date", "2026-2027,Term 1,2026-06-01,2026-09-30"].join("\r\n")
    return { filename: "terms-template.csv", content: `\uFEFF${content}\r\n`, contentType: "text/csv; charset=utf-8" }
  }

  async plan(payload: ParsedImportPayload, options: ImportOptions, actor: ImportActor, db: any): Promise<ImportPlan> {
    const isAdmin = ["ADMIN", "SUPER_ADMIN"].includes((actor.actorRole || "").toUpperCase())
    const isHistorical = options.mode === "HISTORICAL_MIGRATION" && isAdmin
    const years = await db.academicYear.findMany({ include: { terms: { where: { deletedAt: null } } } })
    const yearMap = new Map<string, any>(years.map((y: any) => [normKey(y.label), y]))
    const errors: ImportIssue[] = []
    const warnings: ImportIssue[] = []
    const rows: ImportPreviewRow[] = []
    const seen = new Set<string>()
    const items: Array<{ year: any; name: string; startDate: string; endDate: string; existing: any; row: ImportPreviewRow }> = []

    for (const tab of payload.tabs) {
      const hdr = findHeaderColumns(tab.rows, ["term name", "year label"])
      if (!hdr) continue
      for (let r = hdr.idx + 1; r < tab.rows.length; r++) {
        const row = tab.rows[r]
        const rowNumber = r + 1
        const yearLabel = pickColumn(row, hdr.cols, ["year label", "academic year"]).value
        const name = pickColumn(row, hdr.cols, ["term name", "name"]).value
        const startDate = pickColumn(row, hdr.cols, ["start date", "start"]).value
        const endDate = pickColumn(row, hdr.cols, ["end date", "end"]).value
        if (!yearLabel && !name) continue

        const rowErrs: string[] = []
        const addErr = (field: string, message: string) => {
          rowErrs.push(message)
          errors.push({ rowNumber, sheetName: tab.sheetName, field, message })
        }
        const year = yearLabel ? yearMap.get(normKey(yearLabel)) ?? null : null
        if (!year) addErr("Year Label", `Unknown Academic Year "${yearLabel}".`)
        else if (year.isClosed && !(isHistorical && year.closeReason?.startsWith("Historical migration"))) {
          addErr("Year Label", `Academic Year "${year.label}" is closed.`)
        }
        if (!name) addErr("Term Name", "Term Name is required.")
        const key = `${normKey(yearLabel)}|${normKey(name)}`
        if (yearLabel && name && seen.has(key)) addErr("Term Name", `Duplicate term "${name}" in ${yearLabel}.`)
        seen.add(key)
        if (!isIsoDate(startDate)) addErr("Start Date", "Start Date must be YYYY-MM-DD.")
        if (!isIsoDate(endDate)) addErr("End Date", "End Date must be YYYY-MM-DD.")
        if (isIsoDate(startDate) && isIsoDate(endDate) && endDate <= startDate) {
          addErr("End Date", "End Date must be after Start Date.")
        }
        if (year && isIsoDate(startDate) && isIsoDate(endDate) && (startDate < year.startDate || endDate > year.endDate)) {
          warnings.push({ rowNumber, sheetName: tab.sheetName, field: "Start Date", message: `Term dates fall outside ${year.label} (${year.startDate}..${year.endDate}).` })
        }
        const matched = year?.terms?.find((t: any) => normKey(t.name) === normKey(name)) ?? null
        const preview: ImportPreviewRow = {
          rowNumber,
          sheetName: tab.sheetName,
          entityType: "TERM",
          entityId: matched?.id ?? null,
          action: rowErrs.length > 0 ? "ERROR" : matched ? "UPDATE" : "CREATE",
          message: rowErrs.join(" ") || null,
          changedFields: matched ? ["startDate", "endDate"] : ["create"],
          before: matched ? { name: matched.name, startDate: matched.startDate, endDate: matched.endDate } : null,
          after: null,
          display: { yearLabel, name, startDate, endDate },
        }
        rows.push(preview)
        items.push({ year, name, startDate, endDate, existing: matched, row: preview })
      }
    }

    return {
      kind: this.kind,
      templateVersion: this.templateVersion,
      academicYearId: null,
      summary: {
        total: rows.length,
        create: rows.filter((r) => r.action === "CREATE").length,
        update: rows.filter((r) => r.action === "UPDATE").length,
        noop: 0,
        error: rows.filter((r) => r.action === "ERROR").length,
        warning: warnings.length,
      },
      errors,
      warnings,
      rows,
      executeCommit: async (tx, batchId) => {
        for (const it of items) {
          if (it.row.action === "ERROR") continue
          const saved = it.existing
            ? await tx.term.update({
                where: { id: it.existing.id },
                data: { startDate: it.startDate, endDate: it.endDate, updatedBy: actor.actorEmail ?? "import", lastImportBatchId: batchId, lastImportRow: it.row.rowNumber },
              })
            : await tx.term.create({
                data: { academicYearId: it.year.id, name: it.name, startDate: it.startDate, endDate: it.endDate, createdBy: actor.actorEmail ?? "import", lastImportBatchId: batchId, lastImportRow: it.row.rowNumber },
              })
          it.row.entityId = saved.id
          it.row.after = { name: saved.name, startDate: saved.startDate, endDate: saved.endDate }
        }
      },
    }
  }
}

@Injectable()
export class CalendarEventsImportHandler implements ImportKindHandler, OnModuleInit {
  readonly kind = "CALENDAR_EVENTS" as const
  readonly templateVersion = "v1"

  constructor(private readonly engine: ImportEngineService) {}
  onModuleInit() {
    this.engine.registerHandler(this)
  }

  getTemplate() {
    const content = [
      "Year Label,Title,Type,Start Date,End Date,All Day,Start Time,End Time,Campus,Notes",
      "2026-2027,Mid-Term Exam,EXAM_PERIOD,2026-08-10,2026-08-14,Y,,,Shwe Padauk Campus,Term 1 assessment",
    ].join("\r\n")
    return { filename: "calendar-events-template.csv", content: `\uFEFF${content}\r\n`, contentType: "text/csv; charset=utf-8" }
  }

  async plan(payload: ParsedImportPayload, options: ImportOptions, actor: ImportActor, db: any): Promise<ImportPlan> {
    const isAdmin = ["ADMIN", "SUPER_ADMIN"].includes((actor.actorRole || "").toUpperCase())
    const isHistorical = options.mode === "HISTORICAL_MIGRATION" && isAdmin
    const [years, campuses, existingEvents] = await Promise.all([
      db.academicYear.findMany(),
      db.campus.findMany({ where: { deletedAt: null } }),
      db.calendarEvent.findMany({ where: { deletedAt: null } }),
    ])
    const yearMap = new Map<string, any>(years.map((y: any) => [normKey(y.label), y]))
    const campusMap = new Map<string, any>()
    for (const c of campuses) {
      campusMap.set(normKey(c.name), c)
      campusMap.set(normKey(c.campusCode), c)
    }
    const existingKeys = new Set(
      existingEvents.map((e: any) => `${e.academicYearId}|${normKey(e.title)}|${e.type}|${e.startDate}`),
    )

    const errors: ImportIssue[] = []
    const warnings: ImportIssue[] = []
    const rows: ImportPreviewRow[] = []
    const seen = new Set<string>()
    const items: Array<{ year: any; campusId: string | null; type: string; title: string; startDate: string; endDate: string; allDay: boolean; startTime: string | null; endTime: string | null; notes: string | null; row: ImportPreviewRow }> = []

    for (const tab of payload.tabs) {
      const hdr = findHeaderColumns(tab.rows, ["title", "type", "start date"])
      if (!hdr) continue
      for (let r = hdr.idx + 1; r < tab.rows.length; r++) {
        const row = tab.rows[r]
        const rowNumber = r + 1
        const yearLabel = pickColumn(row, hdr.cols, ["year label", "academic year"]).value
        const title = pickColumn(row, hdr.cols, ["title", "event"]).value
        const typeRaw = pickColumn(row, hdr.cols, ["type"]).value.toUpperCase()
        const startDate = pickColumn(row, hdr.cols, ["start date", "start"]).value
        const endDate = pickColumn(row, hdr.cols, ["end date", "end"]).value || startDate
        const allDayRaw = pickColumn(row, hdr.cols, ["all day"]).value
        const allDay = allDayRaw ? toBool(allDayRaw) : true
        const startTime = pickColumn(row, hdr.cols, ["start time"]).value || null
        const endTime = pickColumn(row, hdr.cols, ["end time"]).value || null
        const campusVal = pickColumn(row, hdr.cols, ["campus"]).value
        const notes = pickColumn(row, hdr.cols, ["notes", "remark"]).value || null
        if (!title && !yearLabel) continue

        const rowErrs: string[] = []
        const addErr = (field: string, message: string) => {
          rowErrs.push(message)
          errors.push({ rowNumber, sheetName: tab.sheetName, field, message })
        }
        const year = yearLabel ? yearMap.get(normKey(yearLabel)) ?? null : null
        if (!year) addErr("Year Label", `Unknown Academic Year "${yearLabel}".`)
        else if (year.isClosed && !(isHistorical && year.closeReason?.startsWith("Historical migration"))) {
          addErr("Year Label", `Academic Year "${year.label}" is closed.`)
        }
        if (!title) addErr("Title", "Title is required.")
        if (!CALENDAR_EVENT_TYPES.includes(typeRaw as any)) {
          addErr("Type", `Invalid Type "${typeRaw}". Use ${CALENDAR_EVENT_TYPES.join(", ")}.`)
        }
        if (!isIsoDate(startDate)) addErr("Start Date", "Start Date must be YYYY-MM-DD.")
        if (!isIsoDate(endDate)) addErr("End Date", "End Date must be YYYY-MM-DD.")
        if (isIsoDate(startDate) && isIsoDate(endDate) && endDate < startDate) {
          addErr("End Date", "End Date cannot be before Start Date.")
        }
        const natKey = year ? `${year.id}|${normKey(title)}|${typeRaw}|${startDate}` : ""
        if (natKey && (seen.has(natKey) || existingKeys.has(natKey))) {
          addErr("Title", `Duplicate event "${title}" (${typeRaw} on ${startDate}).`)
        }
        if (natKey) seen.add(natKey)

        const campus = campusVal ? campusMap.get(normKey(campusVal)) ?? null : null
        if (campusVal && !campus) addErr("Campus", `Unknown Campus "${campusVal}".`)

        if (year && isIsoDate(endDate) && (endDate > year.endDate || startDate < year.startDate)) {
          warnings.push({ rowNumber, sheetName: tab.sheetName, field: "End Date", message: `Event dates extend outside ${year.label}.` })
        }
        if (!allDay && (!startTime || !endTime)) {
          warnings.push({ rowNumber, sheetName: tab.sheetName, field: "Start Time", message: "allDay=false without start/end times." })
        }
        if (allDay && (startTime || endTime)) {
          warnings.push({ rowNumber, sheetName: tab.sheetName, field: "All Day", message: "Times provided while allDay=true." })
        }

        const preview: ImportPreviewRow = {
          rowNumber,
          sheetName: tab.sheetName,
          entityType: "CALENDAR_EVENT",
          entityId: null,
          action: rowErrs.length > 0 ? "ERROR" : "CREATE",
          message: rowErrs.join(" ") || null,
          changedFields: ["create"],
          before: null,
          after: null,
          display: { yearLabel, title, type: typeRaw, startDate, endDate },
        }
        rows.push(preview)
        items.push({ year, campusId: campus?.id ?? actor.campusId ?? null, type: typeRaw, title, startDate, endDate, allDay, startTime, endTime, notes, row: preview })
      }
    }

    return {
      kind: this.kind,
      templateVersion: this.templateVersion,
      academicYearId: options.academicYearId ?? null,
      summary: {
        total: rows.length,
        create: rows.filter((r) => r.action === "CREATE").length,
        update: 0,
        noop: 0,
        error: rows.filter((r) => r.action === "ERROR").length,
        warning: warnings.length,
      },
      errors,
      warnings,
      rows,
      executeCommit: async (tx, batchId) => {
        for (const it of items) {
          if (it.row.action === "ERROR") continue
          const saved = await tx.calendarEvent.create({
            data: {
              academicYearId: it.year.id,
              campusId: it.campusId,
              type: it.type,
              title: it.title,
              startDate: it.startDate,
              endDate: it.endDate,
              allDay: it.allDay,
              startTime: it.allDay ? null : it.startTime,
              endTime: it.allDay ? null : it.endTime,
              notes: it.notes,
              sourceImportBatchId: batchId,
              sourceRow: it.row.rowNumber,
              createdBy: actor.actorEmail ?? "import",
            },
          })
          it.row.entityId = saved.id
          it.row.after = { title: saved.title, type: saved.type, startDate: saved.startDate, endDate: saved.endDate }
        }
      },
    }
  }
}

@Injectable()
export class ClassesImportHandler implements ImportKindHandler, OnModuleInit {
  readonly kind = "CLASSES" as const
  readonly templateVersion = "v1"

  constructor(private readonly engine: ImportEngineService) {}
  onModuleInit() {
    this.engine.registerHandler(this)
  }

  getTemplate() {
    const content = [
      "Academic Year,Level,Class Title,Class Code,Campus,Sort Order",
      "2026-2027,IGCSE O Level,K2B,K2B,Shwe Padauk Campus,1",
    ].join("\r\n")
    return { filename: "classes-template.csv", content: `\uFEFF${content}\r\n`, contentType: "text/csv; charset=utf-8" }
  }

  async plan(payload: ParsedImportPayload, options: ImportOptions, actor: ImportActor, db: any): Promise<ImportPlan> {
    const [years, levels, campuses, existingClasses] = await Promise.all([
      db.academicYear.findMany(),
      db.academicLevel.findMany(),
      db.campus.findMany({ where: { deletedAt: null } }),
      db.classGroup.findMany({ where: { deletedAt: null } }),
    ])
    const yearMap = new Map<string, any>(years.map((y: any) => [normKey(y.label), y]))
    const levelMap = new Map<string, any>()
    for (const l of levels) {
      levelMap.set(normKey(l.title), l)
      levelMap.set(normKey(l.levelCode), l)
    }
    const campusMap = new Map<string, any>()
    for (const c of campuses) {
      campusMap.set(normKey(c.name), c)
      campusMap.set(normKey(c.campusCode), c)
    }
    const byYearTitle = new Map<string, any>(
      existingClasses.map((c: any) => [`${c.academicYearId ?? ""}|${normKey(c.title)}`, c]),
    )
    const missingLevels = new Set<string>()
    const errors: ImportIssue[] = []
    const rows: ImportPreviewRow[] = []
    const seen = new Set<string>()
    const items: Array<{ year: any; levelTitle: string; title: string; classCode: string; campusId: string | null; sortOrder: number; existing: any; row: ImportPreviewRow }> = []

    for (const tab of payload.tabs) {
      const hdr = findHeaderColumns(tab.rows, ["class title", "title", "class"])
      if (!hdr) continue
      for (let r = hdr.idx + 1; r < tab.rows.length; r++) {
        const row = tab.rows[r]
        const rowNumber = r + 1
        const yearLabel = pickColumn(row, hdr.cols, ["academic year", "year"]).value
        const levelTitle = pickColumn(row, hdr.cols, ["level"]).value
        const title = pickColumn(row, hdr.cols, ["class title", "title", "class"]).value
        const classCode = pickColumn(row, hdr.cols, ["class code", "code"]).value || title.toUpperCase().replace(/\s+/g, "-")
        const campusVal = pickColumn(row, hdr.cols, ["campus"]).value
        const sortOrder = Number.parseInt(pickColumn(row, hdr.cols, ["sort order", "order"]).value || "0", 10) || 0
        if (!title && !classCode) continue

        const rowErrs: string[] = []
        const addErr = (field: string, message: string) => {
          rowErrs.push(message)
          errors.push({ rowNumber, sheetName: tab.sheetName, field, message })
        }
        const year = yearLabel ? yearMap.get(normKey(yearLabel)) ?? null : null
        if (yearLabel && !year) addErr("Academic Year", `Unknown Academic Year "${yearLabel}".`)
        if (year?.isClosed) addErr("Academic Year", `Academic Year "${year.label}" is closed.`)
        if (!title) addErr("Class Title", "Class Title is required.")
        if (levelTitle && !levelMap.has(normKey(levelTitle))) {
          missingLevels.add(levelTitle)
          if (!options.createMissing) addErr("Level", `Unknown Level "${levelTitle}".`)
        }
        const campus = campusVal ? campusMap.get(normKey(campusVal)) ?? null : null
        if (campusVal && !campus) addErr("Campus", `Unknown Campus "${campusVal}".`)

        const natKey = `${year?.id ?? ""}|${normKey(title)}`
        if (seen.has(natKey)) addErr("Class Title", `Duplicate class "${title}" in file.`)
        seen.add(natKey)
        const matched = byYearTitle.get(natKey) ?? null
        const preview: ImportPreviewRow = {
          rowNumber,
          sheetName: tab.sheetName,
          entityType: "CLASS_GROUP",
          entityId: matched?.id ?? null,
          action: rowErrs.length > 0 ? "ERROR" : matched ? "UPDATE" : "CREATE",
          message: rowErrs.join(" ") || null,
          changedFields: matched ? ["levelId", "sortOrder"] : ["create"],
          before: matched ? { title: matched.title, classCode: matched.classCode } : null,
          after: null,
          display: { title, classCode, levelTitle: levelTitle || "-", yearLabel: yearLabel || "-" },
        }
        rows.push(preview)
        items.push({ year, levelTitle, title, classCode, campusId: campus?.id ?? actor.campusId ?? null, sortOrder, existing: matched, row: preview })
      }
    }

    return {
      kind: this.kind,
      templateVersion: this.templateVersion,
      academicYearId: null,
      summary: {
        total: rows.length,
        create: rows.filter((r) => r.action === "CREATE").length,
        update: rows.filter((r) => r.action === "UPDATE").length,
        noop: 0,
        error: rows.filter((r) => r.action === "ERROR").length,
        warning: 0,
      },
      errors,
      warnings: [],
      referenceData: { missingLevels: Array.from(missingLevels), missingClasses: [], missingMajors: [] },
      rows,
      executeCommit: async (tx, batchId) => {
        for (const it of items) {
          if (it.row.action === "ERROR") continue
          let levelId: string | null = null
          if (it.levelTitle) {
            let lv = levelMap.get(normKey(it.levelTitle))
            if (!lv && options.createMissing) {
              lv = await tx.academicLevel.create({
                data: { levelCode: it.levelTitle.toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 24), title: it.levelTitle },
              })
              levelMap.set(normKey(it.levelTitle), lv)
            }
            levelId = lv?.id ?? null
          }
          const saved = it.existing
            ? await tx.classGroup.update({
                where: { id: it.existing.id },
                data: { levelId, sortOrder: it.sortOrder, updatedBy: actor.actorEmail ?? "import", lastImportBatchId: batchId, lastImportRow: it.row.rowNumber },
              })
            : await tx.classGroup.create({
                data: {
                  classCode: it.classCode,
                  title: it.title,
                  levelId,
                  academicYearId: it.year?.id ?? null,
                  campusId: it.campusId,
                  sortOrder: it.sortOrder,
                  createdBy: actor.actorEmail ?? "import",
                  lastImportBatchId: batchId,
                  lastImportRow: it.row.rowNumber,
                },
              })
          it.row.entityId = saved.id
          it.row.after = { title: saved.title, classCode: saved.classCode }
        }
      },
    }
  }
}

@Injectable()
export class CoursesImportHandler implements ImportKindHandler, OnModuleInit {
  readonly kind = "COURSES" as const
  readonly templateVersion = "v1"

  constructor(private readonly engine: ImportEngineService) {}
  onModuleInit() {
    this.engine.registerHandler(this)
  }

  getTemplate() {
    const content = ["Course Code,Title,Level", "PHY-OL,Physics,IGCSE O Level"].join("\r\n")
    return { filename: "courses-template.csv", content: `\uFEFF${content}\r\n`, contentType: "text/csv; charset=utf-8" }
  }

  async plan(payload: ParsedImportPayload, options: ImportOptions, actor: ImportActor, db: any): Promise<ImportPlan> {
    const [existing, levels] = await Promise.all([
      db.course.findMany({ where: { deletedAt: null } }),
      db.academicLevel.findMany(),
    ])
    const byCode = new Map<string, any>(existing.map((c: any) => [normKey(c.courseCode), c]))
    const levelMap = new Map<string, any>()
    for (const l of levels) {
      levelMap.set(normKey(l.title), l)
      levelMap.set(normKey(l.levelCode), l)
    }
    const missingLevels = new Set<string>()
    const errors: ImportIssue[] = []
    const rows: ImportPreviewRow[] = []
    const seen = new Set<string>()
    const items: Array<{ courseCode: string; title: string; levelTitle: string; existing: any; row: ImportPreviewRow }> = []

    for (const tab of payload.tabs) {
      const hdr = findHeaderColumns(tab.rows, ["title", "course code"])
      if (!hdr) continue
      for (let r = hdr.idx + 1; r < tab.rows.length; r++) {
        const row = tab.rows[r]
        const rowNumber = r + 1
        const title = pickColumn(row, hdr.cols, ["title", "course", "subject"]).value
        const courseCode = pickColumn(row, hdr.cols, ["course code", "code"]).value || title.toUpperCase().replace(/\s+/g, "-").slice(0, 24)
        const levelTitle = pickColumn(row, hdr.cols, ["level"]).value
        if (!title && !courseCode) continue

        const rowErrs: string[] = []
        const addErr = (field: string, message: string) => {
          rowErrs.push(message)
          errors.push({ rowNumber, sheetName: tab.sheetName, field, message })
        }
        if (!title) addErr("Title", "Course Title is required.")
        if (seen.has(normKey(courseCode))) addErr("Course Code", `Duplicate Course Code "${courseCode}" in file.`)
        seen.add(normKey(courseCode))
        if (levelTitle && !levelMap.has(normKey(levelTitle))) {
          missingLevels.add(levelTitle)
          if (!options.createMissing) addErr("Level", `Unknown Level "${levelTitle}".`)
        }
        const matched = byCode.get(normKey(courseCode)) ?? null
        const preview: ImportPreviewRow = {
          rowNumber,
          sheetName: tab.sheetName,
          entityType: "COURSE",
          entityId: matched?.id ?? null,
          action: rowErrs.length > 0 ? "ERROR" : matched ? "UPDATE" : "CREATE",
          message: rowErrs.join(" ") || null,
          changedFields: matched ? ["title", "levelId"] : ["create"],
          before: matched ? { courseCode: matched.courseCode, title: matched.title } : null,
          after: null,
          display: { courseCode, title, levelTitle: levelTitle || "-" },
        }
        rows.push(preview)
        items.push({ courseCode, title, levelTitle, existing: matched, row: preview })
      }
    }

    return {
      kind: this.kind,
      templateVersion: this.templateVersion,
      academicYearId: null,
      summary: {
        total: rows.length,
        create: rows.filter((r) => r.action === "CREATE").length,
        update: rows.filter((r) => r.action === "UPDATE").length,
        noop: 0,
        error: rows.filter((r) => r.action === "ERROR").length,
        warning: 0,
      },
      errors,
      warnings: [],
      referenceData: { missingLevels: Array.from(missingLevels), missingClasses: [], missingMajors: [] },
      rows,
      executeCommit: async (tx, batchId) => {
        for (const it of items) {
          if (it.row.action === "ERROR") continue
          let levelId: string | null = null
          if (it.levelTitle) {
            let lv = levelMap.get(normKey(it.levelTitle))
            if (!lv && options.createMissing) {
              lv = await tx.academicLevel.create({
                data: { levelCode: it.levelTitle.toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 24), title: it.levelTitle },
              })
              levelMap.set(normKey(it.levelTitle), lv)
            }
            levelId = lv?.id ?? null
          }
          const saved = it.existing
            ? await tx.course.update({
                where: { id: it.existing.id },
                data: { title: it.title, levelId, updatedBy: actor.actorEmail ?? "import", lastImportBatchId: batchId, lastImportRow: it.row.rowNumber },
              })
            : await tx.course.create({
                data: { courseCode: it.courseCode, title: it.title, levelId, createdBy: actor.actorEmail ?? "import", lastImportBatchId: batchId, lastImportRow: it.row.rowNumber },
              })
          it.row.entityId = saved.id
          it.row.after = { courseCode: saved.courseCode, title: saved.title }
        }
      },
    }
  }
}

@Injectable()
export class TeachersImportHandler implements ImportKindHandler, OnModuleInit {
  readonly kind = "TEACHERS" as const
  readonly templateVersion = "v1"

  constructor(private readonly engine: ImportEngineService) {}
  onModuleInit() {
    this.engine.registerHandler(this)
  }

  getTemplate() {
    const content = [
      "Teacher Code,Full Name,Email,Phone,Specialty,Hourly Rate,Status",
      "TCH-0001,Daw Su,dawsu@hinthar.edu.mm,0912345678,Physics,25000,ACTIVE",
    ].join("\r\n")
    return { filename: "teachers-template.csv", content: `\uFEFF${content}\r\n`, contentType: "text/csv; charset=utf-8" }
  }

  async plan(payload: ParsedImportPayload, _options: ImportOptions, actor: ImportActor, db: any): Promise<ImportPlan> {
    const existing = await db.teacher.findMany({ where: { deletedAt: null } })
    const byCode = new Map<string, any>(existing.map((t: any) => [normKey(t.teacherCode), t]))
    const errors: ImportIssue[] = []
    const rows: ImportPreviewRow[] = []
    const seen = new Set<string>()
    const items: Array<{ teacherCode: string; fullName: string; email: string | null; phone: string | null; specialty: string | null; hourlyRate: number | null; status: string; existing: any; row: ImportPreviewRow }> = []

    for (const tab of payload.tabs) {
      const hdr = findHeaderColumns(tab.rows, ["full name", "name", "teacher code"])
      if (!hdr) continue
      for (let r = hdr.idx + 1; r < tab.rows.length; r++) {
        const row = tab.rows[r]
        const rowNumber = r + 1
        const fullName = pickColumn(row, hdr.cols, ["full name", "name"]).value
        const teacherCode = pickColumn(row, hdr.cols, ["teacher code", "code"]).value.toUpperCase() || `TCH-${String(rowNumber).padStart(4, "0")}`
        const email = pickColumn(row, hdr.cols, ["email"]).value || null
        const phone = pickColumn(row, hdr.cols, ["phone"]).value || null
        const specialty = pickColumn(row, hdr.cols, ["specialty", "subject"]).value || null
        const rateRaw = pickColumn(row, hdr.cols, ["hourly rate", "rate"]).value
        const status = (pickColumn(row, hdr.cols, ["status"]).value || "ACTIVE").toUpperCase()
        if (!fullName && !rateRaw) continue

        const rowErrs: string[] = []
        const addErr = (field: string, message: string) => {
          rowErrs.push(message)
          errors.push({ rowNumber, sheetName: tab.sheetName, field, message })
        }
        if (!fullName) addErr("Full Name", "Full Name is required.")
        if (seen.has(normKey(teacherCode))) addErr("Teacher Code", `Duplicate Teacher Code "${teacherCode}" in file.`)
        seen.add(normKey(teacherCode))
        let hourlyRate: number | null = null
        if (rateRaw) {
          const n = Number(rateRaw)
          if (!Number.isInteger(n) || n < 0) addErr("Hourly Rate", "Hourly Rate must be a non-negative integer MMK.")
          else hourlyRate = n
        }
        const matched = byCode.get(normKey(teacherCode)) ?? null
        const preview: ImportPreviewRow = {
          rowNumber,
          sheetName: tab.sheetName,
          entityType: "TEACHER",
          entityId: matched?.id ?? null,
          action: rowErrs.length > 0 ? "ERROR" : matched ? "UPDATE" : "CREATE",
          message: rowErrs.join(" ") || null,
          changedFields: matched ? ["fullName", "hourlyRate", "specialty"] : ["create"],
          before: matched ? { teacherCode: matched.teacherCode, fullName: matched.fullName, hourlyRate: matched.hourlyRate } : null,
          after: null,
          display: { teacherCode, fullName, specialty: specialty ?? "-", hourlyRate: hourlyRate ?? "-" },
        }
        rows.push(preview)
        items.push({ teacherCode, fullName, email, phone, specialty, hourlyRate, status, existing: matched, row: preview })
      }
    }

    return {
      kind: this.kind,
      templateVersion: this.templateVersion,
      academicYearId: null,
      summary: {
        total: rows.length,
        create: rows.filter((r) => r.action === "CREATE").length,
        update: rows.filter((r) => r.action === "UPDATE").length,
        noop: 0,
        error: rows.filter((r) => r.action === "ERROR").length,
        warning: 0,
      },
      errors,
      warnings: [],
      rows,
      executeCommit: async (tx, batchId) => {
        for (const it of items) {
          if (it.row.action === "ERROR") continue
          const saved = it.existing
            ? await tx.teacher.update({
                where: { id: it.existing.id },
                data: {
                  fullName: it.fullName,
                  name: it.fullName,
                  email: it.email ?? it.existing.email,
                  phone: it.phone ?? it.existing.phone,
                  specialty: it.specialty ?? it.existing.specialty,
                  hourlyRate: it.hourlyRate ?? it.existing.hourlyRate,
                  status: it.status,
                  updatedBy: actor.actorEmail ?? "import",
                  lastImportBatchId: batchId,
                  lastImportRow: it.row.rowNumber,
                },
              })
            : await tx.teacher.create({
                data: {
                  teacherCode: it.teacherCode,
                  fullName: it.fullName,
                  name: it.fullName,
                  email: it.email,
                  phone: it.phone,
                  specialty: it.specialty,
                  hourlyRate: it.hourlyRate,
                  status: it.status,
                  campusId: actor.campusId ?? null,
                  createdBy: actor.actorEmail ?? "import",
                  lastImportBatchId: batchId,
                  lastImportRow: it.row.rowNumber,
                },
              })
          it.row.entityId = saved.id
          it.row.after = { teacherCode: saved.teacherCode, fullName: saved.fullName, hourlyRate: saved.hourlyRate }
        }
      },
    }
  }
}
