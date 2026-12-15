import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)

const {
  parseOptionalPagination,
  buildPaginatedResponse,
} = require("../dist/common/pagination.js")
const {
  CommunicationsService,
} = require("../dist/modules/communications/communications.service.js")
const {
  CommunicationsController,
} = require("../dist/modules/communications/communications.controller.js")
const { SchedulesService } = require("../dist/schedules/schedules.service.js")
const { SchedulesSessionsService } = require("../dist/schedules/schedules-sessions.service.js")
const { SchedulesVersioningService } = require("../dist/schedules/schedules-versioning.service.js")
const { AttendanceService } = require("../dist/modules/attendance/attendance.service.js")
const { AuthService } = require("../dist/modules/auth/auth.service.js")
const { TeachersService } = require("../dist/teachers/teachers.service.js")
const { ParentsService } = require("../dist/parents/parents.service.js")
const { getSchoolTimeParts, schoolDate, schoolMonth, toLocalDateString } = require("../dist/common/utils/date.util.js")
const { buildReportPdfBuffer } = require("../dist/reports/simple-pdf.util.js")
const {
  ReportsService,
  canViewFinanceInReports,
  canViewStaffAccountCounts,
} = require("../dist/reports/reports.service.js")
const { HealthController } = require("../dist/health.controller.js")
const { resolveRequestId } = require("../dist/common/middleware/request-id.middleware.js")
const { RolesGuard } = require("../dist/common/guards/roles.guard.js")
const { Reflector } = require("@nestjs/core")
const { BadRequestException, ForbiddenException, UnauthorizedException } = require("@nestjs/common")
const bcrypt = require("bcryptjs")

test("parseOptionalPagination returns null when no page/limit params given", () => {
  assert.equal(parseOptionalPagination({}), null)
  assert.equal(parseOptionalPagination({ q: "bhone" }), null)
})

test("parseOptionalPagination clamps page/limit and buildPaginatedResponse computes totalPages", () => {
  const p = parseOptionalPagination({ page: "2", limit: "500", q: "  htl " })
  assert.deepEqual(p, { page: 2, limit: 100, skip: 100, take: 100, q: "htl" })
  const res = buildPaginatedResponse(["a", "b"], 205, p)
  assert.equal(res.totalPages, 3)
  assert.equal(res.total, 205)
})

test("CommunicationsService.createStudentNotice notifies BOTH student and linked parent transactionally", async () => {
  const createdNotifications = []
  const fakeTx = {
    studentNotice: {
      create: async ({ data }) => ({ id: "notice-1", ...data }),
    },
    notification: {
      create: async ({ data }) => {
        createdNotifications.push(data)
        return { id: `notif-${createdNotifications.length}`, ...data }
      },
    },
  }
  const prisma = {
    student: {
      findFirst: async () => ({
        id: 42,
        uniqueCode: "HTL-042",
        name: "Aung Aung",
        campusId: "cmp-sp",
        parentId: "par-1",
      }),
    },
    $transaction: async (fn) => fn(fakeTx),
  }

  const svc = new CommunicationsService(prisma)
  const result = await svc.createStudentNotice(
    {
      studentId: 42,
      title: "Attendance Warning",
      message: "Absent 3 times this week.",
    },
    { actorId: 5, email: "student-service@hinthar.edu.mm", role: "STUDENT_SERVICE_ADMIN", isSuperAdmin: false, campusId: "cmp-sp" },
  )

  assert.equal(result.notifiedStudent, true)
  assert.equal(result.notifiedParent, true)
  assert.equal(createdNotifications.length, 2)
  assert.equal(createdNotifications[0].studentId, 42)
  assert.equal(createdNotifications[0].parentId, undefined)
  assert.equal(createdNotifications[1].parentId, "par-1")
})

test("CommunicationsService.createStudentNotice works when student has no linked parent", async () => {
  const createdNotifications = []
  const fakeTx = {
    studentNotice: {
      create: async ({ data }) => ({ id: "notice-2", ...data }),
    },
    notification: {
      create: async ({ data }) => {
        createdNotifications.push(data)
        return { id: "notif-1", ...data }
      },
    },
  }
  const prisma = {
    student: {
      findFirst: async () => ({
        id: 43,
        uniqueCode: "HTL-043",
        name: "Su Su",
        campusId: "cmp-sp",
        parentId: null,
      }),
    },
    $transaction: async (fn) => fn(fakeTx),
  }

  const svc = new CommunicationsService(prisma)
  const result = await svc.createStudentNotice({
    studentId: 43,
    title: "Reminder",
    message: "Bring exam form.",
  })

  assert.equal(result.notifiedStudent, true)
  assert.equal(result.notifiedParent, false)
  assert.equal(createdNotifications.length, 1)
})

