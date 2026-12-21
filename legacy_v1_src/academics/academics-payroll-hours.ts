import { formatExactDuration } from "../common/utils/duration.util"
import type {
  TeachingHoursResult,
  TeachingHoursStatus,
} from "../teaching-hours/teaching-hours.calculator"
import { CORE_CAMPUSES, statusBucket, statusToScore } from "./academics-shared"

export interface PayrollTeacherLevelRate {
  levelId: string
  levelTitle?: string
  hourlyRate: number
}

export interface PayrollTeacherInfo {
  id: string
  teacherCode: string
  fullName: string
  hourlyRate: number | null
  levelRates?: PayrollTeacherLevelRate[]
}

export interface PayrollHoursLevelTotal {
  levelId: string | null
  levelTitle: string
  sessions: number
  minutes: number
  hours: number
  exactHoursLabel: string
  hourlyRate: number | null
  totalPay: number | null
}

export interface PayrollHoursCampusRow {
  campus: string
  sessions: number
  minutes: number
  hours: number
  exactHoursLabel: string
  teacherCost: number
}

export interface PayrollHoursTotal {
  teacherId: string
  name: string
  hourlyRate: number | null
  sessions: number
  presentCount: number
  leaveCount: number
  absentCount: number
  absences: number
  minutes: number
  scheduledMinutes: number
  hours: number
  exactHoursLabel: string
  scheduledHours: number
  scheduledHoursLabel: string
  teachingHourRate: number | null
  attendanceRate: number | null
  totalPay: number | null
  byLevel: PayrollHoursLevelTotal[]
}

export interface PayrollHoursRow {
  sessionId: string
  sessionIds: string[]
  date: string
  startTime: string
  endTime: string
  teacherId: string
  teacherCode: string | null
  teacherName: string
  classId: string
  classIds: string[]
  classLabel: string
  levelId: string | null
  levelTitle: string
  subjectId: string | null
  subjectTitle: string
  campus: string
  status: TeachingHoursStatus
  counted: boolean
  isCombined: boolean
  scheduledMinutes: number
  durationMinutes: number
  durationLabel: string
  minutesTaught: number
  exactHours: number
  exactHoursLabel: string
  hourlyRate: number | null
  sessionPay: number | null
  score: number
}

