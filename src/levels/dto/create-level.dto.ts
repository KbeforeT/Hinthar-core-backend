import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger"
import { IsInt, IsNotEmpty, IsOptional, IsString } from "class-validator"

export class CreateLevelDto {
  @ApiPropertyOptional({ example: "LVL-K" })
  @IsOptional()
  @IsString()
  levelCode?: string

  @ApiProperty({ example: "K Level" })
  @IsString()
  @IsNotEmpty()
  title: string

  @ApiPropertyOptional({ example: 4 })
  @IsOptional()
  @IsInt()
  sortOrder?: number

  @ApiPropertyOptional({ example: "Secondary" })
  @IsOptional()
  @IsString()
  stage?: string
}

export class UpdateLevelDto {
  @ApiPropertyOptional({ example: "LVL-K" })
  @IsOptional()
  @IsString()
  levelCode?: string

  @ApiPropertyOptional({ example: "K Level" })
  @IsOptional()
  @IsString()
  title?: string

  @ApiPropertyOptional({ example: 4 })
  @IsOptional()
  @IsInt()
  sortOrder?: number

  @ApiPropertyOptional({ example: "Secondary" })
  @IsOptional()
  @IsString()
  stage?: string
}
