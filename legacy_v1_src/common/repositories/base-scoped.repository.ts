import {
  resolveCreateCampusId,
  resolveScopedCampusId,
  type RequestScope,
} from "../guards/scope.guard"

/**
 * Base repository enforcing Hinthar's Zero-Data-Loss (`deletedAt: null`)
 * and Shwe Padauk default campus scoping rules across domain repositories.
 */
export abstract class BaseScopedRepository {
  protected activeWhere<T extends Record<string, unknown>>(
    scope: RequestScope | undefined,
    extra?: T,
    requestedCampusId?: string | null,
  ) {
    const campusId = resolveScopedCampusId(scope, requestedCampusId)
    return {
      deletedAt: null,
      ...(campusId ? { campusId } : {}),
      ...(extra ?? {}),
    }
  }

  protected activeStudentWhere<T extends Record<string, unknown>>(
    scope: RequestScope | undefined,
    options?: { includeFrozen?: boolean; requestedCampusId?: string | null },
    extra?: T,
  ) {
    return {
      ...this.activeWhere(scope, extra, options?.requestedCampusId),
      ...(options?.includeFrozen ? {} : { isFrozen: false }),
    }
  }

  protected stampCreateCampus(
    scope: RequestScope | undefined,
    requestedCampusId?: string | null,
  ): string | null {
    return resolveCreateCampusId(scope, requestedCampusId)
  }
}
