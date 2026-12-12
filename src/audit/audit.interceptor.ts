import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from "@nestjs/common"
import { Observable, tap } from "rxjs"
import { AuditService } from "./audit.service"

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"])
const REDACTED_KEYS = new Set([
  "password",
  "passwordHash",
  "currentPassword",
  "newPassword",
  "token",
  "accessToken",
  "qrCodeData",
])

function resolveEntity(urlPath: string): { entity: string; entityId: string | null } | null {
  const clean = urlPath.replace(/^\/api\/v1\//, "").split("?")[0]
  const parts = clean.split("/").filter(Boolean)
  const seg = (parts[0] || "").toLowerCase()
  if (!seg || seg === "events" || seg === "audit-logs") return null
  const entity = seg === "student-management" ? "students" : seg
  const candidateId = parts[1] && parts[1] !== "list" && parts[1] !== "meta" ? parts[1] : null
  return { entity, entityId: candidateId }
}

function sanitizeBody(body: unknown): string | null {
  if (!body || typeof body !== "object") return null
  try {
    const copy: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      copy[k] = REDACTED_KEYS.has(k) ? "[REDACTED]" : v
    }
    const json = JSON.stringify(copy)
    return json.length > 2000 ? `${json.slice(0, 2000)}...` : json
  } catch {
    return null
  }
}

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly auditService: AuditService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<{
      method?: string
      originalUrl?: string
      url?: string
      body?: unknown
      ip?: string
      headers?: Record<string, string | string[] | undefined>
      user?: { userId?: number; email?: string; role?: string; campusId?: string | null }
      scope?: { campusId?: string | null }
    }>()

    const method = (req?.method || "GET").toUpperCase()
    if (!MUTATION_METHODS.has(method)) {
      return next.handle()
    }

    const rawUrl = req?.originalUrl || req?.url || ""
    const resolved = resolveEntity(rawUrl)
    if (!resolved) {
      return next.handle()
    }

    const action =
      method === "POST"
        ? "CREATE"
        : method === "DELETE"
          ? "DELETE"
          : "UPDATE"

    return next.handle().pipe(
      tap(() => {
        const headerCampus = req?.headers?.["x-campus-id"]
        const campusId =
          req?.scope?.campusId ??
          req?.user?.campusId ??
          (typeof headerCampus === "string" ? headerCampus : null)

        void this.auditService.record({
          actorId: req?.user?.userId ?? null,
          actorEmail: req?.user?.email ?? null,
          actorRole: req?.user?.role ?? null,
          campusId: campusId || null,
          method,
          path: rawUrl.split("?")[0],
          entity: resolved.entity,
          entityId: resolved.entityId,
          action,
          payloadJson: sanitizeBody(req?.body),
          ip: req?.ip ?? null,
        })
      }),
    )
  }
}
