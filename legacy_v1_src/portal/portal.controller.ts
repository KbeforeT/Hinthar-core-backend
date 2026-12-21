import { Controller, Get, Req, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { PortalJwtGuard, type PortalUserPayload } from "../common/guards/portal-jwt.guard"
import { PortalService } from "./portal.service"

@ApiTags("portal")
@Controller("portal")
@UseGuards(PortalJwtGuard)
export class PortalController {
  constructor(private readonly svc: PortalService) {}

  @Get("me")
  getMe(@Req() req: { portalUser: PortalUserPayload }) {
    return { portalUser: req.portalUser }
  }

  @Get("student/overview")
  getStudentOverview(@Req() req: { portalUser: PortalUserPayload }) {
    this.svc.assertRole(req.portalUser, "STUDENT")
    return this.svc.getStudentOverview(req.portalUser.studentId!)
  }

  @Get("guardian/wards")
  getGuardianWards(@Req() req: { portalUser: PortalUserPayload }) {
    this.svc.assertRole(req.portalUser, "GUARDIAN")
    return this.svc.getGuardianWards(req.portalUser.parentId!)
  }

  @Get("teacher/overview")
  getTeacherOverview(@Req() req: { portalUser: PortalUserPayload }) {
    this.svc.assertRole(req.portalUser, "TEACHER")
    return this.svc.getTeacherOverview(req.portalUser.teacherId!)
  }
}
