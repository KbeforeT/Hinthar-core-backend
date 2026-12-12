import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common"
import { jwtVerify } from "jose"
import { SERVER_BOOT_ID } from "../boot-id"
import { getJwtSecret } from "../jwt-secret"

export interface PortalUserPayload {
  aud: "portal"
  portalRole: "STUDENT" | "GUARDIAN" | "TEACHER"
  email: string
  name: string
  studentId?: number
  parentId?: string
  teacherId?: string
}

@Injectable()
export class PortalJwtGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest()
    const authHeader: string | undefined = req.headers?.authorization
    const cookieToken: string | undefined = req.cookies?.hinthar_portal_token

    let token: string | undefined
    if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.slice(7).trim()
    } else if (cookieToken) {
      token = cookieToken
    }

    if (!token) {
      throw new UnauthorizedException("Portal authentication token is required.")
    }

    try {
      const secret = getJwtSecret()
      const { payload } = await jwtVerify(token, secret)
      if (payload.bootId !== SERVER_BOOT_ID) {
        throw new UnauthorizedException("Server restarted. Please sign in again.")
      }
      if (payload.aud !== "portal") {
        throw new UnauthorizedException("Portal audience token required.")
      }
      req.portalUser = payload as unknown as PortalUserPayload
      return true
    } catch {
      throw new UnauthorizedException("Invalid or expired portal token.")
    }
  }
}
