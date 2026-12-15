import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common"
import { StaffRole } from "@prisma/client"
import { PrismaService } from "../../prisma/prisma.service"

export const DEFAULT_CAMPUS_CODE = "CMP-SP"

export interface RequestScope {
  actorId: number | null
  email: string | null
  role: string | null
  isSuperAdmin: boolean
  campusId: string | null
}

/**
 * Resolves the effective campusId for a query.
 * - SUPER_ADMIN / ADMIN may filter by `requestedCampusId` or `x-campus-id`, or see all (`undefined`).
 * - Operational staff default cleanly to Shwe Padauk (`CMP-SP`) when assigned or defaulted.
 */
export function resolveScopedCampusId(
  scope: RequestScope | undefined,
  requestedCampusId?: string | null,
): string | undefined {
  if (!scope) return requestedCampusId?.trim() || undefined
  if (scope.isSuperAdmin) {
    return requestedCampusId?.trim() || scope.campusId || undefined
  }
  return scope.campusId ?? undefined
}

/**
 * Ensures a non-admin staff member cannot read or mutate a record belonging to another campus.
 */
export function assertCampusAccess(
  scope: RequestScope | undefined,
  recordCampusId: string | null | undefined,
): void {
  if (!scope || scope.isSuperAdmin) return
  if (recordCampusId && scope.campusId && recordCampusId !== scope.campusId) {
    throw new ForbiddenException("Access denied for this campus.")
  }
}

/**
 * Resolves campusId when creating a campus-scoped record.
 */
export function resolveCreateCampusId(
  scope: RequestScope | undefined,
  requestedCampusId?: string | null,
): string | null {
  const clean = requestedCampusId?.trim() || null
  if (!scope || scope.isSuperAdmin) return clean || scope?.campusId || null
  if (clean && scope.campusId && clean !== scope.campusId) {
    throw new ForbiddenException("Cannot create records for another campus.")
  }
  return scope.campusId
}

@Injectable()
export class ScopeGuard implements CanActivate {
  private cachedDefaultCampusId: string | null = null

  constructor(private readonly prisma: PrismaService) {}

  private async getDefaultShwePadaukCampusId(): Promise<string | null> {
    if (this.cachedDefaultCampusId) return this.cachedDefaultCampusId
    const sp = await this.prisma.campus.findFirst({
      where: {
        deletedAt: null,
        OR: [{ campusCode: DEFAULT_CAMPUS_CODE }, { name: "Shwe Padauk" }],
      },
      select: { id: true },
    })
    this.cachedDefaultCampusId = sp?.id ?? null
    return this.cachedDefaultCampusId
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<{
      user?: { userId?: number; email?: string; role?: string; campusId?: string | null }
      headers?: Record<string, string | string[] | undefined>
      scope?: RequestScope
    }>()

    const user = req.user
    if (!user) {
      throw new UnauthorizedException("Authentication required.")
    }

    const isSuperAdmin =
      user.role === StaffRole.SUPER_ADMIN || user.role === StaffRole.ADMIN

    const requestedCampus =
      typeof req.headers?.["x-campus-id"] === "string"
        ? req.headers["x-campus-id"].trim() || null
        : null

    const fallbackCampusId = await this.getDefaultShwePadaukCampusId()
    const effectiveCampusId = isSuperAdmin
      ? requestedCampus
      : user.campusId || fallbackCampusId

    req.scope = {
      actorId: user.userId ?? null,
      email: user.email ?? null,
      role: user.role ?? null,
      isSuperAdmin,
      campusId: effectiveCampusId,
    }

    return true
  }
}
