import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Logger,
  Module,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import bcrypt from "bcryptjs"
import { IsNotEmpty, IsOptional, IsString, MinLength } from "class-validator"
import { createHash, randomBytes, randomInt, timingSafeEqual } from "crypto"
import { createRemoteJWKSet, jwtVerify, SignJWT } from "jose"
import nodemailer from "nodemailer"
import { AuthUser, getJwtSecret, JwtAuthGuard } from "../common/jwt-auth.guard"
import { PrismaService } from "../prisma/prisma.service"

const OTP_TTL_MINUTES = 5
const OTP_MAX_ATTEMPTS = 5
const OTP_RESEND_COOLDOWN_MS = 30_000
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000
const GOOGLE_JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"))
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"]

export class LoginDto {
  @IsOptional()
  @IsString()
  identifier?: string

  @IsOptional()
  @IsString()
  email?: string

  @IsString()
  @IsNotEmpty()
  password!: string
}

export class GoogleLoginDto {
  @IsString()
  @IsNotEmpty()
  idToken!: string
}

export class VerifyOtpDto {
  @IsString()
  @IsNotEmpty()
  challengeId!: string

  @IsString()
  @IsNotEmpty()
  code!: string
}

export class ResendOtpDto {
  @IsString()
  @IsNotEmpty()
  challengeId!: string
}

export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  currentPassword!: string

  @IsString()
  @MinLength(8)
  newPassword!: string
}

export class RefreshDto {
  @IsString()
  @IsNotEmpty()
  refreshToken!: string
}

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex")
}

