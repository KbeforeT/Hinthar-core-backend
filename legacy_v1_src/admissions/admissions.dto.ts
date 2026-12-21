import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from "class-validator"
import { Type } from "class-transformer"

export class CreatePlacementQuestionDto {
  @IsString()
  @IsNotEmpty()
  levelId!: string

  @IsString()
  @IsNotEmpty()
  majorId!: string

  @IsString()
  @IsNotEmpty()
  questionText!: string

  @IsString()
  @IsNotEmpty()
  optionA!: string

  @IsString()
  @IsNotEmpty()
  optionB!: string

  @IsString()
  @IsNotEmpty()
  optionC!: string

  @IsString()
  @IsNotEmpty()
  optionD!: string

  @IsIn(["A", "B", "C", "D"])
  correctOption!: "A" | "B" | "C" | "D"

  @IsOptional()
  @IsInt()
  @Min(1)
  points?: number
}

export class SubmitPlacementAnswerDto {
  @IsString()
  @IsNotEmpty()
  questionId!: string

  @IsIn(["A", "B", "C", "D"])
  selectedOption!: "A" | "B" | "C" | "D"
}

export class SubmitPlacementTestDto {
  @IsOptional()
  @IsInt()
  studentId?: number

  @IsString()
  @IsNotEmpty()
  applicantName!: string

  @IsEmail()
  email!: string

  @IsOptional()
  @IsString()
  phoneNumber?: string

  @IsString()
  @IsNotEmpty()
  levelId!: string

  @IsString()
  @IsNotEmpty()
  majorId!: string

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SubmitPlacementAnswerDto)
  answers!: SubmitPlacementAnswerDto[]
}

export class ReviewPlacementTestDto {
  @IsIn(["APPROVED", "REJECTED"])
  approvalStatus!: "APPROVED" | "REJECTED"

  @IsOptional()
  @IsString()
  resultReleaseDate?: string

  @IsOptional()
  @IsString()
  reviewNote?: string
}

export class SubmitApplicationDto {
  @IsString()
  @IsNotEmpty()
  placementTestId!: string

  @IsOptional()
  @IsInt()
  studentId?: number

  @IsOptional()
  @IsBoolean()
  isOldStudent?: boolean

  @IsOptional()
  @IsString()
  note?: string
}

export class ReviewApplicationDto {
  @IsIn(["APPROVED", "REJECTED"])
  status!: "APPROVED" | "REJECTED"

  @IsOptional()
  @IsString()
  academicYearId?: string

  @IsOptional()
  @IsString()
  campusId?: string

  @IsOptional()
  @IsString()
  classId?: string

  @IsOptional()
  @IsString()
  note?: string
}
