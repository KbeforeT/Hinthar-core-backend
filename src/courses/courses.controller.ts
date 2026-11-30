import { Body, Controller, Delete, Get, Param, Post } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { CoursesService } from "./courses.service"
import { CreateCourseDto } from "./dto/create-course.dto"

@ApiTags("courses")
@Controller("courses")
export class CoursesController {
  constructor(private readonly coursesService: CoursesService) {}

  @Get()
  findAll() {
    return this.coursesService.findAll()
  }

  @Post()
  create(@Body() dto: CreateCourseDto) {
    return this.coursesService.create(dto)
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.coursesService.remove(id)
  }
}
