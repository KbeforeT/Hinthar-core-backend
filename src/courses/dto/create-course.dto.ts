import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger"
import { IsNotEmpty, IsOptional, IsString } from "class-validator"

export class CreateCourseDto {
  @ApiPropertyOptional({ example: "SUB-BIO-101" })
  @IsOptional()
  @IsString()
  courseCode?: string

  @ApiProperty({ example: "Biology" })
  @IsString()
  @IsNotEmpty()
  title: string

  @ApiPropertyOptional({ example: "Optional credits, syllabus, or room notes" })
  @IsOptional()
  @IsString()
  description?: string
}
