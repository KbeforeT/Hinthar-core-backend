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
const {
  assertAcademicYearOpen,
  assertSessionAcademicYearOpen,
} = require("../dist/common/utils/academic-year-lock.util.js")
const { buildCsvBuffer } = require("../dist/reports/csv.util.js")
const {
  ReportsDetailService,
  computePayrollCutoffWindow,
} = require("../dist/reports/reports-detail.service.js")
const { computeSnapshotHash } = require("../dist/reports/reports-snapshot.service.js")
const { setStudentFrozen } = require("../dist/common/utils/student-freeze.util.js")
const { setStudentInactive } = require("../dist/common/utils/student-inactive.util.js")
const {
  calculateTeachingHours,
} = require("../dist/teaching-hours/teaching-hours.calculator.js")
const {
  buildTeachingHoursReport,
} = require("../dist/teaching-hours/teaching-hours-report.js")
const {
  buildTeachingHoursPdf,
  buildTeachingHoursExcel,
} = require("../dist/teaching-hours/teaching-hours-export.js")
const { buildPayrollHours } = require("../dist/academics/academics-payroll-hours.js")
const {
  resolveMonthWindow,
  computePayrollCutoffWindow: computeCutoffWindow,
} = require("../dist/common/utils/payroll-window.util.js")
const { AcademicsController } = require("../dist/academics/academics.controller.js")
const { AcademicsYearsService } = require("../dist/academics/academics-years.service.js")
const {
  AcademicsSheetsService,
  inspectAcademicYearDateWarnings,
} = require("../dist/academics/academics-sheets.service.js")
const { AcademicsSheetExportService } = require("../dist/academics/academics-sheet-export.service.js")
const {
  AcademicsSheetImportService,
  splitSubjectsCell,
} = require("../dist/academics/academics-sheet-import.service.js")
const { StudentManagementController } = require("../dist/student-management/student-management.controller.js")
const { FinanceService, yangonMonthUtcRange } = require("../dist/finance/finance.service.js")
const ExcelJS = require("exceljs")
const {
  PeriodRecordsService,
  monthDateBounds,
  previousMonthKey,
  stripRestrictedFields,
} = require("../dist/records/period-records.service.js")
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

test("academic-year-lock blocks closed years and allows open years", async () => {
  const closedPrisma = {
    academicYear: { findUnique: async () => ({ id: "yr-1", label: "2025-2026", isClosed: true }) },
    scheduleSession: {
      findUnique: async () => ({
        schedule: { classGroup: { academicYear: { label: "2025-2026", isClosed: true } } },
      }),
    },
  }
  await assert.rejects(() => assertAcademicYearOpen(closedPrisma, "yr-1"), BadRequestException)
  await assert.rejects(() => assertSessionAcademicYearOpen(closedPrisma, "s-1"), BadRequestException)

  const openPrisma = {
    academicYear: { findUnique: async () => ({ id: "yr-2", label: "2026-2027", isClosed: false }) },
    scheduleSession: {
      findUnique: async () => ({
        schedule: { classGroup: { academicYear: { label: "2026-2027", isClosed: false } } },
      }),
    },
  }
  await assertAcademicYearOpen(openPrisma, "yr-2")
  await assertSessionAcademicYearOpen(openPrisma, "s-2")
})

test("ReportsService.getAcademicYearArchive deduplicates combined teacher sessions and scopes finance", async () => {
  const prisma = {
    academicYear: {
      findUnique: async () => ({
        id: "yr-1",
        label: "2025-2026",
        startDate: "2025-06-01",
        endDate: "2026-03-31",
        isCurrent: false,
        isClosed: true,
        closedAt: new Date("2026-04-01T00:00:00Z"),
        terms: [],
      }),
    },
    classGroup: {
      findMany: async () => [
        { id: "c1", classCode: "K2B", title: "K2B", level: { title: "IGCSE" }, _count: { studentEnrollments: 10, schedules: 5 } },
        { id: "c2", classCode: "K4", title: "K4", level: { title: "IGCSE" }, _count: { studentEnrollments: 8, schedules: 5 } },
      ],
    },
    studentEnrollment: { findMany: async () => [] },
    teacherSessionAttendance: {
      findMany: async () => [
        // Combined class: same teacher, date, startTime, endTime across 2 classes -> MUST count as 1 session
        {
          teacherId: "t1",
          status: "PRESENT",
          minutesTaught: 90,
          teacher: { id: "t1", teacherCode: "T-01", fullName: "Daw Aye" },
          session: { date: "2025-07-01", startTime: "09:00", endTime: "10:30" },
        },
        {
          teacherId: "t1",
          status: "PRESENT",
          minutesTaught: 90,
          teacher: { id: "t1", teacherCode: "T-01", fullName: "Daw Aye" },
          session: { date: "2025-07-01", startTime: "09:00", endTime: "10:30" },
        },
      ],
    },
    studentSessionAttendance: {
      groupBy: async () => [{ status: "PRESENT", _count: { _all: 18 } }],
    },
    exam: { findMany: async () => [] },
    studentInvoice: {
      aggregate: async () => ({ _count: { _all: 2 }, _sum: { totalMmk: 1_000_000, paidMmk: 800_000 } }),
    },
  }

  const svc = new ReportsService(prisma)
  const academic = await svc.getAcademicYearArchive("yr-1", "ACADEMIC_ADMIN", "ac@hinthar.edu.mm")
  assert.equal(academic.teachers.length, 1)
  assert.equal(academic.teachers[0].sessionsCount, 1)
  assert.equal(academic.teachers[0].hoursTaught, 1.5)
  assert.equal(academic.finance, null)

  const fin = await svc.getAcademicYearArchive("yr-1", "FINANCE_ADMIN", "fin@hinthar.edu.mm")
  assert.equal(fin.finance?.totalOutstandingMmk, 200_000)
})

test("buildCsvBuffer includes UTF-8 BOM and neutralizes Excel formula injection", () => {
  const buf = buildCsvBuffer(["Name", "Formula"], [["မြန်မာ", "=SUM(A1:A2)"], ["Safe, \"Quoted\"", "+123"]])
  const text = buf.toString("utf8")
  assert.ok(text.startsWith("\uFEFF"))
  assert.ok(text.includes("မြန်မာ,'=SUM(A1:A2)"))
  assert.ok(text.includes('"Safe, ""Quoted""",\'+123'))
})

test("computePayrollCutoffWindow uses 26th prev month to 25th current month", () => {
  assert.deepEqual(computePayrollCutoffWindow("2026-12"), {
    month: "2026-12",
    from: "2026-11-26",
    to: "2026-12-25",
  })
  assert.deepEqual(computePayrollCutoffWindow("2027-01"), {
    month: "2027-01",
    from: "2026-12-26",
    to: "2027-01-25",
  })
})

test("ReportsDetailService.getWeeklyAbsenceAlert flags students with 3+ unexcused absent days", async () => {
  const prisma = {
    studentSessionAttendance: {
      findMany: async () => [
        // Student 1: 3 distinct absent days -> MUST flag
        { studentId: 1, student: { uniqueCode: "S-1", name: "Aung", parent: { name: "U Ba", phone: "091" } }, session: { date: "2026-12-10", schedule: { classGroup: { classCode: "K2B", title: "K2B" } } } },
        { studentId: 1, student: { uniqueCode: "S-1", name: "Aung", parent: { name: "U Ba", phone: "091" } }, session: { date: "2026-12-11", schedule: { classGroup: { classCode: "K2B", title: "K2B" } } } },
        { studentId: 1, student: { uniqueCode: "S-1", name: "Aung", parent: { name: "U Ba", phone: "091" } }, session: { date: "2026-12-12", schedule: { classGroup: { classCode: "K2B", title: "K2B" } } } },
        // Student 2: 2 absent sessions on 1 day -> MUST NOT flag
        { studentId: 2, student: { uniqueCode: "S-2", name: "Su", parent: null }, session: { date: "2026-12-12", schedule: { classGroup: { classCode: "K2B", title: "K2B" } } } },
        { studentId: 2, student: { uniqueCode: "S-2", name: "Su", parent: null }, session: { date: "2026-12-12", schedule: { classGroup: { classCode: "K2B", title: "K2B" } } } },
      ],
    },
  }
  const detail = new ReportsDetailService(prisma)
  const res = await detail.getWeeklyAbsenceAlert(7, 3)
  assert.equal(res.count, 1)
  assert.equal(res.alerts[0].studentId, 1)
  assert.equal(res.alerts[0].absentDayCount, 3)
})

test("computeSnapshotHash produces deterministic canonical SHA-256 hex digest regardless of key order", () => {
  const h1 = computeSnapshotHash({ year: "2025-2026", count: 10, meta: { a: 1, b: 2 } })
  const h2 = computeSnapshotHash({ meta: { b: 2, a: 1 }, count: 10, year: "2025-2026" })
  const h3 = computeSnapshotHash({ year: "2025-2026", count: 11, meta: { a: 1, b: 2 } })
  assert.equal(h1.length, 64)
  assert.equal(h1, h2)
  assert.notEqual(h1, h3)
})

test("yangonMonthUtcRange slices months at Asia/Yangon (+06:30) midnight", () => {
  const dec = yangonMonthUtcRange("2026-12")
  // 2026-12-01 00:00 Yangon == 2026-11-30 17:30 UTC
  assert.equal(dec.start.toISOString(), "2026-11-30T17:30:00.000Z")
  // 2027-01-01 00:00 Yangon == 2026-12-31 17:30 UTC
  assert.equal(dec.end.toISOString(), "2026-12-31T17:30:00.000Z")
})

