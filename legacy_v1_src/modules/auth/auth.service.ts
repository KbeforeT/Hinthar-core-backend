import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common"
import { StaffRole } from "@prisma/client"
import bcrypt from "bcryptjs"
import { SignJWT, createRemoteJWKSet, jwtVerify } from "jose"
import { PrismaService } from "../../prisma/prisma.service"
import { getJwtSecret } from "../../common/jwt-secret"
import { DEFAULT_CAMPUS_CODE } from "../../common/guards/scope.guard"
import { randomBytes, randomInt, createHash, timingSafeEqual } from "crypto"
import { MailerService } from "./mailer.service"
import {
  AcceptStaffInviteDto,
  ChangePasswordDto,
  CreateStaffDto,
  CreateSuperAdminDto,
  InviteStaffDto,
  LoginDto,
} from "./dto/auth.dto"

const OTP_TTL_MINUTES = 5
const OTP_MAX_ATTEMPTS = 5
const OTP_RESEND_COOLDOWN_MS = 30_000
const ACCESS_TOKEN_TTL = "15m"
const ACCESS_TOKEN_EXPIRES_IN_SECONDS = 900
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000
const RETIRED_EMAILS = new Set(["admin@hinthar.edu.mm"])

function hashRefreshToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex")
}

const GOOGLE_JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"))
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"]

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: MailerService,
  ) {}

  private getSecret() {
    return getJwtSecret()
  }

  private async getDefaultCampusId(): Promise<string | null> {
    const sp = await this.prisma.campus.findFirst({
      where: {
        deletedAt: null,
        OR: [{ campusCode: DEFAULT_CAMPUS_CODE }, { name: "Shwe Padauk" }],
      },
      select: { id: true },
    })
    return sp?.id ?? null
  }

  private async writeAuthAudit(params: {
    actorId: number
    actorEmail: string
    actorRole: string
    method: string
    path: string
    action: string
    entityId: string
    payload?: Record<string, unknown>
  }) {
    await this.prisma.auditLog.create({
      data: {
        actorId: params.actorId,
        actorEmail: params.actorEmail,
        actorRole: params.actorRole,
        method: params.method,
        path: params.path,
        entity: "StaffUser",
        entityId: params.entityId,
        action: params.action,
        payloadJson: params.payload ? JSON.stringify(params.payload) : null,
      },
    })
  }

  async login(dto: LoginDto) {
    const email = dto.email.trim().toLowerCase()
    if (RETIRED_EMAILS.has(email)) {
      throw new UnauthorizedException("Invalid email or password.")
    }
    const user = await this.prisma.staffUser.findUnique({ where: { email } })

    if (!user || !user.isActive || !(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException("Invalid email or password.")
    }

    // Confirmed policy: Email + Password logs in directly without OTP;
    // only "Continue with Google" requires the 6-digit email OTP challenge.
    return this.issueStaffSession(user)
  }

  private otpHash(challengeId: string, code: string) {
    return createHash("sha256")
      .update(`${challengeId}:${code}:${process.env.JWT_SECRET ?? ""}`)
      .digest("hex")
  }

  private maskEmail(email: string) {
    const [name, domain] = email.split("@")
    return `${name.slice(0, 2)}${"*".repeat(Math.max(name.length - 2, 1))}@${domain}`
  }

  private async startOtpChallenge(user: { id: number; email: string }) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0")
    await this.prisma.loginOtp.updateMany({
      where: { staffUserId: user.id, consumedAt: null },
      data: { consumedAt: new Date() },
    })
    const challenge = await this.prisma.loginOtp.create({
      data: {
        staffUserId: user.id,
        codeHash: "pending",
        expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000),
      },
    })
    await this.prisma.loginOtp.update({
      where: { id: challenge.id },
      data: { codeHash: this.otpHash(challenge.id, code) },
    })
    await this.mailer.sendLoginOtp(user.email, code, OTP_TTL_MINUTES)
    return {
      ok: true,
      otpRequired: true,
      challengeId: challenge.id,
      maskedEmail: this.maskEmail(user.email),
      expiresInSeconds: OTP_TTL_MINUTES * 60,
    }
  }

  async resendOtp(challengeId: string) {
    const ch = await this.prisma.loginOtp.findUnique({ where: { id: challengeId } })
    if (!ch || ch.consumedAt) {
      throw new UnauthorizedException("Verification session expired. Please sign in again.")
    }
    if (Date.now() - ch.createdAt.getTime() < OTP_RESEND_COOLDOWN_MS) {
      throw new BadRequestException("Please wait 30 seconds before requesting a new code.")
    }
    const user = await this.prisma.staffUser.findUnique({ where: { id: ch.staffUserId } })
    if (!user || !user.isActive) {
      throw new UnauthorizedException("Account not found or inactive.")
    }
    return this.startOtpChallenge(user)
  }

  async verifyOtp(challengeId: string, code: string) {
    const generic = new UnauthorizedException("Invalid or expired verification code.")
    const ch = await this.prisma.loginOtp.findUnique({ where: { id: challengeId } })
    if (!ch || ch.consumedAt || ch.expiresAt < new Date() || ch.attempts >= OTP_MAX_ATTEMPTS) {
      throw generic
    }
    await this.prisma.loginOtp.update({
      where: { id: ch.id },
      data: { attempts: { increment: 1 } },
    })
    const expected = Buffer.from(ch.codeHash)
    const given = Buffer.from(this.otpHash(ch.id, code.trim()))
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      throw generic
    }
    const consumed = await this.prisma.loginOtp.updateMany({
      where: { id: ch.id, consumedAt: null },
      data: { consumedAt: new Date() },
    })
    if (consumed.count !== 1) throw generic

    const user = await this.prisma.staffUser.findUnique({ where: { id: ch.staffUserId } })
    if (!user || !user.isActive) {
      throw new UnauthorizedException("Account not found or inactive.")
    }
    return this.issueStaffSession(user)
  }

  private async revokeAllUserRefreshTokens(staffUserId: number) {
    if (!this.prisma.refreshToken?.updateMany) return
    await this.prisma.refreshToken.updateMany({
      where: { staffUserId, revokedAt: null },
      data: { revokedAt: new Date() },
    })
  }

  private async issueStaffSession(user: {
    id: number
    email: string
    name: string | null
    role: StaffRole
    campusId: string | null
    tokenVersion: number
  }) {
    const token = await new SignJWT({
      aud: "internal",
      userId: user.id,
      email: user.email,
      role: user.role,
      campusId: user.campusId ?? null,
      tokenVersion: user.tokenVersion,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime(ACCESS_TOKEN_TTL)
      .sign(this.getSecret())

    const refreshToken = randomBytes(32).toString("hex")
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS)
    await this.prisma.refreshToken.create({
      data: {
        staffUserId: user.id,
        tokenHash: hashRefreshToken(refreshToken),
        expiresAt,
      },
    })

    return {
      ok: true,
      accessToken: token,
      refreshToken,
      expiresIn: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        campusId: user.campusId ?? null,
      },
    }
  }

  async refreshSession(rawToken: string) {
    const clean = rawToken?.trim()
    if (!clean) {
      throw new UnauthorizedException("Refresh token is required.")
    }

    const tokenHash = hashRefreshToken(clean)
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { staffUser: true },
    })

    if (!record) {
      throw new UnauthorizedException("Invalid refresh token.")
    }

    // Reuse detection: if a previously revoked token is replayed, revoke all user sessions
    if (record.revokedAt) {
      await this.revokeAllUserRefreshTokens(record.staffUserId)
      throw new UnauthorizedException("Refresh token has been revoked. Please sign in again.")
    }

    if (record.expiresAt <= new Date()) {
      await this.prisma.refreshToken.update({
        where: { id: record.id },
        data: { revokedAt: new Date() },
      })
      throw new UnauthorizedException("Refresh token has expired. Please sign in again.")
    }

    if (!record.staffUser || !record.staffUser.isActive) {
      await this.revokeAllUserRefreshTokens(record.staffUserId)
      throw new UnauthorizedException("Account is inactive or has been revoked.")
    }

    // Rotate atomically: revoke old token, then issue a new pair
    const newRefreshToken = randomBytes(32).toString("hex")
    const newExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS)

    await this.prisma.$transaction([
      this.prisma.refreshToken.update({
        where: { id: record.id },
        data: { revokedAt: new Date() },
      }),
      this.prisma.refreshToken.create({
        data: {
          staffUserId: record.staffUser.id,
          tokenHash: hashRefreshToken(newRefreshToken),
          expiresAt: newExpiresAt,
        },
      }),
    ])

    const accessToken = await new SignJWT({
      aud: "internal",
      userId: record.staffUser.id,
      email: record.staffUser.email,
      role: record.staffUser.role,
      campusId: record.staffUser.campusId ?? null,
      tokenVersion: record.staffUser.tokenVersion,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime(ACCESS_TOKEN_TTL)
      .sign(this.getSecret())

    return {
      ok: true,
      accessToken,
      refreshToken: newRefreshToken,
      expiresIn: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
      user: {
        id: record.staffUser.id,
        email: record.staffUser.email,
        name: record.staffUser.name,
        role: record.staffUser.role,
        campusId: record.staffUser.campusId ?? null,
      },
    }
  }

  async logout(rawToken?: string) {
    const clean = rawToken?.trim()
    if (clean) {
      await this.prisma.refreshToken.updateMany({
        where: { tokenHash: hashRefreshToken(clean), revokedAt: null },
        data: { revokedAt: new Date() },
      })
    }
    return { ok: true }
  }

  async listActiveSessions(staffUserId: number) {
    const sessions = await this.prisma.refreshToken.findMany({
      where: {
        staffUserId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: {
        id: true,
        createdAt: true,
        expiresAt: true,
      },
      orderBy: { createdAt: "desc" },
    })
    return { sessions }
  }

  async revokeSession(staffUserId: number, sessionId: string) {
    const record = await this.prisma.refreshToken.findUnique({
      where: { id: sessionId },
      select: { id: true, staffUserId: true, revokedAt: true },
    })
    if (!record || record.staffUserId !== staffUserId) {
      throw new NotFoundException("Session not found.")
    }
    if (!record.revokedAt) {
      await this.prisma.refreshToken.update({
        where: { id: sessionId },
        data: { revokedAt: new Date() },
      })
    }
    return { ok: true }
  }

  async revokeAllSessions(staffUserId: number) {
    await this.prisma.staffUser.update({
      where: { id: staffUserId },
      data: { tokenVersion: { increment: 1 } },
    })
    await this.revokeAllUserRefreshTokens(staffUserId)
    return { ok: true }
  }

  async googleLogin(idToken: string, appType: "internal" | "portal" = "internal") {
    const cleanToken = idToken?.trim()
    if (!cleanToken) {
      throw new BadRequestException("Google idToken is required.")
    }

    const expectedClientId = process.env.GOOGLE_CLIENT_ID?.trim()
    if (!expectedClientId) {
      throw new UnauthorizedException("Google sign-in is not configured on this server.")
    }

    let email: string
    try {
      const { payload } = await jwtVerify(cleanToken, GOOGLE_JWKS, {
        issuer: GOOGLE_ISSUERS,
        audience: expectedClientId,
      })
      const rawEmail = payload.email
      if (payload.email_verified !== true || typeof rawEmail !== "string") {
        throw new UnauthorizedException("Google account email is not verified.")
      }
      email = rawEmail.trim().toLowerCase()
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err
      throw new UnauthorizedException("Invalid or expired Google ID token.")
    }

    if (appType === "portal") {
      const student = await this.prisma.student.findFirst({
        where: { email: { equals: email, mode: "insensitive" }, deletedAt: null },
      })
      if (student) {
        if (student.isFrozen) {
          throw new UnauthorizedException("This student account is frozen.")
        }
        const token = await new SignJWT({
          aud: "portal",
          portalRole: "STUDENT",
          studentId: student.id,
          email,
          name: student.name,
        })
          .setProtectedHeader({ alg: "HS256" })
          .setIssuedAt()
          .setExpirationTime("24h")
          .sign(this.getSecret())
        return {
          ok: true,
          accessToken: token,
          portalUser: { portalRole: "STUDENT", studentId: student.id, email, name: student.name },
        }
      }

      const guardian = await this.prisma.parent.findFirst({
        where: { email: { equals: email, mode: "insensitive" }, deletedAt: null },
      })
      if (guardian) {
        const token = await new SignJWT({
          aud: "portal",
          portalRole: "GUARDIAN",
          parentId: guardian.id,
          email,
          name: guardian.name,
        })
          .setProtectedHeader({ alg: "HS256" })
          .setIssuedAt()
          .setExpirationTime("24h")
          .sign(this.getSecret())
        return {
          ok: true,
          accessToken: token,
          portalUser: { portalRole: "GUARDIAN", parentId: guardian.id, email, name: guardian.name },
        }
      }

      const teacher = await this.prisma.teacher.findFirst({
        where: { email: { equals: email, mode: "insensitive" }, deletedAt: null },
      })
      if (teacher) {
        const token = await new SignJWT({
          aud: "portal",
          portalRole: "TEACHER",
          teacherId: teacher.id,
          email,
          name: teacher.fullName,
        })
          .setProtectedHeader({ alg: "HS256" })
          .setIssuedAt()
          .setExpirationTime("24h")
          .sign(this.getSecret())
        return {
          ok: true,
          accessToken: token,
          portalUser: { portalRole: "TEACHER", teacherId: teacher.id, email, name: teacher.fullName },
        }
      }

      throw new UnauthorizedException(
        `No Student, Guardian, or Teacher account is linked to ${email}.`,
      )
    }

    if (RETIRED_EMAILS.has(email)) {
      throw new UnauthorizedException("This account has been retired.")
    }

    const staff = await this.prisma.staffUser.findUnique({ where: { email } })
    if (!staff || !staff.isActive) {
      throw new UnauthorizedException(`No active internal staff account found for ${email}.`)
    }

    if (process.env.OTP_ENABLED === "false") {
      return this.issueStaffSession(staff)
    }
    return this.startOtpChallenge(staff)
  }

  async getProfile(userId: number) {
    const user = await this.prisma.staffUser.findUnique({
      where: { id: userId },
      select: { id: true, email: true, name: true, role: true, campusId: true, isActive: true },
    })
    if (!user || !user.isActive) {
      throw new UnauthorizedException("User account not found or inactive.")
    }
    return { user }
  }

  async changePassword(userId: number, dto: ChangePasswordDto) {
    const user = await this.prisma.staffUser.findUnique({ where: { id: userId } })
    if (!user) {
      throw new UnauthorizedException("User not found.")
    }

    const valid = await bcrypt.compare(dto.currentPassword, user.passwordHash)
    if (!valid) {
      throw new BadRequestException("Current password is incorrect.")
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 12)
    await this.prisma.staffUser.update({
      where: { id: userId },
      data: { passwordHash, tokenVersion: { increment: 1 } },
    })
    await this.revokeAllUserRefreshTokens(userId)

    return { ok: true, message: "Password updated successfully." }
  }

  // =========================================================================
  // PLACE 1: Normal ADMIN & Operational Staff Accounts (Excludes SUPER_ADMIN)
  // =========================================================================
  async listStaffAccounts() {
    const rows = await this.prisma.staffUser.findMany({
      where: { role: { not: StaffRole.SUPER_ADMIN } },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        campusId: true,
        isActive: true,
        inviteExpiresAt: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ role: "asc" }, { createdAt: "desc" }],
    })
    const staff = rows.map(({ inviteExpiresAt, ...rest }) => ({
      ...rest,
      isInvited: Boolean(!rest.isActive && inviteExpiresAt),
    }))
    return { staff }
  }

  async createStaff(
    dto: CreateStaffDto,
    actor: { userId: number; email: string; role: string },
  ) {
    if (dto.role === StaffRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        "SUPER_ADMIN accounts cannot be created from the Staff endpoint. Use the Super Admin Vault.",
      )
    }

    const email = dto.email.trim().toLowerCase()
    if (RETIRED_EMAILS.has(email)) {
      throw new BadRequestException("This reserved email address is retired and cannot be used.")
    }

    const exists = await this.prisma.staffUser.findUnique({ where: { email } })
    if (exists) {
      throw new ConflictException("A staff account with this email already exists.")
    }

    const role = dto.role || StaffRole.STAFF
    const defaultCampusId =
      role === StaffRole.ADMIN ? null : await this.getDefaultCampusId()
    const passwordHash = await bcrypt.hash(dto.password, 12)

    const created = await this.prisma.staffUser.create({
      data: {
        email,
        passwordHash,
        name: dto.name.trim(),
        fullName: dto.name.trim(),
        role,
        campusId: defaultCampusId,
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        campusId: true,
        isActive: true,
        createdAt: true,
      },
    })

    await this.writeAuthAudit({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.role,
      method: "POST",
      path: "/api/v1/auth/staff",
      action: "CREATE_STAFF_ACCOUNT",
      entityId: String(created.id),
      payload: { email: created.email, role: created.role },
    })

    return { ok: true, staff: created }
  }

  async inviteStaff(
    dto: InviteStaffDto,
    actor: { userId: number; email: string; role: string },
  ) {
    if (dto.role === StaffRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        "SUPER_ADMIN accounts cannot be created from the Staff endpoint. Use the Super Admin Vault.",
      )
    }

    const email = dto.email.trim().toLowerCase()
    if (RETIRED_EMAILS.has(email)) {
      throw new BadRequestException("This reserved email address is retired and cannot be used.")
    }

    const exists = await this.prisma.staffUser.findUnique({ where: { email } })
    if (exists) {
      throw new ConflictException("A staff account with this email already exists.")
    }

    const role = dto.role || StaffRole.STAFF
    const defaultCampusId =
      role === StaffRole.ADMIN ? null : await this.getDefaultCampusId()

    const rawToken = randomBytes(32).toString("hex")
    const inviteTokenHash = hashRefreshToken(rawToken)
    const expiresHours = 72
    const inviteExpiresAt = new Date(Date.now() + expiresHours * 60 * 60 * 1000)
    const placeholderHash = await bcrypt.hash(randomBytes(32).toString("hex"), 12)

    const created = await this.prisma.staffUser.create({
      data: {
        email,
        passwordHash: placeholderHash,
        name: dto.name.trim(),
        fullName: dto.name.trim(),
        role,
        campusId: defaultCampusId,
        isActive: false,
        inviteTokenHash,
        inviteExpiresAt,
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        campusId: true,
        isActive: true,
        createdAt: true,
      },
    })

    const baseUrl = (
      process.env.INTERNAL_APP_URL ||
      process.env.FRONTEND_URL ||
      "http://localhost:3000"
    ).replace(/\/$/, "")
    const invitePath = `/accept-invite?token=${rawToken}`
    const inviteUrl = `${baseUrl}${invitePath}`

    let emailSent = true
    try {
      await this.mailer.sendStaffInvite({
        to: created.email,
        name: created.name || created.email,
        role: created.role,
        inviteUrl,
        expiresHours,
      })
    } catch {
      emailSent = false
    }

    await this.writeAuthAudit({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.role,
      method: "POST",
      path: "/api/v1/auth/staff/invite",
      action: "INVITE_STAFF_ACCOUNT",
      entityId: String(created.id),
      payload: { email: created.email, role: created.role },
    })

    return {
      ok: true,
      emailSent,
      staff: { ...created, isInvited: true },
      invitePath,
    }
  }

  async resendStaffInvite(
    targetId: number,
    actor: { userId: number; email: string; role: string },
  ) {
    const target = await this.prisma.staffUser.findUnique({ where: { id: targetId } })
    if (!target) throw new NotFoundException("Staff account not found.")
    if (target.role === StaffRole.SUPER_ADMIN) {
      throw new ForbiddenException("SUPER_ADMIN accounts must be managed in the Super Admin Vault.")
    }
    if (target.isActive) {
      throw new BadRequestException("This staff account is already active.")
    }

    const rawToken = randomBytes(32).toString("hex")
    const inviteTokenHash = hashRefreshToken(rawToken)
    const expiresHours = 72
    const inviteExpiresAt = new Date(Date.now() + expiresHours * 60 * 60 * 1000)

    await this.prisma.staffUser.update({
      where: { id: targetId },
      data: { inviteTokenHash, inviteExpiresAt },
    })

    const baseUrl = (
      process.env.INTERNAL_APP_URL ||
      process.env.FRONTEND_URL ||
      "http://localhost:3000"
    ).replace(/\/$/, "")
    const invitePath = `/accept-invite?token=${rawToken}`
    const inviteUrl = `${baseUrl}${invitePath}`

    let emailSent = true
    try {
      await this.mailer.sendStaffInvite({
        to: target.email,
        name: target.name || target.email,
        role: target.role,
        inviteUrl,
        expiresHours,
      })
    } catch {
      emailSent = false
    }

    await this.writeAuthAudit({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.role,
      method: "POST",
      path: `/api/v1/auth/staff/${targetId}/resend-invite`,
      action: "RESEND_STAFF_INVITE",
      entityId: String(target.id),
      payload: { email: target.email },
    })

    return { ok: true, emailSent, invitePath }
  }

  async acceptStaffInvite(dto: AcceptStaffInviteDto) {
    const tokenHash = hashRefreshToken(dto.token.trim())
    const user = await this.prisma.staffUser.findUnique({
      where: { inviteTokenHash: tokenHash },
      select: {
        id: true,
        email: true,
        role: true,
        inviteExpiresAt: true,
      },
    })
    if (!user) {
      throw new BadRequestException("Invalid or already used invitation link.")
    }
    if (!user.inviteExpiresAt || user.inviteExpiresAt <= new Date()) {
      throw new BadRequestException("Invitation link has expired. Ask an admin to re-invite you.")
    }

    const passwordHash = await bcrypt.hash(dto.password, 12)
    await this.prisma.staffUser.update({
      where: { id: user.id },
      data: {
        passwordHash,
        isActive: true,
        inviteTokenHash: null,
        inviteExpiresAt: null,
        tokenVersion: { increment: 1 },
      },
    })

    await this.writeAuthAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      method: "POST",
      path: "/api/v1/auth/staff/accept-invite",
      action: "ACCEPT_STAFF_INVITE",
      entityId: String(user.id),
      payload: { email: user.email },
    })

    return { ok: true, email: user.email }
  }

  async updateStaffStatus(
    targetId: number,
    isActive: boolean,
    actor: { userId: number; email: string; role: string },
  ) {
    const target = await this.prisma.staffUser.findUnique({ where: { id: targetId } })
    if (!target) throw new NotFoundException("Staff account not found.")
    if (target.role === StaffRole.SUPER_ADMIN) {
      throw new ForbiddenException("SUPER_ADMIN accounts must be managed in the Super Admin Vault.")
    }

    const updated = await this.prisma.staffUser.update({
      where: { id: targetId },
      data: { isActive, ...(isActive ? {} : { tokenVersion: { increment: 1 } }) },
      select: { id: true, email: true, name: true, role: true, isActive: true },
    })
    if (!isActive) {
      await this.revokeAllUserRefreshTokens(targetId)
    }

    await this.writeAuthAudit({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.role,
      method: "PATCH",
      path: `/api/v1/auth/staff/${targetId}/status`,
      action: isActive ? "ACTIVATE_STAFF_ACCOUNT" : "DEACTIVATE_STAFF_ACCOUNT",
      entityId: String(targetId),
      payload: { email: updated.email, role: updated.role, isActive },
    })

    return { ok: true, staff: updated }
  }

  async resetStaffPassword(
    targetId: number,
    newPassword: string,
    actor: { userId: number; email: string; role: string },
  ) {
    const target = await this.prisma.staffUser.findUnique({ where: { id: targetId } })
    if (!target) throw new NotFoundException("Staff account not found.")
    if (target.role === StaffRole.SUPER_ADMIN) {
      throw new ForbiddenException("SUPER_ADMIN passwords cannot be reset from the Staff endpoint.")
    }

    const passwordHash = await bcrypt.hash(newPassword, 12)
    await this.prisma.staffUser.update({
      where: { id: targetId },
      data: { passwordHash, tokenVersion: { increment: 1 } },
    })
    await this.revokeAllUserRefreshTokens(targetId)

    await this.writeAuthAudit({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.role,
      method: "POST",
      path: `/api/v1/auth/staff/${targetId}/reset-password`,
      action: "RESET_STAFF_PASSWORD",
      entityId: String(targetId),
      payload: { email: target.email, role: target.role },
    })

    return { ok: true, message: `Password reset for ${target.email}.` }
  }

  // =========================================================================
  // PLACE 2: Dedicated Super Admin Vault (Separate Endpoint + Password Check)
  // =========================================================================
  async listSuperAdmins() {
    const superAdmins = await this.prisma.staffUser.findMany({
      where: { role: StaffRole.SUPER_ADMIN },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    })
    return { superAdmins }
  }

  async createSuperAdmin(
    dto: CreateSuperAdminDto,
    actor: { userId: number; email: string; role: string },
  ) {
    const caller = await this.prisma.staffUser.findUnique({ where: { id: actor.userId } })
    if (!caller || caller.role !== StaffRole.SUPER_ADMIN || !caller.isActive) {
      throw new ForbiddenException("Only an active SUPER_ADMIN can create a SUPER_ADMIN.")
    }

    const passwordOk = await bcrypt.compare(dto.currentPassword, caller.passwordHash)
    if (!passwordOk) {
      throw new UnauthorizedException("Your current Super Admin password is incorrect.")
    }

    const email = dto.email.trim().toLowerCase()
    if (RETIRED_EMAILS.has(email)) {
      throw new BadRequestException("This reserved email address is retired and cannot be used.")
    }

    const exists = await this.prisma.staffUser.findUnique({ where: { email } })
    if (exists) {
      throw new ConflictException("An account with this email already exists.")
    }

    const passwordHash = await bcrypt.hash(dto.password, 12)
    const created = await this.prisma.staffUser.create({
      data: {
        email,
        passwordHash,
        name: dto.name.trim(),
        fullName: dto.name.trim(),
        role: StaffRole.SUPER_ADMIN,
        campusId: null,
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    })

    await this.writeAuthAudit({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.role,
      method: "POST",
      path: "/api/v1/auth/super-admins",
      action: "CREATE_SUPER_ADMIN",
      entityId: String(created.id),
      payload: { email: created.email },
    })

    return { ok: true, superAdmin: created }
  }

  async updateSuperAdminStatus(
    targetId: number,
    isActive: boolean,
    actor: { userId: number; email: string; role: string },
  ) {
    if (targetId === actor.userId && !isActive) {
      throw new BadRequestException("You cannot deactivate your own SUPER_ADMIN account.")
    }

    const target = await this.prisma.staffUser.findUnique({ where: { id: targetId } })
    if (!target || target.role !== StaffRole.SUPER_ADMIN) {
      throw new NotFoundException("SUPER_ADMIN account not found.")
    }

    if (!isActive) {
      const activeCount = await this.prisma.staffUser.count({
        where: { role: StaffRole.SUPER_ADMIN, isActive: true },
      })
      if (activeCount <= 1) {
        throw new BadRequestException("At least one active SUPER_ADMIN must remain.")
      }
    }

    const updated = await this.prisma.staffUser.update({
      where: { id: targetId },
      data: { isActive, ...(isActive ? {} : { tokenVersion: { increment: 1 } }) },
      select: { id: true, email: true, name: true, role: true, isActive: true },
    })
    if (!isActive) {
      await this.revokeAllUserRefreshTokens(targetId)
    }

    await this.writeAuthAudit({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.role,
      method: "PATCH",
      path: `/api/v1/auth/super-admins/${targetId}/status`,
      action: isActive ? "ACTIVATE_SUPER_ADMIN" : "DEACTIVATE_SUPER_ADMIN",
      entityId: String(targetId),
      payload: { email: updated.email, isActive },
    })

    return { ok: true, superAdmin: updated }
  }
}
