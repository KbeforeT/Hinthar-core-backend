import {
  ArrayNotEmpty,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from "class-validator"
import {
  AnnouncementAudience,
  AnnouncementCategory,
  NoticeSeverity,
  StudentNoticeCategory,
  StudentNoticeStatus,
} from "@prisma/client"

export class CreateAnnouncementDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title!: string

  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  body!: string

  @IsEnum(AnnouncementCategory)
  @IsOptional()
  category?: AnnouncementCategory

  @IsEnum(AnnouncementAudience)
  @IsOptional()
  audienceType?: AnnouncementAudience

  @IsString()
  @IsOptional()
  campusId?: string

  @IsString()
  @IsOptional()
  levelId?: string

  @IsString()
  @IsOptional()
  classId?: string

  @IsArray()
  @ArrayNotEmpty()
  @IsIn(["STUDENT", "PARENT", "TEACHER"], { each: true })
  @IsOptional()
  targetRoles?: string[]

  @IsString()
  @IsOptional()
  @MaxLength(32)
  eventDate?: string
}

export class UpdateAnnouncementDto {
  @IsString()
  @IsOptional()
  @MaxLength(160)
  title?: string

  @IsString()
  @IsOptional()
  @MaxLength(4000)
  body?: string

  @IsEnum(AnnouncementCategory)
  @IsOptional()
  category?: AnnouncementCategory

  @IsEnum(AnnouncementAudience)
  @IsOptional()
  audienceType?: AnnouncementAudience

  @IsString()
  @IsOptional()
  levelId?: string | null

  @IsString()
  @IsOptional()
  classId?: string | null

  @IsArray()
  @ArrayNotEmpty()
  @IsIn(["STUDENT", "PARENT", "TEACHER"], { each: true })
  @IsOptional()
  targetRoles?: string[]

  @IsString()
  @IsOptional()
  @MaxLength(32)
  eventDate?: string | null
}

export class CreateStudentNoticeDto {
  @IsInt()
  @Min(1)
  studentId!: number

  @IsEnum(StudentNoticeCategory)
  @IsOptional()
  category?: StudentNoticeCategory

  @IsEnum(NoticeSeverity)
  @IsOptional()
  severity?: NoticeSeverity

  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title!: string

  @IsString()
  @IsNotEmpty()
  @MaxLength(3000)
  message!: string
}

export class UpdateStudentNoticeStatusDto {
  @IsEnum(StudentNoticeStatus)
  status!: StudentNoticeStatus

  @IsString()
  @IsOptional()
  @MaxLength(1000)
  resolvedNote?: string
}
