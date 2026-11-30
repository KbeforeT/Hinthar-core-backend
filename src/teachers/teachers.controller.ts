import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { CreateTeacherDto } from "./dto/create-teacher.dto"
import { TeachersService } from "./teachers.service"

@ApiTags("teachers")
@Controller("teachers")
export class TeachersController {
  constructor(private readonly teachersService: TeachersService) {}

  @Get()
  findAll() {
    return this.teachersService.findAll()
  }

  @Post()
  create(@Body() dto: CreateTeacherDto) {
    return this.teachersService.create(dto)
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() body: Record<string, any>) {
    return this.teachersService.update(id, body)
  }

  @Put(":id")
  replace(@Param("id") id: string, @Body() body: Record<string, any>) {
    return this.teachersService.update(id, body)
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.teachersService.remove(id)
  }
}