import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { IsNotEmpty, IsString } from "class-validator"
import bcrypt from "bcryptjs"
import { createHash, randomBytes } from "crypto"
import { SignJWT } from "jose"
import { AuthUser, getJwtSecret, JwtAuthGuard } from "../common/jwt-auth.guard"
import { PrismaService } from "../prisma/prisma.service"

export class LoginDto {
  @IsString()
  @IsNotEmpty()
  identifier!: string // email or username

  @IsString()
  @IsNotEmpty()
  password!: string
}

export class RefreshDto {
  @IsString()
  @IsNotEmpty()
  refreshToken!: string
}

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex")
}

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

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
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)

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

  async login(dto: LoginDto) {
    const key = dto.identifier.trim().toLowerCase()
    const user = await this.prisma.user.findFirst({
      where: {
        OR: [{ email: key }, { username: dto.identifier.trim() }],
      },
    })
    if (!user || !user.isActive) {
      throw new UnauthorizedException("Invalid credentials")
    }
    const ok = await bcrypt.compare(dto.password, user.passwordHash)
    if (!ok) throw new UnauthorizedException("Invalid credentials")

    return this.issueTokens(user)
  }

  async refresh(dto: RefreshDto) {
    const tokenHash = hashToken(dto.refreshToken.trim())
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    })
    if (!existing || existing.revokedAt || existing.expiresAt < new Date() || !existing.user.isActive) {
      throw new UnauthorizedException("Invalid or expired refresh token")
    }
    await this.prisma.refreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    })
    return this.issueTokens(existing.user)
  }

  async logout(dto: RefreshDto) {
    if (!dto.refreshToken) throw new BadRequestException("refreshToken required")
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(dto.refreshToken.trim()), revokedAt: null },
      data: { revokedAt: new Date() },
    })
    return { success: true }
  }

  me(userId: string) {
    return this.prisma.user.findUnique({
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

  @Post("refresh")
  refresh(@Body() dto: RefreshDto) {
    return this.authService.refresh(dto)
  }

  @Post("logout")
  logout(@Body() dto: RefreshDto) {
    return this.authService.logout(dto)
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
