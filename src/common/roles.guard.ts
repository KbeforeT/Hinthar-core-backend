import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common"
import { Reflector } from "@nestjs/core"
import { UserRole } from "@prisma/client"
import { ROLES_KEY } from "./roles.decorator"
import { AuthUser } from "./jwt-auth.guard"

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    // Fail-closed: routes using RolesGuard must declare @Roles
    if (!requiredRoles || requiredRoles.length === 0) {
      throw new ForbiddenException("Access denied: missing role policy")
    }
    const req = context.switchToHttp().getRequest<{ user?: AuthUser }>()
    const user = req.user
    if (!user) throw new ForbiddenException("Access denied")
    if (user.role === UserRole.SUPER_ADMIN) return true
    if (!requiredRoles.includes(user.role)) {
      throw new ForbiddenException("Insufficient permissions")
    }
    return true
  }
}
