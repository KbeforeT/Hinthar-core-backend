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
}
