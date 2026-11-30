import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common"
import { StaffRole } from "@prisma/client"
import bcrypt from "bcryptjs"
import { SignJWT } from "jose"
import { PrismaService } from "../../prisma/prisma.service"
import { ChangePasswordDto, CreateStaffDto, LoginDto } from "./dto/auth.dto"

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  private getSecret() {
    return new TextEncoder().encode(
      process.env.JWT_SECRET || "hinthar-core-super-secret-key-change-in-prod-32chars"
    )
  }

  async login(dto: LoginDto) {
    const email = dto.email.trim().toLowerCase()
    const user = await this.prisma.staffUser.findUnique({ where: { email } })

    if (!user || !user.isActive || !(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException("Invalid email or password.")
    }

    const token = await new SignJWT({
      userId: user.id,
      email: user.email,
      role: user.role,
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
      },
    }
  }

  async getProfile(userId: number) {
    const user = await this.prisma.staffUser.findUnique({
      where: { id: userId },
      select: { id: true, email: true, name: true, role: true, isActive: true },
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
