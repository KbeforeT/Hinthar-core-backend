import { Body, Controller, Delete, Get, Param, Post } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { CreateParentDto } from "./dto/create-parent.dto"
import { ParentsService } from "./parents.service"

@ApiTags("parents")
@Controller("parents")
export class ParentsController {
  constructor(private readonly parentsService: ParentsService) {}

  @Get()
  findAll() {
    return this.parentsService.findAll()
  }

  @Get("meta")
  getMeta() {
    return this.parentsService.getMeta()
  }

  @Post()
  create(@Body() dto: CreateParentDto) {
    return this.parentsService.create(dto)
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.parentsService.remove(id)
  }
}
