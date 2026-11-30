import { IsEmail, IsEnum, IsOptional, IsString, MinLength } from "class-validator"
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
  @MinLength(6)
  newPassword!: string
}

export class CreateStaffDto {
  @IsEmail()
  email!: string

  @IsString()
  @MinLength(6)
  password!: string

  @IsString()
  name!: string

  @IsOptional()
  @IsEnum(StaffRole)
  role?: StaffRole
}
