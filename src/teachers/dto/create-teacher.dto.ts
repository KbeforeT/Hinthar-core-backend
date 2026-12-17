import { ApiProperty, ApiPropertyOptional, PartialType } from "@nestjs/swagger"
import { Type } from "class-transformer"
import {
  IsArray,
  IsEmail,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from "class-validator"

export class CreateTeacherDto {
  @ApiPropertyOptional({ example: "TCH-001" })
  @IsOptional()
  @IsString()
  teacherCode?: string

  @ApiProperty({ example: "Tr. Su Myat" })
  @IsString()
  @IsNotEmpty()
  fullName: string

  @ApiPropertyOptional({ example: "Tr. Su Myat" })
  @IsOptional()
  @IsString()
  name?: string

  @ApiPropertyOptional({ example: "09111222333" })
  @IsOptional()
  @IsString()
  phone?: string

  @ApiPropertyOptional({ example: "sumyat@teacher.hinthar.edu.mm" })
  @IsOptional()
  @IsEmail()
  email?: string

  @ApiPropertyOptional({ example: "Mathematics" })
  @IsOptional()
  @IsString()
  specialty?: string

  @ApiPropertyOptional({ example: 25000 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  hourlyRate?: number

  @ApiPropertyOptional({ example: "ACTIVE" })
  @IsOptional()
  @IsString()
  status?: string

  @ApiPropertyOptional({ example: "cmp-sp-id" })
  @IsOptional()
  @IsString()
  campusId?: string
}

export class UpdateTeacherDto extends PartialType(CreateTeacherDto) {}

export class TeacherLevelRateInputDto {
  @ApiProperty({ example: "lvl-a-level" })
  @IsString()
  @IsNotEmpty()
  levelId: string

  @ApiPropertyOptional({ example: 35000, nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  hourlyRate?: number | null
}

export class UpsertTeacherLevelRatesDto {
  @ApiProperty({ type: [TeacherLevelRateInputDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TeacherLevelRateInputDto)
  rates: TeacherLevelRateInputDto[]
}