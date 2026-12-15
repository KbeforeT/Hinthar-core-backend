import { Injectable, NotFoundException } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { AcademicsCohortsService } from "./academics-cohorts.service"
import {
  CORE_CAMPUSES,
  formatExactDuration,
  normalizeCampus,
  statusBucket,
  statusToScore,
  studentTakesCourse,
  toMinutes,
} from "./academics-shared"

@Injectable()
export class AcademicsReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cohorts: AcademicsCohortsService,
  ) {}

  // ---- Reports ----
  async subjectStudentReport(classId: string, courseId: string, from?: string, to?: string) {
    const [cohort, course] = await Promise.all([
      this.prisma.classGroup.findUnique({ where: { id: classId }, include: { level: true, academicYear: true } }),
      this.prisma.course.findUnique({ where: { id: courseId } }),
    ])
    if (!cohort) throw new NotFoundException("Cohort not found")
    if (!course) throw new NotFoundException("Subject not found")

    const [cohortStudents, allClassSchedules] = await Promise.all([
      this.cohorts.getCohortStudents(classId),
      this.prisma.classSchedule.findMany({ where: { classId } }),
    ])
    const assignedStudents = cohortStudents.filter((s) => studentTakesCourse(s, course.id))
    const scheduleIds = allClassSchedules.filter((sc) => this.cohorts.scheduleMatchesCourse(sc, course)).map((sc) => sc.id)

    const sessions =
      scheduleIds.length > 0
        ? await this.prisma.scheduleSession.findMany({
            where: {
              scheduleId: { in: scheduleIds },
              ...(from || to
                ? {
                    date: {
                      ...(from ? { gte: from } : {}),
                      ...(to ? { lte: to } : {}),
                    },
                  }
                : {}),
            },
            include: { studentSessionAttendances: true },
            orderBy: [{ date: "asc" }, { startTime: "asc" }],
          })
        : []

    type StudentRecordItem = {
      sessionId: string
      date: string
      startTime: string
      endTime: string
      durationLabel: string
      status: string
      score: number
    }

    const byStudent = new Map<number, StudentRecordItem[]>()
    for (const s of assignedStudents) byStudent.set(s.id, [])

    let totalRecords = 0
    let presentCount = 0
    let leaveCount = 0
    let absentCount = 0
    let scoreSum = 0

    for (const sess of sessions) {
      const dur = formatExactDuration(Math.max(0, toMinutes(sess.endTime) - toMinutes(sess.startTime)))
      for (const att of sess.studentSessionAttendances) {
        const list = byStudent.get(att.studentId)
        if (!list) continue
        const score = statusToScore(att.status)
        const bucket = statusBucket(att.status)
        totalRecords += 1
        scoreSum += score
        if (bucket === "present") presentCount += 1
        else if (bucket === "leave") leaveCount += 1
        else absentCount += 1
        list.push({
          sessionId: sess.id,
          date: sess.date,
          startTime: sess.startTime,
          endTime: sess.endTime,
          durationLabel: dur,
          status: att.status,
          score,
        })
      }
    }

    const totals = assignedStudents.map((s) => {
      const records = byStudent.get(s.id) ?? []
      let p = 0
      let l = 0
      let a = 0
      let sum = 0
      for (const r of records) {
        sum += r.score
        const b = statusBucket(r.status)
        if (b === "present") p += 1
        else if (b === "leave") l += 1
        else a += 1
      }
      const totalSessions = records.length
      return {
        studentId: s.id,
        uniqueCode: s.uniqueCode,
        name: s.name,
        majorTitle: s.major?.title ?? null,
        totalSessions,
        presentCount: p,
        leaveCount: l,
        absentCount: a,
        scoreSum: sum,
        attendanceRate: totalSessions > 0 ? Math.round((sum / totalSessions) * 1000) / 10 : null,
        records,
      }
    })

    return {
      cohort,
      course,
      from: from ?? null,
      to: to ?? null,
      summary: {
        totalStudents: assignedStudents.length,
        sessionsHeld: sessions.length,
        totalRecords,
        presentCount,
        leaveCount,
        absentCount,
        overallRate: totalRecords > 0 ? Math.round((scoreSum / totalRecords) * 1000) / 10 : null,
      },
      totals,
    }
  }

  async teacherHours(from: string, to: string, teacherId?: string, campusFilter?: string) {
    const rawRows = await this.prisma.teacherSessionAttendance.findMany({
      where: {
        teacherId,
        session: { date: { gte: from, lte: to } },
      },
      include: {
        teacher: true,
        session: {
          include: {
            schedule: {
              include: {
                classGroup: true,
                course: true,
              },
            },
          },
        },
      },
      orderBy: { session: { date: "asc" } },
    })

    // Deduplicate combined-cohort rows at the same teacherId + date + time slot
    const slotGroups = new Map<string, typeof rawRows>()
    for (const r of rawRows) {
      const key = `${r.teacherId}|${r.session.date}|${r.session.startTime}|${r.session.endTime}`
      const list = slotGroups.get(key)
      if (list) list.push(r)
      else slotGroups.set(key, [r])
    }
    const dedupedRows = [...slotGroups.values()].map((group) => {
      const sorted = [...group].sort((a, b) =>
        a.session.schedule.classGroup.title.localeCompare(b.session.schedule.classGroup.title),
      )
      const rep = sorted[0]
      const cohortTitles = [...new Set(sorted.map((g) => g.session.schedule.classGroup.title))].sort()
      return {
        ...rep,
        campus: normalizeCampus(rep.session.schedule.room),
        session: {
          ...rep.session,
          schedule: {
            ...rep.session.schedule,
            classGroup: {
              ...rep.session.schedule.classGroup,
              title: cohortTitles.join(" + "),
            },
          },
        },
      }
    })

    const campusStats = new Map<
      string,
      { campus: string; sessions: number; minutes: number; teacherCost: number }
    >()
    for (const c of CORE_CAMPUSES) {
      campusStats.set(c, { campus: c, sessions: 0, minutes: 0, teacherCost: 0 })
    }
    for (const r of dedupedRows) {
      const taughtMin = r.minutesTaught ?? 0
      const rate = r.teacher.hourlyRate ?? 0
      const cost = (taughtMin / 60) * rate
      const entry = campusStats.get(r.campus) ?? {
        campus: r.campus,
        sessions: 0,
        minutes: 0,
        teacherCost: 0,
      }
      entry.sessions += 1
      entry.minutes += taughtMin
      entry.teacherCost += cost
      campusStats.set(r.campus, entry)
    }

    const rows = campusFilter
      ? dedupedRows.filter((r) => r.campus.toLowerCase() === campusFilter.trim().toLowerCase())
      : dedupedRows

    const campusBreakdown = [...campusStats.values()].map((c) => ({
      campus: c.campus,
      sessions: c.sessions,
      minutes: c.minutes,
      hours: Math.round((c.minutes / 60) * 100) / 100,
      exactHoursLabel: formatExactDuration(c.minutes),
      teacherCost: Math.round(c.teacherCost * 100) / 100,
    }))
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
      }
    >()
    const enrichedRows = rows.map((r) => {
      const schedMin = Math.max(0, toMinutes(r.session.endTime) - toMinutes(r.session.startTime))
      const taughtMin = r.minutesTaught ?? 0
      const score = statusToScore(r.status)
      const bucket = statusBucket(r.status)
      const rate = r.teacher.hourlyRate ?? null
      const exactHours = Math.round((taughtMin / 60) * 100) / 100
      const t = totals.get(r.teacherId) ?? {
        teacherId: r.teacherId,
        name: r.teacher.fullName,
        hourlyRate: rate,
        sessions: 0,
        presentCount: 0,
        leaveCount: 0,
        absentCount: 0,
        scoreSum: 0,
        minutes: 0,
        scheduledMinutes: 0,
      }
      t.sessions += 1
      if (bucket === "present") t.presentCount += 1
      else if (bucket === "leave") t.leaveCount += 1
      else t.absentCount += 1
      t.scoreSum += score
      t.minutes += taughtMin
      t.scheduledMinutes += schedMin
      totals.set(r.teacherId, t)
      return {
        ...r,
        score,
        scheduledMinutes: schedMin,
        durationMinutes: schedMin,
        durationLabel: formatExactDuration(schedMin),
        exactHours,
        exactHoursLabel: formatExactDuration(taughtMin),
        hourlyRate: rate,
        sessionPay: rate !== null ? Math.round((taughtMin / 60) * rate * 100) / 100 : null,
      }
    })
    return {
      from,
      to,
      campus: campusFilter ?? null,
      campusBreakdown,
      totals: [...totals.values()].map((t) => {
        const hours = Math.round((t.minutes / 60) * 100) / 100
        return {
          ...t,
          absences: t.absentCount,
          hours,
          exactHoursLabel: formatExactDuration(t.minutes),
          scheduledHours: Math.round((t.scheduledMinutes / 60) * 100) / 100,
          scheduledHoursLabel: formatExactDuration(t.scheduledMinutes),
          teachingHourRate:
            t.scheduledMinutes > 0 ? Math.round((t.minutes / t.scheduledMinutes) * 1000) / 10 : null,
          attendanceRate: t.sessions > 0 ? Math.round((t.scoreSum / t.sessions) * 1000) / 10 : null,
          totalPay: t.hourlyRate !== null ? Math.round((t.minutes / 60) * t.hourlyRate * 100) / 100 : null,
        }
      }),
      rows: enrichedRows,
    }
  }

  async studentsReport(from: string, to: string, classId?: string) {
    const rows = await this.prisma.studentSessionAttendance.findMany({
      where: {
        session: {
          date: { gte: from, lte: to },
          ...(classId ? { schedule: { classId } } : {}),
        },
      },
      include: {
        student: true,
        session: { include: { schedule: { include: { classGroup: true } } } },
      },
    })
    const byStudent = new Map<
      number,
      {
        studentId: number
        uniqueCode: string
        name: string
        className: string | null
        totalSessions: number
        presentCount: number
        leaveCount: number
        absentCount: number
        scoreSum: number
      }
    >()
    let presentCount = 0
    let leaveCount = 0
    let absentCount = 0
    let scoreSum = 0

    for (const r of rows) {
      const score = statusToScore(r.status)
      const bucket = statusBucket(r.status)
      scoreSum += score
      if (bucket === "present") presentCount += 1
      else if (bucket === "leave") leaveCount += 1
      else absentCount += 1

      const entry = byStudent.get(r.studentId) ?? {
        studentId: r.studentId,
        uniqueCode: r.student.uniqueCode,
        name: r.student.name,
        className: r.session.schedule.classGroup.title || r.student.className || null,
        totalSessions: 0,
        presentCount: 0,
        leaveCount: 0,
        absentCount: 0,
        scoreSum: 0,
      }
      entry.totalSessions += 1
      if (bucket === "present") entry.presentCount += 1
      else if (bucket === "leave") entry.leaveCount += 1
      else entry.absentCount += 1
      entry.scoreSum += score
      byStudent.set(r.studentId, entry)
    }

    const totalRecords = rows.length
    const totals = [...byStudent.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => ({
        ...s,
        attendanceRate: s.totalSessions > 0 ? Math.round((s.scoreSum / s.totalSessions) * 1000) / 10 : null,
      }))

    return {
      from,
      to,
      classId: classId ?? null,
      summary: {
        totalRecords,
        presentCount,
        leaveCount,
        absentCount,
        scoreSum,
        overallRate: totalRecords > 0 ? Math.round((scoreSum / totalRecords) * 1000) / 10 : null,
      },
      totals,
    }
  }

  async studentSummary(studentId: number, from: string, to: string) {
    const rows = await this.prisma.studentSessionAttendance.findMany({
      where: { studentId, session: { date: { gte: from, lte: to } } },
      include: {
        session: {
          include: {
            schedule: {
              include: {
                course: true,
              },
            },
          },
        },
      },
      orderBy: { session: { date: "asc" } },
    })
    const counts: Record<string, number> = { PRESENT: 0, LEAVE: 0, ABSENT: 0, LATE: 0, EXCUSED: 0 }
    let presentCount = 0
    let leaveCount = 0
    let absentCount = 0
    let scoreSum = 0
    const enrichedRows = rows.map((r) => {
      counts[r.status] = (counts[r.status] ?? 0) + 1
      const score = statusToScore(r.status)
      const bucket = statusBucket(r.status)
      scoreSum += score
      if (bucket === "present") presentCount += 1
      else if (bucket === "leave") leaveCount += 1
      else absentCount += 1
      return { ...r, score }
    })
    const total = rows.length
    return {
      studentId,
      from,
      to,
      total,
      presentCount,
      leaveCount,
      absentCount,
      scoreSum,
      counts,
      attendanceRate: total ? Math.round((scoreSum / total) * 1000) / 10 : null,
      rows: enrichedRows,
    }
  }

}
