import { ConflictException, Injectable, NotFoundException } from "@nestjs/common"
import {
  assertCampusAccess,
  resolveCreateCampusId,
  resolveScopedCampusId,
  type RequestScope,
} from "../common/guards/scope.guard"
import { PrismaService } from "../prisma/prisma.service"
import { CreateTeacherDto, UpdateTeacherDto } from "./dto/create-teacher.dto"

@Injectable()
export class TeachersService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(scope?: RequestScope, requestedCampusId?: string) {
    const campusId = resolveScopedCampusId(scope, requestedCampusId)
    return this.prisma.teacher.findMany({
      where: {
        deletedAt: null,
        ...(campusId ? { campusId } : {}),
      },
      orderBy: { fullName: "asc" },
    })
  }

  async create(dto: CreateTeacherDto, scope?: RequestScope) {
    const teacherCode =
      dto.teacherCode?.trim().toUpperCase() ||
      "TCH-" + Math.random().toString(36).substring(2, 6).toUpperCase()

    const dupCode = await this.prisma.teacher.findUnique({ where: { teacherCode } })
    if (dupCode) {
      throw new ConflictException(`Teacher code ${teacherCode} already exists.`)
    }

    const campusId = resolveCreateCampusId(scope, dto.campusId)
    const fullName = dto.fullName.trim()
    return this.prisma.teacher.create({
      data: {
        teacherCode,
        fullName,
        name: dto.name?.trim() || fullName,
        phone: dto.phone?.trim() || null,
        email: dto.email?.trim().toLowerCase() || null,
        specialty: dto.specialty?.trim() || null,
        hourlyRate: dto.hourlyRate ?? null,
        status: dto.status?.trim() || "ACTIVE",
        campusId,
      },
    })
  }

  async update(
    id: string,
    body: UpdateTeacherDto,
    scope?: RequestScope,
  ) {
    const existing = await this.prisma.teacher.findUnique({ where: { id } })
    if (!existing || existing.deletedAt) {
      throw new NotFoundException(`Teacher ${id} not found.`)
    }
    assertCampusAccess(scope, existing.campusId)

    const nextCampusId =
      body.campusId !== undefined
        ? resolveCreateCampusId(scope, body.campusId)
        : undefined

    const nextCode = body.teacherCode?.trim().toUpperCase()
    if (nextCode && nextCode !== existing.teacherCode) {
      const dup = await this.prisma.teacher.findUnique({ where: { teacherCode: nextCode } })
      if (dup) {
        throw new ConflictException(`Teacher code ${nextCode} already exists.`)
      }
    }

    const nextFullName = body.fullName?.trim() || body.name?.trim() || existing.fullName
    return this.prisma.teacher.update({
      where: { id },
      data: {
        ...(nextCode ? { teacherCode: nextCode } : {}),
        fullName: nextFullName,
        name: body.name?.trim() || nextFullName,
        ...(body.phone !== undefined ? { phone: body.phone?.trim() || null } : {}),
        ...(body.email !== undefined ? { email: body.email?.trim().toLowerCase() || null } : {}),
        ...(body.specialty !== undefined ? { specialty: body.specialty?.trim() || null } : {}),
        ...(body.hourlyRate !== undefined
          ? {
              hourlyRate:
                body.hourlyRate === null || body.hourlyRate === ("" as unknown)
                  ? null
                  : Number(body.hourlyRate),
            }
          : {}),
        ...(body.status !== undefined ? { status: body.status?.trim() || existing.status } : {}),
        ...(nextCampusId !== undefined ? { campusId: nextCampusId } : {}),
      },
    })
  }

  async remove(id: string, scope?: RequestScope) {
    const existing = await this.prisma.teacher.findUnique({ where: { id } })
    if (!existing || existing.deletedAt) {
      throw new NotFoundException(`Teacher ${id} not found.`)
    }
    assertCampusAccess(scope, existing.campusId)
    return this.prisma.teacher.update({
      where: { id },
      data: { deletedAt: new Date(), status: "ARCHIVED" },
    })
  }
}