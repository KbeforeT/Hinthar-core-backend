import { createParamDecorator, ExecutionContext } from "@nestjs/common"
import type { RequestScope } from "../guards/scope.guard"

export const CurrentScope = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): RequestScope | undefined => {
    const req = ctx.switchToHttp().getRequest<{ scope?: RequestScope }>()
    return req.scope
  },
)
