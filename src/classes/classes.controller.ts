import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Put } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { ClassesService } from "./classes.service"
import { CreateClassDto, UpdateClassDto } from "./dto/create-class.dto"

@ApiTags("classes")
@Controller("classes")
export class ClassesController {
  constructor(private readonly classesService: ClassesService) {}

  @Get()
  findAll() {
    return this.classesService.findAll()
  }

  @Get("meta")
  getMeta() {
    return this.classesService.getMeta()
  }

  @Post()
  create(@Body() dto: CreateClassDto) {
    return this.classesService.create(dto)
  }

  @Post(":id/assign-students")
  assignStudents(@Param("id") id: string, @Body() body: { studentIds: number[] }) {
    return this.classesService.assignStudents(id, body.studentIds || [])
  }

  @Delete(":id/students/:studentId")
  removeStudent(
    @Param("id") id: string,
    @Param("studentId", ParseIntPipe) studentId: number
  ) {
    return this.classesService.removeStudent(id, studentId)
  }

  @Patch(":id")
  updatePatch(@Param("id") id: string, @Body() dto: UpdateClassDto) {
    return this.classesService.update(id, dto)
  }

  @Put(":id")
  updatePut(@Param("id") id: string, @Body() dto: UpdateClassDto) {
    return this.classesService.update(id, dto)
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.classesService.remove(id)
  }
}
