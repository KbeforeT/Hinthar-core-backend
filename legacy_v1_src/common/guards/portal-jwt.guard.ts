import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common"
import { jwtVerify } from "jose"
import { PrismaService } from "../../prisma/prisma.service"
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
  constructor(private readonly prisma: PrismaService) {}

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
      if (payload.aud !== "portal") {
        throw new UnauthorizedException("Portal audience token required.")
      }

      const role = payload.portalRole
      if (role === "STUDENT") {
        const studentId = Number(payload.studentId)
        const student = studentId
          ? await this.prisma.student.findUnique({
              where: { id: studentId },
              select: { deletedAt: true, isFrozen: true, accountStatus: true },
            })
          : null
        if (
          !student ||
          student.deletedAt ||
          student.isFrozen ||
          (student.accountStatus || "").toUpperCase() === "INACTIVE"
        ) {
          throw new UnauthorizedException("Student portal account is inactive or frozen.")
        }
      } else if (role === "GUARDIAN") {
        const parentId = typeof payload.parentId === "string" ? payload.parentId : ""
        const parent = parentId
          ? await this.prisma.parent.findUnique({
              where: { id: parentId },
              select: { deletedAt: true },
            })
          : null
        if (!parent || parent.deletedAt) {
          throw new UnauthorizedException("Guardian portal account is inactive.")
        }
      } else if (role === "TEACHER") {
        const teacherId = typeof payload.teacherId === "string" ? payload.teacherId : ""
        const teacher = teacherId
          ? await this.prisma.teacher.findUnique({
              where: { id: teacherId },
              select: { deletedAt: true, status: true },
            })
          : null
        if (!teacher || teacher.deletedAt || teacher.status === "ARCHIVED") {
          throw new UnauthorizedException("Teacher portal account is inactive.")
        }
      } else {
        throw new UnauthorizedException("Invalid portal role.")
      }

      req.portalUser = payload as unknown as PortalUserPayload
      return true
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err
      throw new UnauthorizedException("Invalid or expired portal token.")
    }
  }
}
