import { formatExactDuration, toMinutes } from "../common/utils/duration.util"
import {
  resolveMonthWindow,
  type MonthWindow,
  type TeachingHoursMonthMode,
} from "../common/utils/payroll-window.util"

export type TeachingHoursStatus =
  | "PRESENT"
  | "LATE"
  | "SUBSTITUTE"
  | "ABSENT"
  | "LEAVE"
  | "EXCUSED"
  | "UNKNOWN"

export interface TeachingHoursFilters {
  academicYearId?: string
  from?: string
  to?: string
  month?: string
  monthMode?: TeachingHoursMonthMode
  levelId?: string
  classId?: string
  courseId?: string
  teacherId?: string
  campusId?: string
}

/**
 * One attendance row projected into the fields the report needs.
 * A combined class arrives as several raw records at the same
 * teacher/date/start/end slot and is merged by the calculator.
 */
export interface TeachingHoursRawRecord {
  sessionId: string
  sessionIds?: string[]
  attendanceTeacherId: string
  attendanceTeacherCode?: string | null
  attendanceTeacherName?: string | null
  scheduledTeacherId?: string | null
  scheduledTeacherName?: string | null
  actualTeacherId?: string | null
  actualTeacherCode?: string | null
  actualTeacherName?: string | null
  date: string
  startTime: string
  endTime: string
  status: string
  minutesTaught?: number | null
  classId: string
  classIds?: string[]
  classCode?: string | null
  classTitle: string
  levelId?: string | null
  levelTitle?: string | null
  subjectId?: string | null
  subjectTitle?: string | null
  academicYearId?: string | null
  academicYearLabel?: string | null
  campusId?: string | null
}

export interface TeachingHourRow {
  sessionId: string
  sessionIds: string[]
  teacherId: string
  teacherCode: string | null
  teacherName: string
  date: string
  startTime: string
  endTime: string
  classId: string
  classIds: string[]
  classLabel: string
  levelId: string | null
  levelIds: string[]
  levelTitle: string
  subjectId: string | null
  subjectIds: string[]
  subjectTitle: string
  academicYearId: string | null
  academicYearIds: string[]
  academicYearLabel: string | null
  campusId: string | null
  campusIds: string[]
  status: TeachingHoursStatus
  substitutedForTeacherId: string | null
  substitutedForTeacherName: string | null
  scheduledMinutes: number
  minutes: number
  hours: number
  hoursLabel: string
  counted: boolean
  isCombined: boolean
}

export interface TeachingHoursBucket {
  sessions: number
  minutes: number
  hours: number
  hoursLabel: string
}

export interface TeachingHoursSubjectBucket extends TeachingHoursBucket {
  subjectId: string | null
  subjectTitle: string
}

export interface TeachingHoursClassBucket extends TeachingHoursBucket {
  classId: string
  classIds: string[]
  classLabel: string
  levelId: string | null
  levelTitle: string
  subjects: TeachingHoursSubjectBucket[]
}

export interface TeachingHoursLevelBucket extends TeachingHoursBucket {
  levelId: string | null
  levelTitle: string
  classes: TeachingHoursClassBucket[]
}

export interface TeachingHoursTeacherBucket extends TeachingHoursBucket {
  teacherId: string
  teacherCode: string | null
  teacherName: string
  levels: TeachingHoursLevelBucket[]
}

export interface TeachingHoursByClassTeacherBucket extends TeachingHoursBucket {
  teacherId: string
  teacherCode: string | null
  teacherName: string
  subjects: TeachingHoursSubjectBucket[]
}

export interface TeachingHoursClassView extends TeachingHoursBucket {
  classId: string
  classIds: string[]
  classLabel: string
  levelId: string | null
  levelTitle: string
  teachers: TeachingHoursByClassTeacherBucket[]
}

export interface TeachingHoursLevelSummary extends TeachingHoursBucket {
  levelId: string | null
  levelTitle: string
}

export interface TeachingHoursStatusSummary extends TeachingHoursBucket {
  status: TeachingHoursStatus
}

export interface TeachingHoursSummary {
  from: string
  to: string
  month: string | null
  monthMode: TeachingHoursMonthMode
  totalSessions: number
  totalRecords: number
  totalMinutes: number
  totalHours: number
  totalHoursLabel: string
  teacherCount: number
  classCount: number
  subjectCount: number
  absentSessions: number
  leaveSessions: number
  uncountedSessions: number
  hoursByLevel: TeachingHoursLevelSummary[]
  byStatus: TeachingHoursStatusSummary[]
}

export type TeachingHoursWindow = MonthWindow

