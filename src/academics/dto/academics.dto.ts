import { Type } from "class-transformer"
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Min,
  ValidateNested,
} from "class-validator"

export const STUDENT_STATUSES = ["PRESENT", "LEAVE", "ABSENT", "LATE", "EXCUSED"] as const
export const TEACHER_STATUSES = ["PRESENT", "ABSENT", "LATE", "SUBSTITUTED", "LEAVE"] as const
export const ATTENDANCE_SOURCES = ["MANUAL", "QR", "IMPORT"] as const

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

export class CreateAcademicYearDto {
  @IsString() label!: string
  @IsOptional() @IsString() batchSeries?: string
  @Matches(DATE_RE) startDate!: string
  @Matches(DATE_RE) endDate!: string
  @IsOptional() @IsBoolean() isCurrent?: boolean
}

export class AssignClassYearDto {
  @IsOptional() @IsString() academicYearId?: string | null
}

export class CreateSubjectSessionDto {
  @Matches(DATE_RE) date!: string
  @Matches(TIME_RE) startTime!: string
  @Matches(TIME_RE) endTime!: string
  @IsOptional() @IsString() teacherId?: string
  @IsOptional() @IsString() room?: string
}

export class UpdateTeacherHourlyRateDto {
  @IsOptional() @IsNumber() @Min(0) hourlyRate?: number | null
}

export class CreateTeacherCoverSessionDto {
  @IsOptional() @IsString() classId?: string
  @Matches(DATE_RE) date!: string
  @Matches(TIME_RE) startTime!: string
  @Matches(TIME_RE) endTime!: string
  @IsOptional() @IsString() courseId?: string
  @IsOptional() @IsString() subject?: string
  @IsOptional() @IsString() coveringForTeacherId?: string
  @IsOptional() @IsString() room?: string
}

export class UpdateSessionDto {
  @IsOptional() @Matches(DATE_RE) date?: string
  @IsOptional() @Matches(TIME_RE) startTime?: string
  @IsOptional() @Matches(TIME_RE) endTime?: string
  @IsOptional() @IsString() actualTeacherId?: string | null
  @IsOptional() @IsString() room?: string
  @IsOptional() @IsIn(["SCHEDULED", "COMPLETED", "CANCELLED"]) status?: string
}

export class CreateTermDto {
  @IsString() name!: string
  @Matches(DATE_RE) startDate!: string
  @Matches(DATE_RE) endDate!: string
}

export class StudentAttendanceRecordDto {
  @IsInt() studentId!: number
  @IsIn(STUDENT_STATUSES as unknown as string[]) status!: string
  @IsOptional() @IsString() note?: string
}

export class MarkStudentAttendanceDto {
  @IsString() sessionId!: string
  @IsOptional() @IsIn(ATTENDANCE_SOURCES as unknown as string[]) source?: string
  @IsOptional() @IsString() markedBy?: string
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => StudentAttendanceRecordDto)
  records!: StudentAttendanceRecordDto[]
}

export class MarkTeacherAttendanceDto {
  @IsString() sessionId!: string
  @IsIn(TEACHER_STATUSES as unknown as string[]) status!: string
  @IsOptional() @IsString() teacherId?: string
  @IsOptional() @Matches(TIME_RE) arrivedAt?: string
  @IsOptional() @Matches(TIME_RE) leftAt?: string
  @IsOptional() @IsIn(ATTENDANCE_SOURCES as unknown as string[]) source?: string
  @IsOptional() @IsString() note?: string
}


export class UpdateAcademicYearDto {
  @IsOptional()
  @IsString()
  label?: string

  @IsOptional()
  @IsString()
  batchSeries?: string | null

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "startDate must be YYYY-MM-DD" })
  startDate?: string

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "endDate must be YYYY-MM-DD" })
  endDate?: string
}

export class UpdateTermDto {
  @IsOptional()
  @IsString()
  name?: string

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "startDate must be YYYY-MM-DD" })
  startDate?: string

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "endDate must be YYYY-MM-DD" })
  endDate?: string
}

export class WorkflowEntryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  studentId!: number

  @IsIn(["PRESENT", "LEAVE", "ABSENT", "N/A"])
  status!: "PRESENT" | "LEAVE" | "ABSENT" | "N/A"
}

export class WorkflowMonthEntryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  studentId!: number

  @IsIn(["PRESENT", "LEAVE", "ABSENT"])
  status!: "PRESENT" | "LEAVE" | "ABSENT"
}

export class WorkflowSubmitDto {
  @IsString()
  @IsNotEmpty()
  classId!: string

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "date must be YYYY-MM-DD" })
  date!: string

  @IsOptional()
  @IsString()
  scheduleId?: string

  @IsOptional()
  @IsString()
  courseId?: string

  @IsOptional()
  @IsBoolean()
  isExtra?: boolean

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkflowEntryDto)
  entries!: WorkflowEntryDto[]
}

export class WorkflowCancelDto {
  @IsString()
  @IsNotEmpty()
  classId!: string

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "date must be YYYY-MM-DD" })
  date!: string

  @IsOptional()
  @IsString()
  scheduleId?: string

  @IsOptional()
  @IsString()
  courseId?: string

  @IsOptional()
  @IsBoolean()
  isExtra?: boolean
}

export class WorkflowMonthSessionDto {
  @IsString()
  @IsNotEmpty()
  scheduleId!: string

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "date must be YYYY-MM-DD" })
  date!: string

  @IsIn(["save", "cancel"])
  action!: "save" | "cancel"

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkflowMonthEntryDto)
  entries!: WorkflowMonthEntryDto[]
}

export class WorkflowMonthSaveDto {
  @IsString()
  @IsNotEmpty()
  classId!: string

  @IsString()
  @Matches(/^\d{4}-\d{2}$/, { message: "month must be YYYY-MM" })
  month!: string

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkflowMonthSessionDto)
  sessions!: WorkflowMonthSessionDto[]
}

export class CloseAcademicYearDto {
  @IsOptional()
  @IsBoolean()
  confirmEarlyClose?: boolean

  @IsOptional()
  @IsString()
  closeReason?: string
}

export class UpdateEnrollmentSheetRowDto {
  @IsOptional()
  @IsString()
  classId?: string | null

  @IsOptional()
  @IsString()
  address?: string | null

  @IsOptional()
  @IsString()
  remark?: string | null

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  seatNo?: number | null
}

export class UpdateEnrollmentSubjectsDto {
  @IsArray()
  @IsString({ each: true })
  courseIds!: string[]

  @IsOptional()
  @Matches(DATE_RE, { message: "effectiveDate must be YYYY-MM-DD" })
  effectiveDate?: string

  @IsOptional()
  @IsString()
  reason?: string
}

export class ImportStudentSheetDto {
  @IsOptional()
  @IsString()
  fileName?: string

  @IsOptional()
  @IsString()
  fileBase64?: string

  @IsOptional()
  @IsString()
  csvText?: string

  @IsOptional()
  @IsString()
  defaultClassName?: string

  @IsOptional()
  @IsString()
  codePrefix?: string

  @IsOptional()
  @IsBoolean()
  dryRun?: boolean
}
