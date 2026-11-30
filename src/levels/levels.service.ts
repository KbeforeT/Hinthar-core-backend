import { ConflictException, Injectable, OnModuleInit } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { CreateLevelDto } from "./dto/create-level.dto"

const DEFAULT_LEVELS = [
  { levelCode: "LVL-Y7", title: "Year 7", sortOrder: 1 },
  { levelCode: "LVL-Y8", title: "Year 8", sortOrder: 2 },
  { levelCode: "LVL-Y9", title: "Year 9", sortOrder: 3 },
  { levelCode: "LVL-K", title: "K Level", sortOrder: 4 },
  { levelCode: "LVL-L", title: "L Level", sortOrder: 5 },
  { levelCode: "LVL-O", title: "O Level", sortOrder: 6 },
  { levelCode: "LVL-A", title: "A Level", sortOrder: 7 },
]

@Injectable()
export class LevelsService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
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