test("ReportsService.getAcademicYearArchive counts frozen students from enrollment.status (not live student.isFrozen)", async () => {
  const prisma = {
    academicYear: {
      findUnique: async () => ({
        id: "yr-closed",
        label: "2025-2026",
        startDate: "2025-06-01",
        endDate: "2026-03-31",
        isCurrent: false,
        isClosed: true,
        closedAt: new Date("2026-04-01T00:00:00Z"),
        terms: [],
      }),
    },
    classGroup: { findMany: async () => [] },
    studentEnrollment: {
      findMany: async () => [
        // Completed 2025-2026 ACTIVE, even though frozen later in 2026-2027
        { status: "ACTIVE", className: "K2B", classGroup: null, student: { id: 1, uniqueCode: "S1", name: "Aye", isFrozen: true } },
        // Actually FROZEN during 2025-2026
        { status: "FROZEN", className: "K2B", classGroup: null, student: { id: 2, uniqueCode: "S2", name: "Bo", isFrozen: true } },
      ],
    },
    teacherSessionAttendance: { findMany: async () => [] },
    studentSessionAttendance: { groupBy: async () => [] },
    exam: { findMany: async () => [] },
  }
  const svc = new ReportsService(prisma)
  const res = await svc.getAcademicYearArchive("yr-closed", "ACADEMIC_ADMIN", "ac@hinthar.edu.mm")
  assert.equal(res.summary.activeStudentCount, 1)
  assert.equal(res.summary.frozenStudentCount, 1)
  assert.equal(res.students[0].status, "ACTIVE")
  assert.equal(res.students[1].status, "FROZEN")
})

test("period-records helpers compute previous month, bounds, and strip finance/payroll by role", () => {
  assert.equal(previousMonthKey("2027-01"), "2026-12")
  assert.equal(previousMonthKey("2026-06"), "2026-05")
  assert.deepEqual(monthDateBounds("2026-02"), { from: "2026-02-01", to: "2026-02-28" })
  assert.deepEqual(monthDateBounds("2024-02"), { from: "2024-02-01", to: "2024-02-29" })

  const schoolPayload = { students: { total: 10 }, finance: { invoicedMmk: 100 }, payroll: { totalEstPayMmk: 50 } }
  const restricted = stripRestrictedFields("SCHOOL", schoolPayload, "STUDENT_SERVICE_ADMIN")
  assert.equal("finance" in restricted, false)
  assert.equal("payroll" in restricted, false)
  const financeView = stripRestrictedFields("SCHOOL", schoolPayload, "FINANCE_ADMIN")
  assert.equal("finance" in financeView, true)
  assert.equal("payroll" in financeView, true)
})

test("PeriodRecordsService.getPeriodRecordById detects OK vs TAMPERED hash integrity", async () => {
  const payload = { periodKey: "2026-11", students: { total: 5 } }
  const validHash = computeSnapshotHash(payload)
  const prisma = {
    periodRecord: {
      findUnique: async ({ where }) =>
        where.id === "rec-ok"
          ? { id: "rec-ok", subjectType: "SCHOOL", payloadJson: payload, hash: validHash }
          : { id: "rec-bad", subjectType: "SCHOOL", payloadJson: { ...payload, students: { total: 99 } }, hash: validHash },
    },
  }
  const svc = new PeriodRecordsService(prisma)
  const ok = await svc.getPeriodRecordById("rec-ok", "SUPER_ADMIN")
  assert.equal(ok.integrity, "OK")
  const bad = await svc.getPeriodRecordById("rec-bad", "SUPER_ADMIN")
  assert.equal(bad.integrity, "TAMPERED")
})

test("setStudentFrozen writes leave truth onto the per-year enrollment and the student flag", async () => {
  let enrollmentUpdate = null
  let studentUpdate = null
  const prisma = {
    student: {
      findUnique: async () => ({
        id: 7,
        deletedAt: null,
        isFrozen: false,
        academicYearId: "yr-2026",
        campusId: "cmp-sp",
        levelId: "lvl-1",
        majorId: null,
        className: "K2B",
      }),
      update: async ({ data }) => {
        studentUpdate = data
        return { id: 7, ...data }
      },
    },
    studentEnrollment: {
      findUnique: async () => ({
        id: "enr-7",
        status: "ACTIVE",
        academicYear: {
          label: "2026-2027",
          isClosed: false,
          startDate: "2026-06-01",
          endDate: "2027-03-31",
        },
      }),
      update: async ({ data }) => {
        enrollmentUpdate = data
        return { id: "enr-7", ...data }
      },
    },
    $transaction: async (fn) =>
      fn({
        student: { update: async ({ data }) => { studentUpdate = data; return { id: 7, ...data } } },
        studentEnrollment: { update: async ({ data }) => { enrollmentUpdate = data; return { id: "enr-7", ...data } } },
      }),
  }

  await setStudentFrozen(prisma, {
    studentId: 7,
    isFrozen: true,
    leftAt: "2026-12-10",
    leftReason: "Family relocated",
    leftNote: "Documents sent",
    actorEmail: "admin@hinthar.edu.mm",
  })

  assert.equal(studentUpdate.isFrozen, true)
  assert.equal(studentUpdate.accountStatus, "FROZEN")
  assert.equal(enrollmentUpdate.status, "FROZEN")
  assert.equal(enrollmentUpdate.leftAt, "2026-12-10")
  assert.equal(enrollmentUpdate.leftReason, "Family relocated")
  assert.equal(enrollmentUpdate.leftNote, "Documents sent")
  assert.equal(enrollmentUpdate.leftRecordedBy, "admin@hinthar.edu.mm")
  assert.equal(enrollmentUpdate.leftDateEstimated, false)
})

test("setStudentFrozen requires a real leave date and a reason", async () => {
  const prisma = {
    student: {
      findUnique: async () => ({
        id: 8,
        deletedAt: null,
        isFrozen: false,
        academicYearId: "yr-2026",
        campusId: "cmp-sp",
      }),
    },
    studentEnrollment: {
      findUnique: async () => ({
        id: "enr-8",
        status: "ACTIVE",
        academicYear: { label: "2026-2027", isClosed: false, startDate: "2026-06-01", endDate: "2027-03-31" },
      }),
    },
  }

  await assert.rejects(
    () => setStudentFrozen(prisma, { studentId: 8, isFrozen: true, leftReason: "Health" }),
    BadRequestException,
  )
  await assert.rejects(
    () => setStudentFrozen(prisma, { studentId: 8, isFrozen: true, leftAt: "2026-02-30", leftReason: "Health" }),
    BadRequestException,
  )
  await assert.rejects(
    () => setStudentFrozen(prisma, { studentId: 8, isFrozen: true, leftAt: "2026-12-10" }),
    BadRequestException,
  )
})

test("setStudentFrozen rejects a closed academic year even for SUPER_ADMIN callers", async () => {
  const prisma = {
    student: {
      findUnique: async () => ({
        id: 9,
        deletedAt: null,
        isFrozen: false,
        academicYearId: "yr-closed",
        campusId: "cmp-sp",
      }),
    },
    studentEnrollment: {
      findUnique: async () => ({
        id: "enr-9",
        status: "ACTIVE",
        academicYear: { label: "2025-2026", isClosed: true, startDate: "2025-06-01", endDate: "2026-03-31" },
      }),
    },
  }
  await assert.rejects(
    () => setStudentFrozen(prisma, { studentId: 9, isFrozen: true, leftAt: "2026-01-10", leftReason: "Finance" }),
    /closed/i,
  )
})

test("setStudentFrozen unfreeze clears the leave fields on the same enrollment", async () => {
  let enrollmentUpdate = null
  const prisma = {
    student: {
      findUnique: async () => ({
        id: 10,
        deletedAt: null,
        isFrozen: true,
        academicYearId: "yr-2026",
        campusId: "cmp-sp",
      }),
    },
    studentEnrollment: {
      findUnique: async () => ({
        id: "enr-10",
        status: "FROZEN",
        academicYear: { label: "2026-2027", isClosed: false, startDate: "2026-06-01", endDate: "2027-03-31" },
      }),
    },
    $transaction: async (fn) =>
      fn({
        student: { update: async ({ data }) => ({ id: 10, ...data }) },
        studentEnrollment: {
          update: async ({ data }) => {
            enrollmentUpdate = data
            return { id: "enr-10", ...data }
          },
        },
      }),
  }

  await setStudentFrozen(prisma, { studentId: 10, isFrozen: false })
  assert.equal(enrollmentUpdate.status, "ACTIVE")
  assert.equal(enrollmentUpdate.leftAt, null)
  assert.equal(enrollmentUpdate.leftReason, null)
  assert.equal(enrollmentUpdate.leftRecordedBy, null)
  assert.equal(enrollmentUpdate.leftNote, null)
})

test("setStudentFrozen rejects a leave date outside the academic year", async () => {
  const prisma = {
    student: {
      findUnique: async () => ({
        id: 11,
        deletedAt: null,
        isFrozen: false,
        academicYearId: "yr-2026",
        campusId: "cmp-sp",
      }),
    },
    studentEnrollment: {
      findUnique: async () => ({
        id: "enr-11",
        status: "ACTIVE",
        academicYear: { label: "2026-2027", isClosed: false, startDate: "2026-06-01", endDate: "2027-03-31" },
      }),
    },
  }
  await assert.rejects(
    () => setStudentFrozen(prisma, { studentId: 11, isFrozen: true, leftAt: "2025-05-01", leftReason: "Health" }),
    /inside the academic year/i,
  )
})

// =====================================================================
// STUDENT DATABASE SHEETS, INACTIVE LIFECYCLE, SNAPSHOTS & EXCEL EXPORT
// =====================================================================