test("CommunicationsService.createAnnouncement enforces LEVEL and CLASS target IDs", async () => {
  const svc = new CommunicationsService({})
  await assert.rejects(
    () =>
      svc.createAnnouncement({
        title: "Exam Notice",
        body: "Details",
        audienceType: "LEVEL",
      }),
    BadRequestException,
  )
  await assert.rejects(
    () =>
      svc.createAnnouncement({
        title: "Class Notice",
        body: "Details",
        audienceType: "CLASS",
      }),
    BadRequestException,
  )
})

test("CommunicationsService.deleteStudentNotice soft-deletes via deletedAt (zero data loss)", async () => {
  let updatedData = null
  const prisma = {
    studentNotice: {
      findFirst: async () => ({ id: "n-1", campusId: "cmp-sp" }),
      update: async ({ data }) => {
        updatedData = data
        return { id: "n-1", ...data }
      },
      delete: () => {
        throw new Error("Hard delete must never be called!")
      },
    },
  }

  const svc = new CommunicationsService(prisma)
  const res = await svc.deleteStudentNotice("n-1")
  assert.equal(res.deleted, true)
  assert.ok(updatedData?.deletedAt instanceof Date)
})

test("CommunicationsController strictly denies TEACHER role via RolesGuard", () => {
  const guard = new RolesGuard(new Reflector())
  const makeCtx = (role) => ({
    getHandler: () => CommunicationsController.prototype.createStudentNotice,
    getClass: () => CommunicationsController,
    switchToHttp: () => ({
      getRequest: () => ({ user: { role } }),
    }),
  })

  assert.equal(guard.canActivate(makeCtx("STUDENT_SERVICE_ADMIN")), true)
  assert.equal(guard.canActivate(makeCtx("SUPER_ADMIN")), true)
  assert.throws(() => guard.canActivate(makeCtx("TEACHER")), ForbiddenException)
})

test("SchedulesService.generateSessions rejects invalid date range and uses skipDuplicates", async () => {
  let createManyArgs = null
  const prisma = {
    classSchedule: {
      findMany: async () => [
        {
          id: "sched-1",
          dayOfWeek: 1, // Monday
          startTime: "10:30",
          endTime: "12:00",
          teacherId: "t-1",
          subject: "EFL",
          courseId: "c-1",
          room: "Shwe Padauk",
          status: "ACTIVE",
          effectiveFrom: null,
          effectiveTo: null,
        },
      ],
    },
    scheduleSession: {
      createMany: async (args) => {
        createManyArgs = args
        return { count: args.data.length }
      },
    },
  }

  const svc = new SchedulesService(
    prisma,
    new SchedulesSessionsService(prisma),
    new SchedulesVersioningService(prisma),
  )
  await assert.rejects(
    () => svc.generateSessions("2026-12-30", "2026-12-14"),
    BadRequestException,
  )

  const res = await svc.generateSessions("2026-12-14", "2026-12-28")
  assert.equal(createManyArgs.skipDuplicates, true)
  assert.equal(res.generated, 3) // 3 Mondays: Dec 14, 21, 28
  assert.equal(res.existing, 0)
})

test("AttendanceService.commitCheckIn blocks frozen student accounts", async () => {
  const prisma = {
    student: {
      findUnique: async () => ({
        id: 10,
        uniqueCode: "HTL-010",
        name: "Frozen Student",
        isFrozen: true,
        deletedAt: null,
        campusId: "cmp-sp",
        parentId: "par-1",
      }),
    },
  }
  const events = { emit: () => {} }
  const svc = new AttendanceService(prisma, events)
  await assert.rejects(
    () => svc.commitCheckIn({ studentId: 10, checkInType: "qr" }),
    ForbiddenException,
  )
})

