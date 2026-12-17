import test from "node:test"
import assert from "node:assert/strict"
import { ForbiddenException, UnauthorizedException } from "@nestjs/common"
import { Reflector } from "@nestjs/core"
import { StaffRole } from "@prisma/client"
import { SignJWT } from "jose"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)

// Set a valid ephemeral test secret before loading guard modules
process.env.JWT_SECRET = "ephemeral-test-secret-for-guard-unit-tests-at-least-48-chars!"

const { RolesGuard } = require("../dist/common/guards/roles.guard.js")
const { JwtAuthGuard } = require("../dist/common/guards/jwt-auth.guard.js")
const { PortalJwtGuard } = require("../dist/common/guards/portal-jwt.guard.js")
const { ScopeGuard } = require("../dist/common/guards/scope.guard.js")
const { getJwtSecret } = require("../dist/common/jwt-secret.js")

function makeContext(req) {
  return {
    getHandler: () => () => {},
    getClass: () => class TestController {},
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  }
}

function makeRolesGuard(requiredRoles) {
  const reflector = new Reflector()
  reflector.getAllAndOverride = () => requiredRoles
  return new RolesGuard(reflector)
}

test("RolesGuard denies route when @Roles metadata is missing (fail-closed)", () => {
  const guard = makeRolesGuard(undefined)
  assert.throws(
    () => guard.canActivate(makeContext({ user: { role: StaffRole.SUPER_ADMIN } })),
    ForbiddenException,
  )
})

test("RolesGuard allows SUPER_ADMIN on routes permitting ADMIN", () => {
  const guard = makeRolesGuard([StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN])
  assert.equal(guard.canActivate(makeContext({ user: { role: StaffRole.SUPER_ADMIN } })), true)
})

test("RolesGuard denies ADMIN on routes strictly requiring SUPER_ADMIN", () => {
  const guard = makeRolesGuard([StaffRole.SUPER_ADMIN])
  assert.throws(
    () => guard.canActivate(makeContext({ user: { role: StaffRole.ADMIN } })),
    ForbiddenException,
  )
  assert.equal(guard.canActivate(makeContext({ user: { role: StaffRole.SUPER_ADMIN } })), true)
})

test("RolesGuard denies operational role outside allowed list", () => {
  const guard = makeRolesGuard([StaffRole.RECEPTION])
  assert.throws(
    () => guard.canActivate(makeContext({ user: { role: StaffRole.GATE_KIOSK } })),
    ForbiddenException,
  )
  assert.equal(guard.canActivate(makeContext({ user: { role: StaffRole.RECEPTION } })), true)
})