export interface PayrollHoursReport {
  campusBreakdown: PayrollHoursCampusRow[]
  totals: PayrollHoursTotal[]
  rows: PayrollHoursRow[]
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * Shapes the shared teaching-hours calculation into the Payroll screen response.
 *
 * - Only marked attendance is paid: an unmarked timetable slot stays in the
 *   teaching-hours report at 0 hours but never appears on Payroll.
 * - PRESENT, LATE and SUBSTITUTE minutes are counted; ABSENT, LEAVE and EXCUSED
 *   stay visible with 0 minutes. The calculator already enforces this.
 * - A combined class is one row and one payment.
 * - Campus is the timetable room label (Shwe Padauk / Shwe Hinthar / Ywama),
 *   matching the existing Payroll campus cards.
 */
export function buildPayrollHours(input: {
  result: TeachingHoursResult
  campusBySession: Map<string, string | null>
  teachers: Map<string, PayrollTeacherInfo>
  campusFilter?: string
}): PayrollHoursReport {
  const campusFilter = input.campusFilter?.trim().toLowerCase() || null

  const levelRateByTeacher = new Map<string, Map<string, number>>()
  for (const [teacherId, teacher] of input.teachers.entries()) {
    const rateMap = new Map<string, number>()
    for (const lr of teacher.levelRates ?? []) {
      rateMap.set(lr.levelId, lr.hourlyRate)
    }
    levelRateByTeacher.set(teacherId, rateMap)
  }

  const rows: PayrollHoursRow[] = input.result.rows
    .filter((row) => row.status !== "UNKNOWN")
    .map((row) => {
      const teacher = input.teachers.get(row.teacherId)
      const levelRate = row.levelId ? levelRateByTeacher.get(row.teacherId)?.get(row.levelId) : undefined
      const hourlyRate = levelRate ?? teacher?.hourlyRate ?? null
      return {
        sessionId: row.sessionId,
        sessionIds: row.sessionIds,
        date: row.date,
        startTime: row.startTime,
        endTime: row.endTime,
        teacherId: row.teacherId,
        teacherCode: row.teacherCode ?? teacher?.teacherCode ?? null,
        teacherName: teacher?.fullName ?? row.teacherName,
        classId: row.classId,
        classIds: row.classIds,
        classLabel: row.classLabel,
        levelId: row.levelId,
        levelTitle: row.levelTitle,
        subjectId: row.subjectId,
        subjectTitle: row.subjectTitle,
        campus: input.campusBySession.get(row.sessionId) ?? "Shwe Padauk",
        status: row.status,
        counted: row.counted,
        isCombined: row.isCombined,
        scheduledMinutes: row.scheduledMinutes,
        durationMinutes: row.scheduledMinutes,
        durationLabel: formatExactDuration(row.scheduledMinutes),
        minutesTaught: row.minutes,
        exactHours: row.hours,
        exactHoursLabel: row.hoursLabel,
        hourlyRate,
        sessionPay: hourlyRate !== null ? round2((row.minutes / 60) * hourlyRate) : null,
        score: statusToScore(row.status),
      }
    })

  // Campus cards always show all core campuses, even when a campus filter is
  // active, so Finance keeps the side-by-side comparison.
  const campusStats = new Map<
    string,
    { campus: string; sessions: number; minutes: number; teacherCost: number }
  >()
  for (const campus of CORE_CAMPUSES) {
    campusStats.set(campus, { campus, sessions: 0, minutes: 0, teacherCost: 0 })
  }
  for (const row of rows) {
    const entry = campusStats.get(row.campus) ?? {
      campus: row.campus,
      sessions: 0,
      minutes: 0,
      teacherCost: 0,
    }
    entry.sessions += 1
    entry.minutes += row.minutesTaught
    entry.teacherCost += (row.minutesTaught / 60) * (row.hourlyRate ?? 0)
    campusStats.set(row.campus, entry)
  }

  const selectedRows = campusFilter
    ? rows.filter((row) => row.campus.toLowerCase() === campusFilter)
    : rows

  const totals = new Map<
    string,
    {
      teacherId: string
      name: string
      hourlyRate: number | null
      sessions: number
      presentCount: number
      leaveCount: number
      absentCount: number
      scoreSum: number
      minutes: number
      scheduledMinutes: number
      hasPayRate: boolean
      totalPaySum: number
      byLevel: Map<
        string,
        {
          levelId: string | null
          levelTitle: string
          sessions: number
          minutes: number
          hourlyRate: number | null
          hasPayRate: boolean
          totalPaySum: number
        }
      >
    }
  >()
  for (const row of selectedRows) {
    const teacher = input.teachers.get(row.teacherId)
    const entry = totals.get(row.teacherId) ?? {
      teacherId: row.teacherId,
      name: row.teacherName,
      hourlyRate: teacher?.hourlyRate ?? row.hourlyRate,
      sessions: 0,
      presentCount: 0,
      leaveCount: 0,
      absentCount: 0,
      scoreSum: 0,
      minutes: 0,
      scheduledMinutes: 0,
      hasPayRate: false,
      totalPaySum: 0,
      byLevel: new Map(),
    }
    const bucket = statusBucket(row.status)
    entry.sessions += 1
    if (bucket === "present") entry.presentCount += 1
    else if (bucket === "leave") entry.leaveCount += 1
    else entry.absentCount += 1
    entry.scoreSum += row.score
    entry.minutes += row.minutesTaught
    entry.scheduledMinutes += row.scheduledMinutes
    if (row.sessionPay !== null) {
      entry.hasPayRate = true
      entry.totalPaySum += row.sessionPay
    }

    const levelKey = row.levelId ?? "__NONE__"
    const levelTitle = row.levelTitle ?? "Unassigned Level"
    const levelEntry = entry.byLevel.get(levelKey) ?? {
      levelId: row.levelId ?? null,
      levelTitle,
      sessions: 0,
      minutes: 0,
      hourlyRate: row.hourlyRate,
      hasPayRate: false,
      totalPaySum: 0,
    }
    levelEntry.sessions += 1
    levelEntry.minutes += row.minutesTaught
    if (row.hourlyRate !== null) {
      levelEntry.hourlyRate = row.hourlyRate
    }
    if (row.sessionPay !== null) {
      levelEntry.hasPayRate = true
      levelEntry.totalPaySum += row.sessionPay
    }
    entry.byLevel.set(levelKey, levelEntry)
    totals.set(row.teacherId, entry)
  }

  return {
    campusBreakdown: [...campusStats.values()].map((campus) => ({
      campus: campus.campus,
      sessions: campus.sessions,
      minutes: campus.minutes,
      hours: round2(campus.minutes / 60),
      exactHoursLabel: formatExactDuration(campus.minutes),
      teacherCost: round2(campus.teacherCost),
    })),
    totals: [...totals.values()]
      .sort((a, b) => a.name.localeCompare(b.name) || a.teacherId.localeCompare(b.teacherId))
      .map((total) => ({
        teacherId: total.teacherId,
        name: total.name,
        hourlyRate: total.hourlyRate,
        sessions: total.sessions,
        presentCount: total.presentCount,
        leaveCount: total.leaveCount,
        absentCount: total.absentCount,
        absences: total.absentCount,
        minutes: total.minutes,
        scheduledMinutes: total.scheduledMinutes,
        hours: round2(total.minutes / 60),
        exactHoursLabel: formatExactDuration(total.minutes),
        scheduledHours: round2(total.scheduledMinutes / 60),
        scheduledHoursLabel: formatExactDuration(total.scheduledMinutes),
        teachingHourRate:
          total.scheduledMinutes > 0
            ? Math.round((total.minutes / total.scheduledMinutes) * 1000) / 10
            : null,
        attendanceRate:
          total.sessions > 0 ? Math.round((total.scoreSum / total.sessions) * 1000) / 10 : null,
        totalPay: total.hasPayRate ? round2(total.totalPaySum) : null,
        byLevel: [...total.byLevel.values()]
          .sort((a, b) => a.levelTitle.localeCompare(b.levelTitle))
          .map((lvl) => ({
            levelId: lvl.levelId,
            levelTitle: lvl.levelTitle,
            sessions: lvl.sessions,
            minutes: lvl.minutes,
            hours: round2(lvl.minutes / 60),
            exactHoursLabel: formatExactDuration(lvl.minutes),
            hourlyRate: lvl.hourlyRate,
            totalPay: lvl.hasPayRate ? round2(lvl.totalPaySum) : null,
          })),
      })),
    rows: selectedRows,
  }
}