test("AttendanceService.commitCheckIn writes GATE_ARRIVAL notification for linked parent", async () => {
  const createdNotifs = []
  const fakeTx = {
    checkIn: {
      create: async ({ data }) => ({ id: 99, ...data, student: { id: 11, name: "Active Student", uniqueCode: "HTL-011" } }),
    },
    pendingScan: {
      deleteMany: async () => ({ count: 1 }),
    },
    notification: {
      create: async ({ data }) => {
        createdNotifs.push(data)
        return { id: "notif-gate-1", ...data }
      },
    },
  }
  const prisma = {
    student: {
      findUnique: async () => ({
        id: 11,
        uniqueCode: "HTL-011",
        name: "Active Student",
        isFrozen: false,
        deletedAt: null,
        campusId: "cmp-sp",
        campus: { name: "Shwe Padauk" },
        parentId: "par-11",
      }),
    },
    checkIn: {
      findUnique: async () => null,
    },
    $transaction: async (fn) => fn(fakeTx),
  }
  const events = { emit: () => {} }
  const svc = new AttendanceService(prisma, events)
  await svc.commitCheckIn({ studentId: 11, checkInType: "qr", date: "2026-12-14" })

  assert.equal(createdNotifs.length, 1)
  assert.equal(createdNotifs[0].type, "GATE_ARRIVAL")
  assert.equal(createdNotifs[0].parentId, "par-11")
  assert.equal(createdNotifs[0].studentId, 11)
})

test("AuthService.login issues 15m accessToken + rotating refreshToken without OTP on valid email + password", async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "unit-test-secret-with-at-least-32-chars-1234"
  const hash = await bcrypt.hash("StrongPass123456", 4)
  let storedTokenHash = null
  const prisma = {
    staffUser: {
      findUnique: async () => ({
        id: 13,
        email: "founder@hinthar.edu.mm",
        name: "Founder",
        role: "SUPER_ADMIN",
        campusId: "cmp-sp",
        tokenVersion: 1,
        isActive: true,
        passwordHash: hash,
      }),
    },
    refreshToken: {
      create: async ({ data }) => {
        storedTokenHash = data.tokenHash
        return { id: "rt-1", ...data }
      },
    },
  }
  let mailerCalled = false
  const mailer = {
    sendLoginOtp: async () => {
      mailerCalled = true
    },
  }
  const svc = new AuthService(prisma, mailer)
  const res = await svc.login({ email: "founder@hinthar.edu.mm", password: "StrongPass123456" })

  assert.equal(res.ok, true)
  assert.equal(Boolean(res.accessToken), true)
  assert.equal(Boolean(res.refreshToken), true)
  assert.equal(res.expiresIn, 900)
  assert.equal(res.otpRequired, undefined)
  assert.equal(mailerCalled, false)
  // Stored hash must NEVER equal the raw refresh token
  assert.notEqual(storedTokenHash, res.refreshToken)
  assert.equal(typeof storedTokenHash, "string")
  assert.equal(storedTokenHash.length, 64)
})

test("AuthService.refreshSession rotates valid refresh token and issues new pair", async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "unit-test-secret-with-at-least-32-chars-1234"
  const crypto = require("node:crypto")
  const rawOld = "a".repeat(64)
  const hashOld = crypto.createHash("sha256").update(rawOld).digest("hex")
  let revokedId = null
  let createdHash = null
  const prisma = {
    refreshToken: {
      findUnique: async ({ where }) =>
        where.tokenHash === hashOld
          ? {
              id: "rt-old",
              staffUserId: 13,
              tokenHash: hashOld,
              expiresAt: new Date(Date.now() + 60_000),
              revokedAt: null,
              staffUser: {
                id: 13,
                email: "founder@hinthar.edu.mm",
                name: "Founder",
                role: "SUPER_ADMIN",
                campusId: "cmp-sp",
                tokenVersion: 2,
                isActive: true,
              },
            }
          : null,
      update: async ({ where }) => {
        revokedId = where.id
        return { id: where.id }
      },
      create: async ({ data }) => {
        createdHash = data.tokenHash
        return { id: "rt-new", ...data }
      },
    },
    $transaction: async (ops) => Promise.all(ops),
  }

  const svc = new AuthService(prisma, { sendLoginOtp: async () => {} })
  const res = await svc.refreshSession(rawOld)
  assert.equal(res.ok, true)
  assert.equal(res.expiresIn, 900)
  assert.equal(revokedId, "rt-old")
  assert.notEqual(res.refreshToken, rawOld)
  assert.equal(typeof createdHash, "string")
  assert.notEqual(createdHash, hashOld)
})

