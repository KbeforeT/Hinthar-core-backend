import { Type } from "class-transformer"
import {
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateNested,
} from "class-validator"

export class GradeRuleInputDto {
  @IsString()
  @IsNotEmpty()
  grade!: string

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  minPct!: number

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  maxPct!: number

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  gradePoint?: number
}

export class CreateGradeSystemDto {
  @IsString()
  @IsNotEmpty()
  name!: string

  @IsOptional()
  @IsString()
  levelId?: string

  @IsOptional()
  @IsString()
  academicYearId?: string

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => GradeRuleInputDto)
  rules?: GradeRuleInputDto[]
}

export class CreateExamDto {
  @IsString()
  @IsNotEmpty()
  title!: string

  @IsOptional()
  @IsString()
  academicYearId?: string

  @IsOptional()
  @IsString()
  campusId?: string

  @IsOptional()
  @IsString()
  levelId?: string

  @IsOptional()
  @IsString()
  classId?: string

  @IsOptional()
  @IsString()
  courseId?: string

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "examDate must be YYYY-MM-DD" })
  examDate?: string

  @IsOptional()
  @Matches(/^\d{2}:\d{2}$/, { message: "startTime must be HH:MM" })
  startTime?: string

  @IsOptional()
  @Matches(/^\d{2}:\d{2}$/, { message: "endTime must be HH:MM" })
  endTime?: string

  @IsOptional()
  @IsString()
  room?: string

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  maxMarks?: number
}