export interface TeachingHoursResult {
  window: TeachingHoursWindow
  filters: TeachingHoursFilters
  summary: TeachingHoursSummary
  teachers: TeachingHoursTeacherBucket[]
  byClass: TeachingHoursClassView[]
  rows: TeachingHourRow[]
}

const COUNTED_STATUSES: TeachingHoursStatus[] = ["PRESENT", "LATE", "SUBSTITUTE"]
const STATUS_ORDER: TeachingHoursStatus[] = [
  "PRESENT",
  "LATE",
  "SUBSTITUTE",
  "ABSENT",
  "LEAVE",
  "EXCUSED",
  "UNKNOWN",
]

interface MutableBucket {
  sessions: number
  minutes: number
}

interface SubjectAgg extends MutableBucket {
  subjectId: string | null
  subjectTitle: string
}

interface ClassAgg extends MutableBucket {
  classId: string
  classIds: string[]
  classLabel: string
  levelId: string | null
  levelTitle: string
  subjects: Map<string, SubjectAgg>
}

interface LevelAgg extends MutableBucket {
  levelId: string | null
  levelTitle: string
  classes: Map<string, ClassAgg>
}

interface TeacherAgg extends MutableBucket {
  teacherId: string
  teacherCode: string | null
  teacherName: string
  levels: Map<string, LevelAgg>
}

interface ByClassTeacherAgg extends MutableBucket {
  teacherId: string
  teacherCode: string | null
  teacherName: string
  subjects: Map<string, SubjectAgg>
}

interface ByClassAgg extends MutableBucket {
  classId: string
  classIds: string[]
  classLabel: string
  levelId: string | null
  levelTitle: string
  teachers: Map<string, ByClassTeacherAgg>
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function bucket(minutes: number, sessions: number): TeachingHoursBucket {
  return {
    sessions,
    minutes,
    hours: round2(minutes / 60),
    hoursLabel: formatExactDuration(minutes),
  }
}

function unique(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))]
}

function isCounted(status: TeachingHoursStatus): boolean {
  return COUNTED_STATUSES.includes(status)
}

function recordClassIds(record: TeachingHoursRawRecord): string[] {
  return unique([record.classId, ...(record.classIds ?? [])])
}

interface EffectiveTeacher {
  teacherId: string
  teacherCode: string | null
  teacherName: string
  scheduledTeacherId: string | null
  actualTeacherId: string | null
  isSubstitute: boolean
}

function effectiveTeacher(record: TeachingHoursRawRecord): EffectiveTeacher {
  const scheduledTeacherId = record.scheduledTeacherId?.trim() || null
  const actualTeacherId = record.actualTeacherId?.trim() || null
  const teacherId = actualTeacherId ?? record.attendanceTeacherId
  const rawStatus = (record.status || "").toUpperCase()
  const isSubstitute =
    Boolean(scheduledTeacherId && teacherId !== scheduledTeacherId) || rawStatus === "SUBSTITUTED"

  return {
    teacherId,
    teacherCode:
      (actualTeacherId ? record.actualTeacherCode : null) ??
      record.attendanceTeacherCode ??
      null,
    teacherName:
      (actualTeacherId ? record.actualTeacherName : null) ??
      record.attendanceTeacherName ??
      record.scheduledTeacherName ??
      "Unknown teacher",
    scheduledTeacherId,
    actualTeacherId,
    isSubstitute,
  }
}

function normalizeStatus(raw: string, substitute: boolean): TeachingHoursStatus {
  const status = (raw || "").toUpperCase()
  if (status === "ABSENT" || status === "LEAVE" || status === "EXCUSED") return status
  if (status === "SUBSTITUTED" || status === "SUBSTITUTE" || substitute) return "SUBSTITUTE"
  if (status === "PRESENT" || status === "LATE") return status
  return "UNKNOWN"
}

function classKey(row: TeachingHourRow): string {
  return [...row.classIds].sort().join("|") || row.classId
}

function levelKey(row: TeachingHourRow): string {
  return row.levelId ?? `title:${row.levelTitle}`
}

function subjectKey(row: TeachingHourRow): string {
  return row.subjectId ?? `title:${row.subjectTitle}`
}

function addToBucket(target: MutableBucket, row: TeachingHourRow): void {
  target.sessions += 1
  target.minutes += row.minutes
}

function sortByTitle<T extends { levelTitle: string }>(values: T[]): T[] {
  return values.sort((a, b) => a.levelTitle.localeCompare(b.levelTitle))
}

