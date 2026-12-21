import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger"
import { IsArray, IsBoolean, IsEmail, IsNotEmpty, IsOptional, IsString, Matches } from "class-validator"

export class CreateStudentDto {
  @ApiPropertyOptional({ example: "HTS-001" })
  @IsOptional()
  @IsString()
  uniqueCode?: string

  @ApiProperty({ example: "Aung Kyaw" })
  @IsString()
  @IsNotEmpty()
  name: string

  @ApiPropertyOptional({ example: "09123456789" })
  @IsOptional()
  @IsString()
  phone?: string

  @ApiPropertyOptional({ example: "aungkyaw@student.hinthar.edu.mm" })
  @IsOptional()
  @IsEmail()
  email?: string

  @ApiPropertyOptional({ example: "No. 12, Pyay Road, Yangon" })
  @IsOptional()
  @IsString()
  address?: string

  @ApiPropertyOptional({ example: "Scholarship recipient" })
  @IsOptional()
  @IsString()
  remark?: string

  @ApiPropertyOptional({ example: "2009-05-14" })
  @IsOptional()
  @IsString()
  dateOfBirth?: string

  @ApiPropertyOptional({ example: "11/26/2026" })
  @IsOptional()
  @IsString()
  enrollmentDate?: string

  @ApiPropertyOptional({ example: "09987654321" })
  @IsOptional()
  @IsString()
  guardianContact?: string

  @ApiPropertyOptional({ example: "901234567890A" })
  @IsOptional()
  @IsString()
  examCandidateNumber?: string

  @ApiPropertyOptional({ example: "2026" })
  @IsOptional()
  @IsString()
  academicYear?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  academicYearId?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  levelId?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  majorId?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  classId?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  className?: string

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  courseIds?: string[]

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  parentCode?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  parentName?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  parentPhone?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  parentId?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  campusId?: string
}

export class ToggleFreezeStudentDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  isFrozen!: boolean

  @ApiPropertyOptional({ example: "2026-03-10", description: "Last active day (inclusive)." })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "leftAt must be in YYYY-MM-DD format" })
  leftAt?: string

  @ApiPropertyOptional({ example: "Family relocated" })
  @IsOptional()
  @IsString()
  leftReason?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  leftNote?: string
}

export class ToggleInactiveStudentDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  isInactive!: boolean

  @ApiPropertyOptional({ example: "2026-12-16" })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "date must be in YYYY-MM-DD format" })
  date?: string

  @ApiProperty({ example: "Transferred to another school" })
  @IsString()
  @IsNotEmpty()
  reason!: string
}
