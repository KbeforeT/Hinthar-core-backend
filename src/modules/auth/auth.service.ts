import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common"
import { StaffRole } from "@prisma/client"
import bcrypt from "bcryptjs"
import { SignJWT, createRemoteJWKSet, jwtVerify } from "jose"
import { PrismaService } from "../../prisma/prisma.service"
import { SERVER_BOOT_ID } from "../../common/boot-id"
import { getJwtSecret } from "../../common/jwt-secret"
import { randomInt, createHash, timingSafeEqual } from "crypto"
import { MailerService } from "./mailer.service"
import { ChangePasswordDto, CreateStaffDto, LoginDto } from "./dto/auth.dto"

const OTP_TTL_MINUTES = 5
const OTP_MAX_ATTEMPTS = 5
const OTP_RESEND_COOLDOWN_MS = 30_000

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

  async login(dto: LoginDto) {
    const email = dto.email.trim().toLowerCase()
    const user = await this.prisma.staffUser.findUnique({ where: { email } })

    if (!user || !user.isActive || !(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException("Invalid email or password.")
    }

    if (process.env.OTP_ENABLED === "false") {
      return this.issueStaffSession(user)
    }
    return this.startOtpChallenge(user)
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
    // Invalidate previous open challenges for this user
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
    // Atomically consume so a code can only be used once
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

  private async issueStaffSession(user: {
    id: number
    email: string
    name: string | null
    role: StaffRole
    campusId: string | null
  }) {
    const token = await new SignJWT({
      aud: "internal",
      userId: user.id,
      email: user.email,
      role: user.role,
      campusId: user.campusId ?? null,
      bootId: SERVER_BOOT_ID,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("24h")
      .sign(this.getSecret())

    return {
      ok: true,
      accessToken: token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        campusId: user.campusId ?? null,
      },
    }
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

    // Verify the GIS ID token locally against Google's JWKS (signature, expiry,
    // issuer and audience) instead of calling the rate-limited tokeninfo endpoint.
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
          bootId: SERVER_BOOT_ID,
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
          bootId: SERVER_BOOT_ID,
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
        where: { email: { equals: email, mode: "insensitive" } },
      })
      if (teacher) {
        const token = await new SignJWT({
          aud: "portal",
          portalRole: "TEACHER",
          teacherId: teacher.id,
          email,
          name: teacher.fullName,
          bootId: SERVER_BOOT_ID,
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

    const staff = await this.prisma.staffUser.findUnique({ where: { email } })
    if (!staff || !staff.isActive) {
      throw new UnauthorizedException(`No active internal staff account found for ${email}.`)
    }

    const token = await new SignJWT({
      aud: "internal",
      userId: staff.id,
      email: staff.email,
      role: staff.role,
      campusId: staff.campusId ?? null,
      bootId: SERVER_BOOT_ID,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("24h")
      .sign(this.getSecret())

    return {
      ok: true,
      accessToken: token,
      user: {
        id: staff.id,
        email: staff.email,
        name: staff.name,
        role: staff.role,
        campusId: staff.campusId ?? null,
      },
    }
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
      data: { passwordHash },
    })

    return { ok: true, message: "Password updated successfully." }
  }

  async createStaff(dto: CreateStaffDto) {
    const email = dto.email.trim().toLowerCase()
    const exists = await this.prisma.staffUser.findUnique({ where: { email } })
    if (exists) {
      throw new ConflictException("A staff account with this email already exists.")
    }

    const passwordHash = await bcrypt.hash(dto.password, 12)
    const created = await this.prisma.staffUser.create({
      data: {
        email,
        passwordHash,
        name: dto.name.trim(),
        role: dto.role || StaffRole.STAFF,
      },
      select: { id: true, email: true, name: true, role: true, createdAt: true },
    })

    return { ok: true, staff: created }
  }
}
