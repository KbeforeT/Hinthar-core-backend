import {
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
} from "class-validator"
import { Type } from "class-transformer"

export class EnqueueScanDto {
  @IsOptional()
  @IsString()
  check_in_token?: string

  @IsOptional()
  @IsString()
  unique_code?: string
}

export class CommitCheckInDto {
  @Type(() => Number)
  @IsInt()
  studentId!: number

  @IsOptional()
  @IsIn(["qr", "manual", "medical_leave"])
  checkInType?: "qr" | "manual" | "medical_leave"

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "date must be in YYYY-MM-DD format" })
  date?: string
}

export class BulkDeleteCheckInsDto {
  @IsArray()
  @ArrayNotEmpty()
  @Type(() => Number)
  @IsInt({ each: true })
  ids!: number[]
}

export class ArchiveDailyDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "date must be in YYYY-MM-DD format" })
  date?: string
}