/**
 * Single source of truth for teaching hours.
 *
 * Rules:
 * - 1 teaching hour = 60 minutes.
 * - PRESENT, LATE and SUBSTITUTE count; ABSENT, LEAVE and EXCUSED are 0.
 * - A combined class at the same teacher/date/start/end counts once.
 * - Substitute hours belong to the substitute; the original teacher gets 0.
 * - The level comes from the class, never from the student.
 */
export function calculateTeachingHours(
  input: TeachingHoursRawRecord[],
  filters: TeachingHoursFilters = {},
): TeachingHoursResult {
  const window = resolveMonthWindow(filters)
  // Only the date window is applied before merging. Class, course, level and
  // academic-year filters are applied after merging so a combined session keeps
  // all of its class labels and still counts once.
  const filtered = input.filter(
    (record) => Boolean(record.date) && record.date >= window.from && record.date <= window.to,
  )

  const slotGroups = new Map<string, TeachingHoursRawRecord[]>()
  for (const record of filtered) {
    const teacher = effectiveTeacher(record)
    const key = `${teacher.teacherId}|${record.date}|${record.startTime}|${record.endTime}`
    const group = slotGroups.get(key)
    if (group) group.push(record)
    else slotGroups.set(key, [record])
  }

  const rows: TeachingHourRow[] = []
  for (const group of slotGroups.values()) {
    const sorted = [...group].sort(
      (a, b) =>
        (a.classTitle || "").localeCompare(b.classTitle || "") ||
        (a.classId || "").localeCompare(b.classId || ""),
    )
    const representative =
      sorted.find((record) =>
        isCounted(normalizeStatus(record.status, effectiveTeacher(record).isSubstitute)),
      ) ?? sorted[0]
    const teacher = effectiveTeacher(representative)
    const status = normalizeStatus(representative.status, teacher.isSubstitute)
    const scheduledMinutes = Math.max(
      0,
      toMinutes(representative.endTime) - toMinutes(representative.startTime),
    )
    const rawMinutes =
      typeof representative.minutesTaught === "number" && representative.minutesTaught > 0
        ? representative.minutesTaught
        : scheduledMinutes
    const minutes = isCounted(status)
      ? Math.min(scheduledMinutes, Math.max(0, rawMinutes))
      : 0

    const classIds = unique(sorted.flatMap((record) => recordClassIds(record)))
    const classTitles = unique(sorted.map((record) => record.classTitle))
    const levelIds = unique(sorted.map((record) => record.levelId))
    const levelTitles = unique(sorted.map((record) => record.levelTitle))
    const subjectIds = unique(sorted.map((record) => record.subjectId))
    const subjectTitles = unique(
      sorted.map((record) => record.subjectTitle || "General"),
    )
    const academicYearIds = unique(sorted.map((record) => record.academicYearId))
    const academicYearLabels = unique(sorted.map((record) => record.academicYearLabel))
    const campusIds = unique(sorted.map((record) => record.campusId))
    const scheduledTeacherNames = unique(
      sorted.map((record) => record.scheduledTeacherName),
    )

    rows.push({
      sessionId: representative.sessionId,
      sessionIds: unique(
        sorted.flatMap((record) => record.sessionIds ?? [record.sessionId]),
      ),
      teacherId: teacher.teacherId,
      teacherCode: teacher.teacherCode,
      teacherName: teacher.teacherName,
      date: representative.date,
      startTime: representative.startTime,
      endTime: representative.endTime,
      classId: representative.classId,
      classIds,
      classLabel: classTitles.length > 0 ? classTitles.join(" + ") : "Unassigned Class",
      levelId: levelIds.length === 1 ? levelIds[0] : null,
      levelIds,
      levelTitle:
        levelTitles.length === 1
          ? levelTitles[0]
          : levelTitles.length > 1
            ? "Mixed levels"
            : "Unassigned",
      subjectId: subjectIds.length === 1 ? subjectIds[0] : null,
      subjectIds,
      subjectTitle:
        subjectTitles.length === 1
          ? subjectTitles[0]
          : subjectTitles.length > 1
            ? subjectTitles.join(" + ")
            : "General",
      academicYearId: academicYearIds.length === 1 ? academicYearIds[0] : null,
      academicYearIds,
      academicYearLabel:
        academicYearLabels.length === 1
          ? academicYearLabels[0]
          : academicYearLabels.length > 1
            ? "Mixed years"
            : null,
      campusId: campusIds.length === 1 ? campusIds[0] : null,
      campusIds,
      status,
      substitutedForTeacherId: teacher.isSubstitute ? teacher.scheduledTeacherId : null,
      substitutedForTeacherName:
        teacher.isSubstitute && scheduledTeacherNames.length > 0
          ? scheduledTeacherNames.join(" + ")
          : null,
      scheduledMinutes,
      minutes,
      hours: round2(minutes / 60),
      hoursLabel: formatExactDuration(minutes),
      counted: isCounted(status),
      isCombined: classIds.length > 1,
    })
  }

  rows.sort(
    (a, b) =>
      a.teacherName.localeCompare(b.teacherName) ||
      a.date.localeCompare(b.date) ||
      a.startTime.localeCompare(b.startTime) ||
      a.classLabel.localeCompare(b.classLabel),
  )

  const selectedRows = rows.filter((row) => {
    if (filters.academicYearId && !row.academicYearIds.includes(filters.academicYearId)) return false
    if (filters.levelId && !row.levelIds.includes(filters.levelId)) return false
    if (filters.classId && !row.classIds.includes(filters.classId)) return false
    if (filters.courseId && !row.subjectIds.includes(filters.courseId)) return false
    if (filters.campusId && !row.campusIds.includes(filters.campusId)) return false
    if (filters.teacherId && row.teacherId !== filters.teacherId) return false
    return true
  })

  const countedRows = selectedRows.filter((row) => row.counted)
  const totalMinutes = countedRows.reduce((sum, row) => sum + row.minutes, 0)

  const teacherAggs = new Map<string, TeacherAgg>()
  const classAggs = new Map<string, ByClassAgg>()
  const levelSummary = new Map<string, TeachingHoursLevelSummary>()
  const statusSummary = new Map<TeachingHoursStatus, TeachingHoursStatusSummary>()
  const classCount = new Set<string>()
  const subjectCount = new Set<string>()

  for (const status of STATUS_ORDER) {
    statusSummary.set(status, {
      status,
      ...bucket(0, 0),
    })
  }

  for (const row of countedRows) {
    const tKey = row.teacherId
    let teacher = teacherAggs.get(tKey)
    if (!teacher) {
      teacher = {
        teacherId: row.teacherId,
        teacherCode: row.teacherCode,
        teacherName: row.teacherName,
        sessions: 0,
        minutes: 0,
        levels: new Map(),
      }
      teacherAggs.set(tKey, teacher)
    }
    addToBucket(teacher, row)

    const lKey = levelKey(row)
    let level = teacher.levels.get(lKey)
    if (!level) {
      level = {
        levelId: row.levelId,
        levelTitle: row.levelTitle,
        sessions: 0,
        minutes: 0,
        classes: new Map(),
      }
      teacher.levels.set(lKey, level)
    }
    addToBucket(level, row)

    const cKey = classKey(row)
    let clazz = level.classes.get(cKey)
    if (!clazz) {
      clazz = {
        classId: row.classId,
        classIds: row.classIds,
        classLabel: row.classLabel,
        levelId: row.levelId,
        levelTitle: row.levelTitle,
        sessions: 0,
        minutes: 0,
        subjects: new Map(),
      }
      level.classes.set(cKey, clazz)
    }
    addToBucket(clazz, row)

    const sKey = subjectKey(row)
    let subject = clazz.subjects.get(sKey)
    if (!subject) {
      subject = {
        subjectId: row.subjectId,
        subjectTitle: row.subjectTitle,
        sessions: 0,
        minutes: 0,
      }
      clazz.subjects.set(sKey, subject)
    }
    addToBucket(subject, row)

    let classView = classAggs.get(cKey)
    if (!classView) {
      classView = {
        classId: row.classId,
        classIds: row.classIds,
        classLabel: row.classLabel,
        levelId: row.levelId,
        levelTitle: row.levelTitle,
        sessions: 0,
        minutes: 0,
        teachers: new Map(),
      }
      classAggs.set(cKey, classView)
    }
    addToBucket(classView, row)

    let classTeacher = classView.teachers.get(row.teacherId)
    if (!classTeacher) {
      classTeacher = {
        teacherId: row.teacherId,
        teacherCode: row.teacherCode,
        teacherName: row.teacherName,
        sessions: 0,
        minutes: 0,
        subjects: new Map(),
      }
      classView.teachers.set(row.teacherId, classTeacher)
    }
    addToBucket(classTeacher, row)

    let classSubject = classTeacher.subjects.get(sKey)
    if (!classSubject) {
      classSubject = {
        subjectId: row.subjectId,
        subjectTitle: row.subjectTitle,
        sessions: 0,
        minutes: 0,
      }
      classTeacher.subjects.set(sKey, classSubject)
    }
    addToBucket(classSubject, row)

    let levelTotal = levelSummary.get(lKey)
    if (!levelTotal) {
      levelTotal = {
        levelId: row.levelId,
        levelTitle: row.levelTitle,
        ...bucket(0, 0),
      }
      levelSummary.set(lKey, levelTotal)
    }
    levelTotal.sessions += 1
    levelTotal.minutes += row.minutes

    for (const classId of row.classIds) classCount.add(classId)
    subjectCount.add(sKey)
  }

  for (const row of selectedRows) {
    const existing = statusSummary.get(row.status)
    if (!existing) continue
    existing.sessions += 1
    existing.minutes += row.minutes
  }

  const hoursByLevel = sortByTitle([...levelSummary.values()]).map((level) => ({
    ...bucket(level.minutes, level.sessions),
    levelId: level.levelId,
    levelTitle: level.levelTitle,
  }))

  const byStatus = STATUS_ORDER.map((status) => {
    const value = statusSummary.get(status)!
    return {
      status,
      ...bucket(value.minutes, value.sessions),
    }
  }).filter((value) => value.sessions > 0)

  const teachers: TeachingHoursTeacherBucket[] = [...teacherAggs.values()]
    .sort(
      (a, b) =>
        a.teacherName.localeCompare(b.teacherName) ||
        a.teacherId.localeCompare(b.teacherId),
    )
    .map((teacher) => ({
      ...bucket(teacher.minutes, teacher.sessions),
      teacherId: teacher.teacherId,
      teacherCode: teacher.teacherCode,
      teacherName: teacher.teacherName,
      levels: sortByTitle([...teacher.levels.values()]).map((level) => ({
        ...bucket(level.minutes, level.sessions),
        levelId: level.levelId,
        levelTitle: level.levelTitle,
        classes: [...level.classes.values()]
          .sort((a, b) => a.classLabel.localeCompare(b.classLabel))
          .map((clazz) => ({
            ...bucket(clazz.minutes, clazz.sessions),
            classId: clazz.classId,
            classIds: clazz.classIds,
            classLabel: clazz.classLabel,
            levelId: clazz.levelId,
            levelTitle: clazz.levelTitle,
            subjects: [...clazz.subjects.values()]
              .sort((a, b) => a.subjectTitle.localeCompare(b.subjectTitle))
              .map((subject) => ({
                ...bucket(subject.minutes, subject.sessions),
                subjectId: subject.subjectId,
                subjectTitle: subject.subjectTitle,
              })),
          })),
      })),
    }))

  const byClass: TeachingHoursClassView[] = [...classAggs.values()]
    .sort(
      (a, b) =>
        a.classLabel.localeCompare(b.classLabel) ||
        a.classId.localeCompare(b.classId),
    )
    .map((clazz) => ({
      ...bucket(clazz.minutes, clazz.sessions),
      classId: clazz.classId,
      classIds: clazz.classIds,
      classLabel: clazz.classLabel,
      levelId: clazz.levelId,
      levelTitle: clazz.levelTitle,
      teachers: [...clazz.teachers.values()]
        .sort((a, b) => a.teacherName.localeCompare(b.teacherName))
        .map((teacher) => ({
          ...bucket(teacher.minutes, teacher.sessions),
          teacherId: teacher.teacherId,
          teacherCode: teacher.teacherCode,
          teacherName: teacher.teacherName,
          subjects: [...teacher.subjects.values()]
            .sort((a, b) => a.subjectTitle.localeCompare(b.subjectTitle))
            .map((subject) => ({
              ...bucket(subject.minutes, subject.sessions),
              subjectId: subject.subjectId,
              subjectTitle: subject.subjectTitle,
            })),
        })),
    }))

  const absentSessions = selectedRows.filter((row) => row.status === "ABSENT").length
  const leaveSessions = selectedRows.filter(
    (row) => row.status === "LEAVE" || row.status === "EXCUSED",
  ).length

  return {
    window: {
      month: window.month,
      monthMode: window.monthMode,
      from: window.from,
      to: window.to,
    },
    filters: { ...filters },
    summary: {
      from: window.from,
      to: window.to,
      month: window.month,
      monthMode: window.monthMode,
      totalSessions: countedRows.length,
      totalRecords: selectedRows.length,
      totalMinutes,
      totalHours: round2(totalMinutes / 60),
      totalHoursLabel: formatExactDuration(totalMinutes),
      teacherCount: teacherAggs.size,
      classCount: classCount.size,
      subjectCount: subjectCount.size,
      absentSessions,
      leaveSessions,
      uncountedSessions: selectedRows.length - countedRows.length,
      hoursByLevel,
      byStatus,
    },
    teachers,
    byClass,
    rows: selectedRows,
  }
}