test("AuthService.refreshSession detects reused revoked token and revokes all user sessions", async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "unit-test-secret-with-at-least-32-chars-1234"
  let revokedAllFor = null
  const prisma = {
    refreshToken: {
      findUnique: async () => ({
        id: "rt-reused",
        staffUserId: 13,
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: new Date(Date.now() - 10_000),
        staffUser: { id: 13, isActive: true },
      }),
      updateMany: async ({ where }) => {
        revokedAllFor = where.staffUserId
        return { count: 2 }
      },
    },
  }
  const svc = new AuthService(prisma, { sendLoginOtp: async () => {} })
  await assert.rejects(() => svc.refreshSession("b".repeat(64)), UnauthorizedException)
  assert.equal(revokedAllFor, 13)
})

test("AuthService.logout revokes the matching hashed refresh token", async () => {
  let capturedWhere = null
  const prisma = {
    refreshToken: {
      updateMany: async ({ where }) => {
        capturedWhere = where
        return { count: 1 }
      },
    },
  }
  const svc = new AuthService(prisma, { sendLoginOtp: async () => {} })
  const res = await svc.logout("c".repeat(64))
  assert.equal(res.ok, true)
  assert.equal(capturedWhere.revokedAt, null)
  assert.equal(typeof capturedWhere.tokenHash, "string")
  assert.equal(capturedWhere.tokenHash.length, 64)
})

test("TeachersService.findAll scopes non-admin staff to their own campus even if another campusId is requested", async () => {
  let capturedWhere = null
  const prisma = {
    teacher: {
      findMany: async (args) => {
        capturedWhere = args.where
        return []
      },
    },
  }
  const svc = new TeachersService(prisma)
  await svc.findAll(
    { actorId: 3, email: "acad@hinthar.edu.mm", role: "ACADEMIC_ADMIN", isSuperAdmin: false, campusId: "cmp-sp" },
    "cmp-other",
  )
  assert.equal(capturedWhere.deletedAt, null)
  assert.equal(capturedWhere.campusId, "cmp-sp")
})

test("TeachersService.update and remove block cross-campus mutations", async () => {
  const prisma = {
    teacher: {
      findUnique: async () => ({ id: "tch-1", teacherCode: "TCH-01", fullName: "Daw Su", campusId: "cmp-ywama", deletedAt: null, status: "ACTIVE" }),
      update: async () => { throw new Error("should not reach update") },
    },
  }
  const svc = new TeachersService(prisma)
  const scope = { actorId: 3, email: "acad@hinthar.edu.mm", role: "ACADEMIC_ADMIN", isSuperAdmin: false, campusId: "cmp-sp" }
  await assert.rejects(() => svc.update("tch-1", { fullName: "Hack" }, scope), ForbiddenException)
  await assert.rejects(() => svc.remove("tch-1", scope), ForbiddenException)
})

test("ParentsService.create blocks linking students from another campus", async () => {
  const prisma = {
    parent: {
      findUnique: async () => null,
      create: async () => { throw new Error("should not create parent") },
    },
    student: {
      count: async () => 1, // only 1 of 2 requested students belongs to caller's campus
    },
  }
  const svc = new ParentsService(prisma)
  const scope = { actorId: 4, email: "ss@hinthar.edu.mm", role: "STUDENT_SERVICE_ADMIN", isSuperAdmin: false, campusId: "cmp-sp" }
  await assert.rejects(
    () => svc.create({ name: "U Ba", studentIds: [10, 99] }, scope),
    ForbiddenException,
  )
})

test("ParentsService.remove blocks deleting a parent linked to students in another campus", async () => {
  const prisma = {
    parent: {
      findUnique: async () => ({
        id: "par-1",
        deletedAt: null,
        students: [{ campusId: "cmp-sp" }, { campusId: "cmp-ywama" }],
      }),
      update: async () => { throw new Error("should not delete parent") },
    },
  }
  const svc = new ParentsService(prisma)
  const scope = { actorId: 4, email: "ss@hinthar.edu.mm", role: "STUDENT_SERVICE_ADMIN", isSuperAdmin: false, campusId: "cmp-sp" }
  await assert.rejects(() => svc.remove("par-1", scope), ForbiddenException)
})

