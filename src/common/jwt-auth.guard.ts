import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common"
import { UserRole } from "@prisma/client"
import { jwtVerify } from "jose"
import { PrismaService } from "../prisma/prisma.service"

export interface AuthUser {
  id: string
  email: string
  role: UserRole
  tokenVersion: number
}

export function getJwtSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET?.trim()
  if (!secret) {
    throw new Error("JWT_SECRET environment variable is required")
  }
  return new TextEncoder().encode(secret)
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<{
      headers: { authorization?: string }
      user?: AuthUser
    }>()
    const authHeader = req.headers.authorization || ""
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : ""
    if (!token) throw new UnauthorizedException("Missing access token")

    try {
      const { payload } = await jwtVerify(token, getJwtSecret())
      const userId = String(payload.sub || "")
      const tokenVersion = Number(payload.tv)
      if (!userId || !Number.isFinite(tokenVersion)) {
        throw new UnauthorizedException("Invalid access token")
      }

      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, role: true, isActive: true, tokenVersion: true },
      })
      if (!user || !user.isActive || user.tokenVersion !== tokenVersion) {
        throw new UnauthorizedException("Session expired or revoked")
      }

      req.user = {
        id: user.id,
        email: user.email,
        role: user.role,
        tokenVersion: user.tokenVersion,
      }
      return true
    } catch {
      throw new UnauthorizedException("Invalid or expired access token")
    }
  }
}
