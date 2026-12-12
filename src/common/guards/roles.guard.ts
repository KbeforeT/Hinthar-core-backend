import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from "@nestjs/common"
import { Reflector } from "@nestjs/core"
import { StaffRole } from "@prisma/client"
import { ROLES_KEY } from "../decorators/roles.decorator"

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<StaffRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (!requiredRoles || requiredRoles.length === 0) {
      throw new ForbiddenException("Role permissions are not configured for this route.")
    }

    const req = context.switchToHttp().getRequest()
    const user = req.user
    if (!user || !requiredRoles.includes(user.role)) {
      throw new ForbiddenException("Insufficient permissions for this action.")
    }
    return true
  }
}