function maskEmail(email: string): string {
  const [name, domain] = email.split("@")
  if (!domain) return email
  return `${name.slice(0, 2)}${"*".repeat(Math.max(name.length - 2, 1))}@${domain}`
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name)

  constructor(private readonly prisma: PrismaService) {}

  private otpHash(challengeId: string, code: string): string {
    return createHash("sha256")
      .update(`${challengeId}:${code}:${Buffer.from(getJwtSecret()).toString("utf8")}`)
      .digest("hex")
  }

  private async writeActionLog(userId: string, action: string, targetId?: string) {
    await this.prisma.actionLog
      .create({
        data: { userId, action, targetEntity: "USER", targetId: targetId ?? userId },
      })
      .catch(() => {})
  }

  private async sendViaGmailApi(params: {
    to: string
    from?: string
    subject: string
    text: string
    clientId: string
    clientSecret: string
    refreshToken: string
  }) {
    try {
      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: params.clientId,
          client_secret: params.clientSecret,
          refresh_token: params.refreshToken,
          grant_type: "refresh_token",
        }),
        signal: AbortSignal.timeout(8_000),
      })

      const tokenData = (await tokenRes.json().catch(() => null)) as {
        access_token?: string
        error?: string
      } | null
      if (!tokenRes.ok || !tokenData?.access_token) {
        this.logger.error(
          `Gmail OAuth token refresh failed (${tokenRes.status}): ${tokenData?.error || "unknown_error"}`,
        )
        throw new ServiceUnavailableException("Unable to send verification code right now")
      }

      const cleanHeader = (value: string) => value.replace(/[\r\n]+/g, " ").trim()
      const headers = [
        ...(params.from ? [`From: ${cleanHeader(params.from)}`] : []),
        `To: ${cleanHeader(params.to)}`,
        `Subject: ${cleanHeader(params.subject)}`,
        "MIME-Version: 1.0",
        'Content-Type: text/plain; charset="UTF-8"',
      ]
      const raw = Buffer.from(`${headers.join("\r\n")}\r\n\r\n${params.text}`, "utf8").toString("base64url")

      const sendRes = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ raw }),
        signal: AbortSignal.timeout(8_000),
      })

      if (!sendRes.ok) {
        const errBody = await sendRes.text().catch(() => "")
        this.logger.error(`Gmail API send failed (${sendRes.status}): ${errBody.slice(0, 200)}`)
        throw new ServiceUnavailableException("Unable to send verification code right now")
      }
    } catch (err) {
      if (err instanceof ServiceUnavailableException) throw err
      const msg = err instanceof Error ? err.message : "Gmail API request failed"
      this.logger.error(`Gmail API delivery error for ${maskEmail(params.to)}: ${msg}`)
      throw new ServiceUnavailableException("Unable to send verification code right now")
    }
  }

  private async sendOtpEmail(to: string, code: string) {
    const subject = "Hinthar Login Verification Code"
    const text = `Your Hinthar verification code is ${code}. It expires in ${OTP_TTL_MINUTES} minutes.`
    const from = process.env.SMTP_FROM?.trim() || process.env.SMTP_USER?.trim() || undefined

    // Gmail REST API over HTTPS (port 443 — works on Render Free tier where SMTP ports are blocked)
    const gmailClientId = (process.env.GMAIL_CLIENT_ID || process.env.GOOGLE_CLIENT_ID)?.trim()
    const gmailClientSecret = process.env.GMAIL_CLIENT_SECRET?.trim()
    const gmailRefreshToken = process.env.GMAIL_REFRESH_TOKEN?.trim()
    if (gmailClientId && gmailClientSecret && gmailRefreshToken) {
      await this.sendViaGmailApi({
        to,
        from,
        subject,
        text,
        clientId: gmailClientId,
        clientSecret: gmailClientSecret,
        refreshToken: gmailRefreshToken,
      })
      return
    }

    const host = process.env.SMTP_HOST?.trim()
    const user = process.env.SMTP_USER?.trim()
    const pass = process.env.SMTP_PASS?.trim()
    const port = Number(process.env.SMTP_PORT || 587)

    if (!host || !user || !pass) {
      this.logger.warn(`Email provider not configured; OTP generated for ${maskEmail(to)}`)
      return
    }
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      connectionTimeout: 8_000,
      greetingTimeout: 8_000,
      socketTimeout: 10_000,
      auth: { user, pass },
    })
    try {
      await transporter.sendMail({
        from: from || user,
        to,
        subject,
        text,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : "SMTP delivery failed"
      this.logger.error(`SMTP send failed for ${maskEmail(to)}: ${msg}`)
      throw new ServiceUnavailableException("Unable to send verification code right now")
    }
  }

  private async startOtpChallenge(user: { id: string; email: string }) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0")
    await this.prisma.loginOtp.updateMany({
      where: { userId: user.id, consumedAt: null },
      data: { consumedAt: new Date() },
    })
    const created = await this.prisma.loginOtp.create({
      data: {
        userId: user.id,
        codeHash: "pending",
        expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000),
      },
    })
    await this.prisma.loginOtp.update({
      where: { id: created.id },
      data: { codeHash: this.otpHash(created.id, code) },
    })
    try {
      await this.sendOtpEmail(user.email, code)
    } catch (err) {
      await this.prisma.loginOtp
        .update({ where: { id: created.id }, data: { consumedAt: new Date() } })
        .catch(() => {})
      throw err
    }
    return {
      otpRequired: true,
      challengeId: created.id,
      maskedEmail: maskEmail(user.email),
      expiresInSeconds: OTP_TTL_MINUTES * 60,
    }
  }

  private async issueTokens(user: {
    id: string
    email: string
    role: string
    name: string
    username: string
    tokenVersion: number
  }) {
    const accessToken = await new SignJWT({
      email: user.email,
      role: user.role,
      tv: user.tokenVersion,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime("15m")
      .sign(getJwtSecret())

    const rawRefresh = randomBytes(32).toString("hex")
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS)

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(rawRefresh),
        expiresAt,
      },
    })

    return {
      accessToken,
      refreshToken: rawRefresh,
      user: {
        id: user.id,
        name: user.name,
        username: user.username,
        email: user.email,
        role: user.role,
      },
    }
  }

  // v1 Policy: Email/Username + Password signs in directly without OTP
  async login(dto: LoginDto) {
    const raw = (dto.identifier || dto.email || "").trim()
    if (!raw) throw new BadRequestException("Email or username is required")

    const user = await this.prisma.user.findFirst({
      where: {
        OR: [{ email: raw.toLowerCase() }, { username: raw }],
      },
    })
    if (!user || !user.isActive) {
      throw new UnauthorizedException("Invalid credentials")
    }
    const ok = await bcrypt.compare(dto.password, user.passwordHash)
    if (!ok) throw new UnauthorizedException("Invalid credentials")

    await this.writeActionLog(user.id, "LOGIN")
    return this.issueTokens(user)
  }

  // v1 Policy: Google Sign-In verifies ID token locally via Google JWKS + optional 6-digit Email OTP
  async loginWithGoogle(dto: GoogleLoginDto) {
    const audience = process.env.GOOGLE_CLIENT_ID?.trim() || undefined
    let email = ""
    try {
      const { payload } = await jwtVerify(dto.idToken, GOOGLE_JWKS, {
        issuer: GOOGLE_ISSUERS,
        ...(audience ? { audience } : {}),
      })
      if (!payload.email_verified) {
        throw new UnauthorizedException("Google email is not verified")
      }
      email = String(payload.email || "").trim().toLowerCase()
    } catch {
      throw new UnauthorizedException("Invalid Google sign-in token")
    }

    const user = await this.prisma.user.findUnique({ where: { email } })
    if (!user || !user.isActive) {
      throw new UnauthorizedException("No active account found for this Google email")
    }

    const otpEnabled = String(process.env.OTP_ENABLED ?? "true").toLowerCase() !== "false"
    if (otpEnabled) {
      return this.startOtpChallenge(user)
    }
    await this.writeActionLog(user.id, "GOOGLE_LOGIN")
    return this.issueTokens(user)
  }

  async verifyOtp(dto: VerifyOtpDto) {
    const challenge = await this.prisma.loginOtp.findUnique({
      where: { id: dto.challengeId },
      include: { user: true },
    })
    if (!challenge || challenge.consumedAt || challenge.expiresAt < new Date()) {
      throw new UnauthorizedException("OTP expired or invalid")
    }
    if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
      throw new UnauthorizedException("Too many OTP attempts. Please sign in again.")
    }

    const expected = Buffer.from(challenge.codeHash, "hex")
    const actual = Buffer.from(this.otpHash(challenge.id, dto.code.trim()), "hex")
    const match = expected.length === actual.length && timingSafeEqual(expected, actual)

    if (!match) {
      await this.prisma.loginOtp.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
      })
      throw new UnauthorizedException("Incorrect verification code")
    }

    await this.prisma.loginOtp.update({
      where: { id: challenge.id },
      data: { consumedAt: new Date() },
    })
    await this.writeActionLog(challenge.user.id, "OTP_LOGIN")
    return this.issueTokens(challenge.user)
  }

  async resendOtp(dto: ResendOtpDto) {
    const prev = await this.prisma.loginOtp.findUnique({
      where: { id: dto.challengeId },
      include: { user: true },
    })
    if (!prev || prev.consumedAt) {
      throw new UnauthorizedException("OTP challenge is no longer active")
    }
    if (Date.now() - prev.createdAt.getTime() < OTP_RESEND_COOLDOWN_MS) {
      throw new BadRequestException("Please wait 30 seconds before requesting a new code")
    }
    return this.startOtpChallenge(prev.user)
  }

  // v1 Security Policy: Reuse detection — if a revoked refresh token is reused, revoke ALL sessions
  async refresh(dto: RefreshDto) {
    const tokenHash = hashToken(dto.refreshToken.trim())
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    })
    if (!existing || !existing.user.isActive) {
      throw new UnauthorizedException("Invalid refresh token")
    }
    if (existing.revokedAt) {
      await this.prisma.refreshToken.updateMany({
        where: { userId: existing.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      })
      throw new UnauthorizedException("Refresh token reused; all sessions revoked")
    }
    if (existing.expiresAt < new Date()) {
      throw new UnauthorizedException("Refresh token expired")
    }

    await this.prisma.refreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    })
    return this.issueTokens(existing.user)
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } })
    if (!user) throw new UnauthorizedException("User not found")
    const ok = await bcrypt.compare(dto.currentPassword, user.passwordHash)
    if (!ok) throw new UnauthorizedException("Current password is incorrect")

    const passwordHash = await bcrypt.hash(dto.newPassword, 10)
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash, tokenVersion: { increment: 1 } },
      })
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      })
    })
    await this.writeActionLog(userId, "PASSWORD_CHANGED")
    return { success: true }
  }

  async logout(dto: RefreshDto) {
    if (!dto.refreshToken) throw new BadRequestException("refreshToken required")
    const token = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(dto.refreshToken.trim()) },
    })
    if (token && !token.revokedAt) {
      await this.prisma.refreshToken.update({
        where: { id: token.id },
        data: { revokedAt: new Date() },
      })
      await this.writeActionLog(token.userId, "LOGOUT")
    }
    return { success: true }
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        name: true,
        username: true,
        email: true,
        phoneNumber: true,
        dateOfBirth: true,
        parentProfile: { select: { id: true } },
        studentProfile: { select: { id: true, studentCode: true, qrCode: true } },
        teacherProfile: { select: { id: true, teacherCode: true } },
      },
    })
    return { user }
  }
}

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("login")
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto)
  }

  @Post("google")
  loginWithGoogle(@Body() dto: GoogleLoginDto) {
    return this.authService.loginWithGoogle(dto)
  }

  @Post("verify-otp")
  verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.authService.verifyOtp(dto)
  }

  @Post("resend-otp")
  resendOtp(@Body() dto: ResendOtpDto) {
    return this.authService.resendOtp(dto)
  }

  @Post("refresh")
  refresh(@Body() dto: RefreshDto) {
    return this.authService.refresh(dto)
  }

  @Post("logout")
  logout(@Body() dto: RefreshDto) {
    return this.authService.logout(dto)
  }

  @UseGuards(JwtAuthGuard)
  @Post("change-password")
  changePassword(@Req() req: { user: AuthUser }, @Body() dto: ChangePasswordDto) {
    return this.authService.changePassword(req.user.id, dto)
  }

  @UseGuards(JwtAuthGuard)
  @Get("me")
  me(@Req() req: { user: AuthUser }) {
    return this.authService.me(req.user.id)
  }
}

@Module({
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
