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

  @ApiPropertyOptional({ example: "2026" })
  @IsOptional()
  @IsString()
  academicYear?: string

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
}

export class ToggleFreezeStudentDto {
  @IsBoolean()
  isFrozen: boolean
}
