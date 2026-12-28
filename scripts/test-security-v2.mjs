import test from "node:test"
import assert from "node:assert/strict"
import { BadRequestException, ForbiddenException } from "@nestjs/common"
import { PlacementApprovalStatus, UserRole } from "@prisma/client"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)

const { getJwtSecret } = require("../dist/common/jwt-auth.guard.js")
const { ExamsService } = require("../dist/exams/exams.module.js")
const { CheckInService } = require("../dist/checkin/checkin.module.js")
const { PayrollService } = require("../dist/payroll/payroll.module.js")
const { AdmissionsService } = require("../dist/admissions/admissions.module.js")

// 1. JWT_SECRET required at startup
test("getJwtSecret throws when JWT_SECRET is missing or blank", () => {
  const prev = process.env.JWT_SECRET
  try {
    delete process.env.JWT_SECRET
    assert.throws(() => getJwtSecret(), /JWT_SECRET/i)

    process.env.JWT_SECRET = "   "
    assert.throws(() => getJwtSecret(), /JWT_SECRET/i)

    process.env.JWT_SECRET = "test-secret-value-at-least-32-chars-long!"
    const secret = getJwtSecret()
    assert.ok(secret instanceof Uint8Array && secret.byteLength > 0)
  } finally {
    if (prev === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = prev
  }
})

// 2. Exam marks scoping for STUDENT and PARENT
test("ExamsService.listMarks scopes STUDENT to their own marks and blocks others", async () => {
  let lastWhere = null
  const mockPrisma = {
    student: {
      findUnique: async ({ where }) => (where.userId === "u-stu-1" ? { id: "stu-1" } : null),
    },
    examMark: {
      findMany: async ({ where }) => {
        lastWhere = where
        return [{ id: "m-1", studentId: "stu-1" }]
      },
    },
  }
  const svc = new ExamsService(mockPrisma)
  const studentUser = { id: "u-stu-1", email: "s1@test.com", role: UserRole.STUDENT, tokenVersion: 1 }

  await svc.listMarks(studentUser)
  assert.equal(lastWhere.studentId, "stu-1")

  await assert.rejects(() => svc.listMarks(studentUser, "stu-other"), ForbiddenException)
})

test("ExamsService.listMarks scopes PARENT to their children and blocks other students", async () => {
  let lastWhere = null
  const mockPrisma = {
    parent: {
      findUnique: async ({ where }) =>
        where.userId === "u-par-1" ? { id: "par-1", students: [{ id: "stu-1" }, { id: "stu-2" }] } : null,
    },
    examMark: {
      findMany: async ({ where }) => {
        lastWhere = where
        return []
      },
    },
  }
  const svc = new ExamsService(mockPrisma)
  const parentUser = { id: "u-par-1", email: "p1@test.com", role: UserRole.PARENT, tokenVersion: 1 }

  await svc.listMarks(parentUser)
  assert.deepEqual(lastWhere.studentId, { in: ["stu-1", "stu-2"] })

  await svc.listMarks(parentUser, "stu-2")
  assert.equal(lastWhere.studentId, "stu-2")

  await assert.rejects(() => svc.listMarks(parentUser, "stu-other"), ForbiddenException)
})

// 3. Check-in scoping for STUDENT and PARENT
test("CheckInService.list scopes STUDENT to their own check-ins", async () => {
  let lastWhere = null
  const mockPrisma = {
    student: {
      findUnique: async ({ where }) => (where.userId === "u-stu-1" ? { id: "stu-1" } : null),
    },
    checkIn: {
      findMany: async ({ where }) => {
        lastWhere = where
        return []
      },
    },
  }
  const svc = new CheckInService(mockPrisma)
  await svc.list({ id: "u-stu-1", email: "s1@test.com", role: UserRole.STUDENT, tokenVersion: 1 }, "2026-12-28")
  assert.equal(lastWhere.studentId, "stu-1")
  assert.equal(lastWhere.checkinDate, "2026-12-28")
})

test("CheckInService.list scopes PARENT to their children's check-ins", async () => {
  let lastWhere = null
  const mockPrisma = {
    parent: {
      findUnique: async ({ where }) =>
        where.userId === "u-par-1" ? { id: "par-1", students: [{ id: "stu-1" }] } : null,
    },
    checkIn: {
      findMany: async ({ where }) => {
        lastWhere = where
        return []
      },
    },
  }
  const svc = new CheckInService(mockPrisma)
  await svc.list({ id: "u-par-1", email: "p1@test.com", role: UserRole.PARENT, tokenVersion: 1 })
  assert.deepEqual(lastWhere.studentId, { in: ["stu-1"] })
})

// 4. Payroll / rates / teaching-hours scoping for TEACHER
test("PayrollService scopes TEACHER to their own rates, teaching hours, and payroll", async () => {
  const seen = {}
  const mockPrisma = {
    teacher: {
      findUnique: async ({ where }) => (where.userId === "u-t-1" ? { id: "t-1" } : null),
    },
    teacherLevelRate: {
      findMany: async ({ where }) => {
        seen.rates = where
        return []
      },
    },
    teacherAttendance: {
      findMany: async ({ where }) => {
        seen.hours = where
        return []
      },
    },
    payroll: {
      findMany: async ({ where }) => {
        seen.payroll = where
        return []
      },
    },
  }
  const svc = new PayrollService(mockPrisma)
  const teacherUser = { id: "u-t-1", email: "t1@test.com", role: UserRole.TEACHER, tokenVersion: 1 }

  await svc.listRates(teacherUser)
  assert.equal(seen.rates.teacherId, "t-1")
  await assert.rejects(() => svc.listRates(teacherUser, "t-other"), ForbiddenException)

  await svc.getTeachingHours(teacherUser, { month: "2026-12" })
  assert.equal(seen.hours.teacherId, "t-1")
  await assert.rejects(() => svc.getTeachingHours(teacherUser, { teacherId: "t-other" }), ForbiddenException)

  await svc.listPayrolls(teacherUser)
  assert.equal(seen.payroll.teacherId, "t-1")
  await assert.rejects(() => svc.listPayrolls(teacherUser, "t-other"), ForbiddenException)
})

// 5. Teacher mark entry: only as themselves and only for subjects they teach; Academic allowed
test("ExamsService.enterMark restricts TEACHER to self and scheduled subjects, allows ACADEMIC", async () => {
  let saved = null
  const mockPrisma = {
    teacher: {
      findUnique: async ({ where }) => (where.userId === "u-t-1" ? { id: "t-1" } : null),
    },
    examTimetable: {
      findUnique: async ({ where }) =>
        where.id === "tt-math" ? { id: "tt-math", subjectId: "sub-math" } : { id: "tt-eng", subjectId: "sub-eng" },
    },
    schedule: {
      findFirst: async ({ where }) =>
        where.teacherId === "t-1" && where.subjectId === "sub-math" ? { id: "sch-1" } : null,
    },
    examMark: {
      upsert: async (args) => {
        saved = args
        return args.create
      },
    },
  }
  const svc = new ExamsService(mockPrisma)
  const teacherUser = { id: "u-t-1", email: "t1@test.com", role: UserRole.TEACHER, tokenVersion: 1 }
  const academicUser = { id: "u-ac-1", email: "ac1@test.com", role: UserRole.ACADEMIC, tokenVersion: 1 }

  // Teacher cannot impersonate another teacher
  await assert.rejects(
    () => svc.enterMark(teacherUser, { examTimetableId: "tt-math", studentId: "stu-1", gradedByTeacherId: "t-other", score: 85 }),
    ForbiddenException,
  )

  // Teacher cannot enter marks for a subject they do not teach
  await assert.rejects(
    () => svc.enterMark(teacherUser, { examTimetableId: "tt-eng", studentId: "stu-1", score: 85 }),
    ForbiddenException,
  )

  // Teacher succeeds for their own scheduled subject (auto-uses teacher.id)
  await svc.enterMark(teacherUser, { examTimetableId: "tt-math", studentId: "stu-1", score: 92 })
  assert.equal(saved.create.gradedByTeacherId, "t-1")
  assert.equal(saved.create.grade, "A*")

  // Academic can enter marks with explicit gradedByTeacherId
  await svc.enterMark(academicUser, { examTimetableId: "tt-eng", studentId: "stu-1", gradedByTeacherId: "t-2", score: 75 })
  assert.equal(saved.create.gradedByTeacherId, "t-2")
  assert.equal(saved.create.grade, "B")

  // Academic must provide gradedByTeacherId
  await assert.rejects(
    () => svc.enterMark(academicUser, { examTimetableId: "tt-eng", studentId: "stu-1", score: 75 }),
    BadRequestException,
  )
})

// 6. Public application form never trusts studentId or isOldStudent
test("AdmissionsService.submitApplication ignores untrusted studentId and isOldStudent", async () => {
  let createdData = null
  const mockPrisma = {
    placementTest: {
      findUnique: async () => ({
        id: "pt-1",
        approvalStatus: PlacementApprovalStatus.APPROVED,
        application: null,
      }),
    },
    application: {
      create: async ({ data }) => {
        createdData = data
        return { id: "app-1", ...data }
      },
    },
  }
  const svc = new AdmissionsService(mockPrisma)
  await svc.submitApplication({
    placementTestId: "pt-1",
    studentId: "spoofed-student-id",
    isOldStudent: true,
    note: "hello",
  })
  assert.equal(createdData.studentId, null)
  assert.equal(createdData.isOldStudent, false)
})