test("Role permissions: ACADEMIC_ADMIN exclusively closes years; ADMIN marks Inactive and imports", () => {
  const guard = new RolesGuard(new Reflector())
  const makeHandlerCtx = (cls, handler, role) => ({
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
  })

  // Close Year: strictly ACADEMIC_ADMIN only (even ADMIN and SUPER_ADMIN denied)
  assert.equal(
    guard.canActivate(makeHandlerCtx(AcademicsController, AcademicsController.prototype.closeYear, "ACADEMIC_ADMIN")),
    true,
  )
  assert.throws(
    () => guard.canActivate(makeHandlerCtx(AcademicsController, AcademicsController.prototype.closeYear, "ADMIN")),
    ForbiddenException,
  )
  assert.throws(
    () => guard.canActivate(makeHandlerCtx(AcademicsController, AcademicsController.prototype.closeYear, "SUPER_ADMIN")),
    ForbiddenException,
  )
  assert.throws(
    () => guard.canActivate(makeHandlerCtx(AcademicsController, AcademicsController.prototype.closeYear, "STUDENT_SERVICE_ADMIN")),
    ForbiddenException,
  )

  // Import Sheet: ADMIN, SUPER_ADMIN, ACADEMIC_ADMIN allowed; STUDENT_SERVICE_ADMIN denied on /years/:id/import
  assert.equal(
    guard.canActivate(makeHandlerCtx(AcademicsController, AcademicsController.prototype.importYearSheet, "ADMIN")),
    true,
  )
  assert.equal(
    guard.canActivate(makeHandlerCtx(AcademicsController, AcademicsController.prototype.importYearSheet, "SUPER_ADMIN")),
    true,
  )
  assert.equal(
    guard.canActivate(makeHandlerCtx(AcademicsController, AcademicsController.prototype.importYearSheet, "ACADEMIC_ADMIN")),
    true,
  )
  assert.throws(
    () => guard.canActivate(makeHandlerCtx(AcademicsController, AcademicsController.prototype.importYearSheet, "STUDENT_SERVICE_ADMIN")),
    ForbiddenException,
  )

  // Mark Inactive / Reactivate: ADMIN (and SUPER_ADMIN) allowed; STUDENT_SERVICE_ADMIN & ACADEMIC_ADMIN denied
  assert.equal(
    guard.canActivate(makeHandlerCtx(StudentManagementController, StudentManagementController.prototype.setInactive, "ADMIN")),
    true,
  )
  assert.equal(
    guard.canActivate(makeHandlerCtx(StudentManagementController, StudentManagementController.prototype.setInactive, "SUPER_ADMIN")),
    true,
  )
  assert.throws(
    () => guard.canActivate(makeHandlerCtx(StudentManagementController, StudentManagementController.prototype.setInactive, "STUDENT_SERVICE_ADMIN")),
    ForbiddenException,
  )
})

test("inspectAcademicYearDateWarnings flags label vs start/end year mismatch", () => {
  const badWarnings = inspectAcademicYearDateWarnings("2026-2028", "2026-12-09", "2029-11-09")
  assert.equal(badWarnings.length >= 2, true)
  assert.match(badWarnings.join(" "), /2029/)

  const cleanWarnings = inspectAcademicYearDateWarnings("2026-2028 (L Batch)", "2026-11-01", "2028-06-30")
  assert.equal(cleanWarnings.length, 0)
})

test("AcademicsSheetsService.closeAcademicYear enforces date validation, creates per-enrollment snapshots, and records AuditLog", async () => {
  const createdSnapshots = []
  const audits = []
  let closedYearData = null

  const makePrisma = (startDate, endDate) => ({
    academicYear: {
      findUnique: async () => ({
        id: "yr-l",
        label: "2025-2026 (L Batch)",
        batchSeries: "L Series",
        startDate,
        endDate,
        isCurrent: true,
        isClosed: false,
        terms: [],
        classes: [{ id: "cls-l1", classCode: "L1", title: "L1", sortOrder: 10, level: null }],
      }),
    },
    studentEnrollment: {
      findMany: async () => [
        {
          id: "enr-101",
          studentId: 101,
          academicYearId: "yr-l",
          classId: "cls-l1",
          className: "L1",
          seatNo: 1,
          remark: "Top student",
          notes: null,
          status: "ACTIVE",
          statusChangedAt: null,
          statusChangedBy: null,
          inactiveReason: null,
          leftReason: null,
          leftRecordedBy: null,
          student: {
            id: 101,
            uniqueCode: "HTL-101",
            name: "Aye Aye",
            address: "Kamayut, Yangon",
            remark: "General note",
            phone: "09111222333",
            guardianContact: "U Mya",
            isFrozen: false,
            accountStatus: "ACTIVE",
            statusChangedAt: null,
            statusReason: null,
            statusChangedBy: null,
            parent: { name: "U Mya", phone: "09999888777" },
            courses: [],
            course: null,
          },
          classGroup: { id: "cls-l1", classCode: "L1", title: "L1", sortOrder: 10 },
          subjectEnrollments: [
            {
              id: "sse-1",
              courseId: "c-chem",
              effectiveFrom: new Date("2025-06-01T00:00:00Z"),
              effectiveTo: new Date("2025-09-01T00:00:00Z"),
              status: "DROPPED",
              changedBy: "academic@hinthar.edu.mm",
              reason: "Switched to Physics",
              course: { id: "c-chem", courseCode: "CHEM", title: "Chemistry" },
            },
            {
              id: "sse-2",
              courseId: "c-phys",
              effectiveFrom: new Date("2025-09-01T00:00:00Z"),
              effectiveTo: null,
              status: "ACTIVE",
              changedBy: "academic@hinthar.edu.mm",
              reason: "Added Physics",
              course: { id: "c-phys", courseCode: "PHYS", title: "Physics" },
            },
          ],
        },
      ],
    },
    $transaction: async (fn) =>
      fn({
        enrollmentSnapshot: {
          create: async ({ data }) => {
            createdSnapshots.push(data)
            return { id: `snap-${createdSnapshots.length}`, ...data }
          },
        },
        academicYear: {
          update: async ({ data }) => {
            closedYearData = data
            return { id: "yr-l", label: "2025-2026 (L Batch)", ...data, terms: [], classes: [] }
          },
        },
      }),
  })

  const auditSvc = { record: async (entry) => audits.push(entry) }

  // 1. Future start date must be blocked outright
  const futureSvc = new AcademicsSheetsService(makePrisma("2099-01-01", "2099-12-31"), auditSvc)
  await assert.rejects(
    () => futureSvc.closeAcademicYear("yr-l", { actorRole: "ACADEMIC_ADMIN", actorEmail: "academic@hinthar.edu.mm" }),
    /before its start date/i,
  )

  // 2. Early close (today < endDate) rejected without confirmEarlyClose + closeReason
  const earlySvc = new AcademicsSheetsService(makePrisma("2025-06-01", "2099-06-30"), auditSvc)
  await assert.rejects(
    () => earlySvc.closeAcademicYear("yr-l", { actorRole: "ACADEMIC_ADMIN", actorEmail: "academic@hinthar.edu.mm" }),
    /confirmEarlyClose/i,
  )
  await assert.rejects(
    () =>
      earlySvc.closeAcademicYear("yr-l", {
        actorRole: "ACADEMIC_ADMIN",
        actorEmail: "academic@hinthar.edu.mm",
        confirmEarlyClose: true,
      }),
    /closeReason is required/i,
  )

  // 3. Normal close after endDate succeeds, snapshots final subjects + full history + address + remark, and logs audit
  const svc = new AcademicsSheetsService(makePrisma("2025-06-01", "2026-06-30"), auditSvc)
  const closed = await svc.closeAcademicYear("yr-l", {
    actorId: 2,
    actorRole: "ACADEMIC_ADMIN",
    actorEmail: "academic@hinthar.edu.mm",
  })

  assert.equal(closed.isClosed, true)
  assert.equal(closed.snapshotCount, 1)
  assert.equal(closedYearData.isClosed, true)
  assert.equal(closedYearData.closedBy, "academic@hinthar.edu.mm")
  assert.equal(createdSnapshots.length, 1)

  const snap = createdSnapshots[0]
  assert.equal(snap.studentCode, "HTL-101")
  assert.equal(snap.classTitle, "L1")
  assert.equal(snap.address, "Kamayut, Yangon")
  assert.equal(snap.remark, "Top student")
  assert.equal(snap.status, "ACTIVE")
  assert.equal(snap.finalSubjectsJson.length, 1)
  assert.equal(snap.finalSubjectsJson[0].title, "Physics")
  assert.equal(snap.subjectHistoryJson.length, 2)
  assert.equal(typeof snap.sha256Hash, "string")
  assert.equal(snap.sha256Hash.length, 64)
  assert.equal(audits.length, 1)
  assert.equal(audits[0].action, "CLOSE_ACADEMIC_YEAR")
})

test("Read-only enforcement: closed academic years reject reopen, year edit, row edit, subject edit, and import", async () => {
  const closedPrisma = {
    academicYear: {
      findUnique: async () => ({
        id: "yr-closed",
        label: "2024-2026 (J Batch)",
        startDate: "2024-11-01",
        endDate: "2026-06-30",
        isClosed: true,
      }),
    },
  }
  const noopAudit = { record: async () => {} }
  const sheetsSvc = new AcademicsSheetsService(closedPrisma, noopAudit)
  const yearsSvc = new AcademicsYearsService(closedPrisma)
  const importSvc = new AcademicsSheetImportService(closedPrisma, noopAudit)

  assert.throws(() => sheetsSvc.reopenAcademicYear(), ForbiddenException)
  await assert.rejects(() => yearsSvc.updateYear("yr-closed", { label: "Tamper" }), /closed/i)
  await assert.rejects(
    () => sheetsSvc.updateEnrollmentSheetRow("yr-closed", "enr-1", { remark: "Tamper" }, {}),
    /closed/i,
  )
  await assert.rejects(
    () => sheetsSvc.updateEnrollmentSubjects("yr-closed", "enr-1", { courseIds: ["c-1"] }, {}),
    /closed/i,
  )
  await assert.rejects(
    () => importSvc.importYearSheet("yr-closed", { csvText: "Student Name,Class\nA,L1", dryRun: true }, {}),
    /closed/i,
  )
})

