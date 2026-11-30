import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger"
import { IsEmail, IsNotEmpty, IsOptional, IsString } from "class-validator"

export class CreateTeacherDto {
  @ApiPropertyOptional({ example: "TCH-001" })
  @IsOptional()
  @IsString()
  teacherCode?: string

  @ApiProperty({ example: "Tr. Su Myat" })
  @IsString()
  @IsNotEmpty()
  fullName: string

  @ApiPropertyOptional({ example: "Tr. Su Myat" })
  @IsOptional()
  @IsString()
  name?: string

  @ApiPropertyOptional({ example: "09111222333" })
  @IsOptional()
  @IsString()
  phone?: string

  @ApiPropertyOptional({ example: "sumyat@teacher.hinthar.edu.mm" })
  @IsOptional()
  @IsEmail()
  email?: string

  @ApiPropertyOptional({ example: "Mathematics" })
  @IsOptional()
  @IsString()
  specialty?: string

  @ApiPropertyOptional({ example: "ACTIVE" })
  @IsOptional()
  @IsString()
  status?: string
}