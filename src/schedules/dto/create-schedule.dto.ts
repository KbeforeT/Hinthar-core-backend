import { IsArray, IsInt, IsNotEmpty, IsOptional, IsString, Max, Min } from "class-validator"

export class CreateScheduleDto {
  @IsString()
  @IsNotEmpty()
  className: string

  @IsString()
  @IsOptional()
  subject?: string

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