test("Snapshot immutability: later edits to Student address, remark, status, or subjects do NOT alter closed-year sheet", async () => {
  // Simulate a student whose live record was later changed in 2028-2030 (moved to Mandalay, marked INACTIVE, new subjects)
  const liveMutatedStudent = {
    id: 101,
    uniqueCode: "HTL-101",
    name: "Aye Aye (Changed Name Later)",
    address: "Mandalay (Moved in 2029)",
    remark: "2029 New Remark",
    accountStatus: "INACTIVE",
    courses: [{ id: "c-bio", courseCode: "BIO", title: "Biology" }],
  }

  const prisma = {
    academicYear: {
      findUnique: async () => ({
        id: "yr-closed",
        label: "2026-2028 (L Batch)",
        batchSeries: "L Series",
        startDate: "2026-11-01",
        endDate: "2028-06-30",
        isCurrent: false,
        isClosed: true,
        closedAt: new Date("2028-07-01T00:00:00Z"),
        closedBy: "academic@hinthar.edu.mm",
        closeReason: "Batch graduated",
        classes: [{ id: "cls-l1", classCode: "L1", title: "L1", deliveryMode: "IN_PERSON", sortOrder: 10, level: null }],
      }),
    },
    course: {
      findMany: async () => [
        { id: "c-phys", courseCode: "PHYS", title: "Physics", level: null },
        { id: "c-bio", courseCode: "BIO", title: "Biology", level: null },
      ],
    },
    enrollmentSnapshot: {
      findMany: async () => [
        {
          id: "snap-101",
          academicYearId: "yr-closed",
          enrollmentId: "enr-101",
          studentId: liveMutatedStudent.id,
          studentCode: "HTL-101",
          studentName: "Aye Aye",
          classId: "cls-l1",
          classCode: "L1",
          classTitle: "L1",
          classSortOrder: 10,
          seatNo: 1,
          finalSubjectsJson: [{ courseId: "c-phys", courseCode: "PHYS", title: "Physics" }],
          subjectHistoryJson: [
            {
              id: "sse-2",
              courseId: "c-phys",
              courseCode: "PHYS",
              title: "Physics",
              startDate: "2026-11-01",
              endDate: null,
              status: "ACTIVE",
              changedBy: "academic@hinthar.edu.mm",
              reason: null,
            },
          ],
          status: "ACTIVE",
          statusChangedAt: null,
          statusReason: null,
          statusChangedBy: null,
          address: "Kamayut, Yangon",
          remark: "2026 Original Remark",
          guardianName: "U Mya",
          guardianPhone: "09999888777",
          sha256Hash: "a".repeat(64),
          snapshottedAt: new Date("2028-07-01T00:00:00Z"),
          snapshottedBy: "academic@hinthar.edu.mm",
        },
      ],
    },
    studentEnrollment: {
      findMany: async () => {
        throw new Error("Closed year sheet must NEVER query mutable StudentEnrollment/Student!")
      },
    },
  }

  const svc = new AcademicsSheetsService(prisma, { record: async () => {} })
  const sheet = await svc.getYearSheet("yr-closed")

  assert.equal(sheet.rows.length, 1)
  assert.equal(sheet.rows[0].studentName, "Aye Aye")
  assert.equal(sheet.rows[0].address, "Kamayut, Yangon")
  assert.equal(sheet.rows[0].remark, "2026 Original Remark")
  assert.equal(sheet.rows[0].status, "ACTIVE")
  assert.deepEqual(
    sheet.rows[0].subjects.map((s) => s.title),
    ["Physics"],
  )
})

test("Inactive / Reactivate lifecycle stays separate from Frozen, blocks check-in & invoices, and writes AuditLog", async () => {
  let studentState = {
    id: 55,
    uniqueCode: "HTL-055",
    name: "Min Khant",
    deletedAt: null,
    isFrozen: false,
    isTokenActive: true,
    accountStatus: "ACTIVE",
    academicYearId: "yr-open",
    campusId: "cmp-sp",
    levelId: "lvl-ig",
    majorId: null,
    className: "L2A",
  }
  let enrollmentState = {
    id: "enr-55",
    status: "ACTIVE",
    classId: "cls-l2a",
    campusId: "cmp-sp",
    academicYearId: "yr-open",
    academicYear: { id: "yr-open", label: "2026-2028 (L Batch)", isClosed: false, startDate: "2026-11-01", endDate: "2028-06-30" },
  }
  let subjectRows = [
    {
      id: "sse-chem",
      enrollmentId: "enr-55",
      studentId: 55,
      courseId: "c-chem",
      classId: "cls-l2a",
      academicYearId: "yr-open",
      campusId: "cmp-sp",
      effectiveFrom: new Date("2026-11-01T00:00:00Z"),
      effectiveTo: null,
      status: "ACTIVE",
      deletedAt: null,
    },
  ]
  const audits = []

  const prisma = {
    student: {
      findUnique: async () => ({ ...studentState }),
    },
    studentEnrollment: {
      findUnique: async () => ({ ...enrollmentState }),
    },
    $transaction: async (fn) =>
      fn({
        student: {
          update: async ({ data }) => {
            studentState = { ...studentState, ...data }
            return studentState
          },
        },
        studentEnrollment: {
          update: async ({ data }) => {
            enrollmentState = { ...enrollmentState, ...data }
            return enrollmentState
          },
        },
        studentSubjectEnrollment: {
          updateMany: async ({ data }) => {
            subjectRows = subjectRows.map((r) =>
              r.effectiveTo === null ? { ...r, ...data } : r,
            )
            return { count: 1 }
          },
          findMany: async ({ where }) =>
            subjectRows.filter((r) => r.status === where.status && r.deletedAt === null),
          findFirst: async ({ where }) =>
            subjectRows.find((r) => r.courseId === where.courseId && r.effectiveTo === null) ?? null,
          create: async ({ data }) => {
            const created = { id: `sse-${subjectRows.length + 1}`, deletedAt: null, ...data }
            subjectRows.push(created)
            return created
          },
        },
      }),
  }
  const auditSvc = { record: async (e) => audits.push(e) }

  // 1. Mark as Inactive
  await setStudentInactive(
    prisma,
    {
      studentId: 55,
      isInactive: true,
      date: "2026-12-16",
      reason: "Transferred to Singapore",
      actorEmail: "admin@school.edu",
      actorRole: "ADMIN",
    },
    auditSvc,
  )

  assert.equal(studentState.accountStatus, "INACTIVE")
  assert.equal(studentState.isFrozen, false) // Strictly separate from Frozen!
  assert.equal(studentState.isTokenActive, false)
  assert.equal(enrollmentState.status, "INACTIVE")
  assert.equal(enrollmentState.inactiveAt, "2026-12-16")
  assert.equal(enrollmentState.inactiveReason, "Transferred to Singapore")
  assert.equal(subjectRows[0].status, "ENDED_INACTIVE")
  assert.ok(subjectRows[0].effectiveTo instanceof Date)
  assert.equal(audits[0].action, "MARK_INACTIVE")

  // 2. Inactive student is blocked from check-in and new invoice creation
  const attSvc = new AttendanceService({ student: { findUnique: async () => studentState } })
  await assert.rejects(
    () => attSvc.commitCheckIn({ studentId: 55, checkInType: "manual" }),
    ForbiddenException,
  )
  const finSvc = new FinanceService({ student: { findUnique: async () => studentState } })
  await assert.rejects(
    () => finSvc.createInvoice({ studentId: 55, title: "Jan Fee", totalMmk: 200000 }),
    /Inactive student/i,
  )

  // 3. Reactivate restores ACTIVE status, restores active subject rows while keeping history, and logs audit
  await setStudentInactive(
    prisma,
    {
      studentId: 55,
      isInactive: false,
      date: "2027-01-10",
      reason: "Returned to Hinthar",
      actorEmail: "admin@school.edu",
      actorRole: "ADMIN",
    },
    auditSvc,
  )

  assert.equal(studentState.accountStatus, "ACTIVE")
  assert.equal(studentState.isTokenActive, true)
  assert.equal(enrollmentState.status, "ACTIVE")
  assert.equal(enrollmentState.inactiveAt, null)
  assert.equal(subjectRows.length, 2) // Old ended row preserved + new active row opened!
  assert.equal(subjectRows[1].effectiveTo, null)
  assert.equal(audits[1].action, "REACTIVATE_STUDENT")

  // 4. Frozen student cannot be marked Inactive directly (kept separate)
  studentState.isFrozen = true
  await assert.rejects(
    () =>
      setStudentInactive(prisma, {
        studentId: 55,
        isInactive: true,
        date: "2027-02-01",
        reason: "Should reject",
      }),
    /Frozen/i,
  )
})

