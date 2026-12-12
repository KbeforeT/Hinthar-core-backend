import { ConflictException, Injectable } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { CreateParentDto } from "./dto/create-parent.dto"

@Injectable()
export class ParentsService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.parent.findMany({
      where: { deletedAt: null },
      include: {
        students: {
          select: { id: true, uniqueCode: true, name: true, className: true },
        },
      },
      orderBy: { createdAt: "desc" },
    })
  }

  async getMeta() {
    const students = await this.prisma.student.findMany({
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

  async create(dto: CreateParentDto) {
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

    const parent = await this.prisma.parent.create({
      data: {
        parentCode,
        name: dto.name.trim(),
        phone: dto.phone?.trim() || null,
        email,
      },
    })

    if (dto.studentIds && dto.studentIds.length > 0) {
      const numericIds = dto.studentIds.map(Number)
      await this.prisma.student.updateMany({
        where: { id: { in: numericIds } },
        data: { parentId: parent.id },
      })
    }

    return this.prisma.parent.findUnique({
      where: { id: parent.id },
      include: {
        students: {
          select: { id: true, uniqueCode: true, name: true, className: true },
        },
      },
    })
  }

  remove(id: string) {
    return this.prisma.parent.update({
      where: { id },
      data: { deletedAt: new Date() },
    })
  }
}
