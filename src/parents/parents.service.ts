import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common"
import { resolveScopedCampusId, type RequestScope } from "../common/guards/scope.guard"
import { PrismaService } from "../prisma/prisma.service"
import { CreateParentDto } from "./dto/create-parent.dto"

@Injectable()
export class ParentsService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(scope?: RequestScope, requestedCampusId?: string) {
    const campusId = resolveScopedCampusId(scope, requestedCampusId)
    return this.prisma.parent.findMany({
      where: {
        deletedAt: null,
        ...(campusId
          ? { students: { some: { campusId, deletedAt: null } } }
          : {}),
      },
      include: {
        students: {
          where: {
            deletedAt: null,
            ...(campusId ? { campusId } : {}),
          },
          select: { id: true, uniqueCode: true, name: true, className: true },
        },
      },
      orderBy: { createdAt: "desc" },
    })
  }

  async getMeta(scope?: RequestScope, requestedCampusId?: string) {
    const campusId = resolveScopedCampusId(scope, requestedCampusId)
    const students = await this.prisma.student.findMany({
      where: {
        deletedAt: null,
        ...(campusId ? { campusId } : {}),
      },
      select: {
        id: true,
        uniqueCode: true,
        name: true,
        className: true,
        parentId: true,
        parent: { select: { parentCode: true, name: true } },
      },
      orderBy: { name: "asc" },
    })
    return { students }
  }

  async create(dto: CreateParentDto, scope?: RequestScope) {
    const campusId = resolveScopedCampusId(scope)
    const parentCode =
      dto.parentCode?.trim().toUpperCase() ||
      "PAR-" + Math.random().toString(36).substring(2, 8).toUpperCase()

    const dupCode = await this.prisma.parent.findUnique({ where: { parentCode } })
    if (dupCode) throw new ConflictException(`Parent ID ${parentCode} already exists.`)

    const email = dto.email?.trim().toLowerCase() || null
    if (email) {
      const dupEmail = await this.prisma.parent.findUnique({ where: { email } })
      if (dupEmail) throw new ConflictException(`Email ${email} is already linked to another parent.`)
    }

    const numericIds = (dto.studentIds ?? []).map(Number)
    if (campusId && numericIds.length > 0) {
      const allowedCount = await this.prisma.student.count({
        where: { id: { in: numericIds }, campusId, deletedAt: null },
      })
      if (allowedCount !== numericIds.length) {
        throw new ForbiddenException("Cannot link students from another campus.")
      }
    }

    const parent = await this.prisma.parent.create({
      data: {
        parentCode,
        name: dto.name.trim(),
        phone: dto.phone?.trim() || null,
        email,
      },
    })

    if (numericIds.length > 0) {
      await this.prisma.student.updateMany({
        where: {
          id: { in: numericIds },
          deletedAt: null,
          ...(campusId ? { campusId } : {}),
        },
        data: { parentId: parent.id },
      })
    }

    return this.prisma.parent.findUnique({
      where: { id: parent.id },
      include: {
        students: {
          where: { deletedAt: null },
          select: { id: true, uniqueCode: true, name: true, className: true },
        },
      },
    })
  }

  async remove(id: string, scope?: RequestScope) {
    const existing = await this.prisma.parent.findUnique({
      where: { id },
      include: {
        students: {
          where: { deletedAt: null },
          select: { campusId: true },
        },
      },
    })
    if (!existing || existing.deletedAt) {
      throw new NotFoundException(`Parent ${id} not found.`)
    }

    if (scope && !scope.isSuperAdmin && scope.campusId) {
      const hasCampusStudent = existing.students.some((s) => s.campusId === scope.campusId)
      const hasOtherCampusStudent = existing.students.some(
        (s) => s.campusId && s.campusId !== scope.campusId,
      )
      if (!hasCampusStudent && hasOtherCampusStudent) {
        throw new ForbiddenException("Access denied for this campus.")
      }
      if (hasOtherCampusStudent) {
        throw new ForbiddenException("Cannot delete a parent linked to students in another campus.")
      }
    }

    return this.prisma.parent.update({
      where: { id },
      data: { deletedAt: new Date() },
    })
  }
}
