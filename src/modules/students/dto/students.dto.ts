import { Type } from "class-transformer"
import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MinLength,
  ValidateNested,
} from "class-validator"

export class CreateStudentDto {
  @IsString()
  @MinLength(1)
  uniqueCode!: string

  @IsString()
  @MinLength(1)
  name!: string

  @IsOptional()
  @IsString()
  className?: string

  @IsOptional()
  @IsString()
  phone?: string
}

export class BulkImportStudentItemDto {
  @IsString()
  uniqueCode!: string

  @IsString()
  name!: string

  @IsOptional()
  @IsString()
  className?: string

  @IsOptional()
  @IsString()
  phone?: string

  @IsOptional()
  @IsString()
  checkInToken?: string
}

export class BulkImportStudentsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BulkImportStudentItemDto)
  students!: BulkImportStudentItemDto[]
}

export class FreezeStudentDto {
  @IsBoolean()
  isFrozen!: boolean

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "leftAt must be in YYYY-MM-DD format" })
  leftAt?: string

  @IsOptional()
  @IsString()
  leftReason?: string

  @IsOptional()
  @IsString()
  leftNote?: string
}

export class InactiveStudentDto {
  @IsBoolean()
  isInactive!: boolean

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "date must be in YYYY-MM-DD format" })
  date?: string

  @IsString()
  @MinLength(1)
  reason!: string
}
