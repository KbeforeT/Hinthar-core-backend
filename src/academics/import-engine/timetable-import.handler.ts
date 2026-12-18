import { Injectable, OnModuleInit } from "@nestjs/common"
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

const DAY_ALIASES: Record<string, number> = {
  "1": 1, mon: 1, monday: 1,
  "2": 2, tue: 2, tues: 2, tuesday: 2,
  "3": 3, wed: 3, wednesday: 3,
  "4": 4, thu: 4, thur: 4, thursday: 4,
  "5": 5, fri: 5, friday: 5,
  "6": 6, sat: 6, saturday: 6,
  "7": 7, sun: 7, sunday: 7,
}

function parseDay(raw: string): number | null {
  return DAY_ALIASES[normKey(raw)] ?? null
}

function parseTimeMin(raw: string): number | null {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!m) return null
  const hh = Number(m[1])
  const mm = Number(m[2])
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null
  return hh * 60 + mm
}

function fmtHHmm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`
}

function enumerateMatchingDates(startStr: string, endStr: string, isoDay: number): string[] {
  const out: string[] = []
  const start = new Date(`${startStr}T00:00:00.000Z`)
  const end = new Date(`${endStr}T00:00:00.000Z`)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return out
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const jsDay = d.getUTCDay()
    const mapped = jsDay === 0 ? 7 : jsDay
    if (mapped === isoDay) {
      out.push(d.toISOString().slice(0, 10))
    }
  }
  return out
}

@Injectable()
export class TimetableImportHandler implements ImportKindHandler, OnModuleInit {
  readonly kind = "TIMETABLE" as const
  readonly templateVersion = "v1"

  constructor(private readonly engine: ImportEngineService) {}
  onModuleInit() {
    this.engine.registerHandler(this)
  }

  getTemplate() {
    const content = [
      "Academic Year,Class,Course,Teacher,Day of Week,Start Time,End Time,Room,Effective From,Effective To",
      "2026-2027,K2B,Physics,Daw Su,Mon,09:00,10:30,Room 101,2026-06-01,2027-03-31",
    ].join("\r\n")
    return { filename: "timetable-template.csv", content: `\uFEFF${content}\r\n`, contentType: "text/csv; charset=utf-8" }
  }

  async plan(payload: ParsedImportPayload, options: ImportOptions, actor: ImportActor, db: any): Promise<ImportPlan> {
    const [years, classes, courses, teachers, existingSchedules, calEvents] = await Promise.all([
      db.academicYear.findMany(),
      db.classGroup.findMany({ where: { deletedAt: null } }),
      db.course.findMany({ where: { deletedAt: null } }),
      db.teacher.findMany({ where: { deletedAt: null } }),
      db.classSchedule.findMany({ where: { deletedAt: null, isActive: true } }),
      db.calendarEvent.findMany({ where: { deletedAt: null, type: { in: ["HOLIDAY", "EXAM_PERIOD"] } } }),
    ])

    const yearById = new Map<string, any>(years.map((y: any) => [y.id, y]))
    const yearByLabel = new Map<string, any>(years.map((y: any) => [normKey(y.label), y]))
    const defaultYear = (options.academicYearId ? yearById.get(options.academicYearId) : null) ?? years.find((y: any) => y.isCurrent) ?? null

    const classMap = new Map<string, any>()
    for (const c of classes) {
      classMap.set(normKey(c.title), c)
      classMap.set(normKey(c.classCode), c)
    }
    const courseMap = new Map<string, any>()
    for (const c of courses) {
      courseMap.set(normKey(c.title), c)
      courseMap.set(normKey(c.courseCode), c)
    }
    const teacherMap = new Map<string, any>()
    for (const t of teachers) {
      teacherMap.set(normKey(t.fullName), t)
      teacherMap.set(normKey(t.teacherCode), t)
    }

    const errors: ImportIssue[] = []
    const warnings: ImportIssue[] = []
    const rows: ImportPreviewRow[] = []

    const fileSlots: Array<{ classId: string; teacherId: string; day: number; startMin: number; endMin: number }> = []
    const items: Array<{
      year: any
      cls: any
      course: any
      teacher: any
      day: number
      startTime: string
      endTime: string
      room: string | null
      effectiveFrom: string
      effectiveTo: string
      row: ImportPreviewRow
    }> = []

    for (const tab of payload.tabs) {
      const hdr = findHeaderColumns(tab.rows, ["class", "course", "teacher", "start"])
      if (!hdr) continue
      for (let r = hdr.idx + 1; r < tab.rows.length; r++) {
        const row = tab.rows[r]
        const rowNumber = r + 1
        const yearVal = pickColumn(row, hdr.cols, ["academic year", "year"]).value
        const classVal = pickColumn(row, hdr.cols, ["class"]).value || (tab.sheetName !== "Sheet1" && tab.sheetName !== "Timetable" ? tab.sheetName : "")
        const courseVal = pickColumn(row, hdr.cols, ["course", "subject"]).value
        const teacherVal = pickColumn(row, hdr.cols, ["teacher"]).value
        const dayVal = pickColumn(row, hdr.cols, ["day of week", "day"]).value
        const startVal = pickColumn(row, hdr.cols, ["start time", "start"]).value
        const endVal = pickColumn(row, hdr.cols, ["end time", "end"]).value
        const roomVal = pickColumn(row, hdr.cols, ["room"]).value || null
        const effFromVal = pickColumn(row, hdr.cols, ["effective from"]).value
        const effToVal = pickColumn(row, hdr.cols, ["effective to"]).value
        if (!classVal && !courseVal && !teacherVal) continue

        const rowErrs: string[] = []
        const addErr = (field: string, message: string) => {
          rowErrs.push(message)
          errors.push({ rowNumber, sheetName: tab.sheetName, field, message })
        }

        const year = yearVal ? yearByLabel.get(normKey(yearVal)) ?? null : defaultYear
        if (!year) addErr("Academic Year", `Unknown Academic Year "${yearVal}".`)
        else if (year.isClosed) addErr("Academic Year", `Academic Year "${year.label}" is closed.`)

        const cls = classVal ? classMap.get(normKey(classVal)) ?? null : null
        if (!cls) addErr("Class", `Unknown Class "${classVal}".`)
        const course = courseVal ? courseMap.get(normKey(courseVal)) ?? null : null
        if (!course) addErr("Course", `Unknown Course "${courseVal}".`)
        const teacher = teacherVal ? teacherMap.get(normKey(teacherVal)) ?? null : null
        if (!teacher) addErr("Teacher", `Unknown Teacher "${teacherVal}".`)

        const day = parseDay(dayVal)
        if (!day) addErr("Day of Week", `Invalid Day "${dayVal}". Use 1-7 or Mon-Sun.`)
        const startMin = parseTimeMin(startVal)
        const endMin = parseTimeMin(endVal)
        if (startMin === null) addErr("Start Time", `Invalid Start Time "${startVal}". Use HH:mm.`)
        if (endMin === null) addErr("End Time", `Invalid End Time "${endVal}". Use HH:mm.`)
        if (startMin !== null && endMin !== null && endMin <= startMin) {
          addErr("End Time", "End Time must be after Start Time.")
        }

        const effFrom = effFromVal || year?.startDate || ""
        const effTo = effToVal || year?.endDate || ""
        if (effFrom && effTo && effTo < effFrom) {
          addErr("Effective To", "Effective To cannot be before Effective From.")
        }

        if (cls && teacher && day && startMin !== null && endMin !== null && endMin > startMin) {
          const overlapExistingTeacher = existingSchedules.find(
            (s: any) =>
              s.teacherId === teacher.id &&
              s.dayOfWeek === day &&
              (parseTimeMin(s.startTime) ?? 0) < endMin &&
              (parseTimeMin(s.endTime) ?? 0) > startMin,
          )
          const overlapFileTeacher = fileSlots.find(
            (s) => s.teacherId === teacher.id && s.day === day && s.startMin < endMin && s.endMin > startMin,
          )
          if (overlapExistingTeacher || overlapFileTeacher) {
            addErr("Teacher", `Teacher "${teacher.fullName}" double-booked on day ${day} (${fmtHHmm(startMin)}-${fmtHHmm(endMin)}).`)
          }

          const overlapExistingClass = existingSchedules.find(
            (s: any) =>
              s.classId === cls.id &&
              s.dayOfWeek === day &&
              (parseTimeMin(s.startTime) ?? 0) < endMin &&
              (parseTimeMin(s.endTime) ?? 0) > startMin,
          )
          const overlapFileClass = fileSlots.find(
            (s) => s.classId === cls.id && s.day === day && s.startMin < endMin && s.endMin > startMin,
          )
          if (overlapExistingClass || overlapFileClass) {
            addErr("Class", `Class "${cls.title}" double-booked on day ${day} (${fmtHHmm(startMin)}-${fmtHHmm(endMin)}).`)
          }

          fileSlots.push({ classId: cls.id, teacherId: teacher.id, day, startMin, endMin })
        }

        if (year && calEvents.some((ev: any) => ev.academicYearId === year.id)) {
          warnings.push({ rowNumber, sheetName: tab.sheetName, field: "Day of Week", message: "Check holiday/exam events in calendar." })
        }

        const startStr = startMin !== null ? fmtHHmm(startMin) : startVal
        const endStr = endMin !== null ? fmtHHmm(endMin) : endVal
        const preview: ImportPreviewRow = {
          rowNumber,
          sheetName: tab.sheetName,
          entityType: "TIMETABLE_SLOT",
          entityId: null,
          action: rowErrs.length > 0 ? "ERROR" : "CREATE",
          message: rowErrs.join(" ") || null,
          changedFields: ["create"],
          before: null,
          after: null,
          display: { className: classVal, course: courseVal, teacher: teacherVal, day: dayVal, time: `${startStr}-${endStr}` },
        }
        rows.push(preview)
        items.push({
          year,
          cls,
          course,
          teacher,
          day: day ?? 1,
          startTime: startStr,
          endTime: endStr,
          room: roomVal,
          effectiveFrom: effFrom,
          effectiveTo: effTo,
          row: preview,
        })
      }
    }

    return {
      kind: this.kind,
      templateVersion: this.templateVersion,
      academicYearId: defaultYear?.id ?? null,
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
      executeCommit: async (tx) => {
        for (const it of items) {
          if (it.row.action === "ERROR") continue
          const slot = await tx.classSchedule.create({
            data: {
              classId: it.cls.id,
              courseId: it.course.id,
              teacherId: it.teacher.id,
              campusId: it.cls.campusId ?? actor.campusId ?? null,
              dayOfWeek: it.day,
              startTime: it.startTime,
              endTime: it.endTime,
              room: it.room,
              status: "ACTIVE",
              isActive: true,
              effectiveFrom: it.effectiveFrom || null,
              effectiveTo: it.effectiveTo || null,
            },
          })

          const dates = enumerateMatchingDates(it.effectiveFrom, it.effectiveTo, it.day)
          if (dates.length > 0) {
            await tx.scheduleSession.createMany({
              data: dates.map((d) => ({
                scheduleId: slot.id,
                classId: it.cls.id,
                courseId: it.course.id,
                teacherId: it.teacher.id,
                campusId: it.cls.campusId ?? actor.campusId ?? null,
                date: d,
                startTime: it.startTime,
                endTime: it.endTime,
                room: it.room,
                status: "SCHEDULED",
              })),
              skipDuplicates: true,
            })
          }
          it.row.entityId = slot.id
          it.row.after = { classId: slot.classId, courseId: slot.courseId, teacherId: slot.teacherId, dayOfWeek: slot.dayOfWeek, startTime: slot.startTime, endTime: slot.endTime }
        }
      },
    }
  }
}
