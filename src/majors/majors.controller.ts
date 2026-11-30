import { Body, Controller, Delete, Get, Param, Post } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { CreateMajorDto } from "./dto/create-major.dto"
import { MajorsService } from "./majors.service"

@ApiTags("majors")
@Controller("majors")
export class MajorsController {
  constructor(private readonly majorsService: MajorsService) {}

  @Get()
  findAll() {
    return this.majorsService.findAll()
  }

  @Get("meta")
  getMeta() {
    return this.majorsService.getMeta()
  }

  @Post()
  create(@Body() dto: CreateMajorDto) {
    return this.majorsService.create(dto)
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.majorsService.remove(id)
  }
}
