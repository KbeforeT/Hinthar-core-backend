import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger"
import { IsIn, IsNotEmpty, IsNumber, IsOptional, IsString } from "class-validator"

export class CreateGuideDto {
  @ApiPropertyOptional({ example: "GDE-001" })
  @IsOptional()
  @IsString()
  guideCode?: string

  @ApiProperty({ example: "Ko Min Thu" })
  @IsString()
  @IsNotEmpty()
  fullName: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  email?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  specialty?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  hourlyRate?: number | null

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  campusId?: string | null

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string
}

export class UpdateGuideDto {
  @IsOptional()
  @IsString()
  guideCode?: string

  @IsOptional()
  @IsString()
  fullName?: string

  @IsOptional()
  @IsString()
  phone?: string

  @IsOptional()
  @IsString()
  email?: string

  @IsOptional()
  @IsString()
  specialty?: string

  @IsOptional()
  @IsNumber()
  hourlyRate?: number | null

  @IsOptional()
  @IsString()
  campusId?: string | null

  @IsOptional()
  @IsString()
  status?: string
}

export class MarkGuideAttendanceDto {
  @IsString()
  @IsNotEmpty()
  guideId: string

  @IsOptional()
  @IsString()
  campusId?: string | null

  @IsOptional()
  @IsString()
  className?: string | null

  @IsString()
  @IsNotEmpty()
  date: string

  @IsString()
  @IsNotEmpty()
  startTime: string

  @IsString()
  @IsNotEmpty()
  endTime: string

  @IsIn(["PRESENT", "LEAVE", "ABSENT"])
  status: "PRESENT" | "LEAVE" | "ABSENT"

  @IsOptional()
  @IsString()
  note?: string | null
}
