import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import path from "node:path"
import bcrypt from "bcryptjs"
import { PrismaClient, StaffRole } from "@prisma/client"

const PORT = process.env.SMOKE_PORT || "8099"
const BASE_URL = `http://127.0.0.1:${PORT}/api/v1`
const HEALTH_URL = `http://127.0.0.1:${PORT}/api/docs`

const SMOKE_PASSWORD = "SmokeTestPassword123!"
const SMOKE_SA_EMAIL = "smoke-superadmin@test.hinthar.local"
const SMOKE_ADMIN_EMAIL = "smoke-admin@test.hinthar.local"
const SMOKE_CREATED_STAFF_EMAIL = "smoke-created-admin@test.hinthar.local"
const SMOKE_CREATED_SA_EMAIL = "smoke-created-sa@test.hinthar.local"

const prisma = new PrismaClient()

async function seedSmokeAccounts() {
  const passwordHash = await bcrypt.hash(SMOKE_PASSWORD, 10)
  await prisma.staffUser.upsert({
    where: { email: SMOKE_SA_EMAIL },
    update: { passwordHash, role: StaffRole.SUPER_ADMIN, isActive: true },
    create: {
      email: SMOKE_SA_EMAIL,
      passwordHash,
      name: "Smoke Super Admin",
      role: StaffRole.SUPER_ADMIN,
      isActive: true,
    },
  })
  await prisma.staffUser.upsert({
    where: { email: SMOKE_ADMIN_EMAIL },
    update: { passwordHash, role: StaffRole.ADMIN, isActive: true },
    create: {
      email: SMOKE_ADMIN_EMAIL,
      passwordHash,
      name: "Smoke Standard Admin",
      role: StaffRole.ADMIN,
      isActive: true,
    },
  })
}

async function cleanupSmokeAccounts() {
  const emails = [
    SMOKE_SA_EMAIL,
    SMOKE_ADMIN_EMAIL,
    SMOKE_CREATED_STAFF_EMAIL,
    SMOKE_CREATED_SA_EMAIL,
  ]
  const users = await prisma.staffUser.findMany({
    where: { email: { in: emails } },
    select: { id: true },
  })
  const ids = users.map((u) => u.id)
  if (ids.length > 0) {
    await prisma.refreshToken.deleteMany({ where: { staffUserId: { in: ids } } })
    await prisma.loginOtp.deleteMany({ where: { staffUserId: { in: ids } } })
    await prisma.staffUser.deleteMany({ where: { id: { in: ids } } })
  }
  await prisma.auditLog.deleteMany({
    where: { actorEmail: { in: emails } },
  })
  await prisma.course.deleteMany({
    where: { courseCode: "SMOKE-SOFT-DEL" },
  })
  const smokeStudent = await prisma.student.findUnique({
    where: { uniqueCode: "SMOKE-STU-01" },
    select: { id: true },
  })
  if (smokeStudent) {
    await prisma.notification.deleteMany({ where: { studentId: smokeStudent.id } })
    await prisma.checkIn.deleteMany({ where: { studentId: smokeStudent.id } })
    await prisma.student.delete({ where: { id: smokeStudent.id } })
  }
  await prisma.parent.deleteMany({
    where: { parentCode: "SMOKE-PAR-01" },
  })
}

async function waitForServer(timeoutMs = 20_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(HEALTH_URL)
      if (res.ok) return
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 400))
  }
  throw new Error(`Backend did not become ready at ${HEALTH_URL} within ${timeoutMs}ms`)
}

async function request(route, options = {}) {
  const res = await fetch(`${BASE_URL}${route}`, options)
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = text
  }
  return { status: res.status, json }
}

