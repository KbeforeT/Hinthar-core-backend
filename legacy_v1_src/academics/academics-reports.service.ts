import { Injectable, NotFoundException } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { TeachingHoursService } from "../teaching-hours/teaching-hours.service"
import { AcademicsCohortsService } from "./academics-cohorts.service"
import { buildPayrollHours } from "./academics-payroll-hours"
import {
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
    private readonly teachingHours: TeachingHoursService,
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
    // Hours, statuses and combined-class dedupe all come from the shared
    // teaching-hours calculator, so Payroll can never disagree with the report.
    const result = await this.teachingHours.getTeachingHours({ from, to, teacherId })

    const markedRows = result.rows.filter((row) => row.status !== "UNKNOWN")
    const sessionIds = [...new Set(markedRows.map((row) => row.sessionId))]
    const teacherIds = [...new Set(markedRows.map((row) => row.teacherId))]

    // Campus is still derived from the timetable room, matching the existing
    // Payroll filters (Shwe Padauk / Shwe Hinthar / Ywama).
    const [sessions, teachers] = await Promise.all([
      this.prisma.scheduleSession.findMany({
        where: { id: { in: sessionIds } },
        select: { id: true, room: true, schedule: { select: { room: true } } },
      }),
      this.prisma.teacher.findMany({
        where: { id: { in: teacherIds } },
        select: {
          id: true,
          teacherCode: true,
          fullName: true,
          hourlyRate: true,
          levelRates: {
            select: {
              levelId: true,
              hourlyRate: true,
              level: { select: { title: true } },
            },
          },
        },
      }),
    ])

    const campusBySession = new Map(
      sessions.map((session) => [
        session.id,
        normalizeCampus(session.schedule?.room ?? session.room ?? null),
      ]),
    )
    const teacherInfo = new Map(
      teachers.map((teacher) => [
        teacher.id,
        {
          id: teacher.id,
          teacherCode: teacher.teacherCode,
          fullName: teacher.fullName,
          hourlyRate: teacher.hourlyRate,
          levelRates: teacher.levelRates.map((lr) => ({
            levelId: lr.levelId,
            levelTitle: lr.level.title,
            hourlyRate: lr.hourlyRate,
          })),
        },
      ]),
    )

    const report = buildPayrollHours({
      result,
      campusBySession,
      teachers: teacherInfo,
      campusFilter,
    })

    return {
      from: result.window.from,
      to: result.window.to,
      campus: campusFilter ?? null,
      ...report,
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
