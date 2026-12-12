import { Type } from "class-transformer"
import {
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateNested,
} from "class-validator"

export class CreateScheduleDto {
  @IsString()
  @IsNotEmpty()
  className: string

  @IsString()
  @IsOptional()
  subject?: string

  @IsString()
  @IsOptional()
  courseId?: string

  @IsString()
  @IsOptional()
  levelId?: string

  @IsString()
  @IsNotEmpty()
  teacherName: string

  @IsInt()
  @Min(1)
  @Max(7)
  dayOfWeek: number

  @IsString()
  @IsNotEmpty()
  startTime: string

  @IsString()
  @IsNotEmpty()
  endTime: string

  @IsString()
  @IsNotEmpty()
  room: string

  @IsArray()
  @IsOptional()
  studentIds?: number[]
}

export class UpdateScheduleSlotDto {
  @IsOptional()
  @IsString()
  teacherId?: string | null

  @IsOptional()
  @IsString()
  teacherName?: string | null

  @IsOptional()
  @IsString()
  room?: string

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(7)
  dayOfWeek?: number

  @IsOptional()
  @IsString()
  startTime?: string

  @IsOptional()
  @IsString()
  endTime?: string

  @IsOptional()
  @IsString()
  subject?: string

  @IsOptional()
  @IsString()
  courseId?: string | null

  @IsOptional()
  @IsArray()
  studentIds?: number[]

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "effectiveFrom must be YYYY-MM-DD" })
  effectiveFrom?: string
}

export class UpdateScheduleSessionDto {
  @IsOptional()
  @IsString()
  actualTeacherId?: string | null

  @IsOptional()
  @IsString()
  teacherId?: string | null

  @IsOptional()
  @IsString()
  status?: string

  @IsOptional()
  @IsString()
  startTime?: string

  @IsOptional()
  @IsString()
  endTime?: string
}

export class BatchScheduleUpdateItemDto extends UpdateScheduleSlotDto {
  @IsString()
  @IsNotEmpty()
  id!: string
}

export class BatchSyncSchedulesDto {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "effectiveFrom must be YYYY-MM-DD" })
  effectiveFrom?: string

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateScheduleDto)
  creates?: CreateScheduleDto[]

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BatchScheduleUpdateItemDto)
  updates?: BatchScheduleUpdateItemDto[]

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  deletes?: string[]
}