test("AuthService.changePassword increments tokenVersion to revoke existing sessions", async () => {
  const hash = await bcrypt.hash("OldPassword123", 4)
  let capturedData = null
  const prisma = {
    staffUser: {
      findUnique: async () => ({ id: 5, passwordHash: hash }),
      update: async ({ data }) => {
        capturedData = data
        return { id: 5 }
      },
    },
  }
  const svc = new AuthService(prisma, { sendLoginOtp: async () => {} })
  const res = await svc.changePassword(5, {
    currentPassword: "OldPassword123",
    newPassword: "NewStrongPassword456",
  })
  assert.equal(res.ok, true)
  assert.deepEqual(capturedData.tokenVersion, { increment: 1 })
})

test("date.util formats dates and hours explicitly in Asia/Yangon (+06:30)", () => {
  // 17:29 UTC == 23:59 Yangon (still Dec 14)
  const beforeMidnight = new Date("2026-12-14T17:29:00.000Z")
  assert.equal(schoolDate(beforeMidnight), "2026-12-14")
  assert.equal(schoolMonth(beforeMidnight), "2026-12")
  assert.equal(getSchoolTimeParts(beforeMidnight).hour, 23)
  assert.equal(getSchoolTimeParts(beforeMidnight).minute, 59)

  // 17:30 UTC == 00:00 Yangon (rolled over to Dec 15)
  const atMidnight = new Date("2026-12-14T17:30:00.000Z")
  assert.equal(schoolDate(atMidnight), "2026-12-15")
  assert.equal(toLocalDateString(atMidnight), "2026-12-15")
  assert.equal(getSchoolTimeParts(atMidnight).hour, 0)
  assert.equal(getSchoolTimeParts(atMidnight).minute, 0)

  // 20:00 UTC == 02:30 Yangon (still Dec 15, even though UTC is Dec 14)
  const lateUtc = new Date("2026-12-14T20:00:00.000Z")
  assert.equal(schoolDate(lateUtc), "2026-12-15")
  const parts = getSchoolTimeParts(lateUtc)
  assert.equal(parts.date, "2026-12-15")
  assert.equal(parts.hour, 2)
  assert.equal(parts.minute, 30)

  // Month boundary: 2026-11-30T18:00:00Z == 2026-12-01 00:30 Yangon
  assert.equal(schoolMonth(new Date("2026-11-30T18:00:00.000Z")), "2026-12")
})

test("buildReportPdfBuffer generates valid multi-page PDF 1.4 with escaped characters", () => {
  const manyRows = Array.from({ length: 65 }, (_, i) => [
    String(i + 1),
    `ST-${String(i + 1).padStart(4, "0")}`,
    `Student (${i + 1}) \\ Test`,
    "ACTIVE",
  ])
  const buf = buildReportPdfBuffer({
    title: "Hinthar Test Report (A&B)",
    subtitle: "2026-2027 | K2B",
    badge: "YEAR CLOSED",
    metaPairs: [
      { label: "Campus", value: "Shwe Padauk" },
      { label: "Total", value: "65" },
    ],
    sections: [
      {
        title: "Roster",
        headers: ["#", "Code", "Name", "Status"],
        rows: manyRows,
      },
    ],
    footerNote: "Snapshot generated for testing.",
  })
  assert.ok(Buffer.isBuffer(buf))
  const text = buf.toString("utf8")
  assert.ok(text.startsWith("%PDF-1.4\n"))
  assert.ok(text.trimEnd().endsWith("%%EOF"))
  assert.ok(text.includes("/Count 2"))
  assert.ok(text.includes("Page 1 of 2"))
  assert.ok(text.includes("Page 2 of 2"))
  assert.ok(text.includes("Student \\(1\\) \\\\ Test"))
})

