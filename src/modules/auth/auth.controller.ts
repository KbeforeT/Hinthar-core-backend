import { Throttle } from "@nestjs/throttler"
import { Body, Controller, Get, Post, Req, UseGuards } from "@nestjs/common"
import { StaffRole } from "@prisma/client"
import { Roles } from "../../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard"
import { RolesGuard } from "../../common/guards/roles.guard"
import { AuthService } from "./auth.service"
import { ChangePasswordDto, CreateStaffDto, LoginDto, ResendOtpDto, VerifyOtpDto } from "./dto/auth.dto"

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

  @UseGuards(JwtAuthGuard)
  @Get("me")
  getMe(@Req() req: any) {
    return this.authService.getProfile(req.user.userId)
  }

  @UseGuards(JwtAuthGuard)
  @Post("change-password")
  changePassword(@Req() req: any, @Body() dto: ChangePasswordDto) {
    return this.authService.changePassword(req.user.userId, dto)
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Post("staff")
  createStaff(@Body() dto: CreateStaffDto) {
    return this.authService.createStaff(dto)
  }
}
