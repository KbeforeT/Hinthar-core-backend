import { Type } from "class-transformer"
import { IsInt, IsNotEmpty, IsOptional, IsString, Matches, Min } from "class-validator"

export class CreateFeeStructureDto {
  @IsString()
  @IsNotEmpty()
  title!: string

  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountMmk!: number

  @IsOptional()
  @IsString()
  frequency?: string

  @IsOptional()
  @IsString()
  campusId?: string

  @IsOptional()
  @IsString()
  academicYearId?: string

  @IsOptional()
  @IsString()
  levelId?: string
}

export class CreateInvoiceDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  studentId!: number

  @IsString()
  @IsNotEmpty()
  title!: string

  @Type(() => Number)
  @IsInt()
  @Min(1)
  totalMmk!: number

  @IsOptional()
  @IsString()
  campusId?: string

  @IsOptional()
  @IsString()
  academicYearId?: string

  @IsOptional()
  @IsString()
  dueDate?: string

  @IsOptional()
  @IsString()
  notes?: string
}

export class RecordPaymentDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountMmk!: number

  @IsOptional()
  @IsString()
  method?: string

  @IsOptional()
  @IsString()
  reference?: string

  @IsOptional()
  @IsString()
  note?: string
}

export class CreateExpenseDto {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}$/, { message: "month must be YYYY-MM" })
  month?: string

  @IsOptional()
  @IsString()
  campusId?: string

  @IsOptional()
  @IsString()
  category?: string

  @IsString()
  @IsNotEmpty()
  title!: string

  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountMmk!: number

  @IsOptional()
  @IsString()
  note?: string

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "spentAt must be YYYY-MM-DD" })
  spentAt?: string
}

export class LockPayrollDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}$/, { message: "month must be YYYY-MM" })
  month!: string

  @IsOptional()
  @IsString()
  campusId?: string | null

  @Type(() => Number)
  @IsInt()
  @Min(0)
  totalMmk!: number

  @IsOptional()
  @IsString()
  note?: string
}
