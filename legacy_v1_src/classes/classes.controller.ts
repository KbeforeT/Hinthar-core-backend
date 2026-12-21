import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Put, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { StaffRole } from "@prisma/client"
import { Roles } from "../common/decorators/roles.decorator"
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard"
import { RolesGuard } from "../common/guards/roles.guard"
import { ScopeGuard } from "../common/guards/scope.guard"
import { ClassesService } from "./classes.service"
import { CreateClassDto, UpdateClassDto } from "./dto/create-class.dto"

@ApiTags("classes")
@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)
@Roles(StaffRole.ADMIN, StaffRole.STUDENT_SERVICE_ADMIN, StaffRole.ACADEMIC_ADMIN)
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
