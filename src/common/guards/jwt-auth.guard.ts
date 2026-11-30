import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common"
import { jwtVerify } from "jose"

export interface JwtUserPayload {
  userId: number
  email: string
  role: string
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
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
      const secret = new TextEncoder().encode(
        process.env.JWT_SECRET || "hinthar-core-super-secret-key-change-in-prod-32chars"
      )
      const { payload } = await jwtVerify(token, secret)
      req.user = payload as unknown as JwtUserPayload
      return true
    } catch {
      throw new UnauthorizedException("Invalid or expired authentication token.")
    }
  }
}
