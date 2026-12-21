export interface PaginationQuery {
  page?: string
  limit?: string
  q?: string
}

export interface ParsedPagination {
  page: number
  limit: number
  skip: number
  take: number
  q?: string
}

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  page: number
  limit: number
  totalPages: number
}

/**
 * Parses optional `page` / `limit` query params for backward-compatible pagination.
 * Returns `null` when neither `page` nor `limit` is supplied so legacy callers
 * still receive plain arrays without breaking changes.
 */
export function parseOptionalPagination(
  query: PaginationQuery,
  defaultLimit = 25,
  maxLimit = 100,
): ParsedPagination | null {
  const hasPage = query.page !== undefined && query.page !== ""
  const hasLimit = query.limit !== undefined && query.limit !== ""
  if (!hasPage && !hasLimit) return null

  const rawPage = Number(query.page ?? 1)
  const rawLimit = Number(query.limit ?? defaultLimit)
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(Math.floor(rawLimit), maxLimit)
      : defaultLimit

  const q = query.q?.trim() || undefined
  return {
    page,
    limit,
    skip: (page - 1) * limit,
    take: limit,
    q,
  }
}

export function buildPaginatedResponse<T>(
  items: T[],
  total: number,
  pagination: ParsedPagination,
): PaginatedResponse<T> {
  return {
    items,
    total,
    page: pagination.page,
    limit: pagination.limit,
    totalPages: Math.max(1, Math.ceil(total / pagination.limit)),
  }
}
