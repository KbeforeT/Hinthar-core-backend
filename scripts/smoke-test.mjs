import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import path from "node:path"

const PORT = process.env.SMOKE_PORT || "8099"
const BASE_URL = `http://127.0.0.1:${PORT}/api/v1`
const HEALTH_URL = `http://127.0.0.1:${PORT}/api/docs`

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

  // 2. Role-scoped tokens
  const [adminToken, gateToken, receptionToken] = await Promise.all([
    login("admin@hinthar.edu.mm"),
    login("gate@hinthar.edu.mm"),
    login("reception@hinthar.edu.mm"),
  ])

  // 3. Invalid / forged Bearer token must fail with 401
  const badAuth = await request("/auth/me", {
    headers: { Authorization: "Bearer invalid.jwt.token" },
  })
  assert.equal(badAuth.status, 401, `Expected 401 for invalid token, got ${badAuth.status}`)

  // 4. RBAC enforcement
  const gateAdminAttempt = await request("/student-management", {
    headers: { Authorization: `Bearer ${gateToken}` },
  })
  assert.equal(gateAdminAttempt.status, 403, `Expected 403 for GATE_KIOSK on /student-management, got ${gateAdminAttempt.status}`)

  const receptionPending = await request("/attendance/pending", {
    headers: { Authorization: `Bearer ${receptionToken}` },
  })
  assert.equal(receptionPending.status, 200, `Expected 200 for RECEPTION on /attendance/pending, got ${receptionPending.status}`)

  // 5. P1 QR payload trim + on-demand QR endpoint
  const adminHeaders = { Authorization: `Bearer ${adminToken}` }
  const sm = await request("/student-management", { headers: adminHeaders })
  assert.equal(sm.status, 200)
  assert.ok(Array.isArray(sm.json) && sm.json.length > 0, "Expected non-empty student-management list")
  assert.equal("qrCodeData" in sm.json[0], false, "student-management list must omit qrCodeData")
  assert.ok(sm.json[0].checkInToken, "student-management list must keep checkInToken")

  const st = await request("/students", { headers: adminHeaders })
  assert.equal(st.status, 200)
  assert.ok(Array.isArray(st.json?.students) && st.json.students.length > 0)
  assert.equal("qrCodeData" in st.json.students[0], false, "/students must omit qrCodeData")
  assert.ok(st.json.students[0].checkInToken, "/students must keep checkInToken")

  const roll = await request("/attendance/roll", { headers: adminHeaders })
  assert.equal(roll.status, 200)
  assert.ok(Array.isArray(roll.json?.roll) && roll.json.roll.length > 0)
  assert.equal("qrCodeData" in roll.json.roll[0], false, "/attendance/roll must omit qrCodeData")
  assert.ok(roll.json.roll[0].checkInToken, "/attendance/roll must keep checkInToken")

  const qr = await request(`/student-management/${sm.json[0].id}/qr`, { headers: adminHeaders })
  assert.equal(qr.status, 200)
  assert.ok(
    typeof qr.json?.qrCodeData === "string" && qr.json.qrCodeData.startsWith("data:image/"),
    "On-demand /qr endpoint must return data:image/* qrCodeData"
  )
  assert.equal(qr.json.checkInToken, sm.json[0].checkInToken)

  console.log(`PASS: All smoke checks passed against ${BASE_URL} (${sm.json.length} students verified)`)
}

async function main() {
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
  }
}

main().catch((err) => {
  console.error("FAIL:", err)
  process.exit(1)
})
