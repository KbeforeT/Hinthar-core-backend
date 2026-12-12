import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common"
import { Observable, tap } from "rxjs"
import { EventsService } from "./events.service"

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"])

function resolveEntity(urlPath: string): string | null {
  const clean = urlPath.replace(/^\/api\/v1\//, "").split("?")[0]
  const seg = clean.split("/")[0]?.toLowerCase() || ""
  if (!seg || seg === "auth" || seg === "events") return null
  if (seg === "student-management") return "students"
  return seg
}

@Injectable()
export class EventsInterceptor implements NestInterceptor {
  constructor(private readonly eventsService: EventsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<{ method?: string; originalUrl?: string; url?: string }>()
    const method = (req?.method || "GET").toUpperCase()
    if (!MUTATION_METHODS.has(method)) {
      return next.handle()
    }

    const entity = resolveEntity(req?.originalUrl || req?.url || "")
    if (!entity) {
      return next.handle()
    }

    return next.handle().pipe(
      tap(() => {
        this.eventsService.emit(entity, method)
      })
    )
  }
}