test("Subject change history: dropping and adding subjects closes old row, opens new row, and keeps full history", async () => {
  const historyRows = [
    {
      id: "sse-math",
      enrollmentId: "enr-1",
      studentId: 12,
      courseId: "c-math",
      classId: "cls-l1",
      academicYearId: "yr-open",
      campusId: "cmp-sp",
      effectiveFrom: new Date("2026-11-01T00:00:00Z"),
      effectiveTo: null,
      status: "ACTIVE",
      changedBy: "migration",
      reason: "Initial",
      deletedAt: null,
      createdAt: new Date("2026-11-01T00:00:00Z"),
      course: { id: "c-math", courseCode: "MATH-B", title: "Maths B" },
    },
    {
      id: "sse-ict",
      enrollmentId: "enr-1",
      studentId: 12,
      courseId: "c-ict",
      classId: "cls-l1",
      academicYearId: "yr-open",
      campusId: "cmp-sp",
      effectiveFrom: new Date("2026-11-01T00:00:00Z"),
      effectiveTo: null,
      status: "ACTIVE",
      changedBy: "migration",
      reason: "Initial",
      deletedAt: null,
      createdAt: new Date("2026-11-01T00:00:00Z"),
      course: { id: "c-ict", courseCode: "ICT", title: "ICT" },
    },
  ]

  const courseCatalog = {
    "c-math": { id: "c-math", courseCode: "MATH-B", title: "Maths B" },
    "c-ict": { id: "c-ict", courseCode: "ICT", title: "ICT" },
    "c-cs": { id: "c-cs", courseCode: "CS", title: "Computer Science" },
  }
  const audits = []

  const prisma = {
    academicYear: {
      findUnique: async () => ({ id: "yr-open", label: "2026-2028 (L Batch)", isClosed: false }),
    },
    studentEnrollment: {
      findFirst: async () => ({
        id: "enr-1",
        studentId: 12,
        classId: "cls-l1",
        campusId: "cmp-sp",
        academicYearId: "yr-open",
        student: { id: 12, uniqueCode: "HTL-012", academicYearId: "yr-open", campusId: "cmp-sp" },
        academicYear: { id: "yr-open", label: "2026-2028 (L Batch)", isClosed: false, startDate: "2026-11-01" },
      }),
    },
    course: {
      findMany: async ({ where }) =>
        where.id.in.map((id) => courseCatalog[id]).filter(Boolean),
    },
    $transaction: async (fn) =>
      fn({
        studentSubjectEnrollment: {
          findMany: async ({ where }) =>
            historyRows.filter((r) =>
              where.effectiveTo === null ? r.effectiveTo === null : true,
            ),
          update: async ({ where, data }) => {
            const idx = historyRows.findIndex((r) => r.id === where.id)
            if (idx === -1) throw new Error("row not found")
            historyRows[idx] = { ...historyRows[idx], ...data }
            return historyRows[idx]
          },
          create: async ({ data }) => {
            const created = {
              id: `sse-new-${historyRows.length + 1}`,
              deletedAt: null,
              createdAt: new Date("2026-12-16T00:00:00Z"),
              ...data,
              course: courseCatalog[data.courseId],
            }
            historyRows.push(created)
            return created
          },
          delete: () => {
            throw new Error("Hard delete must NEVER be called on subject history!")
          },
        },
        student: {
          update: async () => ({ id: 12 }),
        },
      }),
  }

  const svc = new AcademicsSheetsService(prisma, { record: async (e) => audits.push(e) })
  // Keep Maths B, drop ICT, add Computer Science
  const result = await svc.updateEnrollmentSubjects(
    "yr-open",
    "enr-1",
    {
      courseIds: ["c-math", "c-cs"],
      effectiveDate: "2026-12-16",
      reason: "Switched ICT to CS",
    },
    { actorEmail: "academic@hinthar.edu.mm", actorRole: "ACADEMIC_ADMIN" },
  )

  assert.deepEqual(result.added, ["Computer Science"])
  assert.deepEqual(result.dropped, ["ICT"])
  assert.deepEqual(
    result.currentSubjects.map((s) => s.title).sort(),
    ["Computer Science", "Maths B"],
  )
  assert.equal(result.subjectHistory.length, 3)

  const closedIct = result.subjectHistory.find((h) => h.courseCode === "ICT")
  assert.equal(closedIct.startDate, "2026-11-01")
  assert.equal(closedIct.endDate, "2026-12-16")
  assert.equal(closedIct.status, "DROPPED")
  assert.equal(closedIct.changedBy, "academic@hinthar.edu.mm")

  const addedCs = result.subjectHistory.find((h) => h.courseCode === "CS")
  assert.equal(addedCs.startDate, "2026-12-16")
  assert.equal(addedCs.endDate, null)
  assert.equal(audits[0].action, "UPDATE_ENROLLMENT_SUBJECTS")
})

test("AcademicsSheetExportService generates Excel (.xlsx) with exact sheet tabs, dark-blue bold white header, and Inactive students preserved", async () => {
  const fakeSheetPayload = {
    academicYear: {
      id: "yr-l",
      label: "2026-2028 (L Batch)",
      batchSeries: "L Series",
      startDate: "2026-11-01",
      endDate: "2028-06-30",
      isCurrent: true,
      isClosed: false,
      closedAt: null,
      closedBy: null,
      closeReason: null,
      dateWarnings: [],
    },
    classes: [
      { id: "c-l1", classCode: "L1", title: "L1", deliveryMode: "IN_PERSON", sortOrder: 10, total: 2, active: 1, frozen: 0, inactive: 1 },
      { id: "c-l2a", classCode: "L2A", title: "L2A", deliveryMode: "IN_PERSON", sortOrder: 20, total: 0, active: 0, frozen: 0, inactive: 0 },
      { id: "c-l2b", classCode: "L2B", title: "L2B", deliveryMode: "IN_PERSON", sortOrder: 30, total: 0, active: 0, frozen: 0, inactive: 0 },
      { id: "c-l3", classCode: "L3", title: "L3", deliveryMode: "IN_PERSON", sortOrder: 40, total: 0, active: 0, frozen: 0, inactive: 0 },
      { id: "c-l4", classCode: "L4", title: "L4", deliveryMode: "IN_PERSON", sortOrder: 50, total: 0, active: 0, frozen: 0, inactive: 0 },
      { id: "c-lon", classCode: "L-ONLINE", title: "L Online", deliveryMode: "ONLINE", sortOrder: 60, total: 0, active: 0, frozen: 0, inactive: 0 },
    ],
    subjectsCatalog: [
      { id: "s-1", courseCode: "CHEM", title: "Chemistry", levelTitle: "IGCSE O Level" },
      { id: "s-2", courseCode: "PHYS", title: "Physics", levelTitle: "IGCSE O Level" },
    ],
    dashboard: {
      totalStudents: 2,
      activeStudents: 1,
      frozenStudents: 0,
      inactiveStudents: 1,
      byClass: [
        { id: "c-l1", classCode: "L1", title: "L1", deliveryMode: "IN_PERSON", sortOrder: 10, total: 2, active: 1, frozen: 0, inactive: 1 },
      ],
      bySubject: [],
    },
    rows: [
      {
        no: 1,
        classNo: 1,
        enrollmentId: "enr-1",
        studentId: 1,
        studentCode: "HTL-001",
        studentName: "A Ka Kaday",
        classId: "c-l1",
        classCode: "L1",
        classTitle: "L1",
        classSortOrder: 10,
        seatNo: 1,
        subjects: [
          { courseId: "s-1", courseCode: "CHEM", title: "Chemistry" },
          { courseId: "s-2", courseCode: "PHYS", title: "Physics" },
        ],
        subjectHistory: [],
        address: "Yangon",
        remark: "Active scholar",
        guardianName: "U Ba",
        guardianPhone: "09123",
        status: "ACTIVE",
        statusChangedAt: null,
        statusReason: null,
        statusChangedBy: null,
        inactiveAt: null,
        leftAt: null,
      },
      {
        no: 2,
        classNo: 2,
        enrollmentId: "enr-2",
        studentId: 2,
        studentCode: "HTL-002",
        studentName: "Su Su (Left)",
        classId: "c-l1",
        classCode: "L1",
        classTitle: "L1",
        classSortOrder: 10,
        seatNo: 2,
        subjects: [{ courseId: "s-1", courseCode: "CHEM", title: "Chemistry" }],
        subjectHistory: [],
        address: "Bago",
        remark: "Moved abroad",
        guardianName: "Daw Mya",
        guardianPhone: "09456",
        status: "INACTIVE",
        statusChangedAt: "2026-12-16T00:00:00.000Z",
        statusReason: "Moved abroad",
        statusChangedBy: "admin@hinthar.edu.mm",
        inactiveAt: "2026-12-16",
        leftAt: null,
      },
    ],
  }

  const exportSvc = new AcademicsSheetExportService({
    getYearSheet: async () => fakeSheetPayload,
  })

  const { buffer, fileName } = await exportSvc.exportYearWorkbook("yr-l")
  assert.match(fileName, /\.xlsx$/)

  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer)
  const sheetNames = wb.worksheets.map((ws) => ws.name)
  assert.deepEqual(sheetNames, [
    "Students",
    "L1",
    "L2A",
    "L2B",
    "L3",
    "L4",
    "L Online",
    "Subjects",
    "Class",
    "Dashboard",
  ])

  // Verify dark-blue header with white bold font on Students & L1 tabs
  const studentsWs = wb.getWorksheet("Students")
  const headerCell = studentsWs.getRow(1).getCell(1)
  assert.equal(headerCell.fill.fgColor.argb, "FF1B365D")
  assert.equal(headerCell.font.color.argb, "FFFFFFFF")
  assert.equal(headerCell.font.bold, true)
  assert.equal(studentsWs.getRow(1).getCell(8).value, "Status")

  // Verify both Active and Inactive students are preserved with Status & greyed-out styling
  assert.equal(studentsWs.getRow(2).getCell(4).value, "A Ka Kaday")
  assert.equal(studentsWs.getRow(2).getCell(8).value, "Active")
  assert.equal(studentsWs.getRow(3).getCell(4).value, "Su Su (Left)")
  assert.equal(studentsWs.getRow(3).getCell(5).value, "Chemistry")
  assert.equal(studentsWs.getRow(3).getCell(8).value, "Inactive")
  assert.equal(studentsWs.getRow(3).getCell(4).fill.fgColor.argb, "FFF4F4F5")

  // Verify single-class CSV export
  const singleCsv = await exportSvc.exportSingleClass("yr-l", "c-l1", "csv")
  const csvStr = singleCsv.buffer.toString("utf8")
  assert.ok(csvStr.includes("Su Su (Left)"))
  assert.ok(csvStr.includes("Inactive"))
})

