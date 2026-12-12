import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger"
import { IsArray, IsBoolean, IsEmail, IsNotEmpty, IsOptional, IsString } from "class-validator"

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
  @IsBoolean()
  isFrozen: boolean
}
