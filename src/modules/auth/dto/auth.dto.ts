import { IsEmail, IsEnum, IsOptional, IsString, Matches, MinLength } from "class-validator"
import { StaffRole } from "@prisma/client"

export class LoginDto {
  @IsEmail()
  email!: string

  @IsString()
  @MinLength(1)
  password!: string
}

export class ChangePasswordDto {
  @IsString()
  @MinLength(1)
  currentPassword!: string

  @IsString()
  @MinLength(10)
  newPassword!: string
}

export class CreateStaffDto {
  @IsEmail()
  email!: string

  @IsString()
  @MinLength(10)
  password!: string

  @IsString()
  name!: string

  @IsOptional()
  @IsEnum(StaffRole)
  role?: StaffRole
}

export class VerifyOtpDto {
  @IsString()
  @MinLength(10)
  challengeId!: string

  @IsString()
  @Matches(/^\d{6}$/, { message: "Code must be 6 digits." })
  code!: string
}

export class ResendOtpDto {
  @IsString()
  @MinLength(10)
  challengeId!: string
}
