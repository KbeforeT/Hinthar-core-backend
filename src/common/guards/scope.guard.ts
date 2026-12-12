import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common"
import { StaffRole } from "@prisma/client"

export interface RequestScope {
  actorId: number | null
  email: string | null
  role: string | null
  isSuperAdmin: boolean
  campusId: string | null
}

/**
 * Resolves the effective campusId for a query.
 * - ADMIN (super-admin) may filter by `requestedCampusId` or `x-campus-id`, or see all (`undefined`).
 * - Branch staff are always locked to their assigned `scope.campusId`.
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
 * Ensures a non-ADMIN staff member cannot read or mutate a record belonging to another campus.
 */
export function assertCampusAccess(
  scope: RequestScope | undefined,
  recordCampusId: string | null | undefined,
): void {
  if (!scope || scope.isSuperAdmin) return
  if (recordCampusId && recordCampusId !== scope.campusId) {
    throw new ForbiddenException("Access denied for this campus.")
  }
}

/**
 * Resolves campusId when creating a campus-scoped record.
 * Non-ADMIN staff cannot specify a different campusId.
 */
export function resolveCreateCampusId(
  scope: RequestScope | undefined,
  requestedCampusId?: string | null,
): string | null {
  const clean = requestedCampusId?.trim() || null
  if (!scope || scope.isSuperAdmin) return clean
  if (clean && clean !== scope.campusId) {
    throw new ForbiddenException("Cannot create records for another campus.")
  }
  return scope.campusId
}

@Injectable()
export class ScopeGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{
      user?: { userId?: number; email?: string; role?: string; campusId?: string | null }
      headers?: Record<string, string | string[] | undefined>
      scope?: RequestScope
    }>()

    const user = req.user
    if (!user) {
      throw new UnauthorizedException("Authentication required.")
    }

    const isSuperAdmin = user.role === StaffRole.ADMIN
    const requestedCampus =
      typeof req.headers?.["x-campus-id"] === "string"
        ? req.headers["x-campus-id"].trim() || null
        : null

    // Fail closed: non-ADMIN staff MUST have an assigned campusId and can never override it via header.
    if (!isSuperAdmin && !user.campusId) {
      throw new ForbiddenException("Staff account is not assigned to a campus.")
    }

    const effectiveCampusId = isSuperAdmin ? requestedCampus : user.campusId!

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
