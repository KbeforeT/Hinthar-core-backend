import { ConflictException, Injectable, NotFoundException, OnModuleInit } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { CreateLevelDto, UpdateLevelDto } from "./dto/create-level.dto"

const DEFAULT_LEVELS = [
  { levelCode: "YEAR-7", title: "Year 7", sortOrder: 1, stage: "LOWER_SECONDARY" },
  { levelCode: "YEAR-8", title: "Year 8", sortOrder: 2, stage: "LOWER_SECONDARY" },
  { levelCode: "YEAR-9", title: "Year 9", sortOrder: 3, stage: "LOWER_SECONDARY" },
  { levelCode: "O-LEVEL", title: "IGCSE O Level", sortOrder: 4, stage: "IGCSE" },
  { levelCode: "A-LEVEL", title: "IAL", sortOrder: 5, stage: "IAL" },
  { levelCode: "LANGUAGE", title: "Language & Foundation", sortOrder: 6, stage: "LANGUAGE" },
]

@Injectable()
export class LevelsService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    const count = await this.prisma.academicLevel.count()
    if (count > 0) return
    for (const lvl of DEFAULT_LEVELS) {
      await this.prisma.academicLevel.upsert({
        where: { title: lvl.title },
        update: {},
        create: lvl,
      })
    }
  }

  findAll() {
    return this.prisma.academicLevel.findMany({
      include: {
        classes: { orderBy: { title: "asc" } },
        _count: { select: { classes: true, students: true } },
      },
      orderBy: [{ sortOrder: "asc" }, { title: "asc" }],
    })
  }

  async create(dto: CreateLevelDto) {
    const title = dto.title.trim()
    const dupTitle = await this.prisma.academicLevel.findUnique({ where: { title } })
    if (dupTitle) throw new ConflictException(`Level "${title}" already exists.`)

    const levelCode =
      dto.levelCode?.trim().toUpperCase() ||
      "LVL-" + Math.random().toString(36).substring(2, 6).toUpperCase()

    return this.prisma.academicLevel.create({
      data: {
        levelCode,
        title,
        sortOrder: dto.sortOrder ?? 99,
        stage: dto.stage?.trim() || null,
      },
      include: {
        _count: { select: { classes: true, students: true } },
      },
    })
  }

  async update(id: string, dto: UpdateLevelDto) {
    const existing = await this.prisma.academicLevel.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException(`Level ${id} not found.`)

    const nextTitle = typeof dto.title === "string" ? dto.title.trim() : undefined
    if (nextTitle !== undefined) {
      if (!nextTitle) throw new ConflictException("Level title cannot be empty.")
      const dupTitle = await this.prisma.academicLevel.findFirst({
        where: { title: nextTitle, NOT: { id } },
      })
      if (dupTitle) throw new ConflictException(`Level "${nextTitle}" already exists.`)
    }

    const nextCode =
      typeof dto.levelCode === "string" && dto.levelCode.trim()
        ? dto.levelCode.trim().toUpperCase()
        : undefined
    if (nextCode !== undefined) {
      const dupCode = await this.prisma.academicLevel.findFirst({
        where: { levelCode: nextCode, NOT: { id } },
      })
      if (dupCode) throw new ConflictException(`Level code "${nextCode}" already exists.`)
    }

    return this.prisma.academicLevel.update({
      where: { id },
      data: {
        ...(nextTitle !== undefined ? { title: nextTitle } : {}),
        ...(nextCode !== undefined ? { levelCode: nextCode } : {}),
        ...(typeof dto.sortOrder === "number" ? { sortOrder: dto.sortOrder } : {}),
        ...("stage" in dto ? { stage: dto.stage?.trim() || null } : {}),
      },
      include: {
        _count: { select: { classes: true, students: true } },
      },
    })
  }

  remove(id: string) {
    return this.prisma.academicLevel.delete({ where: { id } })
  }
}
