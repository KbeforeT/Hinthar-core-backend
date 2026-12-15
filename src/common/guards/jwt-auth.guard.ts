import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common"
import { jwtVerify } from "jose"
import { PrismaService } from "../../prisma/prisma.service"
import { getJwtSecret } from "../jwt-secret"

export interface JwtUserPayload {
  userId: number
  email: string
  role: string
  campusId?: string | null
  tokenVersion?: number
  aud?: string
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest()
    const authHeader: string | undefined = req.headers?.authorization
    const cookieToken: string | undefined = req.cookies?.hinthar_core_token

    let token: string | undefined
    if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.slice(7).trim()
    } else if (cookieToken) {
      token = cookieToken
    }

    if (!token) {
      throw new UnauthorizedException("Authentication token is required.")
    }

    try {
      const secret = getJwtSecret()
      const { payload } = await jwtVerify(token, secret)
      if (payload.aud !== "internal") {
        throw new UnauthorizedException("Internal staff audience token required.")
      }

      const userId = Number(payload.userId)
      const staff = userId
        ? await this.prisma.staffUser.findUnique({
            where: { id: userId },
            select: { isActive: true, role: true, campusId: true, tokenVersion: true },
          })
        : null

      if (!staff || !staff.isActive) {
        throw new UnauthorizedException("Account is inactive or has been revoked.")
      }

      if (
        typeof payload.tokenVersion !== "number" ||
        payload.tokenVersion !== staff.tokenVersion
      ) {
        throw new UnauthorizedException("Session has been revoked. Please sign in again.")
      }

      req.user = {
        ...(payload as unknown as JwtUserPayload),
        role: staff.role,
        campusId: staff.campusId,
      }
      return true
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err
      throw new UnauthorizedException("Invalid or expired authentication token.")
    }
  }
}
