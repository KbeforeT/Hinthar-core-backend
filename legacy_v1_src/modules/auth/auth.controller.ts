import { Throttle } from "@nestjs/throttler"
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common"
import { StaffRole } from "@prisma/client"
import { Roles } from "../../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard"
import { RolesGuard } from "../../common/guards/roles.guard"
import { AuthService } from "./auth.service"
import {
  AcceptStaffInviteDto,
  ChangePasswordDto,
  CreateStaffDto,
  CreateSuperAdminDto,
  InviteStaffDto,
  LoginDto,
  LogoutDto,
  RefreshTokenDto,
  ResendOtpDto,
  ResetStaffPasswordDto,
  UpdateAccountStatusDto,
  VerifyOtpDto,
} from "./dto/auth.dto"

@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post("login")
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto)
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post("verify-otp")
  verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.authService.verifyOtp(dto.challengeId, dto.code)
  }

  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Post("resend-otp")
  resendOtp(@Body() dto: ResendOtpDto) {
    return this.authService.resendOtp(dto.challengeId)
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post("google")
  googleLogin(@Body() body: { idToken: string; appType?: "internal" | "portal" }) {
    return this.authService.googleLogin(body.idToken, body.appType || "internal")
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post("refresh")
  refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refreshSession(dto.refreshToken)
  }

  @Post("logout")
  logout(@Body() dto: LogoutDto) {
    return this.authService.logout(dto?.refreshToken)
  }

  @UseGuards(JwtAuthGuard)
  @Get("me")
  getMe(@Req() req: { user: { userId: number } }) {
    return this.authService.getProfile(req.user.userId)
  }

  @UseGuards(JwtAuthGuard)
  @Post("change-password")
  changePassword(@Req() req: { user: { userId: number } }, @Body() dto: ChangePasswordDto) {
    return this.authService.changePassword(req.user.userId, dto)
  }

  @UseGuards(JwtAuthGuard)
  @Get("sessions")
  listSessions(@Req() req: { user: { userId: number } }) {
    return this.authService.listActiveSessions(req.user.userId)
  }

  @UseGuards(JwtAuthGuard)
  @Post("sessions/revoke-all")
  revokeAllSessions(@Req() req: { user: { userId: number } }) {
    return this.authService.revokeAllSessions(req.user.userId)
  }

  @UseGuards(JwtAuthGuard)
  @Delete("sessions/:id")
  revokeSession(
    @Req() req: { user: { userId: number } },
    @Param("id") id: string,
  ) {
    return this.authService.revokeSession(req.user.userId, id)
  }

  // =========================================================================
  // PLACE 1: Normal ADMIN & Operational Staff Management (SUPER_ADMIN ONLY)
  // SUPER_ADMIN accounts are strictly excluded from these endpoints.
  // =========================================================================
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.SUPER_ADMIN)
  @Get("staff")
  listStaff() {
    return this.authService.listStaffAccounts()
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.SUPER_ADMIN)
  @Post("staff")
  createStaff(
    @Req() req: { user: { userId: number; email: string; role: string } },
    @Body() dto: CreateStaffDto,
  ) {
    return this.authService.createStaff(dto, req.user)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.SUPER_ADMIN)
  @Post("staff/invite")
  inviteStaff(
    @Req() req: { user: { userId: number; email: string; role: string } },
    @Body() dto: InviteStaffDto,
  ) {
    return this.authService.inviteStaff(dto, req.user)
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post("staff/accept-invite")
  acceptStaffInvite(@Body() dto: AcceptStaffInviteDto) {
    return this.authService.acceptStaffInvite(dto)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.SUPER_ADMIN)
  @Post("staff/:id/resend-invite")
  resendStaffInvite(
    @Param("id", ParseIntPipe) id: number,
    @Req() req: { user: { userId: number; email: string; role: string } },
  ) {
    return this.authService.resendStaffInvite(id, req.user)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.SUPER_ADMIN)
  @Patch("staff/:id/status")
  updateStaffStatus(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: UpdateAccountStatusDto,
    @Req() req: { user: { userId: number; email: string; role: string } },
  ) {
    return this.authService.updateStaffStatus(id, dto.isActive, req.user)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.SUPER_ADMIN)
  @Post("staff/:id/reset-password")
  resetStaffPassword(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: ResetStaffPasswordDto,
    @Req() req: { user: { userId: number; email: string; role: string } },
  ) {
    return this.authService.resetStaffPassword(id, dto.newPassword, req.user)
  }

  // =========================================================================
  // PLACE 2: Dedicated Super Admin Vault (SUPER_ADMIN ONLY + Re-auth)
  // =========================================================================
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.SUPER_ADMIN)
  @Get("super-admins")
  listSuperAdmins() {
    return this.authService.listSuperAdmins()
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.SUPER_ADMIN)
  @Post("super-admins")
  createSuperAdmin(
    @Req() req: { user: { userId: number; email: string; role: string } },
    @Body() dto: CreateSuperAdminDto,
  ) {
    return this.authService.createSuperAdmin(dto, req.user)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.SUPER_ADMIN)
  @Patch("super-admins/:id/status")
  updateSuperAdminStatus(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: UpdateAccountStatusDto,
    @Req() req: { user: { userId: number; email: string; role: string } },
  ) {
    return this.authService.updateSuperAdminStatus(id, dto.isActive, req.user)
  }
}
