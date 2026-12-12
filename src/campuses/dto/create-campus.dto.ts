import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger"
import { IsNotEmpty, IsOptional, IsString } from "class-validator"

export class CreateCampusDto {
  @ApiPropertyOptional({ example: "CMP-SP" })
  @IsOptional()
  @IsString()
  campusCode?: string

  @ApiProperty({ example: "Shwe Padauk" })
  @IsString()
  @IsNotEmpty()
  name: string

  @ApiPropertyOptional({ example: "Shwe Padauk Campus, Yangon" })
  @IsOptional()
  @IsString()
  address?: string

  @ApiPropertyOptional({ example: "09123456789" })
  @IsOptional()
  @IsString()
  phone?: string

  @ApiPropertyOptional({ example: "ACTIVE" })
  @IsOptional()
  @IsString()
  status?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string
}

export class UpdateCampusDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  campusCode?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  address?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string
}