test("JwtAuthGuard rejects aud='portal' tokens from internal routes", async () => {
  const portalToken = await new SignJWT({
    aud: "portal",
    portalRole: "STUDENT",
    studentId: 1,
    tokenVersion: 1,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(getJwtSecret())

  const mockPrisma = {
    staffUser: {
      findUnique: async () => ({ isActive: true, role: StaffRole.ADMIN, campusId: null, tokenVersion: 1 }),
    },
  }
  const guard = new JwtAuthGuard(mockPrisma)
  await assert.rejects(
    () => guard.canActivate(makeContext({ headers: { authorization: `Bearer ${portalToken}` } })),
    UnauthorizedException,
  )
})

test("JwtAuthGuard re-fetches live DB role and ignores tampered token role claim", async () => {
  const tamperedToken = await new SignJWT({
    aud: "internal",
    userId: 7,
    email: "gate@hinthar.edu.mm",
    role: StaffRole.SUPER_ADMIN, // tampered claim
    tokenVersion: 1,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(getJwtSecret())

  const mockPrisma = {
    staffUser: {
      findUnique: async () => ({ isActive: true, role: StaffRole.GATE_KIOSK, campusId: "cmp-sp", tokenVersion: 1 }),
    },
  }
  const req = { headers: { authorization: `Bearer ${tamperedToken}` } }
  const guard = new JwtAuthGuard(mockPrisma)
  const ok = await guard.canActivate(makeContext(req))
  assert.equal(ok, true)
  assert.equal(req.user.role, StaffRole.GATE_KIOSK)
  assert.equal(req.user.campusId, "cmp-sp")
})

test("JwtAuthGuard rejects revoked tokenVersion and tokens missing tokenVersion", async () => {
  const oldToken = await new SignJWT({
    aud: "internal",
    userId: 7,
    email: "admin@hinthar.edu.mm",
    role: StaffRole.ADMIN,
    tokenVersion: 1,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(getJwtSecret())

  const missingVersionToken = await new SignJWT({
    aud: "internal",
    userId: 7,
    email: "admin@hinthar.edu.mm",
    role: StaffRole.ADMIN,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(getJwtSecret())

  const mockPrisma = {
    staffUser: {
      findUnique: async () => ({ isActive: true, role: StaffRole.ADMIN, campusId: null, tokenVersion: 2 }),
    },
  }
  const guard = new JwtAuthGuard(mockPrisma)
  await assert.rejects(
    () => guard.canActivate(makeContext({ headers: { authorization: `Bearer ${oldToken}` } })),
    UnauthorizedException,
  )
  await assert.rejects(
    () => guard.canActivate(makeContext({ headers: { authorization: `Bearer ${missingVersionToken}` } })),
    UnauthorizedException,
  )
})

test("JwtAuthGuard rejects tokens missing aud='internal'", async () => {
  const noAudToken = await new SignJWT({
    userId: 7,
    email: "admin@hinthar.edu.mm",
    role: StaffRole.ADMIN,
    tokenVersion: 1,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(getJwtSecret())

  const mockPrisma = {
    staffUser: {
      findUnique: async () => ({ isActive: true, role: StaffRole.ADMIN, campusId: null, tokenVersion: 1 }),
    },
  }
  const guard = new JwtAuthGuard(mockPrisma)
  await assert.rejects(
    () => guard.canActivate(makeContext({ headers: { authorization: `Bearer ${noAudToken}` } })),
    UnauthorizedException,
  )
})

test("PortalJwtGuard rejects internal staff tokens on /portal routes", async () => {
  const internalToken = await new SignJWT({
    aud: "internal",
    userId: 13,
    role: StaffRole.SUPER_ADMIN,
    tokenVersion: 1,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(getJwtSecret())

  const guard = new PortalJwtGuard({})
  await assert.rejects(
    () => guard.canActivate(makeContext({ headers: { authorization: `Bearer ${internalToken}` } })),
    UnauthorizedException,
  )
})

test("PortalJwtGuard rejects frozen student accounts immediately", async () => {
  const portalToken = await new SignJWT({
    aud: "portal",
    portalRole: "STUDENT",
    studentId: 42,
    email: "student@hinthar.edu.mm",
    name: "Test Student",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(getJwtSecret())

  const mockPrisma = {
    student: {
      findUnique: async () => ({ deletedAt: null, isFrozen: true, accountStatus: "FROZEN" }),
    },
  }
  const guard = new PortalJwtGuard(mockPrisma)
  await assert.rejects(
    () => guard.canActivate(makeContext({ headers: { authorization: `Bearer ${portalToken}` } })),
    /frozen/i,
  )
})

test("PortalJwtGuard rejects INACTIVE (left school) student accounts immediately", async () => {
  const portalToken = await new SignJWT({
    aud: "portal",
    portalRole: "STUDENT",
    studentId: 43,
    email: "left@hinthar.edu.mm",
    name: "Left Student",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(getJwtSecret())

  const mockPrisma = {
    student: {
      findUnique: async () => ({ deletedAt: null, isFrozen: false, accountStatus: "INACTIVE" }),
    },
  }
  const guard = new PortalJwtGuard(mockPrisma)
  await assert.rejects(
    () => guard.canActivate(makeContext({ headers: { authorization: `Bearer ${portalToken}` } })),
    /inactive/i,
  )
})

test("PortalJwtGuard allows active non-frozen student account", async () => {
  const portalToken = await new SignJWT({
    aud: "portal",
    portalRole: "STUDENT",
    studentId: 42,
    email: "student@hinthar.edu.mm",
    name: "Test Student",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(getJwtSecret())

  const mockPrisma = {
    student: {
      findUnique: async () => ({ deletedAt: null, isFrozen: false }),
    },
  }
  const req = { headers: { authorization: `Bearer ${portalToken}` } }
  const guard = new PortalJwtGuard(mockPrisma)
  const ok = await guard.canActivate(makeContext(req))
  assert.equal(ok, true)
  assert.equal(req.portalUser.studentId, 42)
})

test("ScopeGuard defaults operational staff to Shwe Padauk CMP-SP when campusId is null", async () => {
  const mockPrisma = {
    campus: {
      findFirst: async () => ({ id: "shwe-padauk-id" }),
    },
  }
  const req = { user: { userId: 6, email: "reception@hinthar.edu.mm", role: StaffRole.RECEPTION, campusId: null } }
  const guard = new ScopeGuard(mockPrisma)
  const ok = await guard.canActivate(makeContext(req))
  assert.equal(ok, true)
  assert.equal(req.scope.isSuperAdmin, false)
  assert.equal(req.scope.campusId, "shwe-padauk-id")
})