test("reports role helpers strictly separate finance and staff account counts", () => {
  assert.equal(canViewFinanceInReports("SUPER_ADMIN"), true)
  assert.equal(canViewFinanceInReports("ADMIN"), true)
  assert.equal(canViewFinanceInReports("FINANCE_ADMIN"), true)
  assert.equal(canViewFinanceInReports("ACADEMIC_ADMIN"), false)
  assert.equal(canViewFinanceInReports("STUDENT_SERVICE_ADMIN"), false)

  assert.equal(canViewStaffAccountCounts("SUPER_ADMIN"), true)
  assert.equal(canViewStaffAccountCounts("ADMIN"), false)
  assert.equal(canViewStaffAccountCounts("FINANCE_ADMIN"), false)
  assert.equal(canViewStaffAccountCounts("ACADEMIC_ADMIN"), false)
  assert.equal(canViewStaffAccountCounts("STUDENT_SERVICE_ADMIN"), false)
})

test("ReportsService.getDashboardSummary scopes finance and staffAccounts by role", async () => {
  const prisma = {
    academicYear: {
      findMany: async () => [
        { id: "yr-1", label: "2026-2027", startDate: "2026-06-01", endDate: "2027-03-31", isCurrent: true, isClosed: false },
      ],
    },
    student: { count: async () => 100 },
    studentEnrollment: {
      count: async () => 90,
      findMany: async () => [],
    },
    classGroup: { count: async () => 10 },
    course: { count: async () => 20 },
    teacher: { count: async () => 15 },
    exam: { count: async () => 4 },
    examMark: { count: async () => 300 },
    studentSessionAttendance: {
      groupBy: async () => [
        { status: "PRESENT", _count: { _all: 9 } },
        { status: "ABSENT", _count: { _all: 1 } },
      ],
    },
    studentInvoice: {
      aggregate: async () => ({
        _count: { _all: 50 },
        _sum: { totalMmk: 5_000_000, paidMmk: 3_500_000 },
      }),
    },
    staffUser: {
      groupBy: async () => [
        { role: "SUPER_ADMIN", _count: { _all: 1 } },
        { role: "ACADEMIC_ADMIN", _count: { _all: 2 } },
      ],
    },
  }

  const svc = new ReportsService(prisma)
  const academic = await svc.getDashboardSummary({}, "ACADEMIC_ADMIN")
  assert.equal(academic.kpis.attendanceRatePct, 90)
  assert.equal(academic.finance, null)
  assert.equal(academic.staffAccounts, null)

  const finance = await svc.getDashboardSummary({}, "FINANCE_ADMIN")
  assert.deepEqual(finance.finance, {
    invoiceCount: 50,
    totalInvoicedMmk: 5_000_000,
    totalCollectedMmk: 3_500_000,
    totalOutstandingMmk: 1_500_000,
  })
  assert.equal(finance.staffAccounts, null)

  const superAdmin = await svc.getDashboardSummary({}, "SUPER_ADMIN")
  assert.equal(superAdmin.finance?.totalCollectedMmk, 3_500_000)
  assert.deepEqual(superAdmin.staffAccounts, {
    totalActive: 3,
    byRole: { SUPER_ADMIN: 1, ACADEMIC_ADMIN: 2 },
  })
})

test("HealthController separates live vs ready and reports 503 when DB is down", async () => {
  let dbCalls = 0
  const okCtrl = new HealthController({
    $queryRaw: async () => {
      dbCalls++
      return [{ "?column?": 1 }]
    },
  })
  const live = okCtrl.live()
  assert.equal(live.status, "ok")
  assert.equal(dbCalls, 0)

  const ready = await okCtrl.ready()
  assert.equal(ready.status, "ok")
  assert.equal(ready.database, "up")
  assert.equal(typeof ready.dbLatencyMs, "number")
  assert.equal(dbCalls, 1)

  const failCtrl = new HealthController({
    $queryRaw: async () => {
      throw new Error("connection refused")
    },
  })
  await assert.rejects(() => failCtrl.ready(), (err) => {
    assert.equal(err.getStatus(), 503)
    return true
  })
})

test("resolveRequestId preserves valid incoming IDs and regenerates unsafe values", () => {
  assert.equal(resolveRequestId("req-abc_123.45"), "req-abc_123.45")
  const generated = resolveRequestId("bad header\r\ninjection")
  assert.match(generated, /^[0-9a-f-]{36}$/)
  const fromMissing = resolveRequestId(undefined)
  assert.match(fromMissing, /^[0-9a-f-]{36}$/)
})
