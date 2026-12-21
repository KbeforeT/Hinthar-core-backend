import { randomUUID } from "node:crypto"
import type { NextFunction, Request, Response } from "express"

const SAFE_REQUEST_ID = /^[a-zA-Z0-9._-]{1,128}$/

export interface RequestWithId extends Request {
  requestId?: string
}

export function resolveRequestId(rawHeader: unknown): string {
  if (typeof rawHeader === "string") {
    const trimmed = rawHeader.trim()
    if (SAFE_REQUEST_ID.test(trimmed)) return trimmed
  }
  return randomUUID()
}

export function requestIdMiddleware(
  req: RequestWithId,
  res: Response,
  next: NextFunction,
): void {
  const requestId = resolveRequestId(req.headers["x-request-id"])
  req.requestId = requestId
  res.setHeader("X-Request-Id", requestId)
  next()
}