async function login(email, password = "ChangeMe123!") {
  const { status, json } = await request("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  })
  assert.equal(status, 201, `Expected 201 on login for ${email}, got ${status}`)
  assert.ok(json?.accessToken, `Missing accessToken for ${email}`)
  return json.accessToken
}

async function runChecks() {
  // 1. Unauthenticated access must fail with 401
  for (const route of ["/student-management", "/students", "/attendance/roll", "/academics/years"]) {
    const { status } = await request(route)
    assert.equal(status, 401, `Expected 401 unauthenticated for ${route}, got ${status}`)
  }

  // 2. Retired admin@hinthar.edu.mm MUST fail with 401
  const retiredAttempt = await request("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@hinthar.edu.mm", password: "ChangeMe123!" }),
  })
  assert.equal(retiredAttempt.status, 401, "Retired admin@hinthar.edu.mm must return 401")

  // 3. Role-scoped tokens (SUPER_ADMIN, ADMIN, GATE_KIOSK, RECEPTION)
  const [superAdminToken, adminToken, gateToken, receptionToken] = await Promise.all([
    login(SMOKE_SA_EMAIL, SMOKE_PASSWORD),
    login(SMOKE_ADMIN_EMAIL, SMOKE_PASSWORD),
    login("gate@hinthar.edu.mm"),
    login("reception@hinthar.edu.mm"),
  ])

  const saHeaders = {
    Authorization: `Bearer ${superAdminToken}`,
    "Content-Type": "application/json",
  }
  const adminHeaders = {
    Authorization: `Bearer ${adminToken}`,
    "Content-Type": "application/json",
  }

  // 4. Invalid / forged Bearer token must fail with 401
  const badAuth = await request("/auth/me", {
    headers: { Authorization: "Bearer invalid.jwt.token" },
  })
  assert.equal(badAuth.status, 401, `Expected 401 for invalid token, got ${badAuth.status}`)

  // 5. RBAC & Two-Place SUPER_ADMIN Account Creation Enforcement
  const gateAdminAttempt = await request("/student-management", {
    headers: { Authorization: `Bearer ${gateToken}` },
  })
  assert.equal(gateAdminAttempt.status, 403, "Expected 403 for GATE_KIOSK on /student-management")

  const receptionPending = await request("/attendance/pending", {
    headers: { Authorization: `Bearer ${receptionToken}` },
  })
  assert.equal(receptionPending.status, 200, "Expected 200 for RECEPTION on /attendance/pending")

  // Regular ADMIN cannot access /auth/staff or /auth/super-admins (SUPER_ADMIN only)
  const adminStaffAttempt = await request("/auth/staff", { headers: adminHeaders })
  assert.equal(adminStaffAttempt.status, 403, "Regular ADMIN must get 403 on /auth/staff")

  const adminSaAttempt = await request("/auth/super-admins", { headers: adminHeaders })
  assert.equal(adminSaAttempt.status, 403, "Regular ADMIN must get 403 on /auth/super-admins")

  // SUPER_ADMIN cannot create SUPER_ADMIN from Place 1 (/auth/staff)
  const wrongPlaceSa = await request("/auth/staff", {
    method: "POST",
    headers: saHeaders,
    body: JSON.stringify({
      email: SMOKE_CREATED_SA_EMAIL,
      name: "Wrong Place SA",
      password: SMOKE_PASSWORD,
      role: "SUPER_ADMIN",
    }),
  })
  assert.equal(wrongPlaceSa.status, 403, "POST /auth/staff must reject SUPER_ADMIN creation")

  // SUPER_ADMIN creates ADMIN from Place 1 (/auth/staff)
  const createdAdmin = await request("/auth/staff", {
    method: "POST",
    headers: saHeaders,
    body: JSON.stringify({
      email: SMOKE_CREATED_STAFF_EMAIL,
      name: "Created Admin",
      password: SMOKE_PASSWORD,
      role: "ADMIN",
    }),
  })
  assert.equal(createdAdmin.status, 201, "SUPER_ADMIN must create ADMIN via POST /auth/staff")

  // SUPER_ADMIN creates SUPER_ADMIN from Place 2 (/auth/super-admins) with password re-check
  const badPwSa = await request("/auth/super-admins", {
    method: "POST",
    headers: saHeaders,
    body: JSON.stringify({
      email: SMOKE_CREATED_SA_EMAIL,
      name: "Created Super Admin",
      password: SMOKE_PASSWORD,
      currentPassword: "WrongPassword999!",
    }),
  })
  assert.equal(badPwSa.status, 401, "POST /auth/super-admins must reject wrong currentPassword")

  const createdSa = await request("/auth/super-admins", {
    method: "POST",
    headers: saHeaders,
    body: JSON.stringify({
      email: SMOKE_CREATED_SA_EMAIL,
      name: "Created Super Admin",
      password: SMOKE_PASSWORD,
      currentPassword: SMOKE_PASSWORD,
    }),
  })
  assert.equal(createdSa.status, 201, "SUPER_ADMIN must create SUPER_ADMIN via POST /auth/super-admins")

  // 6. SUPER_ADMIN inherits operational ADMIN access & QR payload trim
  const sm = await request("/student-management", { headers: saHeaders })
  assert.equal(sm.status, 200)
  assert.ok(Array.isArray(sm.json) && sm.json.length > 0, "Expected non-empty student-management list")
  assert.equal("qrCodeData" in sm.json[0], false, "student-management list must omit qrCodeData")
  assert.ok(sm.json[0].checkInToken, "student-management list must keep checkInToken")

  const st = await request("/students", { headers: adminHeaders })
  assert.equal(st.status, 200)
  assert.ok(Array.isArray(st.json?.students) && st.json.students.length > 0)
  assert.equal("qrCodeData" in st.json.students[0], false, "/students must omit qrCodeData")

  const roll = await request("/attendance/roll", { headers: adminHeaders })
  assert.equal(roll.status, 200)
  assert.ok(Array.isArray(roll.json?.roll) && roll.json.roll.length > 0)

  const qr = await request(`/student-management/${sm.json[0].id}/qr`, { headers: saHeaders })
  assert.equal(qr.status, 200)
  assert.ok(
    typeof qr.json?.qrCodeData === "string" && qr.json.qrCodeData.startsWith("data:image/"),
    "On-demand /qr endpoint must return data:image/* qrCodeData",
  )

  // 7. Soft-delete preserves rows (`Course.deletedAt != null`, excluded from GET /courses)
  const tempCourseRes = await request("/courses", {
    method: "POST",
    headers: saHeaders,
    body: JSON.stringify({ courseCode: "SMOKE-SOFT-DEL", title: "Smoke Soft Delete Course" }),
  })
  assert.equal(tempCourseRes.status, 201, "Expected 201 creating temporary course")
  const tempCourseId = tempCourseRes.json?.id
  assert.ok(tempCourseId, "Expected temporary course id")

  const delCourseRes = await request(`/courses/${tempCourseId}`, {
    method: "DELETE",
    headers: saHeaders,
  })
  assert.equal(delCourseRes.status, 200, "Expected 200 soft-deleting temporary course")

  const dbCourse = await prisma.course.findUnique({ where: { id: tempCourseId } })
  assert.ok(dbCourse?.deletedAt, "Soft-deleted course must remain in DB with deletedAt set")

  const activeCourses = await request("/courses", { headers: saHeaders })
  assert.equal(
    activeCourses.json?.some((c) => c.id === tempCourseId),
    false,
    "Soft-deleted course must be excluded from GET /courses",
  )

  // 8. CheckIn commit creates GATE_ARRIVAL parent notification & CheckIn soft-delete preserves row
  const smokeParent = await prisma.parent.upsert({
    where: { parentCode: "SMOKE-PAR-01" },
    update: { name: "Smoke Guardian", deletedAt: null },
    create: { parentCode: "SMOKE-PAR-01", name: "Smoke Guardian" },
  })
  const smokeStudent = await prisma.student.upsert({
    where: { uniqueCode: "SMOKE-STU-01" },
    update: { name: "Smoke Student", parentId: smokeParent.id, isFrozen: false, deletedAt: null },
    create: {
      uniqueCode: "SMOKE-STU-01",
      name: "Smoke Student",
      checkInToken: "tok_smoke_stu_01",
      parentId: smokeParent.id,
    },
  })

  const receptionHeaders = {
    Authorization: `Bearer ${receptionToken}`,
    "Content-Type": "application/json",
  }
  const commitRes = await request("/attendance/commit", {
    method: "POST",
    headers: receptionHeaders,
    body: JSON.stringify({
      studentId: smokeStudent.id,
      checkInType: "qr",
      date: "2099-12-31",
    }),
  })
  assert.equal(commitRes.status, 201, "RECEPTION must commit CheckIn with 201")
  const checkInId = commitRes.json?.id
  assert.ok(checkInId, "Expected CheckIn id from commit")

  const gateNotif = await prisma.notification.findFirst({
    where: { parentId: smokeParent.id, studentId: smokeStudent.id, type: "GATE_ARRIVAL" },
  })
  assert.ok(gateNotif, "CheckIn commit must create GATE_ARRIVAL Notification for linked parent")

  const delCheckInRes = await request(`/attendance/records/${checkInId}`, {
    method: "DELETE",
    headers: saHeaders,
  })
  assert.equal(delCheckInRes.status, 200, "Expected 200 soft-deleting CheckIn record")

  const dbCheckIn = await prisma.checkIn.findUnique({ where: { id: checkInId } })
  assert.ok(dbCheckIn?.deletedAt, "Soft-deleted CheckIn must remain in DB with deletedAt set")

  // Verify kthu00415@gmail.com is SUPER_ADMIN in DB
  const founder = await prisma.staffUser.findUnique({ where: { email: "kthu00415@gmail.com" } })
  assert.equal(founder?.role, "SUPER_ADMIN", "kthu00415@gmail.com must be SUPER_ADMIN")

  console.log(
    `PASS: All smoke checks passed against ${BASE_URL} (${sm.json.length} students, two-place SUPER_ADMIN, soft-delete & GATE_ARRIVAL verified)`,
  )
}

async function main() {
  await cleanupSmokeAccounts()
  await seedSmokeAccounts()

  const child = spawn("node", ["dist/main.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, PORT, OTP_ENABLED: "false" },
    stdio: "pipe",
  })

  try {
    await waitForServer()
    await runChecks()
  } finally {
    if (!child.killed) {
      child.kill("SIGTERM")
    }
    await cleanupSmokeAccounts()
    await prisma.$disconnect()
  }
}

main().catch((err) => {
  console.error("FAIL:", err.message)
  process.exit(1)
})
