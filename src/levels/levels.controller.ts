import { Body, Controller, Delete, Get, Param, Post } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { CreateLevelDto } from "./dto/create-level.dto"
import { LevelsService } from "./levels.service"

@ApiTags("levels")
@Controller("levels")
export class LevelsController {
  constructor(private readonly levelsService: LevelsService) {}

  @Get()
  findAll() {
    return this.levelsService.findAll()
  }

  @Post()
  create(@Body() dto: CreateLevelDto) {
    return this.levelsService.create(dto)
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.levelsService.remove(id)
  }
}