test("AcademicsSheetImportService dry-run matches by code & name, splits comma subjects, and detects duplicates/errors without saving", async () => {
  assert.deepEqual(splitSubjectsCell("Chemistry, Physics, Maths B, Chemistry"), [
    "Chemistry",
    "Physics",
    "Maths B",
  ])

  let studentCreated = false
  const prisma = {
    academicYear: {
      findUnique: async () => ({
        id: "yr-l",
        label: "2026-2028 (L Batch)",
        startDate: "2026-11-01",
        endDate: "2028-06-30",
        isCurrent: true,
        isClosed: false,
        classes: [{ id: "c-l1", classCode: "L1", title: "L1" }],
      }),
    },
    student: {
      findMany: async () => [
        { id: 84, uniqueCode: "HTL-001", name: "A Ka Kaday", isFrozen: false, accountStatus: "ACTIVE" },
      ],
      create: async () => {
        studentCreated = true
        throw new Error("Dry run must never write to DB!")
      },
    },
    course: {
      findMany: async () => [
        { id: "s-chem", courseCode: "CHEM", title: "Chemistry" },
        { id: "s-phys", courseCode: "PHYS", title: "Physics" },
      ],
    },
    classGroup: {
      findMany: async () => [
        { id: "c-l1", classCode: "L1", title: "L1", academicYearId: "yr-l", levelId: null, campusId: "cmp-sp" },
      ],
    },
    campus: {
      findFirst: async () => ({ id: "cmp-sp" }),
    },
  }

  const importSvc = new AcademicsSheetImportService(prisma, { record: async () => {} })
  const csv = [
    "No,Class,Student Name,Subjects,Address,Remark",
    '1,L1,A Ka Kaday,"Chemistry, Physics",Yangon,Matched by name',
    '2,L1,Brand New Student,"Chemistry",Mandalay,New record',
    '3,L1,Brand New Student,"Chemistry",Mandalay,Duplicate row',
  ].join("\n")

  const preview = await importSvc.importYearSheet(
    "yr-l",
    { csvText: csv, dryRun: true },
    { actorEmail: "admin@hinthar.edu.mm", actorRole: "ADMIN" },
  )

  assert.equal(preview.committed, false)
  assert.equal(studentCreated, false)
  assert.equal(preview.summary.totalRows, 3)
  assert.equal(preview.summary.matchedByName, 1)
  assert.equal(preview.summary.duplicateCount, 1)
  assert.equal(preview.rows[0].studentCode, "HTL-001")
  assert.equal(preview.rows[0].matchedSubjects.length, 2)
  assert.equal(preview.rows[1].studentCode, "HTL-002")
})

function thRecord(overrides = {}) {
  return {
    sessionId: "s-1",
    attendanceTeacherId: "t-1",
    attendanceTeacherCode: "T-001",
    attendanceTeacherName: "Teacher One",
    scheduledTeacherId: "t-1",
    scheduledTeacherName: "Teacher One",
    actualTeacherId: null,
    actualTeacherCode: null,
    actualTeacherName: null,
    date: "2026-12-05",
    startTime: "09:00",
    endTime: "10:30",
    status: "PRESENT",
    minutesTaught: 90,
    classId: "c-k2b",
    classTitle: "K2B",
    levelId: "lvl-1",
    levelTitle: "Level 1",
    subjectId: "sub-math",
    subjectTitle: "Math",
    academicYearId: "yr-1",
    academicYearLabel: "2026-2027",
    campusId: "cmp-sp",
    ...overrides,
  }
}

const TH_WINDOW = { from: "2026-12-01", to: "2026-12-31" }

test("calculateTeachingHours counts PRESENT/LATE/SUBSTITUTE and zeroes ABSENT/LEAVE/EXCUSED", () => {
  const result = calculateTeachingHours(
    [
      thRecord({ sessionId: "s-present", startTime: "09:00", endTime: "10:30" }),
      thRecord({ sessionId: "s-late", startTime: "10:45", endTime: "11:30", status: "LATE", minutesTaught: 45 }),
      thRecord({ sessionId: "s-absent", startTime: "11:45", endTime: "13:15", status: "ABSENT" }),
      thRecord({ sessionId: "s-leave", startTime: "13:30", endTime: "14:30", status: "LEAVE" }),
      thRecord({ sessionId: "s-excused", startTime: "14:45", endTime: "15:15", status: "EXCUSED" }),
      thRecord({ sessionId: "s-unmarked", startTime: "15:30", endTime: "16:30", status: "SCHEDULED", minutesTaught: null }),
    ],
    TH_WINDOW,
  )

  assert.equal(result.summary.totalSessions, 2)
  assert.equal(result.summary.totalRecords, 6)
  assert.equal(result.summary.totalMinutes, 135)
  assert.equal(result.summary.totalHours, 2.25)
  assert.equal(result.summary.totalHoursLabel, "2h 15m")
  assert.equal(result.summary.absentSessions, 1)
  assert.equal(result.summary.leaveSessions, 2)
  assert.equal(result.summary.uncountedSessions, 4)
  assert.equal(result.summary.teacherCount, 1)
  assert.equal(result.teachers[0].minutes, 135)
  assert.equal(result.teachers[0].hoursLabel, "2h 15m")
  assert.equal(result.teachers[0].levels[0].classes[0].subjects[0].minutes, 135)

  const statuses = Object.fromEntries(result.summary.byStatus.map((row) => [row.status, row.sessions]))
  assert.deepEqual(statuses, { PRESENT: 1, LATE: 1, ABSENT: 1, LEAVE: 1, EXCUSED: 1, UNKNOWN: 1 })
})

test("calculateTeachingHours gives substitute hours to the substitute and zero to the original teacher", () => {
  const result = calculateTeachingHours(
    [
      thRecord({
        sessionId: "s-sub",
        status: "SUBSTITUTED",
        scheduledTeacherId: "t-original",
        scheduledTeacherName: "Original Teacher",
        actualTeacherId: "t-cover",
        actualTeacherCode: "T-099",
        actualTeacherName: "Cover Teacher",
        attendanceTeacherId: "t-cover",
        attendanceTeacherCode: "T-099",
        attendanceTeacherName: "Cover Teacher",
      }),
    ],
    TH_WINDOW,
  )

  assert.equal(result.rows.length, 1)
  assert.equal(result.summary.totalHours, 1.5)
  assert.deepEqual(result.teachers.map((teacher) => teacher.teacherId), ["t-cover"])
  assert.equal(result.teachers[0].teacherName, "Cover Teacher")
  assert.equal(result.rows[0].substitutedForTeacherId, "t-original")
  assert.equal(result.rows[0].substitutedForTeacherName, "Original Teacher")

  const original = calculateTeachingHours(
    [
      thRecord({
        sessionId: "s-sub",
        status: "SUBSTITUTED",
        scheduledTeacherId: "t-original",
        scheduledTeacherName: "Original Teacher",
        actualTeacherId: "t-cover",
        attendanceTeacherId: "t-cover",
      }),
    ],
    { ...TH_WINDOW, teacherId: "t-original" },
  )
  assert.equal(original.summary.totalHours, 0)
  assert.deepEqual(original.teachers, [])
})

test("calculateTeachingHours merges combined classes at the same slot into one teaching session", () => {
  const result = calculateTeachingHours(
    [
      thRecord({ sessionId: "s-a", classId: "c-k2b", classTitle: "K2B" }),
      thRecord({ sessionId: "s-b", classId: "c-k4", classTitle: "K4" }),
    ],
    TH_WINDOW,
  )

  assert.equal(result.rows.length, 1)
  assert.equal(result.summary.totalSessions, 1)
  assert.equal(result.summary.totalMinutes, 90)
  assert.equal(result.summary.totalHours, 1.5)
  assert.equal(result.summary.classCount, 2)
  assert.equal(result.rows[0].classLabel, "K2B + K4")
  assert.equal(result.rows[0].isCombined, true)
  assert.deepEqual(result.rows[0].classIds.sort(), ["c-k2b", "c-k4"])

  const byClass = calculateTeachingHours(
    [
      thRecord({ sessionId: "s-a", classId: "c-k2b", classTitle: "K2B" }),
      thRecord({ sessionId: "s-b", classId: "c-k4", classTitle: "K4" }),
    ],
    { ...TH_WINDOW, classId: "c-k4" },
  )
  assert.equal(byClass.summary.totalHours, 1.5)
  assert.equal(byClass.byClass[0].classLabel, "K2B + K4")
  assert.equal(byClass.byClass[0].teachers[0].minutes, 90)

  const moneyKeys = Object.keys(result).concat(Object.keys(result.teachers[0] ?? {}))
  assert.equal(moneyKeys.some((key) => /mmk|rate|salary|pay/i.test(key)), false)
})

test("calculateTeachingHours keeps a teacher with several classes per day and totals subtotals", () => {
  const result = calculateTeachingHours(
    [
      thRecord({ sessionId: "s-1", startTime: "09:00", endTime: "10:00", classId: "c-k2b", classTitle: "K2B" }),
      thRecord({ sessionId: "s-2", startTime: "10:15", endTime: "11:15", classId: "c-k4", classTitle: "K4" }),
      thRecord({
        sessionId: "s-3",
        startTime: "11:30",
        endTime: "12:30",
        classId: "c-k4",
        classTitle: "K4",
        attendanceTeacherId: "t-2",
        attendanceTeacherName: "Teacher Two",
        scheduledTeacherId: "t-2",
        scheduledTeacherName: "Teacher Two",
        status: "LATE",
      }),
    ],
    TH_WINDOW,
  )

  assert.equal(result.summary.totalSessions, 3)
  assert.equal(result.summary.totalMinutes, 180)
  assert.equal(result.summary.totalHours, 3)
  assert.equal(result.teachers.length, 2)

  const grandFromTeachers = result.teachers.reduce((sum, teacher) => sum + teacher.minutes, 0)
  assert.equal(grandFromTeachers, result.summary.totalMinutes)
  const teacherOne = result.teachers.find((teacher) => teacher.teacherId === "t-1")
  const levelsFromTeacher = teacherOne.levels.reduce((sum, level) => sum + level.minutes, 0)
  assert.equal(levelsFromTeacher, teacherOne.minutes)
  const classesFromLevel = teacherOne.levels.flatMap((level) => level.classes)
  assert.equal(classesFromLevel.reduce((sum, clazz) => sum + clazz.minutes, 0), teacherOne.minutes)
})

