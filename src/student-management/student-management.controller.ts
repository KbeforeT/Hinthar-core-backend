import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { CreateStudentDto, ToggleFreezeStudentDto } from "./dto/create-student.dto"
import { StudentManagementService } from "./student-management.service"

@ApiTags("student-management")
@Controller("student-management")
export class StudentManagementController {
  constructor(private readonly service: StudentManagementService) {}

  @Get()
  findAll() {
    return this.service.findAll()
  }

  @Get("meta")
  getMeta() {
    return this.service.getMeta()
  }

  @Post()
  create(@Body() dto: CreateStudentDto) {
    return this.service.create(dto)
  }

  @Patch(":id/regenerate-qr")
  regenerateQr(@Param("id", ParseIntPipe) id: number) {
    return this.service.regenerateQr(id)
  }

  @Patch(":id")
  updateStudent(@Param("id", ParseIntPipe) id: number, @Body() body: Record<string, any>) {
    return this.service.updateStudent(id, body)
  }

  @Patch(":id/freeze")
  setFrozen(@Param("id", ParseIntPipe) id: number, @Body() dto: ToggleFreezeStudentDto) {
    return this.service.setFrozen(id, dto.isFrozen)
  }

  @Delete(":id")
  remove(@Param("id", ParseIntPipe) id: number) {
    return this.service.remove(id)
  }
}
