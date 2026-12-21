import { formatExactDuration } from "../common/utils/duration.util"
import type {
  TeachingHourRow,
  TeachingHoursResult,
  TeachingHoursStatus,
  TeachingHoursStatusSummary,
} from "./teaching-hours.calculator"

/**
 * One timetable line inside a class table.
 * ABSENT / LEAVE / EXCUSED lines stay visible with 0 hours.
 */
export interface TeachingHoursReportRow {
  sessionId: string
  date: string
  startTime: string
  endTime: string
  timeLabel: string
  subjectId: string | null
  subjectTitle: string
  status: TeachingHoursStatus
  counted: boolean
  minutes: number
  hours: number
  hoursLabel: string
  substitutedForTeacherId: string | null
  substitutedForTeacherName: string | null
}

/**
 * One small table for one class (or one combined-class group).
 * The level is the table title, not a separate grouping level.
 */
export interface TeachingHoursClassTable {
  levelId: string | null
  levelTitle: string
  classId: string
  classIds: string[]
  classLabel: string
  title: string
  sessions: number
  records: number
  minutes: number
  hours: number
  hoursLabel: string
  byStatus: TeachingHoursStatusSummary[]
  rows: TeachingHoursReportRow[]
}

export interface TeachingHoursLevelSummary {
  levelId: string | null
  levelTitle: string
  sessions: number
  minutes: number
  hours: number
  hoursLabel: string
}

export interface TeachingHoursTeacherReport {
  teacherId: string
  teacherCode: string | null
  teacherName: string
  sessions: number
  records: number
  classCount: number
  tableCount: number
  minutes: number
  hours: number
  hoursLabel: string
  hoursByLevel: TeachingHoursLevelSummary[]
  classes: TeachingHoursClassTable[]
}

export interface TeachingHoursReport {
  window: TeachingHoursResult["window"]
  filters: TeachingHoursResult["filters"]
  summary: TeachingHoursResult["summary"]
  teachers: TeachingHoursTeacherReport[]
  /** Flat session list for the separate detail sheet / appendix. */
  appendix: TeachingHourRow[]
}

const STATUS_ORDER: TeachingHoursStatus[] = [
  "PRESENT",
  "LATE",
  "SUBSTITUTE",
  "ABSENT",
  "LEAVE",
  "EXCUSED",
  "UNKNOWN",
]

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function classKey(row: TeachingHourRow): string {
  return [...row.classIds].sort().join("|") || row.classId
}

function classTableTitle(row: TeachingHourRow): string {
  return `${row.levelTitle} — ${row.classLabel}`
}

function toReportRow(row: TeachingHourRow): TeachingHoursReportRow {
  return {
    sessionId: row.sessionId,
    date: row.date,
    startTime: row.startTime,
    endTime: row.endTime,
    timeLabel: `${row.startTime}–${row.endTime}`,
    subjectId: row.subjectId,
    subjectTitle: row.subjectTitle,
    status: row.status,
    counted: row.counted,
    minutes: row.minutes,
    hours: row.hours,
    hoursLabel: row.hoursLabel,
    substitutedForTeacherId: row.substitutedForTeacherId,
    substitutedForTeacherName: row.substitutedForTeacherName,
  }
}

function statusBuckets(rows: TeachingHourRow[]): TeachingHoursStatusSummary[] {
  return STATUS_ORDER.map((status) => {
    const matching = rows.filter((row) => row.status === status)
    const minutes = matching.reduce((sum, row) => sum + row.minutes, 0)
    return {
      status,
      sessions: matching.length,
      minutes,
      hours: round2(minutes / 60),
      hoursLabel: formatExactDuration(minutes),
    }
  }).filter((entry) => entry.sessions > 0)
}

/**
 * Shapes the shared calculation into the report layout the school asked for:
 * teacher -> one small table per class, with the level in the table title.
 *
 * Combined classes (`K2B + K4`) are already one row in the calculator, so they
 * become one table and are never copied into two tables with doubled hours.
 */
export function buildTeachingHoursReport(result: TeachingHoursResult): TeachingHoursReport {
  const teacherGroups = new Map<string, TeachingHourRow[]>()
  for (const row of result.rows) {
    const group = teacherGroups.get(row.teacherId)
    if (group) group.push(row)
    else teacherGroups.set(row.teacherId, [row])
  }

  const teachers: TeachingHoursTeacherReport[] = [...teacherGroups.values()]
    .map((teacherRows) => {
      const first = teacherRows[0]
      const classGroups = new Map<string, TeachingHourRow[]>()
      for (const row of teacherRows) {
        const key = classKey(row)
        const group = classGroups.get(key)
        if (group) group.push(row)
        else classGroups.set(key, [row])
      }

      const classes: TeachingHoursClassTable[] = [...classGroups.entries()]
        .map(([key, rows]) => {
          const sorted = [...rows].sort(
            (a, b) =>
              a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime),
          )
          const representative = sorted[0]
          const counted = sorted.filter((row) => row.counted)
          const minutes = counted.reduce((sum, row) => sum + row.minutes, 0)
          const classIds = [...new Set(sorted.flatMap((row) => row.classIds))].sort()
          return {
            levelId: representative.levelId,
            levelTitle: representative.levelTitle,
            classId: representative.classId,
            classIds,
            classLabel: representative.classLabel,
            title: classTableTitle(representative),
            sessions: counted.length,
            records: sorted.length,
            minutes,
            hours: round2(minutes / 60),
            hoursLabel: formatExactDuration(minutes),
            byStatus: statusBuckets(sorted),
            rows: sorted.map(toReportRow),
            _key: key,
          }
        })
        .sort(
          (a, b) =>
            a.levelTitle.localeCompare(b.levelTitle) || a.classLabel.localeCompare(b.classLabel),
        )
        .map(({ _key, ...table }) => table)

      const countedRows = teacherRows.filter((row) => row.counted)
      const minutes = countedRows.reduce((sum, row) => sum + row.minutes, 0)
      const classIds = new Set(teacherRows.flatMap((row) => row.classIds))

      const levelTotals = new Map<
        string,
        { levelId: string | null; levelTitle: string; sessions: number; minutes: number }
      >()
      for (const row of countedRows) {
        const key = row.levelId ?? row.levelTitle
        const current = levelTotals.get(key) ?? {
          levelId: row.levelId,
          levelTitle: row.levelTitle,
          sessions: 0,
          minutes: 0,
        }
        current.sessions += 1
        current.minutes += row.minutes
        levelTotals.set(key, current)
      }
      const hoursByLevel: TeachingHoursLevelSummary[] = [...levelTotals.values()]
        .sort((a, b) => a.levelTitle.localeCompare(b.levelTitle))
        .map((entry) => ({
          levelId: entry.levelId,
          levelTitle: entry.levelTitle,
          sessions: entry.sessions,
          minutes: entry.minutes,
          hours: round2(entry.minutes / 60),
          hoursLabel: formatExactDuration(entry.minutes),
        }))

      return {
        teacherId: first.teacherId,
        teacherCode: first.teacherCode,
        teacherName: first.teacherName,
        sessions: countedRows.length,
        records: teacherRows.length,
        classCount: classIds.size,
        tableCount: classes.length,
        minutes,
        hours: round2(minutes / 60),
        hoursLabel: formatExactDuration(minutes),
        hoursByLevel,
        classes,
      }
    })
    .sort(
      (a, b) =>
        a.teacherName.localeCompare(b.teacherName) || a.teacherId.localeCompare(b.teacherId),
    )

  return {
    window: result.window,
    filters: result.filters,
    summary: result.summary,
    teachers,
    appendix: result.rows,
  }
}
