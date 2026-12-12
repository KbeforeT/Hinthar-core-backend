import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger"
import { IsArray, IsNotEmpty, IsOptional, IsString } from "class-validator"

export class CreateMajorDto {
  @ApiPropertyOptional({ example: "MAJ-MED" })
  @IsOptional()
  @IsString()
  majorCode?: string

  @ApiProperty({ example: "Medicine" })
  @IsString()
  @IsNotEmpty()
  title: string

  @ApiPropertyOptional({ type: [String], description: "Course IDs included in this Major" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  courseIds?: string[]

  @ApiPropertyOptional({ example: "Optional requirements or notes" })
  @IsOptional()
  @IsString()
  description?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  levelId?: string | null
}

export class UpdateMajorDto {
  @ApiPropertyOptional({ example: "MAJ-MED" })
  @IsOptional()
  @IsString()
  majorCode?: string

  @ApiPropertyOptional({ example: "Medicine" })
  @IsOptional()
  @IsString()
  title?: string

  @ApiPropertyOptional({ type: [String], description: "Course IDs included in this Major" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  courseIds?: string[]

  @ApiPropertyOptional({ example: "Optional requirements or notes" })
  @IsOptional()
  @IsString()
  description?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  levelId?: string | null
}
