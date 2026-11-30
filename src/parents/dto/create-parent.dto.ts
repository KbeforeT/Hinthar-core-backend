import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger"
import { IsArray, IsEmail, IsInt, IsNotEmpty, IsOptional, IsString } from "class-validator"

export class CreateParentDto {
  @ApiPropertyOptional({ example: "PAR-2026-001" })
  @IsOptional()
  @IsString()
  parentCode?: string

  @ApiProperty({ example: "U Kyaw Zin" })
  @IsString()
  @IsNotEmpty()
  name: string

  @ApiPropertyOptional({ example: "09987654321" })
  @IsOptional()
  @IsString()
  phone?: string

  @ApiPropertyOptional({ example: "kyawzin@parent.hinthar.edu.mm" })
  @IsOptional()
  @IsEmail()
  email?: string

  @ApiPropertyOptional({ type: [Number], description: "Student IDs (son/daughter) to link" })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  studentIds?: number[]
}
