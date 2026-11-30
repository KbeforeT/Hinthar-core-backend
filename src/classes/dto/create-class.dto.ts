import { IsOptional, IsString } from "class-validator";

export class CreateClassDto {
  @IsOptional()
  @IsString()
  classCode?: string;

  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  levelId?: string | null;

  @IsOptional()
  @IsString()
  levelTitle?: string | null;

  @IsOptional()
  @IsString()
  room?: string | null;
}

export class UpdateClassDto {
  @IsOptional()
  @IsString()
  classCode?: string;

  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  levelId?: string | null;

  @IsOptional()
  @IsString()
  levelTitle?: string | null;

  @IsOptional()
  @IsString()
  room?: string | null;
}
