import { Type } from "class-transformer"
import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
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
}