test("calculateTeachingHours groups by the class level and labels mixed-level combined slots", () => {
  const result = calculateTeachingHours(
    [
      thRecord({ sessionId: "s-l1", classId: "c-l1", classTitle: "L1", levelId: "lvl-1", levelTitle: "Level 1" }),
      thRecord({ sessionId: "s-l2", startTime: "10:30", endTime: "11:30", classId: "c-l2", classTitle: "L2", levelId: "lvl-2", levelTitle: "Level 2" }),
      thRecord({ sessionId: "s-mix-a", startTime: "12:00", endTime: "13:00", classId: "c-l1b", classTitle: "L1B", levelId: "lvl-1", levelTitle: "Level 1" }),
      thRecord({ sessionId: "s-mix-b", startTime: "12:00", endTime: "13:00", classId: "c-l3", classTitle: "L3", levelId: "lvl-3", levelTitle: "Level 3" }),
    ],
    TH_WINDOW,
  )

  assert.equal(result.summary.totalSessions, 3)
  assert.equal(result.summary.hoursByLevel.length, 3)
  const levelTitles = result.summary.hoursByLevel.map((level) => level.levelTitle).sort()
  assert.deepEqual(levelTitles, ["Level 1", "Level 2", "Mixed levels"])

  const teacher = result.teachers[0]
  assert.equal(teacher.minutes, 210)
  assert.deepEqual(
    teacher.levels.map((level) => level.levelTitle).sort(),
    ["Level 1", "Level 2", "Mixed levels"],
  )
  assert.equal(teacher.levels.reduce((sum, level) => sum + level.minutes, 0), 210)
})

test("calculateTeachingHours applies teacher, level, class, subject, year and month filters", () => {
  const records = [
    thRecord({ sessionId: "s-1" }),
    thRecord({ sessionId: "s-2", startTime: "10:30", endTime: "11:30", attendanceTeacherId: "t-2", attendanceTeacherName: "Teacher Two", scheduledTeacherId: "t-2", scheduledTeacherName: "Teacher Two" }),
    thRecord({ sessionId: "s-3", startTime: "11:45", endTime: "12:45", levelId: "lvl-2", levelTitle: "Level 2", classId: "c-l2", classTitle: "L2", subjectId: "sub-phys", subjectTitle: "Physics", academicYearId: "yr-2", academicYearLabel: "2027-2028" }),
  ]

  assert.equal(calculateTeachingHours(records, { ...TH_WINDOW, teacherId: "t-2" }).summary.totalHours, 1)
  assert.equal(calculateTeachingHours(records, { ...TH_WINDOW, levelId: "lvl-2" }).summary.totalHours, 1)
  assert.equal(calculateTeachingHours(records, { ...TH_WINDOW, classId: "c-l2" }).summary.totalHours, 1)
  assert.equal(calculateTeachingHours(records, { ...TH_WINDOW, courseId: "sub-phys" }).summary.totalHours, 1)
  assert.equal(calculateTeachingHours(records, { ...TH_WINDOW, academicYearId: "yr-2" }).summary.totalHours, 1)
  assert.equal(calculateTeachingHours(records, TH_WINDOW).summary.totalHours, 3.5)

  const cutoff = calculateTeachingHours(
    [
      thRecord({ sessionId: "s-prev", date: "2026-11-26" }),
      thRecord({ sessionId: "s-to", date: "2026-12-25" }),
      thRecord({ sessionId: "s-next", date: "2026-12-26" }),
    ],
    { month: "2026-12", monthMode: "CUTOFF_26_25" },
  )
  assert.equal(cutoff.window.from, "2026-11-26")
  assert.equal(cutoff.window.to, "2026-12-25")
  assert.equal(cutoff.summary.totalHours, 3)
  assert.equal(cutoff.rows.length, 2)
})

test("resolveMonthWindow defaults to the calendar month and keeps the 26-25 cutoff optional", () => {
  const calendar = resolveMonthWindow({ month: "2026-02" })
  assert.deepEqual(calendar, {
    month: "2026-02",
    monthMode: "CALENDAR",
    from: "2026-02-01",
    to: "2026-02-28",
  })

  const cutoff = computeCutoffWindow("2026-01")
  assert.equal(cutoff.from, "2025-12-26")
  assert.equal(cutoff.to, "2026-01-25")

  assert.throws(() => resolveMonthWindow({ from: "2026-12-01" }), /from and to/)
  assert.throws(() => resolveMonthWindow({ month: "2026-13" }), /month must be YYYY-MM/)
})

test("buildTeachingHoursReport makes one small class table per class, titled by level", () => {
  const result = calculateTeachingHours(
    [
      thRecord({ sessionId: "s-1", startTime: "09:00", endTime: "10:30" }),
      thRecord({
        sessionId: "s-2",
        startTime: "10:45",
        endTime: "12:15",
        classId: "c-k4",
        classTitle: "K4",
      }),
    ],
    TH_WINDOW,
  )
  const report = buildTeachingHoursReport(result)

  assert.equal(report.teachers.length, 1)
  const teacher = report.teachers[0]
  assert.equal(teacher.classes.length, 2)
  assert.equal(teacher.sessions, 2)
  assert.equal(teacher.minutes, 180)
  assert.equal(teacher.hoursLabel, "3h")
  assert.equal(teacher.tableCount, 2)

  const titles = teacher.classes.map((table) => table.title)
  assert.deepEqual(titles, ["Level 1 — K2B", "Level 1 — K4"])
  assert.equal(teacher.classes[0].rows[0].timeLabel, "09:00–10:30")
  assert.equal(teacher.classes[0].rows[0].subjectTitle, "Math")
  assert.equal(teacher.classes[0].rows[0].status, "PRESENT")
  assert.equal(teacher.classes[0].rows[0].hours, 1.5)
  assert.equal(teacher.classes[1].hoursLabel, "1h 30m")
  assert.equal(report.appendix.length, 2)
})

test("buildTeachingHoursReport keeps a combined class as one table and one total", () => {
  const result = calculateTeachingHours(
    [
      thRecord({ sessionId: "s-a", classId: "c-k2b", classTitle: "K2B" }),
      thRecord({ sessionId: "s-b", classId: "c-k4", classTitle: "K4" }),
    ],
    TH_WINDOW,
  )
  const report = buildTeachingHoursReport(result)

  const teacher = report.teachers[0]
  assert.equal(teacher.classes.length, 1)
  assert.equal(teacher.classes[0].title, "Level 1 — K2B + K4")
  assert.equal(teacher.classes[0].classIds.length, 2)
  assert.equal(teacher.classes[0].sessions, 1)
  assert.equal(teacher.classes[0].hours, 1.5)
  assert.equal(teacher.hours, 1.5)
  assert.equal(teacher.tableCount, 1)
  assert.equal(teacher.classCount, 2)
})

test("buildTeachingHoursReport keeps ABSENT timetable lines with zero hours", () => {
  const result = calculateTeachingHours(
    [
      thRecord({ sessionId: "s-present", startTime: "09:00", endTime: "10:00" }),
      thRecord({
        sessionId: "s-absent",
        startTime: "10:15",
        endTime: "11:15",
        status: "ABSENT",
        classId: "c-k4",
        classTitle: "K4",
      }),
    ],
    TH_WINDOW,
  )
  const report = buildTeachingHoursReport(result)
  const teacher = report.teachers[0]

  assert.equal(teacher.classes.length, 2)
  const absentTable = teacher.classes.find((table) => table.classLabel === "K4")
  assert.equal(absentTable.rows[0].status, "ABSENT")
  assert.equal(absentTable.rows[0].counted, false)
  assert.equal(absentTable.rows[0].minutes, 0)
  assert.equal(absentTable.hours, 0)
  assert.equal(absentTable.records, 1)
  assert.equal(absentTable.sessions, 0)
  assert.equal(teacher.hours, 1)

  const reportKeys = JSON.stringify(report)
  assert.equal(/mmk|hourlyRate|salary/i.test(reportKeys), false)
})

function thExportReport() {
  return buildTeachingHoursReport(
    calculateTeachingHours(
      [
        thRecord({ sessionId: "s-1", startTime: "09:00", endTime: "10:30" }),
        thRecord({
          sessionId: "s-2",
          startTime: "10:45",
          endTime: "11:15",
          classId: "c-k4",
          classTitle: "K4",
          status: "ABSENT",
          minutesTaught: 0,
        }),
      ],
      TH_WINDOW,
    ),
  )
}

test("buildTeachingHoursPdf writes class tables and per-level hours without appendix or money fields", () => {
  const report = thExportReport()
  const { filename, buffer } = buildTeachingHoursPdf(report, "test-admin@hinthar.local")

  assert.match(filename, /^teaching-hours_.*\.pdf$/)
  const raw = buffer.toString("latin1")
  assert.ok(raw.startsWith("%PDF-1.4"))
  assert.ok(raw.includes("Level 1 - K2B"))
  assert.ok(raw.includes("Level 1 - K4"))
  assert.ok(raw.includes("Class subtotal"))
  assert.ok(raw.includes("Hours by level:"))
  assert.equal(raw.includes("Session detail appendix"), false)
  assert.ok(raw.includes("NOT MARKED") || raw.includes("ABSENT"))

  const text = buffer.toString("utf8")
  assert.equal(/mmk|hourly rate|salary|est pay/i.test(text), false)
})

test("buildTeachingHoursExcel writes Summary class tables without Appendix sheet", async () => {
  const report = thExportReport()
  const { filename, buffer } = await buildTeachingHoursExcel(report)
  assert.match(filename, /^teaching-hours_.*\.xlsx$/)

  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer)
  assert.deepEqual(
    wb.worksheets.map((ws) => ws.name),
    ["Summary"],
  )

  const summaryText = []
  wb.getWorksheet("Summary").eachRow((row) =>
    row.eachCell((cell) => summaryText.push(typeof cell.value === "string" ? cell.value : "")),
  )
  assert.ok(summaryText.some((value) => value === "Level 1 — K2B"))
  assert.ok(summaryText.some((value) => value === "Level 1 — K4"))
  assert.ok(summaryText.some((value) => value === "Class subtotal"))
  assert.ok(summaryText.some((value) => value === "Teacher total"))
  assert.ok(summaryText.some((value) => value.startsWith("Hours by level:")))

  assert.equal(summaryText.some((value) => /mmk|hourly rate|salary|est pay/i.test(value)), false)
})

