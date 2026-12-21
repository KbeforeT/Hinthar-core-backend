import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common"
import { schoolMonth } from "../common/utils/date.util"
import { PrismaService } from "../prisma/prisma.service"
import { AcademicsCohortsService } from "./academics-cohorts.service"
import {
  MONTH_NAMES,
  eachDateBetween,
  isScheduleEffectiveOnDate,
  lastDayOfMonth,
  statusToScore,
  studentTakesCourse,
} from "./academics-shared"

@Injectable()
export class AcademicsWorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cohorts: AcademicsCohortsService,
  ) {}

  // =====================================================================
  // STUDENT ATTENDANCE WORKFLOW (New/Edit Entry, Report, Coverage, Month Entry, Live)
  // =====================================================================

  async workflowMeta() {
    const [classes, courses, students, sessionDates] = await Promise.all([
      this.prisma.classGroup.findMany({
        include: { level: true, academicYear: true },
        orderBy: { title: "asc" },
      }),
      this.prisma.course.findMany({ orderBy: { title: "asc" } }),
      this.prisma.student.findMany({
        where: { accountStatus: { not: "INACTIVE" } },
        select: { id: true, name: true, uniqueCode: true, className: true },
        orderBy: { name: "asc" },
      }),
      this.prisma.scheduleSession.findMany({
        select: { date: true },
        distinct: ["date"],
      }),
    ])

    const monthSet = new Set<string>()
    monthSet.add(schoolMonth())
    for (const s of sessionDates) {
      if (s.date && s.date.length >= 7) monthSet.add(s.date.slice(0, 7))
    }
    const months = [...monthSet]
      .sort()
      .reverse()
      .map((ym) => {
        const [y, m] = ym.split("-")
        const label = `${MONTH_NAMES[Number(m) - 1] || m} ${y}`
        return { value: ym, label }
      })

    return { classes, courses, students, months }
  }

  private async findCombinedSchedules(slot: {
    id: string
    classId: string
    teacherId: string | null
    dayOfWeek: number
    startTime: string
    endTime: string
    room?: string | null
    courseId: string | null
    subject: string | null
    effectiveFrom?: string | null
    effectiveTo?: string | null
    isActive?: boolean
  }) {
    if (!slot.teacherId) return [slot]
    const candidates = await this.prisma.classSchedule.findMany({
      where: {
        teacherId: slot.teacherId,
        dayOfWeek: slot.dayOfWeek,
        startTime: slot.startTime,
        endTime: slot.endTime,
        isActive: slot.isActive ?? true,
      },
      include: { classGroup: true, course: true },
    })
    const label = (slot.subject ?? "").trim().toLowerCase()
    const matched = candidates.filter(
      (c) =>
        (slot.courseId && c.courseId === slot.courseId) ||
        (label && (c.subject ?? "").trim().toLowerCase() === label),
    )
    return matched.length > 0 ? matched : [slot]
  }

  async workflowPeriods(classId: string, date: string) {
    if (!classId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException("classId and valid date (YYYY-MM-DD) are required")
    }
    const jsDay = new Date(`${date}T00:00:00Z`).getUTCDay()
    const isoDay = jsDay === 0 ? 7 : jsDay

    const [classSlots, allDaySlots, courses] = await Promise.all([
      this.prisma.classSchedule.findMany({
        where: { classId, dayOfWeek: isoDay },
        include: { course: true, teacher: true, classGroup: true },
        orderBy: { startTime: "asc" },
      }),
      this.prisma.classSchedule.findMany({
        where: { dayOfWeek: isoDay },
        include: { classGroup: true },
      }),
      this.prisma.course.findMany({ orderBy: { title: "asc" } }),
    ])

    const effectiveSlots = classSlots.filter((s) => isScheduleEffectiveOnDate(s, date))
    const scheduleIds = effectiveSlots.map((s) => s.id)
    const existingSessions =
      scheduleIds.length > 0
        ? await this.prisma.scheduleSession.findMany({
            where: { scheduleId: { in: scheduleIds }, date },
            include: { _count: { select: { studentSessionAttendances: true } } },
          })
        : []
    const sessionByScheduleId = new Map(existingSessions.map((s) => [s.scheduleId, s]))

    const periods = effectiveSlots.map((s) => {
      const peers = s.teacherId
        ? allDaySlots.filter(
            (other) =>
              isScheduleEffectiveOnDate(other, date) &&
              other.teacherId === s.teacherId &&
              other.startTime === s.startTime &&
              other.endTime === s.endTime &&
              ((s.courseId && other.courseId === s.courseId) ||
                ((s.subject ?? "").toLowerCase() === (other.subject ?? "").toLowerCase())),
          )
        : [s]
      const cohortTitles = [...new Set(peers.map((p) => p.classGroup.title))].sort()
      const combined = cohortTitles.length > 1
      const subj = s.course?.title ?? s.subject ?? "General"
      const sess = sessionByScheduleId.get(s.id)
      return {
        scheduleId: s.id,
        courseId: s.courseId,
        subject: subj,
        startTime: s.startTime,
        endTime: s.endTime,
        combined,
        cohortTitles,
        hasExisting: Boolean(sess && sess._count.studentSessionAttendances > 0),
        isCancelled: sess?.status === "CANCELLED",
        label: `${s.startTime} – ${subj}${combined ? " (Combined)" : ""}`,
      }
    })

    return { periods, courses }
  }

  async workflowRoster(opts: {
    classId: string
    date: string
    scheduleId?: string
    courseId?: string
    isExtra?: boolean
  }) {
    const { classId, date, scheduleId, courseId, isExtra } = opts
    if (!classId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException("classId and valid date (YYYY-MM-DD) are required")
    }

    if (isExtra) {
      if (!courseId) throw new BadRequestException("courseId is required for Extra Period")
      const [students, course, extraContainer] = await Promise.all([
        this.cohorts.getCohortStudents(classId, date),
        this.prisma.course.findUnique({ where: { id: courseId } }),
        this.prisma.classSchedule.findFirst({
          where: { classId, dayOfWeek: 0, courseId },
        }),
      ])
      const filtered = students.filter((s) => studentTakesCourse(s, courseId))
      const existingSess = extraContainer
        ? await this.prisma.scheduleSession.findUnique({
            where: { scheduleId_date: { scheduleId: extraContainer.id, date } },
            include: { studentSessionAttendances: true },
          })
        : null
      const statusByStudent = new Map<number, string>()
      for (const a of existingSess?.studentSessionAttendances ?? []) {
        statusByStudent.set(a.studentId, a.status)
      }
      return {
        combined: false,
        cohortsLabel: "",
        subject: course?.title ?? "Extra",
        hasExisting: (existingSess?.studentSessionAttendances.length ?? 0) > 0,
        roster: filtered.map((s) => ({
          studentId: s.id,
          name: s.name,
          uniqueCode: s.uniqueCode,
          className: s.className ?? "",
          status: statusByStudent.get(s.id) === "ABSENT" ? "ABSENT" : "PRESENT",
        })),
      }
    }

    if (!scheduleId) throw new BadRequestException("scheduleId is required")
    const slot = await this.prisma.classSchedule.findUnique({
      where: { id: scheduleId },
      include: { classGroup: true, course: true },
    })
    if (!slot) throw new NotFoundException("Schedule not found")

    const combinedSlots = await this.findCombinedSchedules(slot)
    const effectiveSlots = combinedSlots.filter((s) => isScheduleEffectiveOnDate(s, date))
    const activeSlots = effectiveSlots.length > 0 ? effectiveSlots : [slot]
    const classIds = [...new Set(activeSlots.map((s) => s.classId))]
    const scheduleIds = activeSlots.map((s) => s.id)

    const resolvedCourse = await this.cohorts.resolveScheduleCourse(slot)

    const [studentsPerClass, sessions] = await Promise.all([
      Promise.all(classIds.map((cid) => this.cohorts.getCohortStudents(cid, date))),
      this.prisma.scheduleSession.findMany({
        where: { scheduleId: { in: scheduleIds }, date },
        include: { studentSessionAttendances: true },
      }),
    ])

    const statusByStudent = new Map<number, string>()
    let hasExisting = false
    for (const sess of sessions) {
      if (sess.studentSessionAttendances.length > 0) hasExisting = true
      for (const a of sess.studentSessionAttendances) {
        statusByStudent.set(a.studentId, a.status)
      }
    }

    const seenStudent = new Set<number>()
    const roster: Array<{ studentId: number; name: string; uniqueCode: string; className: string; status: string }> = []
    for (const list of studentsPerClass) {
      for (const s of list) {
        if (seenStudent.has(s.id)) continue
        if (resolvedCourse && !studentTakesCourse(s, resolvedCourse.id)) continue
        seenStudent.add(s.id)
        const raw = statusByStudent.get(s.id)
        roster.push({
          studentId: s.id,
          name: s.name,
          uniqueCode: s.uniqueCode,
          className: s.className ?? "",
          status: raw === "ABSENT" ? "ABSENT" : "PRESENT",
        })
      }
    }
    roster.sort((a, b) => a.name.localeCompare(b.name))

    return {
      combined: classIds.length > 1,
      cohortsLabel: classIds.length > 1 ? `${classIds.length} combined classes` : slot.classGroup.title,
      subject: slot.course?.title ?? slot.subject ?? "General",
      hasExisting,
      roster,
    }
  }

  async workflowSubmit(body: {
    classId: string
    date: string
    scheduleId?: string
    courseId?: string
    isExtra?: boolean
    entries: Array<{ studentId: number; status: "PRESENT" | "LEAVE" | "ABSENT" | "N/A" }>
  }) {
    const { classId, date, scheduleId, courseId, isExtra, entries } = body
    if (!classId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException("classId and valid date (YYYY-MM-DD) are required")
    }

    if (isExtra) {
      if (!courseId) throw new BadRequestException("courseId is required for Extra Period")
      const course = await this.prisma.course.findUnique({ where: { id: courseId } })
      let container = await this.prisma.classSchedule.findFirst({
        where: { classId, dayOfWeek: 0, courseId },
      })
      if (!container) {
        container = await this.prisma.classSchedule.create({
          data: {
            classId,
            dayOfWeek: 0,
            startTime: "00:00",
            endTime: "01:00",
            room: "Extra",
            courseId,
            subject: course?.title ?? "Extra",
          },
        })
      }
      const session = await this.prisma.scheduleSession.upsert({
        where: { scheduleId_date: { scheduleId: container.id, date } },
        update: { status: "SCHEDULED" },
        create: {
          scheduleId: container.id,
          date,
          startTime: container.startTime,
          endTime: container.endTime,
          subject: container.subject,
          courseId: container.courseId,
          room: container.room,
          status: "SCHEDULED",
        },
      })
      let count = 0
      for (const e of entries || []) {
        if (e.status === "N/A") {
          await this.prisma.studentSessionAttendance.deleteMany({
            where: { sessionId: session.id, studentId: Number(e.studentId) },
          })
          continue
        }
        await this.prisma.studentSessionAttendance.upsert({
          where: { sessionId_studentId: { sessionId: session.id, studentId: Number(e.studentId) } },
          update: { status: e.status, source: "MANUAL", markedAt: new Date() },
          create: {
            sessionId: session.id,
            studentId: Number(e.studentId),
            status: e.status,
            source: "MANUAL",
          },
        })
        count++
      }
      return { success: true, count }
    }

    if (!scheduleId) throw new BadRequestException("scheduleId is required")
    const slot = await this.prisma.classSchedule.findUnique({ where: { id: scheduleId } })
    if (!slot) throw new NotFoundException("Schedule not found")

    const combinedSlots = await this.findCombinedSchedules(slot)
    const effectiveSlots = combinedSlots.filter((s) => isScheduleEffectiveOnDate(s, date))
    const activeSlots = effectiveSlots.length > 0 ? effectiveSlots : [slot]

    // Ensure a ScheduleSession exists for each cohort slot in the combined group
    const sessionByClassId = new Map<string, string>()
    for (const s of activeSlots) {
      const sess = await this.prisma.scheduleSession.upsert({
        where: { scheduleId_date: { scheduleId: s.id, date } },
        update: { status: "SCHEDULED" },
        create: {
          scheduleId: s.id,
          date,
          startTime: s.startTime,
          endTime: s.endTime,
          teacherId: s.teacherId,
          subject: s.subject ?? null,
          courseId: s.courseId ?? null,
          room: s.room ?? null,
          status: "SCHEDULED",
        },
      })
      sessionByClassId.set(s.classId, sess.id)
    }

    // Map each student to their enrolled cohort's session
    const studentIds = (entries || []).map((e) => Number(e.studentId))
    const enrollments =
      studentIds.length > 0
        ? await this.prisma.classEnrollment.findMany({
            where: { studentId: { in: studentIds }, classId: { in: [...sessionByClassId.keys()] }, status: "ENROLLED" },
          })
        : []
    const classByStudent = new Map(enrollments.map((en) => [en.studentId, en.classId]))
    const fallbackSessionId = sessionByClassId.get(classId) ?? [...sessionByClassId.values()][0]

    let count = 0
    for (const e of entries || []) {
      const sid = Number(e.studentId)
      const targetClassId = classByStudent.get(sid)
      const sessionId = (targetClassId && sessionByClassId.get(targetClassId)) || fallbackSessionId
      if (!sessionId) continue
      if (e.status === "N/A") {
        await this.prisma.studentSessionAttendance.deleteMany({
          where: { sessionId, studentId: sid },
        })
        continue
      }
      await this.prisma.studentSessionAttendance.upsert({
        where: { sessionId_studentId: { sessionId, studentId: sid } },
        update: { status: e.status, source: "MANUAL", markedAt: new Date() },
        create: { sessionId, studentId: sid, status: e.status, source: "MANUAL" },
      })
      count++
    }
    return { success: true, count }
  }

  async workflowCancel(body: { classId: string; date: string; scheduleId?: string; courseId?: string; isExtra?: boolean }) {
    const { classId, date, scheduleId, courseId, isExtra } = body
    if (!classId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException("classId and valid date (YYYY-MM-DD) are required")
    }
    if (isExtra && courseId) {
      const container = await this.prisma.classSchedule.findFirst({ where: { classId, dayOfWeek: 0, courseId } })
      if (container) {
        const sess = await this.prisma.scheduleSession.findUnique({
          where: { scheduleId_date: { scheduleId: container.id, date } },
        })
        if (sess) {
          await this.prisma.studentSessionAttendance.deleteMany({ where: { sessionId: sess.id } })
          await this.prisma.scheduleSession.update({ where: { id: sess.id }, data: { status: "CANCELLED" } })
        }
      }
      return { success: true }
    }
    if (!scheduleId) return { success: true }
    const slot = await this.prisma.classSchedule.findUnique({ where: { id: scheduleId } })
    if (!slot) return { success: true }
    const combinedSlots = await this.findCombinedSchedules(slot)
    for (const s of combinedSlots) {
      const sess = await this.prisma.scheduleSession.upsert({
        where: { scheduleId_date: { scheduleId: s.id, date } },
        update: { status: "CANCELLED" },
        create: {
          scheduleId: s.id,
          date,
          startTime: s.startTime,
          endTime: s.endTime,
          teacherId: s.teacherId,
          subject: s.subject ?? null,
          courseId: s.courseId ?? null,
          room: s.room ?? null,
          status: "CANCELLED",
        },
      })
      await this.prisma.studentSessionAttendance.deleteMany({ where: { sessionId: sess.id } })
    }
    return { success: true }
  }

  async workflowCoverage(date: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException("date must be YYYY-MM-DD")
    const jsDay = new Date(`${date}T00:00:00Z`).getUTCDay()
    const isoDay = jsDay === 0 ? 7 : jsDay

    const rawSlots = await this.prisma.classSchedule.findMany({
      where: { dayOfWeek: isoDay },
      include: { classGroup: true, course: true, teacher: true },
      orderBy: [{ startTime: "asc" }],
    })
    const effective = rawSlots.filter((s) => isScheduleEffectiveOnDate(s, date))
    const scheduleIds = effective.map((s) => s.id)

    const sessions =
      scheduleIds.length > 0
        ? await this.prisma.scheduleSession.findMany({
            where: { scheduleId: { in: scheduleIds }, date },
            include: { _count: { select: { studentSessionAttendances: true } } },
          })
        : []
    const sessionBySchedule = new Map(sessions.map((s) => [s.scheduleId, s]))

    const groups = new Map<string, typeof effective>()
    for (const s of effective) {
      const subj = (s.course?.title ?? s.subject ?? "General").trim()
      const key = `${s.teacherId ?? "NONE"}|${s.startTime}|${s.endTime}|${subj.toLowerCase()}`
      const list = groups.get(key)
      if (list) list.push(s)
      else groups.set(key, [s])
    }

    const rows = [...groups.values()].map((group) => {
      const sorted = [...group].sort((a, b) => a.classGroup.title.localeCompare(b.classGroup.title))
      const primary = sorted[0]
      const cohortTitles = [...new Set(sorted.map((g) => g.classGroup.title))]
      let completed = false
      let cancelled = false
      for (const g of sorted) {
        const sess = sessionBySchedule.get(g.id)
        if (sess && sess._count.studentSessionAttendances > 0) completed = true
        if (sess && sess.status === "CANCELLED") cancelled = true
      }
      const status = completed ? "Completed" : cancelled ? "Cancelled" : "Not entered"
      return {
        scheduleId: primary.id,
        classId: primary.classId,
        primaryClassTitle: primary.classGroup.title,
        majors: cohortTitles.join(", "),
        startTime: primary.startTime,
        endTime: primary.endTime,
        courseId: primary.courseId,
        subject: primary.course?.title ?? primary.subject ?? "General",
        status,
      }
    })
    rows.sort((a, b) => a.majors.localeCompare(b.majors) || a.startTime.localeCompare(b.startTime))
    return { rows }
  }

  async workflowMonth(classId: string, month: string) {
    if (!classId || !/^\d{4}-\d{2}$/.test(month)) {
      throw new BadRequestException("classId and month (YYYY-MM")
    }
    const mStart = `${month}-01`
    const mEnd = lastDayOfMonth(month)
    const rangeEnd = mEnd

    const [classSlots, allWeeklySlots, existingSessions] = await Promise.all([
      this.prisma.classSchedule.findMany({
        where: { classId, dayOfWeek: { gte: 1, lte: 7 } },
        include: { classGroup: true, course: true },
        orderBy: { startTime: "asc" },
      }),
      this.prisma.classSchedule.findMany({
        where: { dayOfWeek: { gte: 1, lte: 7 } },
        include: { classGroup: true, course: true },
      }),
      this.prisma.scheduleSession.findMany({
        where: { date: { gte: mStart, lte: rangeEnd } },
        include: { studentSessionAttendances: true },
      }),
    ])

    // Preload active students for any class involved
    const involvedClassIds = new Set<string>([classId])
    for (const s of allWeeklySlots) involvedClassIds.add(s.classId)
    const studentsByClass = new Map<string, Awaited<ReturnType<AcademicsCohortsService["getCohortStudents"]>>>()
    await Promise.all(
      [...involvedClassIds].map(async (cid) => {
        studentsByClass.set(cid, await this.cohorts.getCohortStudents(cid, mStart))
      }),
    )

    const sessionMap = new Map<string, (typeof existingSessions)[number]>()
    for (const sess of existingSessions) {
      sessionMap.set(`${sess.scheduleId}|${sess.date}`, sess)
    }

    const days: Array<{
      date: string
      weekday: string
      sessions: Array<{
        scheduleId: string
        courseId: string | null
        date: string
        startTime: string
        endTime: string
        subject: string
        majorsKey: string
        combined: boolean
        entered: boolean
        cancelled: boolean
        roster: Array<{ studentId: number; name: string; className: string; status: "PRESENT" | "LEAVE" | "ABSENT" }>
      }>
    }> = []
    let totalSessions = 0

    if (mStart <= rangeEnd) {
      for (const { date: dateStr, isoDay } of eachDateBetween(mStart, rangeEnd)) {
        const daySlots = classSlots.filter((s) => s.dayOfWeek === isoDay && isScheduleEffectiveOnDate(s, dateStr))
        if (daySlots.length === 0) continue

        const sessionsForDay: (typeof days)[number]["sessions"] = []
        for (const slot of daySlots) {
          const peers = slot.teacherId
            ? allWeeklySlots.filter(
                (other) =>
                  other.dayOfWeek === isoDay &&
                  isScheduleEffectiveOnDate(other, dateStr) &&
                  other.teacherId === slot.teacherId &&
                  other.startTime === slot.startTime &&
                  other.endTime === slot.endTime &&
                  ((slot.courseId && other.courseId === slot.courseId) ||
                    ((slot.subject ?? "").toLowerCase() === (other.subject ?? "").toLowerCase())),
              )
            : [slot]
          const peerClassIds = [...new Set(peers.map((p) => p.classId))]
          const majorsKey = [...new Set(peers.map((p) => p.classGroup.title))].sort().join(", ")

          let entered = false
          let cancelled = false
          const statusByStudent = new Map<number, string>()
          for (const p of peers) {
            const sess = sessionMap.get(`${p.id}|${dateStr}`)
            if (sess) {
              if (sess.studentSessionAttendances.length > 0) entered = true
              if (sess.status === "CANCELLED") cancelled = true
              for (const a of sess.studentSessionAttendances) {
                statusByStudent.set(a.studentId, a.status)
              }
            }
          }
          if (entered) cancelled = false

          const resolvedCourse = await this.cohorts.resolveScheduleCourse(slot)
          const seenSt = new Set<number>()
          const roster: Array<{ studentId: number; name: string; className: string; status: "PRESENT" | "LEAVE" | "ABSENT" }> = []
          for (const cid of peerClassIds) {
            for (const st of studentsByClass.get(cid) ?? []) {
              if (seenSt.has(st.id)) continue
              if (resolvedCourse && !studentTakesCourse(st, resolvedCourse.id)) continue
              seenSt.add(st.id)
              const rawStatus = (statusByStudent.get(st.id) || "").toUpperCase()
              const status: "PRESENT" | "LEAVE" | "ABSENT" =
                rawStatus === "ABSENT" ? "ABSENT" : rawStatus === "LEAVE" ? "LEAVE" : "PRESENT"
              roster.push({
                studentId: st.id,
                name: st.name,
                className: st.className ?? "",
                status,
              })
            }
          }
          roster.sort((a, b) => a.name.localeCompare(b.name))

          sessionsForDay.push({
            scheduleId: slot.id,
            courseId: slot.courseId,
            date: dateStr,
            startTime: slot.startTime,
            endTime: slot.endTime,
            subject: slot.course?.title ?? slot.subject ?? "General",
            majorsKey,
            combined: peerClassIds.length > 1,
            entered,
            cancelled,
            roster,
          })
        }

        if (sessionsForDay.length > 0) {
          const jsDay = new Date(`${dateStr}T00:00:00Z`).getUTCDay()
          const weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
          days.push({ date: dateStr, weekday: weekdayNames[jsDay], sessions: sessionsForDay })
          totalSessions += sessionsForDay.length
        }
      }
    }

    return { days, totalSessions, classId, month }
  }

  async workflowMonthSave(body: {
    classId: string
    month: string
    sessions: Array<{
      scheduleId: string
      date: string
      action: "save" | "cancel"
      entries: Array<{ studentId: number; status: "PRESENT" | "LEAVE" | "ABSENT" }>
    }>
  }) {
    let saved = 0
    let cancelled = 0
    let absences = 0
    for (const s of body.sessions || []) {
      if (s.action === "cancel") {
        await this.workflowCancel({ classId: body.classId, date: s.date, scheduleId: s.scheduleId })
        cancelled++
      } else {
        await this.workflowSubmit({
          classId: body.classId,
          date: s.date,
          scheduleId: s.scheduleId,
          entries: s.entries,
        })
        saved++
        for (const e of s.entries || []) {
          if (e.status === "ABSENT") absences++
        }
      }
    }
    return { success: true, saved, cancelled, absences }
  }

  async workflowStudentReport(studentId: number, month: string) {
    const rows = await this.prisma.studentSessionAttendance.findMany({
      where: {
        studentId,
        ...(month && month !== "ALL"
          ? { session: { date: { gte: `${month}-01`, lte: lastDayOfMonth(month) } } }
          : {}),
      },
      include: {
        session: {
          include: {
            schedule: { include: { course: true } },
          },
        },
      },
      orderBy: { session: { date: "desc" } },
    })

    const total = rows.length
    const present = rows.filter((r) => r.status === "PRESENT" || r.status === "LATE").length
    const absent = total - present

    const bySubject = new Map<string, { subject: string; total: number; present: number; absentDates: string[] }>()
    for (const r of rows) {
      const subj = r.session.subject ?? r.session.schedule.course?.title ?? r.session.schedule.subject ?? "General"
      const entry = bySubject.get(subj) ?? { subject: subj, total: 0, present: 0, absentDates: [] }
      entry.total++
      if (r.status === "PRESENT" || r.status === "LATE") entry.present++
      else entry.absentDates.push(r.session.date)
      bySubject.set(subj, entry)
    }

    const subjects = [...bySubject.values()]
      .map((b) => ({
        subject: b.subject,
        total: b.total,
        present: b.present,
        absent: b.total - b.present,
        presentPct: b.total > 0 ? b.present / b.total : 0,
        absentDates: b.absentDates,
      }))
      .sort((a, b) => a.presentPct - b.presentPct)

    return {
      total,
      present,
      absent,
      presentPct: total > 0 ? present / total : 0,
      subjects,
    }
  }

  async workflowLive(classId: string, month: string) {
    const students = await this.cohorts.getCohortStudents(
      classId,
      month && month !== "ALL" ? `${month}-01` : undefined,
    )
    const studentIds = students.map((s) => s.id)
    const records =
      studentIds.length > 0
        ? await this.prisma.studentSessionAttendance.findMany({
            where: {
              studentId: { in: studentIds },
              ...(month && month !== "ALL"
                ? { session: { date: { gte: `${month}-01`, lte: lastDayOfMonth(month) } } }
                : {}),
            },
            select: { studentId: true, status: true },
          })
        : []

    const stats = new Map<
      number,
      { total: number; present: number; leave: number; absent: number }
    >()
    for (const r of records) {
      const st = stats.get(r.studentId) ?? { total: 0, present: 0, leave: 0, absent: 0 }
      st.total++
      const code = (r.status || "").toUpperCase()
      if (code === "PRESENT") {
        st.present++
      } else if (code === "LEAVE" || code === "LATE" || code === "EXCUSED") {
        st.leave++
      } else {
        st.absent++
      }
      stats.set(r.studentId, st)
    }

    const rows = students
      .map((s) => {
        const st = stats.get(s.id) ?? { total: 0, present: 0, leave: 0, absent: 0 }
        return {
          studentId: s.id,
          name: s.name,
          total: st.total,
          present: st.present,
          leave: st.leave,
          absent: st.absent,
          presentPct: st.total > 0 ? st.present / st.total : null,
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name))

    const withData = rows.filter((r) => r.total > 0)
    const avgPresentPct =
      withData.length > 0 ? withData.reduce((sum, r) => sum + (r.presentPct ?? 0), 0) / withData.length : null

    return { rows, totalStudents: rows.length, avgPresentPct }
  }
}