function thPayrollTeachers(...rates) {
  return new Map(
    rates.map(([id, rate]) => [
      id,
      { id, teacherCode: `T-${id}`, fullName: `Teacher ${id}`, hourlyRate: rate },
    ]),
  )
}

test("buildPayrollHours pays marked sessions, zeroes ABSENT, and hides unmarked slots", () => {
  const result = calculateTeachingHours(
    [
      thRecord({ sessionId: "s-present", startTime: "09:00", endTime: "10:30" }),
      thRecord({
        sessionId: "s-absent",
        startTime: "10:45",
        endTime: "12:15",
        status: "ABSENT",
        minutesTaught: 0,
      }),
      thRecord({
        sessionId: "s-unmarked",
        startTime: "13:00",
        endTime: "14:00",
        status: "SCHEDULED",
        minutesTaught: null,
      }),
    ],
    TH_WINDOW,
  )

  const report = buildPayrollHours({
    result,
    campusBySession: new Map([
      ["s-present", "Shwe Padauk"],
      ["s-absent", "Shwe Hinthar"],
      ["s-unmarked", "Ywama"],
    ]),
    teachers: thPayrollTeachers(["t-1", 1000]),
  })

  assert.equal(report.rows.length, 2)
  assert.equal(report.rows.some((row) => row.sessionId === "s-unmarked"), false)
  assert.equal(report.totals.length, 1)
  const total = report.totals[0]
  assert.equal(total.sessions, 2)
  assert.equal(total.presentCount, 1)
  assert.equal(total.absentCount, 1)
  assert.equal(total.minutes, 90)
  assert.equal(total.hours, 1.5)
  assert.equal(total.exactHoursLabel, "1h 30m")
  assert.equal(total.totalPay, 1500)
  assert.equal(total.attendanceRate, 50)

  const padauk = report.campusBreakdown.find((row) => row.campus === "Shwe Padauk")
  const hinthar = report.campusBreakdown.find((row) => row.campus === "Shwe Hinthar")
  const ywama = report.campusBreakdown.find((row) => row.campus === "Ywama")
  assert.equal(padauk.minutes, 90)
  assert.equal(padauk.teacherCost, 1500)
  assert.equal(hinthar.minutes, 0)
  assert.equal(hinthar.teacherCost, 0)
  assert.equal(ywama.sessions, 0)
})

test("buildPayrollHours merges a combined class once and filters by campus", () => {
  const result = calculateTeachingHours(
    [
      thRecord({ sessionId: "s-k2b", classId: "c-k2b", classTitle: "K2B" }),
      thRecord({ sessionId: "s-k4", classId: "c-k4", classTitle: "K4" }),
      thRecord({
        sessionId: "s-two",
        attendanceTeacherId: "t-2",
        attendanceTeacherCode: "T-002",
        attendanceTeacherName: "Teacher t-2",
        scheduledTeacherId: "t-2",
        scheduledTeacherName: "Teacher t-2",
        startTime: "11:00",
        endTime: "12:00",
        status: "ABSENT",
        minutesTaught: 0,
      }),
    ],
    TH_WINDOW,
  )

  const report = buildPayrollHours({
    result,
    campusBySession: new Map([
      ["s-k2b", "Shwe Padauk"],
      ["s-two", "Shwe Hinthar"],
    ]),
    teachers: thPayrollTeachers(["t-1", 1000], ["t-2", 2000]),
  })

  assert.equal(report.rows.length, 2)
  const combined = report.rows.find((row) => row.sessionId === "s-k2b")
  assert.equal(combined.classLabel, "K2B + K4")
  assert.equal(combined.isCombined, true)
  assert.equal(combined.minutesTaught, 90)
  assert.equal(report.totals.reduce((sum, row) => sum + row.minutes, 0), 90)

  const filtered = buildPayrollHours({
    result,
    campusBySession: new Map([
      ["s-k2b", "Shwe Padauk"],
      ["s-two", "Shwe Hinthar"],
    ]),
    teachers: thPayrollTeachers(["t-1", 1000], ["t-2", 2000]),
    campusFilter: " shwe padauk ",
  })
  assert.equal(filtered.rows.length, 1)
  assert.equal(filtered.totals.length, 1)
  assert.equal(filtered.totals[0].teacherId, "t-1")
  assert.equal(filtered.totals[0].minutes, 90)
  assert.equal(filtered.campusBreakdown.length, 3)
})

test("buildPayrollHours credits a substituted session to the substitute as present", () => {
  const result = calculateTeachingHours(
    [
      thRecord({
        sessionId: "s-sub",
        status: "SUBSTITUTED",
        scheduledTeacherId: "t-original",
        scheduledTeacherName: "Original Teacher",
        actualTeacherId: "t-cover",
        actualTeacherCode: "T-099",
        actualTeacherName: "Cover Teacher",
        attendanceTeacherId: "t-cover",
        attendanceTeacherCode: "T-099",
        attendanceTeacherName: "Cover Teacher",
      }),
    ],
    TH_WINDOW,
  )

  const report = buildPayrollHours({
    result,
    campusBySession: new Map([["s-sub", "Shwe Padauk"]]),
    teachers: thPayrollTeachers(["t-cover", 900]),
  })

  assert.equal(report.totals.length, 1)
  assert.equal(report.totals[0].teacherId, "t-cover")
  assert.equal(report.totals[0].presentCount, 1)
  assert.equal(report.totals[0].attendanceRate, 100)
  assert.equal(report.totals[0].totalPay, 1350)
})

test("buildPayrollHours applies per-person and per-level hourly rates with default fallback", () => {
  const result = calculateTeachingHours(
    [
      thRecord({
        sessionId: "s-a1",
        date: "2026-12-01",
        levelId: "lvl-a",
        levelTitle: "A-Level",
        classId: "cls-a1",
        classTitle: "A1",
      }),
      thRecord({
        sessionId: "s-o1",
        date: "2026-12-02",
        levelId: "lvl-o",
        levelTitle: "O-Level",
        classId: "cls-o1",
        classTitle: "O1",
      }),
      thRecord({
        sessionId: "s-ig1",
        date: "2026-12-03",
        levelId: "lvl-ig",
        levelTitle: "IGCSE",
        classId: "cls-ig1",
        classTitle: "IG1",
      }),
    ],
    TH_WINDOW,
  )

  const teachers = new Map([
    [
      "t-1",
      {
        id: "t-1",
        teacherCode: "TCH-1",
        fullName: "Teacher One",
        hourlyRate: 20000,
        levelRates: [
          { levelId: "lvl-a", levelTitle: "A-Level", hourlyRate: 40000 },
          { levelId: "lvl-o", levelTitle: "O-Level", hourlyRate: 30000 },
        ],
      },
    ],
  ])

  const report = buildPayrollHours({
    result,
    campusBySession: new Map([
      ["s-a1", "Shwe Padauk"],
      ["s-o1", "Shwe Padauk"],
      ["s-ig1", "Shwe Padauk"],
    ]),
    teachers,
  })

  assert.equal(report.totals.length, 1)
  const total = report.totals[0]
  // 1.5h * 40,000 + 1.5h * 30,000 + 1.5h * 20,000 (fallback) = 60,000 + 45,000 + 30,000 = 135,000
  assert.equal(total.totalPay, 135000)
  assert.equal(total.byLevel.length, 3)
  assert.equal(total.byLevel.find((l) => l.levelId === "lvl-a").totalPay, 60000)
  assert.equal(total.byLevel.find((l) => l.levelId === "lvl-o").totalPay, 45000)
  assert.equal(total.byLevel.find((l) => l.levelId === "lvl-ig").totalPay, 30000)
})

test("buildTeachingHoursPdf and buildTeachingHoursExcel include per-level hours and omit appendix and helper text", async () => {
  const result = calculateTeachingHours(
    [
      thRecord({
        sessionId: "s-a1",
        date: "2026-12-01",
        levelId: "lvl-a",
        levelTitle: "A-Level",
        classId: "cls-a1",
        classTitle: "A1",
      }),
      thRecord({
        sessionId: "s-o1",
        date: "2026-12-02",
        levelId: "lvl-o",
        levelTitle: "O-Level",
        classId: "cls-o1",
        classTitle: "O1",
      }),
    ],
    TH_WINDOW,
  )

  const report = buildTeachingHoursReport(result)
  assert.equal(report.teachers.length, 1)
  assert.equal(report.teachers[0].hoursByLevel.length, 2)
  assert.equal(report.teachers[0].hoursByLevel[0].levelTitle, "A-Level")
  assert.equal(report.teachers[0].hoursByLevel[0].hours, 1.5)
  assert.equal(report.teachers[0].hoursByLevel[1].levelTitle, "O-Level")
  assert.equal(report.teachers[0].hoursByLevel[1].hours, 1.5)

  const pdf = buildTeachingHoursPdf(report, "Student Service")
  const pdfText = pdf.buffer.toString("latin1")
  assert.equal(pdfText.includes("Session detail appendix"), false)
  assert.equal(pdfText.includes("PRESENT, LATE and SUBSTITUTE count"), false)
  assert.equal(pdfText.includes("Hours by level:"), true)

  const excel = await buildTeachingHoursExcel(report)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(excel.buffer)
  assert.equal(wb.worksheets.length, 1)
  assert.equal(wb.getWorksheet("Appendix"), undefined)
  const summarySheet = wb.getWorksheet("Summary")
  let hasLevelSummary = false
  let hasRuleNote = false
  summarySheet.eachRow((row) => {
    const val = String(row.getCell(1).value ?? "")
    if (val.includes("Hours by level:")) hasLevelSummary = true
    if (val.includes("PRESENT, LATE and SUBSTITUTE count")) hasRuleNote = true
  })
  assert.equal(hasLevelSummary, true)
  assert.equal(hasRuleNote, false)
})
